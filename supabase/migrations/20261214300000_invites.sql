-- "Bring your table" invite links: /tournaments/?ref=<username>.
--
--  * track() accepts invite_shown, invite_shared {channel} (the inviter's panel) and
--    invite_link_visit {ref} (the friend's browser, sent by analytics.js on any page with ?ref=).
--  * The first invite_link_visit with a real username marks the visitor: analytics_visitors.invited_by.
--  * When that visitor later sends an event signed in to a full account created after the
--    visit, track() records the pair in public.invite_signups and writes an invite_signup event.
--    Someone who already had an account is not counted as a sign-up (their tournament_joined
--    event carries the ref instead).
--  * dashboard_invites() gives the dashboard who invited whom and the counts.
-- Safe to apply before or after the site deploy: old pages simply send no invite events.

alter table public.analytics_visitors
  add column if not exists invited_by uuid references public.profiles (id) on delete set null,
  add column if not exists invited_at timestamptz;
create index if not exists analytics_visitors_invited_by_idx on public.analytics_visitors (invited_by)
  where invited_by is not null;

create table if not exists public.invite_signups (
  user_id    uuid primary key references public.profiles (id) on delete cascade,
  inviter_id uuid references public.profiles (id) on delete set null,
  visitor_id uuid,
  at         timestamptz not null default now()
);
create index if not exists invite_signups_inviter_idx on public.invite_signups (inviter_id, at);
alter table public.invite_signups enable row level security;
revoke all on public.invite_signups from anon, authenticated;

drop function if exists public.track(uuid, text, text, jsonb, jsonb, uuid);
create function public.track(p_visitor uuid, p_name text, p_path text default null,
                             p_props jsonb default '{}', p_first jsonb default null,
                             p_session uuid default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_first jsonb := coalesce(p_first, '{}');
  v_inviter uuid;
  v_invited_at timestamptz;
  v_ref text;
begin
  if p_visitor is null or p_name not in (
       'page_view', 'cta_click', 'page_time', 'signup_started', 'reminders_set',
       'room_joined', 'tournament_joined', 'game_started', 'hand_finished', 'game_finished', 'game_left',
       'nav_click', 'play_choice', 'click', 'heartbeat', 'perf', 'js_error',
       'invite_shown', 'invite_shared', 'invite_link_visit')
     or char_length(coalesce(p_path, '')) > 200
     or jsonb_typeof(coalesce(p_props, '{}')) <> 'object'
     or char_length(coalesce(p_props, '{}')::text) > 1000
     or char_length(v_first::text) > 2000 then
    return;
  end if;
  if v_uid is not null and not exists (select 1 from public.profiles where id = v_uid) then
    v_uid := null;
  end if;

  insert into public.analytics_visitors as v (visitor_id, first_source, first_medium, first_campaign,
    first_content, fbclid, first_referrer, first_path, device, region, user_id)
  values (p_visitor,
    left(lower(nullif(v_first ->> 'source', '')), 100),
    left(lower(nullif(v_first ->> 'medium', '')), 100),
    left(nullif(v_first ->> 'campaign', ''), 200),
    left(nullif(v_first ->> 'content', ''), 200),
    coalesce((v_first ->> 'fbclid')::boolean, false),
    left(nullif(v_first ->> 'referrer', ''), 300),
    left(coalesce(nullif(v_first ->> 'path', ''), p_path), 200),
    case when v_first ->> 'device' in ('phone', 'tablet', 'desktop') then v_first ->> 'device' end,
    left(nullif(v_first ->> 'region', ''), 64),
    v_uid)
  on conflict (visitor_id) do update
    set last_seen = now(), user_id = coalesce(excluded.user_id, v.user_id)
  returning v.invited_by, v.invited_at into v_inviter, v_invited_at;

  if (select count(*) from public.analytics_events e
      where e.visitor_id = p_visitor and e.at > now() - interval '1 hour') >= 900 then
    return;
  end if;

  -- A friend's link: the first real username to invite this browser gets the credit.
  if p_name = 'invite_link_visit' and v_inviter is null then
    select p.id into v_inviter from public.profiles p
    where lower(p.display_name) = lower(left(p_props ->> 'ref', 16)) and not p.is_guest;
    if v_inviter is not null and v_inviter is distinct from v_uid then
      update public.analytics_visitors set invited_by = v_inviter, invited_at = now()
      where visitor_id = p_visitor and invited_by is null;
      v_invited_at := now();
    else
      v_inviter := null;
    end if;
  end if;

  insert into public.analytics_events (visitor_id, user_id, name, path, props, session_id)
  values (p_visitor, v_uid, p_name, left(p_path, 200), coalesce(p_props, '{}'), p_session);

  -- An invited visitor who has now signed up: a full account made after the invite.
  if v_uid is not null and v_inviter is not null and v_inviter <> v_uid
     and exists (select 1 from public.profiles p where p.id = v_uid and not p.is_guest
                 and p.created_at >= v_invited_at - interval '5 minutes') then
    insert into public.invite_signups (user_id, inviter_id, visitor_id)
    values (v_uid, v_inviter, p_visitor)
    on conflict (user_id) do nothing;
    if found then
      select p.display_name into v_ref from public.profiles p where p.id = v_inviter;
      insert into public.analytics_events (visitor_id, user_id, name, path, props, session_id)
      values (p_visitor, v_uid, 'invite_signup', left(p_path, 200), jsonb_build_object('ref', v_ref), p_session);
    end if;
  end if;
end $$;
revoke all on function public.track(uuid, text, text, jsonb, jsonb, uuid) from public;
grant execute on function public.track(uuid, text, text, jsonb, jsonb, uuid) to anon, authenticated;

-- Invites for the dashboard: totals, each inviter's numbers, and who signed up through whom.
create or replace function public.dashboard_invites(p_token text, p_from timestamptz, p_to timestamptz) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_out jsonb;
begin
  perform app.dashboard_check(p_token);
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > interval '400 days' then
    raise exception 'bad date range' using errcode = '22023';
  end if;
  with ev as (
    select e.name, e.user_id, e.visitor_id, e.props, e.at
    from public.analytics_events e
    where e.at >= p_from and e.at < p_to
      and e.name in ('invite_shown', 'invite_shared', 'invite_link_visit', 'invite_signup', 'tournament_joined')
      and not app.is_staff(e.user_id)
  ), visits as (
    -- Each browser once, under the first link it came in on; people opening their own link left out.
    select distinct on (ev.visitor_id) ev.visitor_id, lower(ev.props ->> 'ref') as ref
    from ev where ev.name = 'invite_link_visit'
      and not exists (select 1 from public.profiles o where o.id = ev.user_id and lower(o.display_name) = lower(ev.props ->> 'ref'))
    order by ev.visitor_id, ev.at
  ), per as (
    select lower(p.display_name) as key, p.display_name as username,
      (select count(*) from ev where ev.name = 'invite_shown' and ev.user_id = p.id) as shown,
      (select count(*) from ev where ev.name = 'invite_shared' and ev.user_id = p.id) as shares,
      (select count(*) from visits where visits.ref = lower(p.display_name)) as visits,
      (select count(*) from public.invite_signups s where s.inviter_id = p.id and s.at >= p_from and s.at < p_to) as signups,
      (select count(distinct ev.user_id) from ev where ev.name = 'tournament_joined' and lower(ev.props ->> 'ref') = lower(p.display_name)) as joins
    from public.profiles p
    where p.id in (select ev.user_id from ev where ev.name in ('invite_shown', 'invite_shared'))
       or lower(p.display_name) in (select visits.ref from visits)
       or p.id in (select s.inviter_id from public.invite_signups s where s.at >= p_from and s.at < p_to)
  )
  select jsonb_build_object(
    'shown', (select count(*) from ev where name = 'invite_shown'),
    'inviters', (select count(distinct user_id) from ev where name in ('invite_shown', 'invite_shared')),
    'shares', (select count(*) from ev where name = 'invite_shared'),
    'channels', (select coalesce(jsonb_agg(jsonb_build_object('channel', c, 'shares', n) order by n desc), '[]') from (
                   select coalesce(props ->> 'channel', 'other') c, count(*) n from ev where name = 'invite_shared' group by 1) x),
    'visits', (select count(*) from visits),
    'signups', (select count(*) from public.invite_signups s where s.at >= p_from and s.at < p_to and not app.is_staff(s.user_id)),
    'joins', (select count(distinct user_id) from ev where name = 'tournament_joined' and props ? 'ref'),
    'rows', (select coalesce(jsonb_agg(to_jsonb(per) - 'key' order by per.signups desc, per.visits desc, per.shares desc), '[]') from per),
    'pairs', (select coalesce(jsonb_agg(jsonb_build_object('at', s.at, 'invited', u.display_name, 'inviter', i.display_name) order by s.at desc), '[]')
              from public.invite_signups s
              join public.profiles u on u.id = s.user_id
              left join public.profiles i on i.id = s.inviter_id
              where s.at >= p_from and s.at < p_to and not app.is_staff(s.user_id))
  ) into v_out;
  return v_out;
end $$;
revoke all on function public.dashboard_invites(text, timestamptz, timestamptz) from public;
grant execute on function public.dashboard_invites(text, timestamptz, timestamptz) to anon, authenticated;
