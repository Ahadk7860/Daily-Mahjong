-- Cloud Mahjong · abuse limits and tournament batch tests. Run after migrations, as a superuser
-- (supabase/tests/run-local-pg.sh does). One transaction, rolled back at the end.
\set ON_ERROR_STOP 1
\o /dev/null
begin;

update app.dashboard_auth set password_hash = extensions.crypt('test-only-pass', extensions.gen_salt('bf', 4));

create schema tl;
create function tl.check(p_ok boolean, p_what text) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'abuse limits test failed: %', p_what; end if;
end $$;
create function tl.headers(p_addr text) returns void language sql as $$
  select set_config('request.headers', jsonb_build_object('cf-connecting-ip', p_addr)::text, true)
$$;
grant usage on schema tl to anon, authenticated;
grant execute on all functions in schema tl to anon, authenticated;

-- ---- Analytics intake ----
delete from app.analytics_counters;
update app.analytics_caps set events_per_minute = 5, new_visitors_per_minute = 3;

set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
-- One visitor: five events fit in the minute, the sixth and seventh are dropped.
select public.track('dddddddd-0000-0000-0000-000000000001', 'page_view', '/') from generate_series(1, 7);
reset role;
select tl.check((select count(*) from public.analytics_events where visitor_id = 'dddddddd-0000-0000-0000-000000000001') = 5,
  'events past the per-minute limit are dropped');
select tl.check((select dropped from app.analytics_counters where kind = 'day') = 2, 'drops are counted');

-- New visitor ids: three a minute (one used above), the rest leave no visitor row.
delete from app.analytics_counters where kind = 'minute';
update app.analytics_caps set events_per_minute = 1000;
set local role anon;
select public.track(('eeeeeeee-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'page_view', '/') from generate_series(1, 10) g;
-- A visitor we already know is still let in.
select public.track('dddddddd-0000-0000-0000-000000000001', 'page_view', '/play/');
reset role;
select tl.check((select count(*) from public.analytics_visitors where visitor_id::text like 'eeeeeeee-%') = 3,
  'new visitor ids past the limit are dropped');
select tl.check((select count(*) from public.analytics_events where visitor_id = 'dddddddd-0000-0000-0000-000000000001') = 6,
  'a known visitor is not held back by the new-visitor limit');

-- Paused: nothing is written.
update app.analytics_caps set paused = true;
set local role anon;
select public.track('dddddddd-0000-0000-0000-000000000001', 'page_view', '/');
reset role;
select tl.check((select count(*) from public.analytics_events where visitor_id = 'dddddddd-0000-0000-0000-000000000001') = 6,
  'nothing is written while paused');

-- The guard pauses on a full database and resumes when there is room.
update app.analytics_caps set paused = false, max_db_bytes = 1;
select tl.check(app.analytics_guard(), 'guard pauses when the database is over the limit');
select tl.check((select paused and paused_at is not null from app.analytics_caps), 'pause is recorded');
update app.analytics_caps set max_db_bytes = 1000000000000;
select tl.check(not app.analytics_guard(), 'guard resumes when there is room');
select tl.check(not has_function_privilege('anon', 'app.analytics_guard()', 'execute'), 'browsers cannot run the guard');
select tl.check(not has_table_privilege('anon', 'app.analytics_caps', 'select')
            and not has_table_privilege('authenticated', 'app.analytics_counters', 'select'), 'browsers cannot read the limits');

-- ---- Dashboard login ----
delete from app.dashboard_login_failures;
set local role anon;
select tl.headers('203.0.113.9');
select public.dashboard_login('wrong') from generate_series(1, 5);
select tl.check(public.dashboard_login('test-only-pass') ->> 'error' = 'locked', 'the guessing address is locked');
-- The team, from another address, still gets in.
select tl.headers('198.51.100.7');
select tl.check(public.dashboard_login('test-only-pass') ? 'token', 'another address is not locked out');
reset role;
-- Many addresses guessing: the door locks for everyone.
insert into app.dashboard_login_failures (addr) select '192.0.2.' || (g % 250) from generate_series(1, 200) g;
set local role anon;
select tl.check(public.dashboard_login('test-only-pass') ->> 'error' = 'locked', 'a site-wide flood of guesses locks the door');
reset role;

-- ---- Tournament batch ----
create temp table tids as select array_agg(id) as ids from public.tournaments where status <> 'draft';
grant select on tids to anon;
set local role anon;
select tl.check((select count(*) from public.tournament_fields((select ids from tids)) f
                 join lateral public.tournament_field(f.tournament_id) one on true
                 where (f.registered, f.paid, f.checked_in, f.seats_left, f.house, f.players)
                    is distinct from (one.registered, one.paid, one.checked_in, one.seats_left, one.house, one.players)) = 0,
  'batch player counts match the single-event function');
select tl.check((select count(*) from public.tournament_fields((select ids from tids)))
              = (select least(coalesce(array_length(ids, 1), 0), 40) from tids), 'one row per published event');
select tl.check((select count(*) from public.tournament_results_many((select ids from tids)))
              = (select coalesce(sum((select count(*) from public.tournament_results(x))), 0) from tids, unnest(ids[1:40]) x),
  'batch results match the single-event function');
select tl.check((select count(*) from public.tournament_fields(null)) = 0, 'no ids, no rows');
reset role;

\o
select 'all abuse limit tests passed';
rollback;
