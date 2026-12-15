-- Mahjong8 · faan figures are Hong Kong only. American hands put the card value (25-60+ points) in
-- result.faan; those must not become a player's "biggest hand" or "average win". Run after
-- migrations, as a superuser (supabase/tests/run-local-pg.sh does). One transaction, rolled back.
\set ON_ERROR_STOP 1
\o /dev/null
begin;

insert into auth.users (id, email, is_anonymous) values
  ('00000000-0000-0000-0000-0000000000e1', 'ak@example.test', false);

insert into public.games (id, kind, rules) values
  ('00000000-0000-0000-0000-0000000000e2', 'room', '{}'),
  ('00000000-0000-0000-0000-0000000000e3', 'room', '{"variant": "american"}');
insert into public.game_seats (game_id, seat, user_id, bot_level) values
  ('00000000-0000-0000-0000-0000000000e2', 0, '00000000-0000-0000-0000-0000000000e1', null),
  ('00000000-0000-0000-0000-0000000000e2', 1, null, 2),
  ('00000000-0000-0000-0000-0000000000e2', 2, null, 2),
  ('00000000-0000-0000-0000-0000000000e2', 3, null, 2),
  ('00000000-0000-0000-0000-0000000000e3', 0, '00000000-0000-0000-0000-0000000000e1', null),
  ('00000000-0000-0000-0000-0000000000e3', 1, null, 2),
  ('00000000-0000-0000-0000-0000000000e3', 2, null, 2),
  ('00000000-0000-0000-0000-0000000000e3', 3, null, 2);

do $$
begin
  -- A 7-faan Hong Kong win, then a 60-point American win and a 50-point American win.
  perform public.record_hand('00000000-0000-0000-0000-0000000000e2', 1, 'hk1',
    encode(sha256('hk1'::bytea), 'hex'), '1.0.0', 0::smallint, 0::smallint, '[]',
    '{"winner": 0, "self_draw": false, "discarder": 3, "faan": 7}', array[192, 0, 0, -192]);
  perform public.record_hand('00000000-0000-0000-0000-0000000000e3', 1, 'am1',
    encode(sha256('am1'::bytea), 'hex'), 'american-1.0.0', 0::smallint, 0::smallint, '[]',
    '{"winner": 0, "self_draw": false, "discarder": 1, "faan": 60}', array[240, -120, -60, -60]);
  perform public.record_hand('00000000-0000-0000-0000-0000000000e3', 2, 'am2',
    encode(sha256('am2'::bytea), 'hex'), 'american-1.0.0', 0::smallint, 0::smallint, '[]',
    '{"winner": 0, "self_draw": false, "discarder": 1, "faan": 50}', array[200, -100, -50, -50]);

  assert (select hands || '/' || wins || '/' || biggest_faan || '/' || total_faan || '/' || faan_wins
          from public.player_stats where user_id = '00000000-0000-0000-0000-0000000000e1')
         = '3/3/7/7/1', 'American wins count as wins but not as faan: '
         || (select row_to_json(s)::text from public.player_stats s
             where user_id = '00000000-0000-0000-0000-0000000000e1');

  assert (select biggest_faan || '/' || faan_wins from public.profile_stats('00000000-0000-0000-0000-0000000000e1'))
         = '7/1', 'profile_stats returns Hong Kong faan and faan_wins';
end $$;

update public.profiles set games_visibility = 'everyone', stats_visibility = 'everyone'
  where id = '00000000-0000-0000-0000-0000000000e1';
update public.games set status = 'finished', ended_at = now()
  where id in ('00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-0000000000e3');
do $$
begin
  assert (select best_faan from public.profile_games('00000000-0000-0000-0000-0000000000e1')
          where game_id = '00000000-0000-0000-0000-0000000000e3') = 0, 'American game has no faan best';
  assert (select best_faan from public.profile_games('00000000-0000-0000-0000-0000000000e1')
          where game_id = '00000000-0000-0000-0000-0000000000e2') = 7, 'Hong Kong game keeps its faan best';
end $$;

rollback;
\o
\echo 'faan stats tests passed'
