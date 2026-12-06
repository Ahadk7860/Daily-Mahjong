-- Cloud Mahjong · sign-up reminder choices. Run after migrations, as a superuser
-- (supabase/tests/run-local-pg.sh does). One transaction, rolled back at the end.
\set ON_ERROR_STOP 1
\o /dev/null
begin;

create schema t;
grant usage on schema t to anon, authenticated, service_role;
create function t.claims(p_sub uuid, p_anon boolean default false)
returns void language sql as $$
  select set_config('request.jwt.claims',
    jsonb_build_object('sub', p_sub, 'role', 'authenticated', 'is_anonymous', p_anon, 'aal', 'aal1')::text, true)
$$;
create function t.throws(p_sql text, p_expect text) returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'expected error "%" but statement succeeded: %', p_expect, p_sql;
exception when others then
  if sqlerrm like 'expected error%' or position(lower(p_expect) in lower(sqlerrm)) = 0 then
    raise exception 'wrong outcome for %: %', p_sql, sqlerrm;
  end if;
end $$;
grant execute on all functions in schema t to anon, authenticated, service_role;

insert into auth.users (id, email, is_anonymous) values
  ('00000000-0000-0000-0000-0000000000a1', 'ana@example.test', false),
  ('00000000-0000-0000-0000-0000000000a2', 'bo@example.test', false),
  ('00000000-0000-0000-0000-0000000000a3', null, true);
update public.profiles set is_guest = false where id in ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a2');

-- Ana turns on texts and the calendar.
select t.claims('00000000-0000-0000-0000-0000000000a1');
set local role authenticated;
select public.set_notification_prefs(true, '+14155550123', true, 'yue', 'Text me before the Nightly 7.');
do $$ declare r public.notification_prefs; begin
  select * into r from public.notification_prefs;
  assert r.sms_opt_in and r.phone_e164 = '+14155550123' and r.calendar_opt_in and r.lang = 'yue';
  assert r.sms_consent_at is not null and r.sms_consent_text = 'Text me before the Nightly 7.';
end $$;
select t.throws($$select public.set_notification_prefs(true, '415-555-0123', false)$$, 'invalid phone');
select t.throws($$select public.set_notification_prefs(true, '+14155550123', false, 'en', '  ')$$, 'consent wording');
select t.throws($$update public.notification_prefs set sms_opt_in = false$$, 'permission denied');
select t.throws($$insert into public.notification_prefs (user_id) values ('00000000-0000-0000-0000-0000000000a2')$$, 'permission denied');
-- Ana's row only: Bo cannot see it.
select t.claims('00000000-0000-0000-0000-0000000000a2');
do $$ begin assert (select count(*) from public.notification_prefs) = 0, 'rows are private'; end $$;
-- Guests cannot save choices.
select t.claims('00000000-0000-0000-0000-0000000000a3', true);
select t.throws($$select public.set_notification_prefs(false, null, true)$$, 'guest');
reset role;

-- The confirmation mark survives a save with the same number, resets on a new one, and turning
-- texts off forgets the number.
update public.notification_prefs set sms_confirmed_at = now() where user_id = '00000000-0000-0000-0000-0000000000a1';
select t.claims('00000000-0000-0000-0000-0000000000a1');
set local role authenticated;
select public.set_notification_prefs(true, '+14155550123', false, 'en', 'again');
do $$ begin assert (select sms_confirmed_at is not null and sms_consent_text = 'Text me before the Nightly 7.' from public.notification_prefs), 'same number keeps consent'; end $$;
select public.set_notification_prefs(true, '+14155550199', false, 'en', 'new number');
do $$ begin assert (select sms_confirmed_at is null and sms_consent_text = 'new number' from public.notification_prefs), 'new number, new consent'; end $$;
select public.set_notification_prefs(false, '+14155550199', true);
do $$ begin assert (select not sms_opt_in and phone_e164 is null and sms_consent_at is null and calendar_opt_in from public.notification_prefs), 'off forgets the number'; end $$;
select public.set_notification_prefs(true, '+14155550123', true, 'en', 'back on');
reset role;

-- Nightly reminders: each number once per night; players cannot call it.
set local role authenticated;
select t.throws($$select * from public.claim_sms_reminders(date '2026-12-07')$$, 'permission denied');
reset role;
set local role service_role;
do $$ begin
  assert (select count(*) from public.claim_sms_reminders(date '2026-12-07')) = 1, 'one opted-in player';
  assert (select count(*) from public.claim_sms_reminders(date '2026-12-07')) = 0, 'not twice a night';
  assert (select count(*) from public.claim_sms_reminders(date '2026-12-08')) = 1, 'again the next night';
end $$;
reset role;

\o
select 'all notification prefs tests passed' as result;
rollback;
