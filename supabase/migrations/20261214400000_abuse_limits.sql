-- Abuse limits found by the 14 Dec 2026 audit.
--
--  1. Analytics intake. public.track() limited each visitor id to 900 events an hour, but the id
--     is chosen by the browser, so a script could write without end and fill the database.
--     Now there are site-wide limits per minute and per day, on events and on new visitor ids,
--     and a switch (app.analytics_caps.paused) that app.analytics_guard() turns on when the
--     database passes a size limit. Limits live in one row of app.analytics_caps:
--       update app.analytics_caps set events_per_minute = 20000;     -- for a big night
--       update app.analytics_caps set max_db_bytes = 6000000000;     -- after moving to a bigger plan
--  2. Dashboard login. Five wrong passwords from anyone locked everyone out for 15 minutes.
--     Now the five-try lock is per caller address; a much higher site-wide limit (200 in 15
--     minutes) still bounds guessing from many addresses.
-- Safe to apply before or after the site deploy: no page changes with it.

-- ---------------------------------------------------------------------------------------------
-- 1. Analytics intake
-- ---------------------------------------------------------------------------------------------

create table if not exists app.analytics_caps (
  id                      boolean primary key default true check (id),
  events_per_minute       int    not null default 12000,
  events_per_day          int    not null default 2000000,
  new_visitors_per_minute int    not null default 600,
  new_visitors_per_day    int    not null default 50000,
  max_db_bytes            bigint not null default 420000000,   -- 84% of the 500 MB a Free project may hold
  paused                  boolean not null default false,
  paused_at               timestamptz
);
insert into app.analytics_caps default values on conflict (id) do nothing;

create table if not exists app.analytics_counters (
  kind         text        not null check (kind in ('minute', 'day')),
  bucket       timestamptz not null,
  events       int         not null default 0,
  new_visitors int         not null default 0,
  dropped      int         not null default 0,
  primary key (kind, bucket)
);
alter table app.analytics_caps enable row level security;
alter table app.analytics_counters enable row level security;
revoke all on app.analytics_caps, app.analytics_counters from public, anon, authenticated;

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

-- Pauses analytics when the database is nearly full, and starts it again once there is room
-- (5% under the limit, so it does not flap). Also clears old counters. Every 5 minutes by pg_cron.
create or replace function app.analytics_guard() returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_caps app.analytics_caps;
  v_size bigint := pg_database_size(current_database());
  v_pause boolean;
begin
  select * into v_caps from app.analytics_caps;
  v_pause := case when v_caps.paused then v_size > v_caps.max_db_bytes * 0.95 else v_size > v_caps.max_db_bytes end;
  if v_pause is distinct from v_caps.paused then
    update app.analytics_caps set paused = v_pause, paused_at = case when v_pause then now() end;
  end if;
  delete from app.analytics_counters
  where (kind = 'minute' and bucket < now() - interval '2 hours')
     or (kind = 'day' and bucket < now() - interval '60 days');
  return v_pause;
end $$;
revoke all on function app.analytics_guard() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('analytics-guard', '*/5 * * * *', 'select app.analytics_guard()');
  end if;
exception when others then
  raise notice 'pg_cron not set up (%); run select app.analytics_guard() by hand', sqlerrm;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 2. Dashboard login
-- ---------------------------------------------------------------------------------------------

-- Who is calling, from the headers the API gateway sets. cf-connecting-ip is set by the gateway
-- and cannot be forged by the caller; x-forwarded-for is the fallback.
create or replace function app.request_address() returns text
language sql stable set search_path = '' as $$
  select coalesce(
    nullif(left(h ->> 'cf-connecting-ip', 64), ''),
    nullif(left(btrim(split_part(h ->> 'x-forwarded-for', ',', 1)), 64), ''),
    'unknown')
  from (select nullif(current_setting('request.headers', true), '')::json as h) r
$$;

alter table app.dashboard_login_failures add column if not exists addr text;
create index if not exists dashboard_login_failures_at_idx on app.dashboard_login_failures (at);

create or replace function public.dashboard_login(p_password text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_token text;
  v_addr text := coalesce(app.request_address(), 'unknown');
begin
  delete from app.dashboard_login_failures where at < now() - interval '1 day';
  delete from app.dashboard_sessions where expires_at < now();
  -- Five wrong tries from one address lock that address; 200 from everywhere lock the door.
  if (select count(*) from app.dashboard_login_failures
      where at > now() - interval '15 minutes' and coalesce(addr, 'unknown') = v_addr) >= 5
     or (select count(*) from app.dashboard_login_failures where at > now() - interval '15 minutes') >= 200 then
    return jsonb_build_object('error', 'locked');
  end if;
  if not exists (select 1 from app.dashboard_auth
                 where password_hash = extensions.crypt(coalesce(p_password, ''), password_hash)) then
    insert into app.dashboard_login_failures (addr) values (v_addr);
    insert into app.dashboard_logins (ok, agent) values (false, app.request_agent());
    return jsonb_build_object('error', 'wrong');
  end if;
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into app.dashboard_sessions (token_hash, expires_at, agent)
  values (encode(extensions.digest(v_token, 'sha256'), 'hex'), now() + interval '12 hours', app.request_agent());
  insert into app.dashboard_logins (ok, agent) values (true, app.request_agent());
  return jsonb_build_object('token', v_token);
end $$;
revoke all on function public.dashboard_login(text) from public;
grant execute on function public.dashboard_login(text) to anon, authenticated;
