-- Cloud Mahjong · coach tests: a player adds, reads and deletes only their own practice hands,
-- oversized hands are refused, only the newest 300 and saved replays are kept, saving needs a membership while the switch is on, and nobody but staff reads usage.
-- One transaction, rolled back.
\set ON_ERROR_STOP 1
\o /dev/null
begin;

create schema tc;
create function tc.check(p_ok boolean, p_what text) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'coach test failed: %', p_what; end if;
end $$;
create function tc.as_user(p_sub uuid) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_sub, 'role', 'authenticated')::text, true)
$$;
create function tc.throws(p_sql text, p_expect text) returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'expected error "%" but statement succeeded: %', p_expect, p_sql;
exception when others then
  if sqlerrm like 'expected error%' or position(lower(p_expect) in lower(sqlerrm)) = 0 then
    raise exception 'wrong outcome for %: %', p_sql, sqlerrm;
  end if;
end $$;
grant usage on schema tc to anon, authenticated;
grant execute on all functions in schema tc to anon, authenticated;

insert into auth.users (id, email, is_anonymous) values
  ('00000000-0000-0000-0000-0000000000c1', 'coach1@example.test', false),
  ('00000000-0000-0000-0000-0000000000c2', 'coach2@example.test', false);

select tc.as_user('00000000-0000-0000-0000-0000000000c1');
set local role authenticated;
insert into public.coach_hands (id, user_id, seat, names, level, log, summary)
values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c1', 1, '["Jo","You","Leon","May"]', 1,
        '{"v":"1.0.0","seed":7,"setup":{},"actions":[]}', '{"accuracy":80}');
select tc.check((select count(*) from public.coach_hands) = 1, 'own hand saved and read');
select tc.throws($$insert into public.coach_hands (id, user_id, seat, names, log, summary) values
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000c2', 1, '["a","b","c","d"]', '{}', '{}')$$, 'row-level security');
select tc.throws($$insert into public.coach_hands (id, user_id, seat, names, log, summary) values
  ('10000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000c1', 1, '["a","b","c","d"]',
   jsonb_build_object('pad', (select string_agg(md5(i::text), '') from generate_series(1, 3000) i)), '{}')$$, 'check');
select tc.throws($$insert into public.coach_hands (id, user_id, seat, names, log, summary) values
  ('10000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000000c1', 5, '["a","b","c","d"]', '{}', '{}')$$, 'check');
select tc.throws($$update public.coach_hands set summary = '{}'$$, 'permission denied');
select tc.throws($$select count(*) from app.coach_usage$$, 'permission denied');

-- The other player sees nothing and cannot delete it.
select tc.as_user('00000000-0000-0000-0000-0000000000c2');
select tc.check((select count(*) from public.coach_hands) = 0, 'no hands of others');
delete from public.coach_hands;
reset role;
select tc.check((select count(*) from public.coach_hands) = 1, 'another player cannot delete it');

-- Only the newest 300 stay, and every saved replay.
select tc.as_user('00000000-0000-0000-0000-0000000000c1');
set local role authenticated;
insert into public.coach_hands (id, user_id, played_at, seat, names, log, summary)
values ('10000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000c1', now() - interval '1 hour', 1, '["a","b","c","d"]', '{}', '{}');
update public.coach_hands set saved = true where id = '10000000-0000-0000-0000-000000000005';
select tc.check((select saved from public.coach_hands where id = '10000000-0000-0000-0000-000000000005'), 'a player can save a replay');
insert into public.coach_hands (id, user_id, played_at, seat, names, log, summary)
select gen_random_uuid(), '00000000-0000-0000-0000-0000000000c1', now() + i * interval '1 second', 1, '["a","b","c","d"]', '{}', '{}'
from generate_series(1, 305) i;
select tc.check((select count(*) from public.coach_hands where not saved) = 300, 'newest 300 kept');
select tc.check(not exists (select 1 from public.coach_hands where id = '10000000-0000-0000-0000-000000000001'), 'oldest dropped');
select tc.check(exists (select 1 from public.coach_hands where id = '10000000-0000-0000-0000-000000000005'), 'saved replay kept past the 300');

-- While the members-only switch is on, saving a replay needs a membership.
reset role;
update app.config set membership_required = true;
select tc.as_user('00000000-0000-0000-0000-0000000000c1');
set local role authenticated;
select tc.throws($$update public.coach_hands set saved = true where id = (select id from public.coach_hands where not saved limit 1)$$, 'membership is needed to save replays');
update public.coach_hands set saved = false where id = '10000000-0000-0000-0000-000000000005';
select tc.check(not (select saved from public.coach_hands where id = '10000000-0000-0000-0000-000000000005'), 'anyone can let a saved replay go');
reset role;
insert into public.memberships (user_id, status) values ('00000000-0000-0000-0000-0000000000c1', 'active');
select tc.as_user('00000000-0000-0000-0000-0000000000c1');
set local role authenticated;
update public.coach_hands set saved = true where id = '10000000-0000-0000-0000-000000000005';
select tc.check((select saved from public.coach_hands where id = '10000000-0000-0000-0000-000000000005'), 'a member saves a replay');
reset role;
update app.config set membership_required = false;

-- At most 200 saved replays.
select tc.as_user('00000000-0000-0000-0000-0000000000c1');
set local role authenticated;
update public.coach_hands set saved = true where id in (select id from public.coach_hands where not saved order by played_at limit 199);
select tc.throws($$update public.coach_hands set saved = true where id = (select id from public.coach_hands where not saved limit 1)$$, 'saved replays are full');
delete from public.coach_hands;
select tc.check((select count(*) from public.coach_hands) = 0, 'a player can delete their own');
reset role;

-- Deleting the account deletes the hands; usage rows stay without the player.
insert into public.coach_hands (id, user_id, seat, names, log, summary)
values ('10000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-0000000000c2', 0, '["a","b","c","d"]', '{}', '{}');
insert into app.coach_usage (user_id, question, cost_usd) values ('00000000-0000-0000-0000-0000000000c2', 'why?', 0.01);
delete from auth.users where id = '00000000-0000-0000-0000-0000000000c2';
select tc.check((select count(*) from public.coach_hands) = 0, 'hands go with the account');
select tc.check((select count(*) from app.coach_usage where user_id is null) = 1, 'usage row kept without the player');

rollback;
