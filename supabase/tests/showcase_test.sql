-- Mahjong8 · profile showcase and visibility tests. Run after migrations, as a superuser
-- (supabase/tests/run-local-pg.sh does). One transaction, rolled back at the end.
\set ON_ERROR_STOP 1
\o /dev/null
begin;

create schema ts;
grant usage on schema ts to anon, authenticated;
create function ts.claims(p_sub uuid) returns void language sql as $$
  select set_config('request.jwt.claims',
    case when p_sub is null then '{"role":"anon"}'
         else jsonb_build_object('sub', p_sub, 'role', 'authenticated')::text end, true)
$$;
grant execute on all functions in schema ts to anon, authenticated;

-- 1 Mei (owner), 2 Kai (friend), 3 Lin (stranger), 4 Bo (blocked by Mei).
insert into auth.users (id, email, is_anonymous) values
  ('00000000-0000-0000-0000-0000000000a1', 'mei@example.test', false),
  ('00000000-0000-0000-0000-0000000000a2', 'kai@example.test', false),
  ('00000000-0000-0000-0000-0000000000a3', 'lin@example.test', false),
  ('00000000-0000-0000-0000-0000000000a4', 'bo@example.test', false);
insert into public.friendships (user_a, user_b) values
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a2');
insert into public.blocks (blocker, blocked) values
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a4');
update public.player_stats set hands = 40, wins = 11, biggest_faan = 8
  where user_id = '00000000-0000-0000-0000-0000000000a1';

-- A finished game: Mei in seat 2 won a 6-faan hand; Kai in seat 0 won a 3-faan hand.
insert into public.games (id, kind, status, ended_at)
  values ('00000000-0000-0000-0000-0000000000f1', 'room', 'finished', now());
insert into public.game_seats (game_id, seat, user_id, bot_level, final_points) values
  ('00000000-0000-0000-0000-0000000000f1', 0, '00000000-0000-0000-0000-0000000000a2', null, -10),
  ('00000000-0000-0000-0000-0000000000f1', 1, null, 2, -20),
  ('00000000-0000-0000-0000-0000000000f1', 2, '00000000-0000-0000-0000-0000000000a1', null, 40),
  ('00000000-0000-0000-0000-0000000000f1', 3, null, 3, -10);
insert into public.hands (game_id, hand_no, seed, seed_hash, engine_version, dealer, round_wind, actions, result, deltas) values
  ('00000000-0000-0000-0000-0000000000f1', 1, 's1', repeat('a', 64), 't', 0, 0, '[]', '{"winner":2,"faan":6}', array[-2,-2,6,-2]),
  ('00000000-0000-0000-0000-0000000000f1', 2, 's2', repeat('b', 64), 't', 0, 0, '[]', '{"winner":0,"faan":3}', array[3,-1,-1,-1]);

-- Defaults: stats for everyone, games for friends.
do $$ begin
  assert (select showcase from public.profiles where id = '00000000-0000-0000-0000-0000000000a1')
    = array['best_hand','hands_won','best_streak'], 'default showcase';
end $$;

set local role anon;
select ts.claims(null);
do $$ begin
  assert (select hands from public.profile_stats('00000000-0000-0000-0000-0000000000a1')) = 40, 'visitors see public stats';
  assert not exists (select 1 from public.profile_games('00000000-0000-0000-0000-0000000000a1')), 'visitors do not see friends-only games';
end $$;

set local role authenticated;
select ts.claims('00000000-0000-0000-0000-0000000000a3');
do $$ begin
  assert (select wins from public.profile_stats('00000000-0000-0000-0000-0000000000a1')) = 11, 'strangers see public stats';
  assert not exists (select 1 from public.profile_games('00000000-0000-0000-0000-0000000000a1')), 'strangers do not see friends-only games';
  assert not exists (select 1 from public.player_stats where user_id = '00000000-0000-0000-0000-0000000000a1'), 'the table itself stays private';
end $$;

select ts.claims('00000000-0000-0000-0000-0000000000a2');
do $$
declare r record;
begin
  select * into r from public.profile_games('00000000-0000-0000-0000-0000000000a1');
  assert r.my_seat = 2, 'friends see games';
  assert r.best_faan = 6, 'best hand counts only the owner''s wins';
  assert r.hands_played = 2;
  assert jsonb_array_length(r.seats) = 4;
  assert r.seats->2->>'name' is not null;
end $$;

select ts.claims('00000000-0000-0000-0000-0000000000a4');
do $$ begin
  assert not exists (select 1 from public.profile_stats('00000000-0000-0000-0000-0000000000a1')), 'blocked players see nothing';
end $$;

-- Owner changes the showcase and hides everything.
select ts.claims('00000000-0000-0000-0000-0000000000a1');
update public.profiles set showcase = array['awards','hands_won'], stats_visibility = 'only_me', games_visibility = 'everyone'
  where id = '00000000-0000-0000-0000-0000000000a1';
do $$ begin
  assert (select hands from public.profile_stats('00000000-0000-0000-0000-0000000000a1')) = 40, 'you always see your own';
end $$;
do $$ begin
  update public.profiles set showcase = array['a','b'] where id = '00000000-0000-0000-0000-0000000000a1';
  raise exception 'unknown showcase item was accepted';
exception when check_violation then null;
end $$;
do $$ begin
  update public.profiles set showcase = array['awards','hands_won','win_rate','best_hand'] where id = '00000000-0000-0000-0000-0000000000a1';
  raise exception 'four showcase items were accepted';
exception when check_violation then null;
end $$;
do $$ begin
  update public.profiles set stats_visibility = 'nobody' where id = '00000000-0000-0000-0000-0000000000a1';
  raise exception 'bad visibility was accepted';
exception when check_violation then null;
end $$;

select ts.claims('00000000-0000-0000-0000-0000000000a3');
do $$ begin
  assert not exists (select 1 from public.profile_stats('00000000-0000-0000-0000-0000000000a1')), 'only-me stats are hidden';
  assert exists (select 1 from public.profile_games('00000000-0000-0000-0000-0000000000a1')), 'everyone games are shown';
end $$;
do $$ begin
  update public.profiles set stats_visibility = 'everyone' where id = '00000000-0000-0000-0000-0000000000a1';
  assert (select stats_visibility from public.profiles where id = '00000000-0000-0000-0000-0000000000a1') = 'only_me',
    'nobody else can change it';
end $$;

reset role;
rollback;
\o
\echo 'showcase tests passed'
