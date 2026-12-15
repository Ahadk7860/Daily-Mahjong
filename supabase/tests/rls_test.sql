-- Mahjong8 · access-rule and function tests. Run after migrations + seed, as a superuser:
--   supabase/tests/run-local-pg.sh            (plain Postgres + stub)
--   psql "$LOCAL_DB_URL" -f supabase/tests/rls_test.sql   (local Supabase, after db reset)
-- Everything runs inside one transaction and is rolled back. Any failure stops with an error.
\set ON_ERROR_STOP 1
\o /dev/null
begin;

-- The nightly events the last migration put on the schedule get their own section at the end.
delete from public.tournaments where name in ('Nightly 7', 'American Arena');

create schema t;
grant usage on schema t to anon, authenticated, service_role;

-- Act as a user: sets the JWT claims PostgREST would set. Call, then `set local role ...`.
create function t.claims(p_sub uuid, p_anon boolean default false, p_aal text default 'aal1',
                         p_role text default 'authenticated')
returns void language sql as $$
  select set_config('request.jwt.claims',
    jsonb_build_object('sub', p_sub, 'role', p_role, 'is_anonymous', p_anon, 'aal', p_aal)::text,
    true)
$$;

-- Runs p_sql and fails unless it raises an error whose message contains p_expect.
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

-- Users: A guest, B full, C full (under 18), D admin.
insert into auth.users (id, email, is_anonymous) values
  ('00000000-0000-0000-0000-00000000000a', null, true),
  ('00000000-0000-0000-0000-00000000000b', 'b@example.test', false),
  ('00000000-0000-0000-0000-00000000000c', 'c@example.test', false),
  ('00000000-0000-0000-0000-00000000000d', 'd@example.test', false);
insert into public.user_roles (user_id, role)
values ('00000000-0000-0000-0000-00000000000d', 'admin');

do $$ begin
  assert (select count(*) from public.profiles) = 4, 'profile rows created on sign-up';
  assert (select count(*) from public.profiles_private) = 4, 'private rows created';
  assert (select count(*) from public.player_stats) = 4, 'stats rows created';
  assert (select is_guest from public.profiles where id = '00000000-0000-0000-0000-00000000000a'),
    'anonymous user is a guest';
  assert (select display_name ~ '^Guest[0-9A-Z]{6}$' from public.profiles
          where id = '00000000-0000-0000-0000-00000000000b'), 'generated guest-style name';
end $$;

-- ---------- anon ----------
select t.claims(null, false, 'aal1', 'anon');
set local role anon;
do $$ begin
  assert (select count(*) from public.profiles) = 4, 'anon reads public profiles';
  assert (select count(*) from public.tournaments) = 1, 'anon reads published tournaments';
  assert (select seats_left from public.tournament_field(
            (select id from public.tournaments limit 1))) = 64, 'tournament_field for anon';
end $$;
select t.throws('select * from public.profiles_private', 'permission denied');
select t.throws('select * from public.ledger', 'permission denied');
select t.throws('select public.register_for_tournament(gen_random_uuid())', 'permission denied');
reset role;

-- ---------- B edits own profile ----------
select t.claims('00000000-0000-0000-0000-00000000000b');
set local role authenticated;
update public.profiles set display_name = 'Bamboo-Bee', avatar = 'koi'
  where id = '00000000-0000-0000-0000-00000000000b';
update public.profiles set display_name = 'Hijacked'
  where id = '00000000-0000-0000-0000-00000000000c';
update public.profiles_private set venmo_handle = '@Bamboo-Bee', birth_date = '1990-04-02',
  country = 'us', state = 'ca', settings = '{"tileSet": "neon"}'
  where user_id = '00000000-0000-0000-0000-00000000000b';
do $$ begin
  assert (select display_name from public.profiles
          where id = '00000000-0000-0000-0000-00000000000b') = 'Bamboo-Bee', 'own name updated';
  assert (select display_name from public.profiles
          where id = '00000000-0000-0000-0000-00000000000c') <> 'Hijacked', 'cannot rename others';
  assert (select count(*) from public.profiles_private) = 1, 'only own private row visible';
  assert (select venmo_handle || country || state from public.profiles_private) = 'Bamboo-BeeUSCA',
    'venmo/country/state normalised';
end $$;
select t.throws($$update public.profiles set is_guest = true
                  where id = '00000000-0000-0000-0000-00000000000b'$$, 'permission denied');
select t.throws($$update public.profiles set display_name = 'Adm1n-Bob'
                  where id = '00000000-0000-0000-0000-00000000000b'$$, 'not allowed');
select t.throws($$update public.profiles set display_name = ''
                  where id = '00000000-0000-0000-0000-00000000000b'$$, 'display_name_format');
select t.throws($$update public.profiles_private set birth_date = '1980-01-01'
                  where user_id = '00000000-0000-0000-0000-00000000000b'$$, 'only be changed');
select t.throws($$insert into public.user_roles values
                  ('00000000-0000-0000-0000-00000000000b', 'admin')$$, 'permission denied');
select t.throws($$insert into public.ledger (type, amount_cents) values ('prize', 100)$$,
                'permission denied');
select t.throws($$insert into public.entries (tournament_id, user_id, ref_code)
                  select id, '00000000-0000-0000-0000-00000000000b', 'X' from public.tournaments$$,
                'permission denied');
select t.throws($$select public.admin_set_role('00000000-0000-0000-0000-00000000000b', 'admin')$$,
                'not allowed');
reset role;

-- Venmo handles are unique across accounts, case-insensitively.
select t.claims('00000000-0000-0000-0000-00000000000c');
set local role authenticated;
select t.throws($$update public.profiles_private set venmo_handle = 'bamboo-bee'
                  where user_id = '00000000-0000-0000-0000-00000000000c'$$, 'duplicate key');
update public.profiles_private set birth_date = current_date - interval '17 years'
  where user_id = '00000000-0000-0000-0000-00000000000c';
reset role;

-- ---------- game server records hands ----------
select t.claims(null, false, 'aal1', 'service_role');
set local role service_role;
insert into public.games (id, kind, room_code, host_id) values
  ('10000000-0000-0000-0000-000000000001', 'room', 'K7QF2M', '00000000-0000-0000-0000-00000000000b'),
  ('10000000-0000-0000-0000-000000000002', 'solo', null, '00000000-0000-0000-0000-00000000000a');
insert into public.game_seats (game_id, seat, user_id, bot_level) values
  ('10000000-0000-0000-0000-000000000001', 0, '00000000-0000-0000-0000-00000000000b', null),
  ('10000000-0000-0000-0000-000000000001', 1, null, 2),
  ('10000000-0000-0000-0000-000000000001', 2, null, 2),
  ('10000000-0000-0000-0000-000000000001', 3, null, 2),
  ('10000000-0000-0000-0000-000000000002', 0, '00000000-0000-0000-0000-00000000000a', null),
  ('10000000-0000-0000-0000-000000000002', 1, null, 1),
  ('10000000-0000-0000-0000-000000000002', 2, null, 1),
  ('10000000-0000-0000-0000-000000000002', 3, null, 1);
do $$
declare r jsonb;
begin
  r := public.record_hand('10000000-0000-0000-0000-000000000001', 1, 'seed-1',
         encode(sha256('seed-1'::bytea), 'hex'), '0.1.0', 0::smallint, 0::smallint, '[]',
         '{"winner": 0, "self_draw": true, "discarder": null, "faan": 5}', array[96, -32, -32, -32]);
  assert r ->> 'status' = 'recorded', 'first write recorded';
  r := public.record_hand('10000000-0000-0000-0000-000000000001', 1, 'seed-1',
         encode(sha256('seed-1'::bytea), 'hex'), '0.1.0', 0::smallint, 0::smallint, '[]',
         '{"winner": 0, "self_draw": true, "discarder": null, "faan": 5}', array[96, -32, -32, -32]);
  assert r ->> 'status' = 'duplicate', 'retry is idempotent';
  r := public.record_hand('10000000-0000-0000-0000-000000000001', 2, 'seed-2',
         encode(sha256('seed-2'::bytea), 'hex'), '0.1.0', 1::smallint, 0::smallint, '[]',
         '{"winner": 1, "self_draw": false, "discarder": 0, "faan": 3}', array[-16, 16, 0, 0]);
  r := public.record_hand('10000000-0000-0000-0000-000000000002', 1, 'seed-3',
         encode(sha256('seed-3'::bytea), 'hex'), '0.1.0', 0::smallint, 0::smallint, '[]',
         '{"winner": 0, "self_draw": false, "discarder": 2, "faan": 8}', array[64, 0, -64, 0]);
  assert (select hands || '/' || wins || '/' || self_draws || '/' || deal_ins || '/' ||
                 total_faan || '/' || points || '/' || best_streak || '/' || current_streak
          from public.player_stats where user_id = '00000000-0000-0000-0000-00000000000b')
         = '2/1/1/1/5/80/1/0', 'stats for B';
  assert (select final_points from public.game_seats
          where game_id = '10000000-0000-0000-0000-000000000001' and seat = 0) = 80, 'seat points';
end $$;
select t.throws($$select public.record_hand('10000000-0000-0000-0000-000000000001', 3, 's',
                  repeat('0', 64), '0.1.0', 0::smallint, 0::smallint, '[]', '{}',
                  array[0, 0, 0, 0])$$, 'seed_hash does not match');
select t.throws($$select public.record_hand('10000000-0000-0000-0000-000000000001', 3, 's',
                  encode(sha256('s'::bytea), 'hex'), '0.1.0', 0::smallint, 0::smallint, '[]',
                  '{}', array[1, 0, 0, 0])$$, 'sum to zero');
reset role;

-- Players see only hands from games they sat in; nobody else can call record_hand.
select t.claims('00000000-0000-0000-0000-00000000000b');
set local role authenticated;
do $$ begin
  assert (select count(*) from public.hands) = 2, 'B sees own 2 hands';
  assert (select count(*) from public.my_recent_hands()) = 2, 'my_recent_hands';
  assert (select won from public.my_recent_hands() where hand_no = 1), 'won flag';
  assert (select count(*) from public.games) = 1, 'B sees one game';
end $$;
select t.throws($$select public.record_hand('10000000-0000-0000-0000-000000000001', 9, 's',
                  encode(sha256('s'::bytea), 'hex'), '0.1.0', 0::smallint, 0::smallint, '[]',
                  '{}', array[0, 0, 0, 0])$$, 'permission denied');
reset role;
select t.claims('00000000-0000-0000-0000-00000000000c');
set local role authenticated;
do $$ begin
  assert (select count(*) from public.hands) = 0, 'C sees no hands';
  assert (select count(*) from public.player_stats) = 1, 'C sees only own stats';
end $$;
reset role;

-- ---------- tournament entry ----------
select t.claims('00000000-0000-0000-0000-00000000000a', true);
set local role authenticated;
select t.throws($$select public.register_for_tournament((select id from public.tournaments limit 1))$$,
                'guest accounts');
reset role;
select t.claims('00000000-0000-0000-0000-00000000000c');
set local role authenticated;
select t.throws($$select public.register_for_tournament((select id from public.tournaments limit 1))$$,
                'or older');
reset role;
select t.claims('00000000-0000-0000-0000-00000000000b');
set local role authenticated;
do $$
declare e1 public.entries; e2 public.entries; tid uuid := (select id from public.tournaments limit 1);
begin
  e1 := public.register_for_tournament(tid);
  assert e1.ref_code ~ '^MJ-[0-9]+-[2-9A-Z]{3}$', 'ref code format ' || e1.ref_code;
  e2 := public.register_for_tournament(tid);
  assert e1.id = e2.id, 'registering twice is idempotent';
  assert (select registered from public.tournament_field(tid)) = 1, 'field count';
end $$;
select t.throws($$select public.check_in((select id from public.tournaments limit 1))$$,
                'not open');
reset role;

-- ---------- staff, with the MFA rule on ----------
update app.config set require_staff_mfa = true;
select t.claims('00000000-0000-0000-0000-00000000000d', false, 'aal1');
set local role authenticated;
select t.throws($$select public.staff_confirm_payment((select id from public.entries limit 1),
                  'venmo', 'TX1')$$, 'two-factor');
do $$ begin
  assert (select count(*) from public.profiles_private) = 1, 'staff without aal2 sees own row only';
end $$;
reset role;
select t.claims('00000000-0000-0000-0000-00000000000d', false, 'aal2');
set local role authenticated;
do $$
declare e public.entries; l public.ledger; tid uuid := (select id from public.tournaments limit 1);
begin
  assert (select count(*) from public.profiles_private) = 4, 'staff with aal2 sees all';
  e := public.staff_confirm_payment((select id from public.entries limit 1), 'venmo', 'TX1');
  assert e.status = 'paid', 'entry paid';
  e := public.staff_confirm_payment(e.id, 'venmo', 'TX1');
  assert (select count(*) from public.ledger) = 1, 'confirm is idempotent';
  assert (select status from public.ledger_current) = 'confirmed', 'ledger confirmed';
  l := public.staff_add_ledger('prize', -1500, '00000000-0000-0000-0000-00000000000b', tid,
                               null, null, null, null, 'prize:test');
  assert (select status from public.ledger_current where id = l.id) = 'pending', 'prize pending';
  perform public.staff_set_ledger_status(l.id, 'sent', 'VENMO-123');
  l := public.staff_add_ledger('prize', -1500, '00000000-0000-0000-0000-00000000000b', tid,
                               null, null, null, null, 'prize:test');
  assert (select count(*) from public.ledger where type = 'prize') = 1, 'idempotency key';
  perform public.staff_add_ledger('house_cut', -200, null, tid);
  assert (select net_cents from public.tournament_balances where tournament_id = tid)
         = 2000 - 1500 - 200, 'balance net';
  assert (select prizes_cents from public.tournament_balances where tournament_id = tid) = 1500,
    'balance magnitudes';
  perform public.staff_add_ledger('adjustment', -300, null, tid, null, 'rounding test');
  assert (select balanced from public.tournament_balances where tournament_id = tid), 'balanced';
  assert (select count(*) from public.audit_log) >= 4, 'staff actions audited';
end $$;
select t.throws($$select public.staff_add_ledger('adjustment', -100)$$, 'ledger_adjustment_reason');
select t.throws($$select public.staff_add_ledger('prize', 100)$$, 'ledger_amount_sign');
select t.throws($$select public.staff_set_ledger_status(
                  (select id from public.ledger where type = 'house_cut'), 'sent')$$,
                'cannot move');
select t.throws($$select public.admin_set_role('00000000-0000-0000-0000-00000000000a', 'organizer')$$,
                'full account');
select public.admin_set_role('00000000-0000-0000-0000-00000000000c', 'organizer');
reset role;
update app.config set require_staff_mfa = false;

-- B sees own ledger, marks prize received; C sees none.
select t.claims('00000000-0000-0000-0000-00000000000b');
set local role authenticated;
do $$ begin
  assert (select count(*) from public.ledger_current) = 2, 'B sees own ledger rows';
  perform public.mark_prize_received((select id from public.ledger where type = 'prize'));
  assert (select status from public.ledger_current where type = 'prize') = 'received', 'received';
end $$;
do $$ begin
  assert (select count(*) from public.audit_log) = 0, 'players cannot read the audit log';
end $$;
reset role;

-- ---------- append-only, even for the owner and the service role ----------
select t.throws('update public.ledger set amount_cents = 1', 'append-only');
select t.throws('delete from public.ledger', 'append-only');
select t.throws('truncate public.ledger cascade', 'append-only');
select t.throws('delete from public.ledger_status_events', 'append-only');
select t.throws('update public.audit_log set action = $q$x$q$', 'append-only');
set local role service_role;
select t.throws('delete from public.ledger', 'permission denied');
reset role;

-- ---------- guest progress merges into an existing account ----------
select t.claims('00000000-0000-0000-0000-00000000000a', true);
set local role authenticated;
select set_config('t.token', public.create_guest_merge_token(), true);
reset role;
select t.claims('00000000-0000-0000-0000-00000000000b');
set local role authenticated;
do $$
declare r jsonb;
begin
  r := public.merge_guest_account(current_setting('t.token'));
  assert r ->> 'status' = 'merged' and (r ->> 'seats_moved')::int = 1, 'merge result ' || r;
  assert (select hands || '/' || wins || '/' || biggest_faan from public.player_stats)
         = '3/2/8', 'stats merged';
  assert (select count(*) from public.my_recent_hands()) = 3, 'guest hands now in history';
end $$;
select t.throws($$select public.merge_guest_account(current_setting('t.token'))$$, 'expired');
reset role;

-- ---------- drafts are hidden ----------
insert into public.tournaments (name, start_at) values ('Secret draft', now() + interval '9 days');
select t.claims(null, false, 'aal1', 'anon');
set local role anon;
do $$ begin
  assert (select count(*) from public.tournaments where name = 'Secret draft') = 0, 'draft hidden';
end $$;
reset role;

-- ---------- guest upgrade flips is_guest ----------
update auth.users set is_anonymous = false where id = '00000000-0000-0000-0000-00000000000a';
do $$ begin
  assert not (select is_guest from public.profiles
              where id = '00000000-0000-0000-0000-00000000000a'), 'upgrade clears is_guest';
end $$;

-- ---------- the Nightly 7 arena ----------
reset role;
do $$
declare n int; am int; made int; t0 public.tournaments;
begin
  -- Seven of each, or six when tonight's start has already passed (this test runs at any hour).
  -- The same call also schedules the American Arena, at the same time.
  made := public.ensure_nightly_tournaments(7);
  assert public.ensure_nightly_tournaments(7) = 0, 'and only once';
  select count(*) into n from public.tournaments where name = 'Nightly 7'
    and to_char(start_at at time zone 'America/Los_Angeles', 'HH24:MI') = '19:00' and status = 'registration'
    and format->>'kind' = 'arena' and format->>'variant' is null and entry_cents = 0;
  assert n in (6, 7), 'a week of nightly events, each at 7 PM Pacific, free, as an arena';
  select count(*) into am from public.tournaments where name = 'American Arena' and kind = 'house' and house_fill
    and to_char(start_at at time zone 'America/Los_Angeles', 'HH24:MI') = '19:00' and status = 'registration'
    and format->>'kind' = 'arena' and format->>'variant' = 'american' and entry_cents = 0;
  assert am in (6, 7), 'a week of American Arena events at 7 PM Pacific, free, with house players';
  assert made = n + am, 'the call reports both';
  assert (select count(*) from public.tournaments where kind = 'nightly') = n, 'only the Nightly 7 is kind nightly';
  assert app.format_int('{"join_minutes": 25}', 'join_minutes', 40) = 25, 'format_int reads a number';
  assert app.format_int('{"join_minutes": "x"}', 'join_minutes', 40) = 40, 'format_int falls back';
end $$;
select t.claims('00000000-0000-0000-0000-00000000000b');
set local role authenticated;
select t.throws('select public.ensure_nightly_tournaments(7)', 'permission denied');
reset role;
-- An arena that started ten minutes ago still takes entries; one past its join window does not;
-- an event in rounds that has started never does.
insert into public.tournaments (id, name, status, start_at, reg_opens_at, format) values
  ('11111111-0000-4000-8000-000000000001', 'Arena open', 'running', now() - interval '10 minutes', now() - interval '1 day', '{"kind": "arena", "join_minutes": 40}'),
  ('11111111-0000-4000-8000-000000000002', 'Arena closed', 'running', now() - interval '41 minutes', now() - interval '1 day', '{"kind": "arena", "join_minutes": 40}'),
  ('11111111-0000-4000-8000-000000000003', 'Rounds running', 'running', now() - interval '10 minutes', now() - interval '1 day', '{"rounds": 3}');
select t.claims('00000000-0000-0000-0000-00000000000b');
set local role authenticated;
do $$
declare e public.entries;
begin
  e := public.register_for_tournament('11111111-0000-4000-8000-000000000001');
  assert e.status = 'registered', 'late entry to a running arena';
end $$;
select t.throws($$select public.register_for_tournament('11111111-0000-4000-8000-000000000002')$$, 'registration is not open');
select t.throws($$select public.register_for_tournament('11111111-0000-4000-8000-000000000003')$$, 'registration is not open');
reset role;

\o
select 'all rls tests passed' as result;
rollback;
