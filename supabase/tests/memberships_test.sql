-- Cloud Mahjong · membership tests: players read only their own row and cannot write it,
-- my_membership() reports status and whether a free week is left, and with the switch on a
-- player's own tournament entry needs a trialing or active membership. One transaction, rolled back.
\set ON_ERROR_STOP 1
\o /dev/null
begin;

create schema tm;
create function tm.check(p_ok boolean, p_what text) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'memberships test failed: %', p_what; end if;
end $$;
create function tm.as_user(p_sub uuid) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_sub, 'role', 'authenticated')::text, true)
$$;
create function tm.throws(p_sql text, p_expect text) returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'expected error "%" but statement succeeded: %', p_expect, p_sql;
exception when others then
  if sqlerrm like 'expected error%' or position(lower(p_expect) in lower(sqlerrm)) = 0 then
    raise exception 'wrong outcome for %: %', p_sql, sqlerrm;
  end if;
end $$;
grant usage on schema tm to anon, authenticated;
grant execute on all functions in schema tm to anon, authenticated;

insert into auth.users (id, email, is_anonymous) values
  ('00000000-0000-0000-0000-0000000000e1', 'member@example.test', false),
  ('00000000-0000-0000-0000-0000000000e2', 'free@example.test', false);
update public.profiles set is_guest = false where id in ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000e2');
update public.profiles_private set birth_date = '1990-01-01' where user_id in ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000e2');
insert into public.tournaments (name, status, start_at, reg_opens_at, entry_cents, cut_bps, min_players, max_players)
values ('Members Night', 'registration', now() + interval '1 day', now() - interval '1 hour', 0, 0, 4, 64);

-- What the billing function writes (service role): e1 is in the free week.
insert into public.memberships (user_id, stripe_customer_id, stripe_subscription_id, status, plan, trial_used, trial_end, current_period_end)
values ('00000000-0000-0000-0000-0000000000e1', 'cus_TEST1', 'sub_TEST1', 'trialing', 'yearly', true, now() + interval '7 days', now() + interval '7 days');

-- e2 sees nothing of e1's, and cannot write a membership for itself.
select tm.as_user('00000000-0000-0000-0000-0000000000e2');
set local role authenticated;
select tm.check((select count(*) from public.memberships) = 0, 'no rows of others');
select tm.check((select status from public.my_membership()) = 'none', 'no membership yet');
select tm.check((select trial_available from public.my_membership()), 'free week still available');
select tm.check(not (select is_member from public.my_membership()), 'not a member');
select tm.throws($$insert into public.memberships (user_id, status) values ('00000000-0000-0000-0000-0000000000e2', 'active')$$, 'permission denied');
reset role;

select tm.as_user('00000000-0000-0000-0000-0000000000e1');
set local role authenticated;
select tm.check((select count(*) from public.memberships) = 1, 'own row visible');
select tm.check((select is_member and status = 'trialing' and plan = 'yearly' and not trial_available from public.my_membership()), 'trialing member');
select tm.throws($$update public.memberships set status = 'active'$$, 'permission denied');
reset role;

-- Switch off: anyone can enter.
select tm.as_user('00000000-0000-0000-0000-0000000000e2');
set local role authenticated;
select public.register_for_tournament((select id from public.tournaments where name = 'Members Night'));
select public.withdraw_from_tournament((select id from public.tournaments where name = 'Members Night'));
reset role;

-- Switch on: e2 (no membership) is turned away, also when coming back after withdrawing; e1 gets in.
update app.config set membership_required = true;
select tm.as_user('00000000-0000-0000-0000-0000000000e2');
set local role authenticated;
select tm.check((select membership_required from public.my_membership()), 'switch shown');
select tm.throws($$select public.register_for_tournament((select id from public.tournaments where name = 'Members Night'))$$, 'membership');
reset role;
select tm.as_user('00000000-0000-0000-0000-0000000000e1');
set local role authenticated;
select public.register_for_tournament((select id from public.tournaments where name = 'Members Night'));
reset role;

-- membership_gate(): the switch and the caller's own standing, also for signed-out visitors.
select tm.as_user('00000000-0000-0000-0000-0000000000e2');
set local role authenticated;
select tm.check((select required and not member from public.membership_gate()), 'gate: on, not a member');
reset role;
select tm.as_user('00000000-0000-0000-0000-0000000000e1');
set local role authenticated;
select tm.check((select required and member from public.membership_gate()), 'gate: on, member');
reset role;
select set_config('request.jwt.claims', '', true);
set local role anon;
select tm.check((select required and not member from public.membership_gate()), 'gate: signed out');
reset role;

-- A cancelled membership loses access; past due keeps it for three days.
update public.memberships set status = 'past_due', current_period_end = now() - interval '1 day' where user_id = '00000000-0000-0000-0000-0000000000e1';
select tm.check(app.is_member('00000000-0000-0000-0000-0000000000e1'), 'past due grace');
update public.memberships set status = 'canceled' where user_id = '00000000-0000-0000-0000-0000000000e1';
select tm.check(not app.is_member('00000000-0000-0000-0000-0000000000e1'), 'canceled is not a member');

-- Entries made by the server (no signed-in player) are never checked.
select set_config('request.jwt.claims', '', true);
update public.entries set status = 'withdrawn' where user_id = '00000000-0000-0000-0000-0000000000e1';
update public.entries set status = 'registered' where user_id = '00000000-0000-0000-0000-0000000000e1';

rollback;
