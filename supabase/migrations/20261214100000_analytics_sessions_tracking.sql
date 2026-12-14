-- Dashboard v2, step 1: sessions and every click.
--  * Every event can carry the browser's session id (a new one after 30 minutes idle, or at
--    midnight Hong Kong time), so the dashboard can rebuild each visit.
--  * track() takes it as p_session, and also accepts click (every button and link, by a stable
--    name, never typed text or tiles), heartbeat (30 s ticks while the tab is visible and in use),
--    perf (page load time) and js_error (uncaught errors, message only).
--  * One visitor may send 900 events an hour (heartbeats add 120).
-- Old pages that do not send p_session keep working: it defaults to null.

alter table public.analytics_events add column if not exists session_id uuid;
create index if not exists analytics_events_session_idx on public.analytics_events (session_id, at)
  where session_id is not null;
create index if not exists analytics_events_name_at_idx on public.analytics_events (name, at);

drop function if exists public.track(uuid, text, text, jsonb, jsonb);
create function public.track(p_visitor uuid, p_name text, p_path text default null,
                             p_props jsonb default '{}', p_first jsonb default null,
                             p_session uuid default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_first jsonb := coalesce(p_first, '{}');
begin
  if p_visitor is null or p_name not in (
       'page_view', 'cta_click', 'page_time', 'signup_started', 'reminders_set',
       'room_joined', 'tournament_joined', 'game_started', 'hand_finished', 'game_finished', 'game_left',
       'nav_click', 'play_choice', 'click', 'heartbeat', 'perf', 'js_error')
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
    set last_seen = now(), user_id = coalesce(excluded.user_id, v.user_id);

  if (select count(*) from public.analytics_events e
      where e.visitor_id = p_visitor and e.at > now() - interval '1 hour') >= 900 then
    return;
  end if;

  insert into public.analytics_events (visitor_id, user_id, name, path, props, session_id)
  values (p_visitor, v_uid, p_name, left(p_path, 200), coalesce(p_props, '{}'), p_session);
end $$;
revoke all on function public.track(uuid, text, text, jsonb, jsonb, uuid) from public;
grant execute on function public.track(uuid, text, text, jsonb, jsonb, uuid) to anon, authenticated;
