-- Cloud Mahjong · dashboard v2 tests: sessions, people, clicks, health, login safety, and the
-- read-only Ask role. Run after migrations as a superuser (supabase/tests/run-local-pg.sh does).
-- One transaction, rolled back at the end.
\set ON_ERROR_STOP 1
\o /dev/null
begin;

update app.dashboard_auth set password_hash = extensions.crypt('test-only-pass', extensions.gen_salt('bf', 4));

create schema tv;
create function tv.check(p_ok boolean, p_what text) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'analytics v2 test failed: %', p_what; end if;
end $$;
grant usage on schema tv to anon, authenticated, dashboard_ask;
grant execute on all functions in schema tv to anon, authenticated, dashboard_ask;

-- Lin arrives from an Instagram link on her phone, uses the site for 3 minutes, clicks two buttons,
-- signs up as a guest-turned-account and finishes a game. A second visitor bounces.
insert into auth.users (id, email, is_anonymous) values ('00000000-0000-0000-0000-0000000000b1', 'lin@example.test', false);
update public.profiles set display_name = 'lin', is_guest = false where id = '00000000-0000-0000-0000-0000000000b1';

set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select public.track('dddddddd-0000-0000-0000-000000000001', 'page_view', '/', '{"src":"instagram","med":"social","cmp":"bio"}',
  '{"source":"instagram","medium":"social","campaign":"bio","device":"phone","region":"Asia/Hong_Kong","path":"/"}',
  '11111111-0000-0000-0000-000000000001');
select public.track('dddddddd-0000-0000-0000-000000000001', 'click', '/', '{"name":"Play free","place":"page"}', null,
  '11111111-0000-0000-0000-000000000001');
select public.track('dddddddd-0000-0000-0000-000000000001', 'perf', '/', '{"ms":850}', null, '11111111-0000-0000-0000-000000000001');
select public.track('dddddddd-0000-0000-0000-000000000001', 'js_error', '/', '{"message":"x is undefined"}', null,
  '11111111-0000-0000-0000-000000000001');
-- A bounce, from no link at all.
select public.track('eeeeeeee-0000-0000-0000-000000000002', 'page_view', '/', '{}', '{"device":"desktop"}',
  '22222222-0000-0000-0000-000000000002');
select public.track('eeeeeeee-0000-0000-0000-000000000002', 'page_time', '/', '{"seconds":4}', null,
  '22222222-0000-0000-0000-000000000002');
-- An old page that sends no session still works.
select public.track('eeeeeeee-0000-0000-0000-000000000002', 'page_view', '/learn/');
reset role;

-- Lin's visit continues signed in: a page, a click and six heartbeats (3 minutes of use).
update public.analytics_events set at = at - interval '4 minutes' where session_id = '11111111-0000-0000-0000-000000000001';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}', true);
select public.track('dddddddd-0000-0000-0000-000000000001', 'page_view', '/play/', '{}', null, '11111111-0000-0000-0000-000000000001');
select public.track('dddddddd-0000-0000-0000-000000000001', 'click', '/play/', '{"name":"Deal me in","place":"dialog"}', null,
  '11111111-0000-0000-0000-000000000001');
select public.track('dddddddd-0000-0000-0000-000000000001', 'heartbeat', '/play/', '{}', null, '11111111-0000-0000-0000-000000000001')
from generate_series(1, 6);
select public.track('dddddddd-0000-0000-0000-000000000001', 'game_finished', '/play/', '{"seconds":170}', null,
  '11111111-0000-0000-0000-000000000001');
reset role;

select tv.check((select count(*) from public.analytics_events where session_id = '11111111-0000-0000-0000-000000000001') = 13,
  'events carry the session');
select tv.check((select count(*) from public.analytics_events where name = 'click') = 2, 'clicks recorded');

select app.analytics_rollup('-infinity');
select tv.check((select count(*) from public.analytics_sessions) = 2, 'sessions built');
select tv.check((select active_seconds from public.analytics_sessions where session_id = '11111111-0000-0000-0000-000000000001') = 180,
  'active time from heartbeats');
select tv.check((select channel from public.analytics_sessions where session_id = '11111111-0000-0000-0000-000000000001') = 'instagram',
  'visit channel from its own tags');
select tv.check((select user_id from public.analytics_sessions where session_id = '11111111-0000-0000-0000-000000000001')
  = '00000000-0000-0000-0000-0000000000b1', 'visit tied to the player');
select tv.check((select games_finished from public.analytics_sessions where session_id = '11111111-0000-0000-0000-000000000001') = 1,
  'game counted in the visit');
select tv.check((select exit_page from public.analytics_sessions where session_id = '11111111-0000-0000-0000-000000000001') = '/play/',
  'exit page');
select tv.check((select bounced from public.analytics_sessions where session_id = '22222222-0000-0000-0000-000000000002'),
  'short single page visit is a bounce');
select tv.check(not (select bounced from public.analytics_sessions where session_id = '11111111-0000-0000-0000-000000000001'),
  'long visit is not a bounce');

-- The dashboard reads, all behind the token.
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
create temp table tok as select public.dashboard_login('test-only-pass') ->> 'token' as t;
select tv.check((public.dashboard_refresh((select t from tok)) ->> 'last_run') is not null, 'refresh runs');

create temp table pe as select public.dashboard_people((select t from tok)) as j;
select tv.check((select count(*) from pe, jsonb_array_elements(j -> 'rows') x
                 where x ->> 'username' = 'lin' and x ->> 'email' = 'lin@example.test' and (x ->> 'sessions')::int = 1
                   and (x ->> 'active_minutes')::numeric = 3 and (x ->> 'games')::int = 1) = 1, 'lin listed with her visit');
select tv.check((select (j -> 'counts' ->> 'visitors')::int from pe) >= 1, 'visitors without an account counted');
select tv.check(jsonb_array_length(public.dashboard_people((select t from tok), 'nobody-like-this') -> 'rows') = 0, 'people search');
select tv.check(jsonb_array_length(public.dashboard_people((select t from tok), null, 'all', 'visitor') -> 'rows') >= 1, 'kind filter');

create temp table one as select public.dashboard_person((select t from tok), '00000000-0000-0000-0000-0000000000b1') as j;
select tv.check((select j -> 'player' ->> 'email' from one) = 'lin@example.test', 'person header');
select tv.check((select jsonb_array_length(j -> 'sessions') from one) = 1, 'person visits');
select tv.check((select jsonb_array_length(j -> 'games') from one) = 1, 'person games');

create temp table se as
  select public.dashboard_sessions((select t from tok), now() - interval '1 day', now() + interval '1 hour') as j;
select tv.check((select (j -> 'summary' ->> 'sessions')::int from se) = 2, 'sessions listed');
select tv.check((select (j -> 'summary' ->> 'median_active')::int from se) = 180, 'median ignores bounces');
select tv.check((select count(*) from se, jsonb_array_elements(j -> 'rows') x where x ->> 'username' = 'lin') = 1, 'session row has username');
select tv.check((select count(*) from se, jsonb_array_elements(j -> 'by_channel') x where x ->> 'channel' = 'instagram') = 1, 'by channel');

create temp table st as select public.dashboard_session((select t from tok), '11111111-0000-0000-0000-000000000001') as j;
select tv.check((select jsonb_array_length(j -> 'events') from st) = 13, 'timeline has every step');
select tv.check((select j -> 'events' -> 0 ->> 'name' from st) = 'page_view', 'timeline in order');

create temp table cl as
  select public.dashboard_clicks((select t from tok), now() - interval '1 day', now() + interval '1 hour') as j;
select tv.check((select (j ->> 'total')::int from cl) = 2, 'clicks total');
select tv.check((select (x ->> 'went_on')::int from cl, jsonb_array_elements(j -> 'rows') x where x ->> 'name' = 'Play free') = 100,
  'Play free led to another page');
select tv.check((select (x ->> 'went_on')::int from cl, jsonb_array_elements(j -> 'rows') x where x ->> 'name' = 'Deal me in') = 0,
  'last click went nowhere');

create temp table he as
  select public.dashboard_health((select t from tok), now() - interval '1 day', now() + interval '1 hour') as j;
select tv.check((select (j -> 'perf' -> 0 ->> 'median_ms')::int from he) = 850, 'page speed');
select tv.check((select j -> 'errors' -> 0 ->> 'message' from he) = 'x is undefined', 'errors listed');
select tv.check((select (j -> 'storage' ->> 'db_bytes')::bigint from he) > 0, 'storage size');

do $$ begin
  perform public.dashboard_people('bad');
  raise exception 'people without token';
exception when sqlstate '28000' then null; end $$;
do $$ begin
  perform public.dashboard_session('bad', '11111111-0000-0000-0000-000000000001');
  raise exception 'session without token';
exception when sqlstate '28000' then null; end $$;

-- Login safety: the log, active sessions, password change, log out everywhere.
create temp table sec as select public.dashboard_security((select t from tok)) as j;
select tv.check((select jsonb_array_length(j -> 'logins') from sec) >= 1, 'login log');
select tv.check((select count(*) from sec, jsonb_array_elements(j -> 'sessions') x where (x ->> 'current')::boolean) = 1, 'current session marked');
select tv.check(public.dashboard_set_password((select t from tok), 'wrong', 'a-new-test-pass') ->> 'error' = 'wrong', 'current password checked');
select tv.check(public.dashboard_set_password((select t from tok), 'test-only-pass', 'short') ->> 'error' = 'short', 'short password refused');
create temp table tok2 as select public.dashboard_set_password((select t from tok), 'test-only-pass', 'a-new-test-pass') ->> 'token' as t;
do $$ begin
  perform public.dashboard_security((select t from tok));
  raise exception 'old token survived a password change';
exception when sqlstate '28000' then null; end $$;
select tv.check(public.dashboard_login('a-new-test-pass') ? 'token', 'new password works');
select public.dashboard_logout_all((select t from tok2));
do $$ begin
  perform public.dashboard_security((select t from tok2));
  raise exception 'log out everywhere left a session';
exception when sqlstate '28000' then null; end $$;
reset role;

-- The Ask role reads the ask views and nothing else, and cannot write.
set local role dashboard_ask;
select tv.check((select count(*) from ask.players where username = 'lin') = 1, 'ask reads players');
select tv.check((select count(*) from ask.sessions) = 2, 'ask reads sessions');
do $$ begin
  perform 1 from auth.users;
  raise exception 'ask read auth.users';
exception when insufficient_privilege then null; end $$;
do $$ begin
  perform 1 from public.analytics_events;
  raise exception 'ask read raw tables';
exception when insufficient_privilege then null; end $$;
do $$ begin
  perform 1 from app.ask_secret;
  raise exception 'ask read its own secret';
exception when insufficient_privilege then null; end $$;
do $$ begin
  delete from ask.sessions;
  raise exception 'ask deleted';
exception when insufficient_privilege or read_only_sql_transaction or object_not_in_prerequisite_state or feature_not_supported then null; end $$;
reset role;
select tv.check(not exists (select 1 from information_schema.columns where table_schema = 'ask' and column_name = 'email'),
  'no emails in ask views');

-- Deleting an account deletes its analytics.
delete from public.profiles where id = '00000000-0000-0000-0000-0000000000b1';
select tv.check(not exists (select 1 from public.analytics_events where user_id = '00000000-0000-0000-0000-0000000000b1'), 'events deleted');
select tv.check(not exists (select 1 from public.analytics_sessions where session_id = '11111111-0000-0000-0000-000000000001'), 'sessions deleted');

\o
select 'all analytics v2 tests passed';
rollback;
