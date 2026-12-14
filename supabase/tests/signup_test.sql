-- Cloud Mahjong · sign-up v2 tests: complete_signup, the welcome and reminder email queues, the
-- new track() names, funnel stage 6 and dashboard_signup_steps. One transaction, rolled back.
\set ON_ERROR_STOP 1
\o /dev/null
begin;

update app.dashboard_auth set password_hash = extensions.crypt('test-only-pass', extensions.gen_salt('bf', 4));

create schema ts;
create function ts.check(p_ok boolean, p_what text) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'signup test failed: %', p_what; end if;
end $$;
grant usage on schema ts to anon, authenticated, service_role;
grant execute on all functions in schema ts to anon, authenticated, service_role;

-- Mei finishes sign-up. Wing asked for a code 5 hours ago and never typed it. Kit signed up
-- 1 hour ago (too soon to remind). Old signed up 10 days ago (too late). A guest has no email.
insert into auth.users (id, email, is_anonymous, email_confirmed_at, created_at, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000c1', 'mei@example.test', false, now(), now() - interval '1 day', '{}'),
  ('00000000-0000-0000-0000-0000000000c2', 'wing@example.test', false, null, now() - interval '5 hours', '{"lang":"yue"}'),
  ('00000000-0000-0000-0000-0000000000c3', 'kit@example.test', false, now(), now() - interval '1 hour', '{}'),
  ('00000000-0000-0000-0000-0000000000c4', 'old@example.test', false, now(), now() - interval '10 days', '{}'),
  ('00000000-0000-0000-0000-0000000000c5', null, true, null, now() - interval '5 hours', '{}');
update public.profiles set display_name = 'Mei', is_guest = false where id = '00000000-0000-0000-0000-0000000000c1';

-- Guests and signed-out visitors cannot finish sign-up.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c5","role":"authenticated","is_anonymous":true}', true);
do $$ begin
  perform public.complete_signup('friend');
  raise exception 'guest finished sign-up';
exception when others then
  if sqlerrm = 'guest finished sign-up' then raise; end if;
end $$;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}', true);
do $$ begin
  perform public.complete_signup('carrier-pigeon');
  raise exception 'unknown answer accepted';
exception when others then
  if sqlerrm = 'unknown answer accepted' then raise; end if;
end $$;
select ts.check((public.complete_signup('club', '  SF Mahjong Club  ', 'zh-Hans') ->> 'first')::boolean, 'first finish');
select ts.check(not (public.complete_signup(null, null, 'en') ->> 'first')::boolean, 'second call is not first');
-- Players cannot read the email queue.
do $$ begin
  perform 1 from app.signup_emails;
  raise exception 'player read the email queue';
exception when insufficient_privilege then null;
end $$;
do $$ begin
  perform public.claim_welcome_email('00000000-0000-0000-0000-0000000000c1');
  raise exception 'player claimed a welcome email';
exception when insufficient_privilege then null;
end $$;
reset role;

select ts.check((select heard_from = 'club' and heard_from_detail = 'SF Mahjong Club' and signup_completed_at is not null
                 from public.profiles_private where user_id = '00000000-0000-0000-0000-0000000000c1'), 'answer kept, detail trimmed');
select ts.check((select lang from app.signup_emails where user_id = '00000000-0000-0000-0000-0000000000c1') = 'zh-Hans',
  'queued in their language');

-- The welcome email goes once.
set local role service_role;
select ts.check((select count(*) from public.claim_welcome_email('00000000-0000-0000-0000-0000000000c1')
                 where email = 'mei@example.test' and display_name = 'Mei') = 1, 'welcome claimed');
select ts.check((select count(*) from public.claim_welcome_email('00000000-0000-0000-0000-0000000000c1')) = 0, 'welcome only once');
select public.release_welcome_email('00000000-0000-0000-0000-0000000000c1');
select ts.check((select count(*) from public.claim_welcome_email('00000000-0000-0000-0000-0000000000c1')) = 1, 'released after a failed send');
select ts.check((select count(*) from public.claim_welcome_email('00000000-0000-0000-0000-0000000000c2')) = 0, 'no welcome before finishing');

-- One reminder, only for Wing.
create temp table r1 as select * from public.signup_reminder_batch(50);
select ts.check((select count(*) from r1) = 1, 'one person due');
select ts.check((select email = 'wing@example.test' and lang = 'yue' and not confirmed from r1), 'Wing, in Cantonese, code never typed');
select ts.check((select count(*) from public.signup_reminder_batch(50)) = 0, 'reminder only once');
reset role;

-- The sign-up steps are tracked and show on the dashboard.
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select public.track('ffffffff-0000-0000-0000-000000000001', 'page_view', '/join/', '{}', '{"device":"phone"}');
select public.track('ffffffff-0000-0000-0000-000000000001', 'signup_started', '/join/');
select public.track('ffffffff-0000-0000-0000-000000000001', 'signup_method', '/join/', '{"method":"email"}');
select public.track('ffffffff-0000-0000-0000-000000000001', 'code_sent', '/join/');
select public.track('ffffffff-0000-0000-0000-000000000001', 'code_failed', '/join/', '{"code":"otp_expired"}');
select public.track('ffffffff-0000-0000-0000-000000000002', 'signup_started', '/join/');
select public.track('ffffffff-0000-0000-0000-000000000002', 'signup_method', '/join/', '{"method":"google"}');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}', true);
select public.track('ffffffff-0000-0000-0000-000000000001', 'signup_step', '/join/', '{"step":"name"}');
select public.track('ffffffff-0000-0000-0000-000000000001', 'signup_step', '/join/', '{"step":"about"}');
select public.track('ffffffff-0000-0000-0000-000000000001', 'signup_completed', '/join/', '{"method":"email"}');
reset role;

select ts.check((select count(*) from public.analytics_events where visitor_id = 'ffffffff-0000-0000-0000-000000000001') = 8,
  'every sign-up step stored');
select ts.check(app.visitor_stage('ffffffff-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c1') = 6,
  'stage 6 is finished sign-up');

set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
create temp table tok as select public.dashboard_login('test-only-pass') ->> 'token' as t;
create temp table st as
  select public.dashboard_signup_steps((select t from tok), now() - interval '1 day', now() + interval '1 minute') as j;
reset role;
select ts.check((select count(*) from st, jsonb_array_elements(j -> 'steps') x) = 8, 'eight steps');
select ts.check((select (x ->> 'people')::int from st, jsonb_array_elements(j -> 'steps') x where x ->> 'key' = 'started') = 2, 'two started');
select ts.check((select (x ->> 'people')::int from st, jsonb_array_elements(j -> 'steps') x where x ->> 'key' = 'completed') = 1, 'one finished');
select ts.check((select (x ->> 'people')::int from st, jsonb_array_elements(j -> 'heard_from') x where x ->> 'answer' = 'club') = 1, 'heard from club');
select ts.check((select (j ->> 'finished')::int from st) = 1, 'finished count');
do $$ begin
  perform public.dashboard_signup_steps('not-a-token', now() - interval '1 day', now());
  raise exception 'steps without a token';
exception when others then
  if sqlerrm = 'steps without a token' then raise; end if;
end $$;

\o
select 'signup tests passed' as result;
rollback;
