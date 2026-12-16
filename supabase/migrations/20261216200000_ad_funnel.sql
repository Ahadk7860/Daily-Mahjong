-- The ad funnel (16 Dec 2026): from an ad click to the first hand, per ad.
--
--  * The sign-up page (/join/) emails a 6-digit code. Its steps are new analytics events:
--    signup_method (props.method email | google | apple), code_sent, code_resent, code_failed
--    (props.code), code_ok, signup_signed_in. public.track() drops names it does not know, so it
--    is re-created with these added (the body is otherwise 20261216100000_phone_table_events.sql,
--    which must be applied first: it also adds table_panel and table_exit).
--  * public.dashboard_ad_funnel() gives the dashboard one row per ad (utm_content = Meta's ad id)
--    and a total: visitors who landed, stayed 10 s, tapped anything, started sign-up, were sent a
--    code, entered it, have an account, picked a username, opened a table, finished a hand, and
--    came back 12 hours or more after their first visit.
-- Safe to apply before or after the site deploy: old pages simply send no code events.

create or replace function public.track(p_visitor uuid, p_name text, p_path text default null,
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
  v_caps app.analytics_caps;
  v_known boolean;
  v_min app.analytics_counters;
  v_day app.analytics_counters;
begin
  if p_visitor is null or p_name not in (
       'page_view', 'cta_click', 'page_time', 'signup_started', 'reminders_set',
       'room_joined', 'tournament_joined', 'game_started', 'hand_finished', 'game_finished', 'game_left',
       'nav_click', 'play_choice', 'click', 'heartbeat', 'perf', 'js_error',
       'invite_shown', 'invite_shared', 'invite_link_visit',
       'table_panel', 'table_exit',
       'signup_method', 'code_sent', 'code_resent', 'code_failed', 'code_ok', 'signup_signed_in')
     or char_length(coalesce(p_path, '')) > 200
     or jsonb_typeof(coalesce(p_props, '{}')) <> 'object'
     or char_length(coalesce(p_props, '{}')::text) > 1000
     or char_length(v_first::text) > 2000 then
    return;
  end if;
  if v_uid is not null and not exists (select 1 from public.profiles where id = v_uid) then
    v_uid := null;
  end if;

  -- Site-wide limits. A visitor id is whatever the browser sends, so the per-visitor limit below
  -- cannot stop a script that makes up a new id each time; these can. Past a limit the event is
  -- dropped (and counted), never an error.
  select * into v_caps from app.analytics_caps;
  if v_caps.paused then return; end if;
  v_known := exists (select 1 from public.analytics_visitors where visitor_id = p_visitor);
  insert into app.analytics_counters as c (kind, bucket, events, new_visitors)
  values ('minute', date_trunc('minute', now()), 1, (not v_known)::int)
  on conflict (kind, bucket) do update
    set events = c.events + 1, new_visitors = c.new_visitors + excluded.new_visitors
  returning c.* into v_min;
  insert into app.analytics_counters as c (kind, bucket, events, new_visitors)
  values ('day', date_trunc('day', now()), 1, (not v_known)::int)
  on conflict (kind, bucket) do update
    set events = c.events + 1, new_visitors = c.new_visitors + excluded.new_visitors
  returning c.* into v_day;
  if v_min.events > v_caps.events_per_minute or v_day.events > v_caps.events_per_day
     or (not v_known and (v_min.new_visitors > v_caps.new_visitors_per_minute
                          or v_day.new_visitors > v_caps.new_visitors_per_day)) then
    update app.analytics_counters set dropped = dropped + 1
    where kind = 'day' and bucket = date_trunc('day', now());
    return;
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

create or replace function public.dashboard_ad_funnel(p_token text, p_from timestamptz, p_to timestamptz) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_out jsonb;
begin
  perform app.dashboard_check(p_token);
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > interval '400 days' then
    raise exception 'bad date range' using errcode = '22023';
  end if;
  with v as (
    -- Paid Meta clicks only. A click whose tag is still Meta's placeholder ({{ad.id}}) is kept,
    -- under its own row, so a mis-set placement shows up instead of vanishing.
    select a.visitor_id, a.user_id, a.first_seen, a.device,
      case when a.first_content is null or a.first_content like '{{%' then '(no ad id)' else a.first_content end as ad
    from public.analytics_visitors a
    where a.channel = 'meta_ads' and a.first_seen >= p_from and a.first_seen < p_to
      and not app.is_staff(a.user_id)
  ), ev as (
    select v.visitor_id, e.name, e.path, e.at, e.props
    from v join public.analytics_events e
      on e.visitor_id = v.visitor_id or (v.user_id is not null and e.user_id = v.user_id)
  ), steps as (
    select v.ad, v.visitor_id, v.device, v.user_id is not null as account,
      exists (select 1 from ev where ev.visitor_id = v.visitor_id and (ev.name = 'heartbeat'
              or (ev.name = 'page_time' and (ev.props ->> 'seconds') ~ '^[0-9]+$' and (ev.props ->> 'seconds')::int >= 10))) as stayed,
      exists (select 1 from ev where ev.visitor_id = v.visitor_id and ev.name in ('click', 'cta_click', 'nav_click')) as tapped,
      exists (select 1 from ev where ev.visitor_id = v.visitor_id and ev.name in ('signup_started', 'signup_method', 'code_sent')) as started,
      exists (select 1 from ev where ev.visitor_id = v.visitor_id and ev.name = 'code_sent') as code_sent,
      exists (select 1 from ev where ev.visitor_id = v.visitor_id and ev.name = 'code_ok') as code_ok,
      exists (select 1 from ev where ev.visitor_id = v.visitor_id and ev.name = 'username_set') as named,
      exists (select 1 from ev where ev.visitor_id = v.visitor_id and (ev.name in ('play_choice', 'room_joined', 'game_started', 'table_exit')
              or (ev.name = 'page_view' and ev.path ~ '^(/american)?/play/'))) as at_table,
      exists (select 1 from ev where ev.visitor_id = v.visitor_id and ev.name in ('hand_finished', 'game_finished')) as hand,
      exists (select 1 from ev where ev.visitor_id = v.visitor_id and ev.at >= v.first_seen + interval '12 hours') as returned
    from v
  ), names as (
    select d.ad_id, max(d.ad_name) as ad_name, sum(d.spend_cents) filter (where d.day >= (p_from at time zone 'Asia/Hong_Kong')::date
      and d.day <= (p_to at time zone 'Asia/Hong_Kong')::date) as spend_cents
    from public.ads_daily d group by d.ad_id
  ), per as (
    select s.ad, count(*) as visitors, count(*) filter (where s.device = 'phone') as phones,
      count(*) filter (where s.stayed) as stayed, count(*) filter (where s.tapped) as tapped,
      count(*) filter (where s.started) as started, count(*) filter (where s.code_sent) as code_sent,
      count(*) filter (where s.code_ok) as code_ok, count(*) filter (where s.account) as accounts,
      count(*) filter (where s.named) as named, count(*) filter (where s.at_table) as at_table,
      count(*) filter (where s.hand) as hand, count(*) filter (where s.returned) as returned
    from steps s group by grouping sets ((s.ad), ())
  )
  select jsonb_build_object(
    'total', (select to_jsonb(p) - 'ad' from per p where p.ad is null),
    'rows', coalesce((select jsonb_agg(to_jsonb(p) || jsonb_build_object('ad_name', n.ad_name, 'spend_cents', n.spend_cents)
                                       order by p.visitors desc, p.ad)
                      from per p left join names n on n.ad_id = p.ad where p.ad is not null), '[]'::jsonb))
  into v_out;
  return v_out;
end $$;
revoke all on function public.dashboard_ad_funnel(text, timestamptz, timestamptz) from public;
grant execute on function public.dashboard_ad_funnel(text, timestamptz, timestamptz) to anon, authenticated;
