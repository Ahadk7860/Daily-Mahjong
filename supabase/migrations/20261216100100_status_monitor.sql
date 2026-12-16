-- Status page, uptime alerts and crash reports.
--
-- Every minute pg_cron calls the Edge Function `status-check`. The function checks each part from
-- outside (the website on Vercel, the game server's /healthz on Railway, Supabase sign-in) and hands
-- the results to status_record(). status_record() also checks the tournaments itself, keeps the
-- state of each part, opens and closes incidents, folds new website errors into crash reports, and
-- returns what needs an email. The function sends one email for the lot through Resend and then
-- calls status_mark_sent(); anything not marked is offered again on the next run, so an email that
-- failed is retried rather than lost.
--
-- A part goes "down" only after 2 failed checks in a row (about 2 minutes), so one slow answer never
-- wakes anyone. A recovery email follows when it answers again, with how long it was out.
--
-- Crash reports are grouped by a fingerprint (where + message). The first of each is emailed at once;
-- after that a fingerprint is emailed again at most once a day, and only if it happened again.
--
-- The public page /status/ reads status_summary() only: names, states, daily uptime and incident
-- times. No error text, address or player data leaves through it.

create extension if not exists pg_net;

create table if not exists app.status_components (
  id           text primary key,
  name         text not null,
  description  text not null,
  sort         int not null,
  state        text not null default 'up' check (state in ('up', 'down')),
  fails        int not null default 0,        -- failed checks in a row
  since        timestamptz not null default now(),
  last_checked timestamptz,
  last_ms      int,
  last_detail  text                           -- private: shown in alert emails, never on the page
);
insert into app.status_components (id, name, description, sort) values
  ('website',     'Website',                 'cloudmahjong.com pages load',                              1),
  ('game_server', 'Game tables',             'Live tables, quick match and tournament play',              2),
  ('accounts',    'Sign-in and accounts',    'Signing in, profiles, ratings and saving finished hands',   3),
  ('tournaments', 'Tournaments',             'Tonight''s events are scheduled and start on time',         4)
on conflict (id) do update set name = excluded.name, description = excluded.description, sort = excluded.sort;

-- Raw checks, kept 3 days for looking into a problem.
create table if not exists app.status_checks (
  id        bigserial primary key,
  at        timestamptz not null default now(),
  component text not null references app.status_components(id),
  ok        boolean not null,
  ms        int,
  detail    text
);
create index if not exists status_checks_at on app.status_checks (at);

-- One row per part per day (UTC), for the 90-day bars.
create table if not exists app.status_daily (
  day       date not null,
  component text not null references app.status_components(id),
  checks    int not null default 0,
  fails     int not null default 0,
  primary key (day, component)
);

create table if not exists app.status_incidents (
  id              bigserial primary key,
  component       text not null references app.status_components(id),
  started_at      timestamptz not null,
  ended_at        timestamptz,
  detail          text,                  -- private
  down_emailed_at timestamptz,
  up_emailed_at   timestamptz
);
create index if not exists status_incidents_open on app.status_incidents (component) where ended_at is null;

create table if not exists app.crash_reports (
  fingerprint   text primary key,
  source        text not null check (source in ('game_server', 'website')),
  message       text not null,
  detail        text,
  where_seen    text,
  first_at      timestamptz not null default now(),
  last_at       timestamptz not null default now(),
  count         int not null default 1,
  emailed_at    timestamptz,
  emailed_count int not null default 0
);

create table if not exists app.status_state (
  id               boolean primary key default true check (id),
  js_error_seen_id bigint not null default 0   -- analytics_events.id already folded into crash_reports
);
insert into app.status_state (js_error_seen_id)
  select coalesce(max(id), 0) from public.analytics_events
on conflict (id) do nothing;

alter table app.status_components enable row level security;
alter table app.status_checks     enable row level security;
alter table app.status_daily      enable row level security;
alter table app.status_incidents  enable row level security;
alter table app.crash_reports     enable row level security;
alter table app.status_state      enable row level security;

-- Shared key between the cron job and the function, generated here and never shown.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'status_check_key') then
    perform vault.create_secret(encode(gen_random_bytes(24), 'hex'), 'status_check_key',
                                'pg_cron -> status-check Edge Function');
  end if;
end $$;

create or replace function app.status_key_ok(p_key text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(p_key, '') <> '' and exists (
    select 1 from vault.decrypted_secrets where name = 'status_check_key' and decrypted_secret = p_key);
$$;
revoke all on function app.status_key_ok(text) from public, anon, authenticated;

-- Add one sighting of a crash. Used by the game server (through status_report_crash) and by
-- status_record for website errors.
create or replace function app.crash_add(p_source text, p_message text, p_detail text, p_where text, p_at timestamptz)
returns void language sql security definer set search_path = '' as $$
  insert into app.crash_reports as c (fingerprint, source, message, detail, where_seen, first_at, last_at)
  values (md5(p_source || '|' || coalesce(p_where, '') || '|' || left(p_message, 200)), p_source,
          left(p_message, 500), left(p_detail, 4000), left(p_where, 200), p_at, p_at)
  on conflict (fingerprint) do update
    set count = c.count + 1, last_at = greatest(c.last_at, excluded.last_at),
        detail = coalesce(excluded.detail, c.detail);
$$;
revoke all on function app.crash_add(text, text, text, text, timestamptz) from public, anon, authenticated;

-- The game server reports its own crashes here with the service key.
create or replace function public.status_report_crash(p_message text, p_detail text default null, p_where text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.crash_add('game_server', coalesce(nullif(p_message, ''), 'unknown error'), p_detail, p_where, now());
end $$;
revoke all on function public.status_report_crash(text, text, text) from public, anon, authenticated;
grant execute on function public.status_report_crash(text, text, text) to service_role;

-- Tournaments are checked inside the database: the next nightly event exists, and no event is
-- still waiting for players 15 minutes after its start time (the game server did not start it).
create or replace function app.status_tournaments_check() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_next int;
  v_stuck text;
begin
  select count(*) into v_next from public.tournaments
   where kind = 'nightly' and start_at > now() - interval '3 hours' and start_at < now() + interval '26 hours';
  select string_agg(name || ' #' || number, ', ') into v_stuck from public.tournaments
   where status = 'registration' and start_at < now() - interval '15 minutes' and start_at > now() - interval '7 days';
  if v_stuck is not null then
    return jsonb_build_object('ok', false, 'detail', 'Did not start on time: ' || v_stuck);
  end if;
  if v_next = 0 then
    return jsonb_build_object('ok', false, 'detail', 'No Nightly 7 scheduled in the next 26 hours (cron nightly-7)');
  end if;
  return jsonb_build_object('ok', true, 'detail', null);
end $$;
revoke all on function app.status_tournaments_check() from public, anon, authenticated;

-- What still needs an email: incidents not yet announced and crash reports due.
create or replace function app.status_pending() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'down', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'component', c.name, 'started_at', i.started_at,
                        'detail', i.detail) order by i.started_at)
                      from app.status_incidents i join app.status_components c on c.id = i.component
                      where i.down_emailed_at is null and i.started_at > now() - interval '1 day'), '[]'::jsonb),
    'up', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'component', c.name, 'started_at', i.started_at,
                      'ended_at', i.ended_at) order by i.ended_at)
                    from app.status_incidents i join app.status_components c on c.id = i.component
                    where i.ended_at is not null and i.up_emailed_at is null and i.ended_at > now() - interval '1 day'), '[]'::jsonb),
    'crashes', coalesce((select jsonb_agg(jsonb_build_object('fingerprint', r.fingerprint, 'source', r.source,
                           'message', r.message, 'detail', r.detail, 'where', r.where_seen, 'count', r.count,
                           'new_count', r.count - r.emailed_count, 'first_at', r.first_at, 'last_at', r.last_at,
                           'first_time', r.emailed_at is null) order by r.last_at desc)
                         from (select * from app.crash_reports r
                               where r.emailed_at is null
                                  or (r.count > r.emailed_count and r.emailed_at < now() - interval '1 day')
                               order by r.last_at desc limit 20) r), '[]'::jsonb));
$$;
revoke all on function app.status_pending() from public, anon, authenticated;

-- p_results: [{"id": "website", "ok": true, "ms": 120, "detail": null}, ...]
create or replace function public.status_record(p_key text, p_results jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r jsonb;
  v_ok boolean;
  c app.status_components%rowtype;
  v_seen bigint;
  v_max bigint;
begin
  if not app.status_key_ok(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;

  p_results := coalesce(p_results, '[]'::jsonb) || jsonb_build_array(
    app.status_tournaments_check() || jsonb_build_object('id', 'tournaments', 'ms', 0));

  for r in select * from jsonb_array_elements(p_results) loop
    select * into c from app.status_components where id = r->>'id' for update;
    continue when not found;
    v_ok := coalesce((r->>'ok')::boolean, false);
    insert into app.status_checks (component, ok, ms, detail) values (c.id, v_ok, (r->>'ms')::int, left(r->>'detail', 500));
    insert into app.status_daily as d (day, component, checks, fails)
      values ((now() at time zone 'utc')::date, c.id, 1, case when v_ok then 0 else 1 end)
      on conflict (day, component) do update set checks = d.checks + 1, fails = d.fails + excluded.fails;

    if v_ok then
      if c.state = 'down' then
        update app.status_incidents set ended_at = now() where component = c.id and ended_at is null;
        update app.status_components set state = 'up', since = now() where id = c.id;
      end if;
      update app.status_components set fails = 0, last_checked = now(), last_ms = (r->>'ms')::int, last_detail = null
       where id = c.id;
    else
      update app.status_components set fails = fails + 1, last_checked = now(), last_ms = (r->>'ms')::int,
             last_detail = left(r->>'detail', 500) where id = c.id;
      if c.state = 'up' and c.fails + 1 >= 2 then
        update app.status_components set state = 'down', since = now() where id = c.id;
        insert into app.status_incidents (component, started_at, detail)
          values (c.id, now() - interval '1 minute', left(r->>'detail', 500));
      end if;
    end if;
  end loop;

  -- Website errors reported by analytics.js since the last run. Errors from browser extensions and
  -- the browser's own "Script error." (a script from another site) are noise and are skipped.
  select js_error_seen_id into v_seen from app.status_state where id for update;
  select coalesce(max(id), v_seen) into v_max from public.analytics_events where id > v_seen;
  perform app.crash_add('website', e.props->>'message',
                        nullif(concat_ws(' ', 'line ' || nullif(e.props->>'line', '0')), ''),
                        coalesce(e.path, '') || case when coalesce(e.props->>'file', '') <> '' then ' (' || (e.props->>'file') || ')' else '' end,
                        e.at)
     from public.analytics_events e
    where e.id > v_seen and e.id <= v_max and e.name = 'js_error'
      and coalesce(e.props->>'message', '') not in ('', 'Script error.', 'Script error')
      and coalesce(e.props->>'file', '') !~ '^(chrome|moz|safari|safari-web)-extension:';
  update app.status_state set js_error_seen_id = v_max where id;

  -- Raw checks older than 3 days go.
  delete from app.status_checks where at < now() - interval '3 days';

  return app.status_pending();
end $$;

create or replace function public.status_mark_sent(p_key text, p_down bigint[], p_up bigint[], p_crashes text[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not app.status_key_ok(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  update app.status_incidents set down_emailed_at = now() where id = any(coalesce(p_down, '{}'));
  -- A recovery that was announced also counts as the outage having been announced.
  update app.status_incidents set up_emailed_at = now(), down_emailed_at = coalesce(down_emailed_at, now())
   where id = any(coalesce(p_up, '{}'));
  update app.crash_reports set emailed_at = now(), emailed_count = count where fingerprint = any(coalesce(p_crashes, '{}'));
end $$;

-- For the heartbeat URL an outside monitor can watch: true while checks are running.
create or replace function public.status_heartbeat()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'checks_running', coalesce(max(last_checked) > now() - interval '3 minutes', false),
    'last_checked', max(last_checked),
    'down', coalesce(jsonb_agg(name) filter (where state = 'down'), '[]'::jsonb))
  from app.status_components;
$$;

revoke all on function public.status_record(text, jsonb) from public, anon, authenticated;
revoke all on function public.status_mark_sent(text, bigint[], bigint[], text[]) from public, anon, authenticated;
grant execute on function public.status_record(text, jsonb) to service_role;
grant execute on function public.status_mark_sent(text, bigint[], bigint[], text[]) to service_role;
revoke all on function public.status_heartbeat() from public;
grant execute on function public.status_heartbeat() to anon, authenticated, service_role;

-- The public status page. Names, states, 90 daily bars and the last 14 days of incidents.
create or replace function public.status_summary()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'now', now(),
    'last_checked', (select max(last_checked) from app.status_components),
    'components', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'name', c.name, 'description', c.description, 'state', c.state, 'since', c.since,
        'uptime_90', (select round(100.0 * (sum(checks) - sum(fails)) / nullif(sum(checks), 0), 2)
                        from app.status_daily d where d.component = c.id and d.day > current_date - 90),
        'days', coalesce((select jsonb_agg(jsonb_build_object('day', d.day, 'checks', d.checks, 'fails', d.fails) order by d.day)
                            from app.status_daily d where d.component = c.id and d.day > current_date - 90), '[]'::jsonb)
      ) order by c.sort) from app.status_components c), '[]'::jsonb),
    'incidents', coalesce((
      select jsonb_agg(jsonb_build_object('component', c.name, 'started_at', i.started_at, 'ended_at', i.ended_at)
                       order by i.started_at desc)
        from app.status_incidents i join app.status_components c on c.id = i.component
       where i.started_at > now() - interval '14 days'), '[]'::jsonb));
$$;
revoke all on function public.status_summary() from public;
grant execute on function public.status_summary() to anon, authenticated, service_role;

-- Every minute.
select cron.unschedule(jobid) from cron.job where jobname = 'status-check';
select cron.schedule('status-check', '* * * * *', $cron$
  select net.http_post(
    url := 'https://jmrtabokpufywnqryojw.supabase.co/functions/v1/status-check',
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'x-status-key', (select decrypted_secret from vault.decrypted_secrets where name = 'status_check_key')),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000)
$cron$);
