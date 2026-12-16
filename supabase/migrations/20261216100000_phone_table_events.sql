-- Phone table: two new analytics events (play/phone.js).
--   table_panel: a player hid or opened a panel on the phone table (players' sets, discards, tips,
--                discards full screen). props: panel, open, how, game ('hk' | 'american'), layout
--                ('phone_upright' | 'phone_sideways' | 'desktop').
--   table_exit:  the table page was hidden or left. props: stage ('loading', 'before_first_discard',
--                'mid_hand', 'between_hands', 'game_over'), mode, hands, turns, seconds, times_left,
--                visit (one id per page load), game, layout.
-- public.track() drops names it does not know, so this re-creates it with the two names added
-- (the body is otherwise the same as 20261214400000_abuse_limits.sql).
-- app.table_dropoff: one row per table visit, the stage of its LAST exit (a player who switched
-- apps and came back is counted where they finally left).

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
       'table_panel', 'table_exit')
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

create or replace view app.table_dropoff as
select distinct on (e.props ->> 'visit')
  e.props ->> 'visit'               as visit,
  e.visitor_id,
  e.session_id,
  e.at                              as left_at,
  e.props ->> 'game'                as game,
  e.props ->> 'layout'              as layout,
  e.props ->> 'mode'                as mode,
  e.props ->> 'stage'               as stage,
  (e.props ->> 'hands')::int        as hands,
  (e.props ->> 'turns')::int        as turns,
  (e.props ->> 'seconds')::int      as seconds
from public.analytics_events e
where e.name = 'table_exit' and e.props ? 'visit'
order by e.props ->> 'visit', e.at desc, e.id desc;

revoke all on app.table_dropoff from public, anon, authenticated;

-- The dashboard's Ask chat reads only the ask schema.
create or replace view ask.table_dropoff as
select left_at, game, layout, mode, stage, hands, turns, seconds from app.table_dropoff;
grant select on ask.table_dropoff to dashboard_ask;
