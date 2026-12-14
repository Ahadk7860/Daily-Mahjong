-- Dashboard v2: sessions, players, clicks, health, a safer login, and the read-only data the
-- Ask (chat with the data) section may query.
--
--   analytics_sessions   one row per visit, rebuilt from raw events by app.analytics_rollup()
--                        (every 5 minutes by pg_cron where it exists, and before each dashboard
--                        load). Kept for good; raw events are kept 90 days.
--   ask.*                read-only views for the Ask section. No emails, no money, no auth data.
--                        Only the dashboard_ask role reads them (see the Edge Function
--                        supabase/functions/dashboard-ask).
--   dashboard_*          new RPCs for the dashboard. Every one checks the dashboard token first.
--
-- A player who deletes their account takes their events, visits and sessions with them.

-- ---------------------------------------------------------------------------------------------
-- Sessions
-- ---------------------------------------------------------------------------------------------

-- The channel a visitor first came from, kept with the row so read-only views need no function.
alter table public.analytics_visitors add column if not exists channel text
  generated always as (app.source_bucket(first_source, first_medium, first_referrer)) stored;

create table public.analytics_sessions (
  session_id      uuid primary key,
  visitor_id      uuid references public.analytics_visitors (visitor_id) on delete cascade,
  user_id         uuid references public.profiles (id) on delete cascade,
  started_at      timestamptz not null,
  ended_at        timestamptz not null,
  active_seconds  int not null default 0,
  entry_page      text,
  exit_page       text,
  pages           int not null default 0,
  clicks          int not null default 0,
  last_click      text,
  channel         text,
  link            text,
  device          text,
  region          text,
  games_started   int not null default 0,
  games_finished  int not null default 0,
  signed_up       boolean not null default false,
  bounced         boolean not null default false,
  updated_at      timestamptz not null default now()
);
create index analytics_sessions_started_idx on public.analytics_sessions (started_at);
create index analytics_sessions_user_idx on public.analytics_sessions (user_id, started_at);
create index analytics_sessions_visitor_idx on public.analytics_sessions (visitor_id, started_at);
alter table public.analytics_sessions enable row level security;
revoke all on public.analytics_sessions from anon, authenticated;

create table app.analytics_state (
  id           boolean primary key default true check (id),
  last_run     timestamptz,
  last_cleanup timestamptz
);
insert into app.analytics_state default values;
revoke all on app.analytics_state from public, anon, authenticated;

-- Events from before sessions existed get one: a new visit after 30 minutes without an event.
with o as (
  select id, visitor_id, at,
    case when lag(at) over w is null or at - lag(at) over w > interval '30 minutes' then 1 else 0 end as brk
  from public.analytics_events
  where visitor_id is not null and session_id is null
  window w as (partition by visitor_id order by at, id)
), g as (
  select id, visitor_id, sum(brk) over (partition by visitor_id order by at, id) as grp from o
), k as (
  select visitor_id, grp, gen_random_uuid() as sid from g group by visitor_id, grp
)
update public.analytics_events e set session_id = k.sid
from g join k using (visitor_id, grp)
where e.id = g.id;

-- Folds raw events into analytics_sessions for every visit that had an event since the last run
-- (or since p_since). Active time comes from heartbeats (one per 30 s of real use); a visit too
-- short for one counts the time its pages were on screen, up to a minute.
create function app.analytics_rollup(p_since timestamptz default null) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_since timestamptz;
  v_n int;
begin
  if not pg_try_advisory_xact_lock(hashtext('cm:analytics_rollup')) then return 0; end if;
  select coalesce(p_since, last_run - interval '10 minutes', '-infinity'::timestamptz)
    into v_since from app.analytics_state;
  update app.analytics_state set last_run = now();

  with touched as (
    select distinct session_id from public.analytics_events
    where session_id is not null and at >= v_since
  ), ev as (
    select e.* from public.analytics_events e join touched t using (session_id)
  ), agg as (
    select ev.session_id,
      (array_agg(ev.visitor_id order by ev.at, ev.id))[1] as visitor_id,
      (array_agg(ev.user_id order by ev.at desc, ev.id desc) filter (where ev.user_id is not null))[1] as user_id,
      min(ev.at) as started_at, max(ev.at) as ended_at,
      count(*) filter (where ev.name = 'page_view') as pages,
      count(*) filter (where ev.name = 'click') as clicks,
      count(*) filter (where ev.name = 'heartbeat') as beats,
      coalesce(sum((ev.props ->> 'seconds')::numeric)
        filter (where ev.name = 'page_time' and (ev.props ->> 'seconds') ~ '^[0-9]{1,7}$'), 0) as shown,
      (array_agg(ev.path order by ev.at, ev.id) filter (where ev.name = 'page_view'))[1] as entry_page,
      (array_agg(ev.path order by ev.at desc, ev.id desc) filter (where ev.name = 'page_view'))[1] as exit_page,
      (array_agg(ev.props ->> 'name' order by ev.at desc, ev.id desc) filter (where ev.name = 'click'))[1] as last_click,
      (array_agg(ev.props order by ev.at, ev.id) filter (where ev.name = 'page_view'))[1] as first_props,
      count(*) filter (where ev.name in ('play_choice', 'room_joined', 'tournament_joined')) as games_started,
      count(*) filter (where ev.name = 'game_finished') as solo_finished
    from ev group by ev.session_id
  ), rows as (
    select a.*, v.first_seen, v.channel as first_channel, v.first_source, v.first_campaign,
      v.device, v.region, coalesce(a.user_id, v.user_id) as uid,
      extract(epoch from a.ended_at - a.started_at)::int as wall
    from agg a left join public.analytics_visitors v on v.visitor_id = a.visitor_id
  )
  insert into public.analytics_sessions as s (session_id, visitor_id, user_id, started_at, ended_at,
    active_seconds, entry_page, exit_page, pages, clicks, last_click, channel, link, device, region,
    games_started, games_finished, signed_up, bounced, updated_at)
  select r.session_id, r.visitor_id, r.uid, r.started_at, r.ended_at,
    case when r.beats > 0 then least(r.beats * 30, r.wall + 30)
         else least(greatest(r.shown, r.wall), 60)::int end,
    r.entry_page, r.exit_page, r.pages, r.clicks, left(r.last_click, 60),
    case
      when coalesce(r.first_props ->> 'src', '') <> '' or coalesce(r.first_props ->> 'ref', '') <> '' then
        app.source_bucket(left(lower(nullif(r.first_props ->> 'src', '')), 100),
                          left(lower(nullif(r.first_props ->> 'med', '')), 100),
                          left(nullif(r.first_props ->> 'ref', ''), 300))
      when r.first_seen >= r.started_at - interval '1 minute' then r.first_channel
      else 'direct' end,
    case
      when coalesce(r.first_props ->> 'src', '') <> '' then
        left(concat_ws(' / ', r.first_props ->> 'src', nullif(r.first_props ->> 'cmp', '')), 200)
      when r.first_seen >= r.started_at - interval '1 minute' and r.first_source is not null then
        left(concat_ws(' / ', r.first_source, r.first_campaign), 200)
    end,
    r.device, r.region,
    r.games_started,
    r.solo_finished + coalesce((select count(*) from public.game_seats gs join public.games g on g.id = gs.game_id
                                where r.uid is not null and gs.user_id = r.uid and g.status = 'finished'
                                  and g.ended_at between r.started_at and r.ended_at + interval '5 minutes'), 0),
    r.uid is not null and exists (select 1 from public.analytics_events e
                                  where e.user_id = r.uid and e.name = 'account_created'
                                    and e.at between r.started_at - interval '1 minute' and r.ended_at + interval '30 minutes'),
    r.pages <= 1 and r.clicks = 0 and r.beats = 0 and r.wall < 10 and r.shown < 10,
    now()
  from rows r
  on conflict (session_id) do update set
    visitor_id = excluded.visitor_id, user_id = excluded.user_id, started_at = excluded.started_at,
    ended_at = excluded.ended_at, active_seconds = excluded.active_seconds, entry_page = excluded.entry_page,
    exit_page = excluded.exit_page, pages = excluded.pages, clicks = excluded.clicks,
    last_click = excluded.last_click, channel = excluded.channel, link = excluded.link,
    device = excluded.device, region = excluded.region, games_started = excluded.games_started,
    games_finished = excluded.games_finished, signed_up = excluded.signed_up, bounced = excluded.bounced,
    updated_at = now();
  get diagnostics v_n = row_count;

  -- A visit made before the visitor signed in belongs to the player too.
  update public.analytics_sessions s set user_id = v.user_id
  from public.analytics_visitors v
  where v.visitor_id = s.visitor_id and s.user_id is null and v.user_id is not null;
  return v_n;
end $$;

-- Raw events older than 90 days, and guests (browsers with no account) not seen for 13 months,
-- are removed. Sessions stay. Runs nightly (pg_cron) or with the dashboard's refresh.
create or replace function app.analytics_cleanup() returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.analytics_events where at < now() - interval '90 days';
  delete from public.analytics_visitors where user_id is null and last_seen < now() - interval '13 months';
  delete from app.dashboard_logins where at < now() - interval '1 year';
  update app.analytics_state set last_cleanup = now();
end $$;

-- Deleting an account deletes what analytics holds about it.
create function app.profile_analytics_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.analytics_events where user_id = old.id;
  delete from public.analytics_visitors where user_id = old.id;
  return old;
end $$;
create trigger profiles_analytics_delete before delete on public.profiles
  for each row execute function app.profile_analytics_delete();

-- ---------------------------------------------------------------------------------------------
-- Dashboard login: a log of sign-ins, active sessions, log out everywhere, change password
-- ---------------------------------------------------------------------------------------------

alter table app.dashboard_sessions add column if not exists created_at timestamptz not null default now();
alter table app.dashboard_sessions add column if not exists agent text;
create table app.dashboard_logins (
  at    timestamptz not null default now(),
  ok    boolean not null,
  agent text
);
revoke all on app.dashboard_logins from public, anon, authenticated;

-- The browser that made this API call, from the request headers PostgREST passes on.
create function app.request_agent() returns text
language sql stable set search_path = '' as $$
  select left(nullif(current_setting('request.headers', true), '')::json ->> 'user-agent', 300)
$$;

create or replace function public.dashboard_login(p_password text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_token text;
begin
  delete from app.dashboard_login_failures where at < now() - interval '1 day';
  delete from app.dashboard_sessions where expires_at < now();
  if (select count(*) from app.dashboard_login_failures where at > now() - interval '15 minutes') >= 5 then
    return jsonb_build_object('error', 'locked');
  end if;
  if not exists (select 1 from app.dashboard_auth
                 where password_hash = extensions.crypt(coalesce(p_password, ''), password_hash)) then
    insert into app.dashboard_login_failures default values;
    insert into app.dashboard_logins (ok, agent) values (false, app.request_agent());
    return jsonb_build_object('error', 'wrong');
  end if;
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into app.dashboard_sessions (token_hash, expires_at, agent)
  values (encode(extensions.digest(v_token, 'sha256'), 'hex'), now() + interval '12 hours', app.request_agent());
  insert into app.dashboard_logins (ok, agent) values (true, app.request_agent());
  return jsonb_build_object('token', v_token);
end $$;

create function public.dashboard_security(p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_me text := encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex');
begin
  perform app.dashboard_check(p_token);
  return jsonb_build_object(
    'sessions', (select coalesce(jsonb_agg(jsonb_build_object('created_at', s.created_at, 'expires_at', s.expires_at,
                   'agent', s.agent, 'current', s.token_hash = v_me) order by s.created_at desc), '[]')
                 from app.dashboard_sessions s where s.expires_at > now()),
    'logins', (select coalesce(jsonb_agg(jsonb_build_object('at', l.at, 'ok', l.ok, 'agent', l.agent) order by l.at desc), '[]')
               from (select * from app.dashboard_logins order by at desc limit 30) l));
end $$;

create function public.dashboard_logout_all(p_token text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.dashboard_check(p_token);
  delete from app.dashboard_sessions;
end $$;

-- Changes the shared password. Every open dashboard is logged out; this one gets a new token.
create function public.dashboard_set_password(p_token text, p_current text, p_new text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_token text;
begin
  perform app.dashboard_check(p_token);
  if not exists (select 1 from app.dashboard_auth
                 where password_hash = extensions.crypt(coalesce(p_current, ''), password_hash)) then
    insert into app.dashboard_login_failures default values;
    return jsonb_build_object('error', 'wrong');
  end if;
  if char_length(coalesce(p_new, '')) < 10 or char_length(p_new) > 200 then
    return jsonb_build_object('error', 'short');
  end if;
  update app.dashboard_auth set password_hash = extensions.crypt(p_new, extensions.gen_salt('bf', 12));
  delete from app.dashboard_sessions;
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into app.dashboard_sessions (token_hash, expires_at, agent)
  values (encode(extensions.digest(v_token, 'sha256'), 'hex'), now() + interval '12 hours', app.request_agent());
  return jsonb_build_object('token', v_token);
end $$;

-- ---------------------------------------------------------------------------------------------
-- Read-only data for Ask, also used by the dashboard's own queries
-- ---------------------------------------------------------------------------------------------

create schema ask;
comment on schema ask is 'Read-only analytics views for the dashboard Ask section. No emails, money or auth data.';

create view ask.accounts as
  select p.id as user_id,
    case when p.display_name ~ '^Guest[0-9A-Z]{6}$' then null else p.display_name end as username,
    p.is_guest, p.created_at, pp.country,
    exists (select 1 from public.user_roles r where r.user_id = p.id) as staff
  from public.profiles p left join public.profiles_private pp on pp.user_id = p.id;
comment on view ask.accounts is 'Every player profile. is_guest = played without signing up. staff accounts are the team; leave them out of numbers.';

create view ask.visitors as
  select v.visitor_id, v.user_id, v.first_seen, v.last_seen, v.channel, v.first_source, v.first_medium,
    v.first_campaign, v.first_content, v.fbclid,
    regexp_replace(coalesce(v.first_referrer, ''), '^https?://(www\.)?([^/?#]+).*$', '\2') as first_referrer_site,
    v.first_path, v.device, v.region
  from public.analytics_visitors v
  where not exists (select 1 from public.user_roles r where r.user_id = v.user_id);
comment on view ask.visitors is 'One row per browser. channel = where it first came from. region = device time zone (e.g. Asia/Hong_Kong).';

create view ask.sessions as
  select s.session_id, coalesce(s.user_id::text, 'v:' || s.visitor_id::text) as person, s.user_id, s.visitor_id,
    s.started_at, s.ended_at, extract(epoch from s.ended_at - s.started_at)::int as wall_seconds,
    s.active_seconds, s.entry_page, s.exit_page, s.pages, s.clicks, s.last_click, s.channel, s.link,
    s.device, s.region, s.games_started, s.games_finished, s.signed_up, s.bounced
  from public.analytics_sessions s
  where not exists (select 1 from public.user_roles r where r.user_id = s.user_id);
comment on view ask.sessions is 'One row per visit (30 minutes idle ends a visit). active_seconds = time actually in use. person = user_id, or v:<visitor_id> for people without an account.';

create view ask.events as
  select e.id, e.at, e.session_id, e.user_id, e.visitor_id, e.name, e.path, e.props
  from public.analytics_events e
  where not exists (select 1 from public.user_roles r where r.user_id = e.user_id);
comment on view ask.events is 'Raw events, last 90 days. name: page_view, click (props.name, props.place), page_time (props.seconds), heartbeat, play_choice (props.mode), nav_click, game_started, game_finished (props.seconds), perf (props.ms), js_error (props.message), account_created, username_set, signup_started, cta_click.';

create view ask.players as
  with ses as (
    select coalesce(s.user_id::text, 'v:' || s.visitor_id::text) as person, s.*
    from public.analytics_sessions s
  ), agg as (
    select person, (array_agg(user_id) filter (where user_id is not null))[1] as user_id,
      (array_agg(visitor_id order by started_at))[1] as visitor_id,
      min(started_at) as first_seen, max(ended_at) as last_seen, count(*) as sessions,
      round(sum(active_seconds) / 60.0, 1) as active_minutes,
      round((percentile_cont(0.5) within group (order by active_seconds))::numeric / 60, 1) as median_session_minutes,
      sum(pages) as pages, sum(clicks) as clicks, sum(games_finished) as games_finished,
      (array_agg(device order by started_at desc) filter (where device is not null))[1] as device,
      (array_agg(region order by started_at desc) filter (where region is not null))[1] as region
    from ses group by person
  ), people as (
    select person, user_id, visitor_id from agg
    union all
    select p.id::text, p.id, null from public.profiles p
    where not p.is_guest and not exists (select 1 from agg where agg.person = p.id::text)
  )
  select pe.person, pe.user_id, coalesce(a.visitor_id, pe.visitor_id) as visitor_id,
    case when p.id is null then 'visitor' when p.is_guest then 'guest' else 'account' end as kind,
    case when p.display_name ~ '^Guest[0-9A-Z]{6}$' then null else p.display_name end as username,
    coalesce(a.first_seen, p.created_at) as first_seen, coalesce(a.last_seen, p.created_at) as last_seen,
    coalesce(a.sessions, 0) as sessions, coalesce(a.active_minutes, 0) as active_minutes,
    a.median_session_minutes, coalesce(a.pages, 0) as pages, coalesce(a.clicks, 0) as clicks,
    coalesce(a.games_finished, 0)
      + coalesce((select count(*) from public.game_seats gs join public.games g on g.id = gs.game_id
                  where gs.user_id = pe.user_id and g.status = 'finished'
                    and not exists (select 1 from public.analytics_sessions s2
                                    where s2.user_id = pe.user_id and g.ended_at between s2.started_at and s2.ended_at + interval '5 minutes')), 0)
      as games_finished,
    coalesce(a.device, fv.device) as device, coalesce(a.region, fv.region) as region, pp.country,
    fv.channel as first_channel, fv.first_source, fv.first_campaign,
    (select r.rating from app.ratings r where r.user_id = pe.user_id and r.variant = 'hk') as rating,
    (select r.matches from app.ratings r where r.user_id = pe.user_id and r.variant = 'hk') as rated_matches
  from people pe
  left join agg a on a.person = pe.person
  left join public.profiles p on p.id = pe.user_id
  left join public.profiles_private pp on pp.user_id = pe.user_id
  left join lateral (select v.* from public.analytics_visitors v
                     where (pe.user_id is not null and v.user_id = pe.user_id) or v.visitor_id = coalesce(a.visitor_id, pe.visitor_id)
                     order by v.first_seen limit 1) fv on true
  where not exists (select 1 from public.user_roles r where r.user_id = pe.user_id);
comment on view ask.players is 'One row per person: accounts, guests (played without signing up) and visitors (never played or signed in). Staff left out. active_minutes = total time in use across all visits. rating = Hong Kong Glicko rating from Nightly 7 matches (null if unrated).';

create view ask.games as
  select g.id as game_id, g.kind::text as kind, g.status::text as status, g.created_at, g.ended_at,
    round(extract(epoch from g.ended_at - g.created_at)::numeric / 60, 1) as minutes,
    (select count(*) from public.game_seats gs where gs.game_id = g.id and gs.user_id is not null) as humans,
    (select count(*) from public.game_seats gs where gs.game_id = g.id and gs.bot_level is not null) as bots
  from public.games g;
comment on view ask.games is 'Online games (rooms and tournament tables). Solo games against bots are in ask.events as game_finished.';

create view ask.game_seats as
  select gs.game_id, gs.seat, gs.user_id, gs.bot_level, gs.final_points, gs.joined_at
  from public.game_seats gs;

create view ask.ads_daily as
  select day, ad_id, ad_name, adset_id, adset_name, campaign_id, campaign_name,
    spend_cents, impressions, clicks from public.ads_daily;
comment on view ask.ads_daily is 'Meta ad spend per ad per day (Hong Kong dates). Empty until the Meta sync is connected.';

revoke all on all tables in schema ask from public, anon, authenticated;

-- The role the Ask Edge Function logs in as. Its password is made here, never seen by a person,
-- and kept in app.ask_secret, which only the database owner (and so the Edge Function) can read.
create table app.ask_secret (
  id       boolean primary key default true check (id),
  password text not null
);
revoke all on app.ask_secret from public, anon, authenticated;

do $$
declare
  v_pw text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  if not exists (select 1 from pg_roles where rolname = 'dashboard_ask') then
    execute format('create role dashboard_ask login noinherit connection limit 4 password %L', v_pw);
  else
    execute format('alter role dashboard_ask login noinherit connection limit 4 password %L', v_pw);
  end if;
  insert into app.ask_secret (password) values (v_pw)
  on conflict (id) do update set password = excluded.password;
end $$;
alter role dashboard_ask set statement_timeout = '5s';
alter role dashboard_ask set default_transaction_read_only = on;
alter role dashboard_ask set idle_in_transaction_session_timeout = '15s';
alter role dashboard_ask set search_path = ask;
grant usage on schema ask to dashboard_ask;
grant select on all tables in schema ask to dashboard_ask;

-- What each question cost, for the monthly cap and the dashboard's spend line.
create table app.dashboard_ask_log (
  id            bigint generated always as identity primary key,
  at            timestamptz not null default now(),
  token_hash    text,
  question      text,
  input_tokens  int,
  output_tokens int,
  cost_usd      numeric(10, 4) not null default 0,
  error         text
);
revoke all on app.dashboard_ask_log from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- Dashboard queries
-- ---------------------------------------------------------------------------------------------

-- Brings sessions up to date. The page calls it before loading a section.
create function public.dashboard_refresh(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform app.dashboard_check(p_token);
  if (select coalesce(last_run, '-infinity') < now() - interval '1 minute' from app.analytics_state) then
    perform app.analytics_rollup();
  end if;
  if (select coalesce(last_cleanup, '-infinity') < now() - interval '1 day' from app.analytics_state) then
    perform app.analytics_cleanup();
  end if;
  return (select jsonb_build_object('last_run', last_run) from app.analytics_state);
end $$;

-- Everyone: accounts, guests and visitors, newest activity first.
create function public.dashboard_people(p_token text, p_search text default null, p_channel text default 'all',
                                        p_kind text default 'all', p_device text default 'all',
                                        p_active_days int default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_search text := nullif(btrim(coalesce(p_search, '')), '');
begin
  perform app.dashboard_check(p_token);
  return (
    with pl as (
      select p.*, u.email from ask.players p left join auth.users u on u.id = p.user_id
    ), picked as (
      select * from pl
      where (p_channel = 'all' or first_channel = p_channel)
        and (p_kind = 'all' or kind = p_kind)
        and (p_device = 'all' or device = p_device)
        and (p_active_days is null or last_seen > now() - make_interval(days => p_active_days))
        and (v_search is null or username ilike '%' || v_search || '%' or email ilike '%' || v_search || '%'
             or person = v_search)
      order by last_seen desc nulls last
      limit 1000
    )
    select jsonb_build_object(
      'counts', (select jsonb_build_object('accounts', count(*) filter (where kind = 'account'),
                   'guests', count(*) filter (where kind = 'guest'), 'visitors', count(*) filter (where kind = 'visitor'))
                 from pl),
      'rows', (select coalesce(jsonb_agg(jsonb_build_object(
                 'person', person, 'kind', kind, 'username', username, 'email', email,
                 'first_seen', first_seen, 'last_seen', last_seen, 'sessions', sessions,
                 'active_minutes', active_minutes, 'median_session_minutes', median_session_minutes,
                 'pages', pages, 'clicks', clicks, 'games', games_finished, 'device', device,
                 'region', region, 'country', country, 'channel', first_channel,
                 'link', nullif(concat_ws(' / ', first_source, first_campaign), ''), 'rating', rating)
               order by last_seen desc nulls last), '[]') from picked)
    )
  );
end $$;

-- One person's page: who they are, every visit, and their games.
create function public.dashboard_person(p_token text, p_person text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_user uuid;
  v_visitor uuid;
begin
  perform app.dashboard_check(p_token);
  if p_person ~ '^v:[0-9a-f-]{36}$' then v_visitor := substr(p_person, 3)::uuid;
  elsif p_person ~ '^[0-9a-f-]{36}$' then v_user := p_person::uuid;
  else raise exception 'bad person' using errcode = '22023'; end if;
  return jsonb_build_object(
    'player', (select to_jsonb(p) || jsonb_build_object('email', u.email,
                 'signed_up', (select min(e.at) from public.analytics_events e
                               where e.user_id = p.user_id and e.name = 'account_created'))
               from ask.players p left join auth.users u on u.id = p.user_id
               where p.person = p_person),
    'sessions', (select coalesce(jsonb_agg(to_jsonb(s) order by s.started_at desc), '[]') from (
                   select * from ask.sessions s
                   where (v_user is not null and s.user_id = v_user) or (v_visitor is not null and s.visitor_id = v_visitor)
                   order by started_at desc limit 200) s),
    'games', (select coalesce(jsonb_agg(x order by x ->> 'at' desc), '[]') from (
                select jsonb_build_object('at', g.ended_at, 'kind', g.kind, 'minutes', g.minutes,
                         'points', gs.final_points, 'humans', g.humans) as x
                from public.game_seats gs join ask.games g on g.game_id = gs.game_id
                where v_user is not null and gs.user_id = v_user and g.status = 'finished'
                union all
                select jsonb_build_object('at', e.at, 'kind', 'solo',
                         'minutes', round(((e.props ->> 'seconds')::numeric) / 60, 1), 'points', null, 'humans', 1)
                from public.analytics_events e
                where e.name = 'game_finished' and (e.props ->> 'seconds') ~ '^[0-9]{1,7}$'
                  and ((v_user is not null and e.user_id = v_user) or (v_visitor is not null and e.visitor_id = v_visitor))
                order by 1 limit 200) g));
end $$;

-- Every visit in the range, with medians by channel and device, where visits end, and per day.
create function public.dashboard_sessions(p_token text, p_from timestamptz, p_to timestamptz,
                                          p_source text default 'all', p_device text default 'all') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_out jsonb;
begin
  perform app.dashboard_check(p_token);
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > interval '400 days' then
    raise exception 'bad date range' using errcode = '22023';
  end if;
  with s as (
    select * from ask.sessions
    where started_at >= p_from and started_at < p_to
      and (p_source = 'all' or channel = p_source) and (p_device = 'all' or device = p_device)
  ), med as (
    select percentile_cont(0.5) within group (order by active_seconds) as m from s where not bounced
  )
  select jsonb_build_object(
    'summary', (select jsonb_build_object('sessions', count(*), 'people', count(distinct person),
                  'median_active', (select round(m) from med),
                  'avg_active', round(avg(active_seconds) filter (where not bounced)),
                  'bounce_rate', round(100.0 * count(*) filter (where bounced) / nullif(count(*), 0), 1),
                  'pages_per', round(avg(pages)::numeric, 1), 'clicks_per', round(avg(clicks)::numeric, 1),
                  'with_game', count(*) filter (where games_started > 0 or games_finished > 0),
                  'per_person', round(count(*)::numeric / nullif(count(distinct person), 0), 1)) from s),
    'by_channel', (select coalesce(jsonb_agg(x order by (x ->> 'sessions')::int desc), '[]') from (
                     select jsonb_build_object('channel', coalesce(channel, 'unknown'), 'sessions', count(*),
                       'median_active', round(percentile_cont(0.5) within group (order by active_seconds) filter (where not bounced)),
                       'bounce_rate', round(100.0 * count(*) filter (where bounced) / count(*), 1)) x
                     from s group by channel) y),
    'by_device', (select coalesce(jsonb_agg(x order by (x ->> 'sessions')::int desc), '[]') from (
                     select jsonb_build_object('device', coalesce(device, 'unknown'), 'sessions', count(*),
                       'median_active', round(percentile_cont(0.5) within group (order by active_seconds) filter (where not bounced)),
                       'bounce_rate', round(100.0 * count(*) filter (where bounced) / count(*), 1)) x
                     from s group by device) y),
    'exits', (select coalesce(jsonb_agg(jsonb_build_object('path', exit_page, 'sessions', n, 'last_click', lc) order by n desc), '[]') from (
                select exit_page, count(*) n, mode() within group (order by last_click) lc
                from s where exit_page is not null group by exit_page order by 2 desc limit 12) x),
    'daily', (select coalesce(jsonb_agg(jsonb_build_object('day', d, 'sessions', n, 'median_active', m) order by d), '[]') from (
                select (started_at at time zone 'Asia/Hong_Kong')::date d, count(*) n,
                  round(percentile_cont(0.5) within group (order by active_seconds) filter (where not bounced)) m
                from s group by 1) x),
    'rows', (select coalesce(jsonb_agg(jsonb_build_object(
               'session_id', s.session_id, 'person', s.person, 'username', a.username, 'kind',
               case when a.user_id is null then 'visitor' when a.is_guest then 'guest' else 'account' end,
               'started_at', s.started_at, 'active_seconds', s.active_seconds, 'wall_seconds', s.wall_seconds,
               'pages', s.pages, 'clicks', s.clicks, 'games', s.games_finished, 'games_started', s.games_started,
               'entry_page', s.entry_page, 'exit_page', s.exit_page, 'last_click', s.last_click,
               'channel', s.channel, 'device', s.device, 'region', s.region, 'bounced', s.bounced,
               'signed_up', s.signed_up) order by s.started_at desc), '[]')
             from (select * from s order by started_at desc limit 300) s
             left join ask.accounts a on a.user_id = s.user_id)
  ) into v_out;
  return v_out;
end $$;

-- One visit, step by step.
create function public.dashboard_session(p_token text, p_session uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.dashboard_check(p_token);
  return jsonb_build_object(
    'session', (select to_jsonb(s) || jsonb_build_object('username', a.username, 'email', u.email)
                from ask.sessions s left join ask.accounts a on a.user_id = s.user_id
                left join auth.users u on u.id = s.user_id
                where s.session_id = p_session),
    'events', (select coalesce(jsonb_agg(jsonb_build_object('at', e.at, 'name', e.name, 'path', e.path, 'props', e.props)
                 order by e.at, e.id), '[]')
               from (select * from public.analytics_events where session_id = p_session
                     order by at, id limit 2000) e));
end $$;

-- Every button and link, ranked, with how often a click led to another page in the same visit.
create function public.dashboard_clicks(p_token text, p_from timestamptz, p_to timestamptz,
                                        p_source text default 'all', p_path text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_out jsonb;
begin
  perform app.dashboard_check(p_token);
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > interval '400 days' then
    raise exception 'bad date range' using errcode = '22023';
  end if;
  with c as (
    select e.id, e.at, e.session_id, coalesce(e.user_id::text, 'v:' || e.visitor_id::text) as person, e.path,
      left(coalesce(nullif(e.props ->> 'name', ''), '(unnamed)'), 60) as name,
      left(coalesce(e.props ->> 'place', 'page'), 30) as place
    from public.analytics_events e
    left join public.analytics_visitors v on v.visitor_id = e.visitor_id
    left join public.analytics_sessions s on s.session_id = e.session_id
    where e.name = 'click' and e.at >= p_from and e.at < p_to and not app.is_staff(e.user_id)
      and (p_source = 'all' or coalesce(s.channel, v.channel) = p_source)
  )
  select jsonb_build_object(
    'total', (select count(*) from c),
    'people', (select count(distinct person) from c),
    'pages', (select coalesce(jsonb_agg(jsonb_build_object('path', path, 'clicks', n) order by n desc), '[]') from (
                select path, count(*) n from c group by path order by 2 desc limit 40) x),
    'rows', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'path', path, 'place', place,
               'clicks', n, 'people', p, 'went_on', w) order by n desc), '[]') from (
               select name, path, place, count(*) n, count(distinct person) p,
                 round(100.0 * count(*) filter (where exists (
                   select 1 from public.analytics_events nx where nx.session_id = c.session_id and nx.name = 'page_view'
                     and nx.at > c.at and nx.at < c.at + interval '30 minutes')) / count(*)) w
               from c where p_path is null or path = p_path
               group by name, path, place order by 4 desc limit 300) x)
  ) into v_out;
  return v_out;
end $$;

-- Page speed, JavaScript errors, storage and Ask spend: what keeps the numbers honest.
create function public.dashboard_health(p_token text, p_from timestamptz, p_to timestamptz) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.dashboard_check(p_token);
  return jsonb_build_object(
    'perf', (select coalesce(jsonb_agg(jsonb_build_object('path', path, 'views', n, 'median_ms', m, 'p75_ms', p75) order by n desc), '[]') from (
               select path, count(*) n,
                 round(percentile_cont(0.5) within group (order by (props ->> 'ms')::numeric)) m,
                 round(percentile_cont(0.75) within group (order by (props ->> 'ms')::numeric)) p75
               from public.analytics_events
               where name = 'perf' and at >= p_from and at < p_to and (props ->> 'ms') ~ '^[0-9]{1,6}$'
               group by path order by 2 desc limit 30) x),
    'errors', (select coalesce(jsonb_agg(jsonb_build_object('message', msg, 'path', path, 'count', n, 'people', p, 'last_at', l)
                 order by n desc), '[]') from (
               select left(props ->> 'message', 200) msg, path, count(*) n,
                 count(distinct visitor_id) p, max(at) l
               from public.analytics_events
               where name = 'js_error' and at >= p_from and at < p_to
               group by 1, 2 order by 3 desc limit 40) x),
    'errors_before', (select count(*) from public.analytics_events
                      where name = 'js_error' and at >= p_from - (p_to - p_from) and at < p_from),
    'errors_now', (select count(*) from public.analytics_events where name = 'js_error' and at >= p_from and at < p_to),
    'storage', jsonb_build_object('db_bytes', pg_database_size(current_database()),
                 'events_bytes', pg_total_relation_size('public.analytics_events'),
                 'sessions_bytes', pg_total_relation_size('public.analytics_sessions'),
                 'limit_bytes', 500 * 1024 * 1024),
    'rollup', (select to_jsonb(s) - 'id' from app.analytics_state s),
    'ask', (select jsonb_build_object('month_usd', coalesce(sum(cost_usd), 0), 'questions', count(*))
            from app.dashboard_ask_log where at >= date_trunc('month', now())));
end $$;

revoke all on function public.dashboard_refresh(text), public.dashboard_people(text, text, text, text, text, int),
  public.dashboard_person(text, text), public.dashboard_sessions(text, timestamptz, timestamptz, text, text),
  public.dashboard_session(text, uuid), public.dashboard_clicks(text, timestamptz, timestamptz, text, text),
  public.dashboard_health(text, timestamptz, timestamptz), public.dashboard_security(text),
  public.dashboard_logout_all(text), public.dashboard_set_password(text, text, text) from public;
grant execute on function public.dashboard_refresh(text), public.dashboard_people(text, text, text, text, text, int),
  public.dashboard_person(text, text), public.dashboard_sessions(text, timestamptz, timestamptz, text, text),
  public.dashboard_session(text, uuid), public.dashboard_clicks(text, timestamptz, timestamptz, text, text),
  public.dashboard_health(text, timestamptz, timestamptz), public.dashboard_security(text),
  public.dashboard_logout_all(text), public.dashboard_set_password(text, text, text) to anon, authenticated;
revoke all on function app.analytics_rollup(timestamptz), app.analytics_cleanup(), app.profile_analytics_delete(),
  app.request_agent() from public, anon, authenticated;

-- Build sessions for everything already recorded.
select app.analytics_rollup('-infinity');

-- Where pg_cron exists (Supabase), keep sessions current and clean up nightly without the dashboard.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('analytics-rollup', '*/5 * * * *', 'select app.analytics_rollup()');
    perform cron.schedule('analytics-cleanup', '40 19 * * *', 'select app.analytics_cleanup()');
  end if;
end $$;
