-- Mahjong8 · house player profile tests. Run after migrations, as a superuser (supabase/tests/run-local-pg.sh does).
-- One transaction, rolled back at the end.
\set ON_ERROR_STOP 1
\o /dev/null
begin;

-- The game server saves results; a retry of the same match changes nothing.
set local role service_role;
do $$
declare n int;
begin
  n := public.save_house_results('[
    {"name":"auntie_wendy","match_key":"quick:QABC:1","kind":"quick","place":1,"points":40,"hands":4,"wins":2,"self_draws":1,"best_faan":6,"total_faan":9,"opponents":["kowloonkit","Mei"]},
    {"name":"kowloonkit","match_key":"quick:QABC:1","kind":"quick","place":3,"points":-20,"hands":4,"deal_ins":1,"opponents":["auntie_wendy","Mei"]},
    {"name":"auntie_wendy","match_key":"t:EV1:R1","kind":"tournament","played_at":"2026-11-01T03:00:00Z","place":2,"points":10,"hands":4,"wins":1,"best_faan":3,"total_faan":3}
  ]'::jsonb);
  assert n = 3, 'three new rows';
  n := public.save_house_results('[{"name":"auntie_wendy","match_key":"quick:QABC:1","kind":"quick","place":4,"points":-99,"hands":4}]'::jsonb);
  assert n = 0, 'a retry adds nothing';
  assert public.house_results_count() = 3;
end $$;

-- Anyone reads a profile; the figures add up; the newest game comes first.
set local role anon;
do $$
declare p jsonb;
begin
  p := public.house_profile('Auntie_Wendy');
  assert p->>'name' = 'auntie_wendy' and (p->>'matches')::int = 2 and (p->>'firsts')::int = 1, 'matches and firsts';
  assert (p->'stats'->>'hands')::int = 8 and (p->'stats'->>'wins')::int = 3 and (p->'stats'->>'biggest_faan')::int = 6, 'figures';
  assert p->'games'->0->>'match_key' = 'quick:QABC:1', 'newest first';
  assert public.house_profile('nobody_here') is null, 'unknown name: nothing';
  begin perform public.save_house_results('[]'::jsonb); assert false, 'visitors cannot write';
  exception when insufficient_privilege then null; end;
end $$;

-- A real player cannot take a house player's name; any other name is fine.
reset role;
insert into auth.users (id, email, is_anonymous) values ('00000000-0000-0000-0000-0000000000d1', 'pat@example.test', false);
do $$
begin
  begin
    update public.profiles set display_name = 'Auntie_Wendy' where id = '00000000-0000-0000-0000-0000000000d1';
    assert false, 'a house name is refused';
  exception when unique_violation then null; end;
  update public.profiles set display_name = 'Pat' where id = '00000000-0000-0000-0000-0000000000d1';
end $$;

rollback;
\o
\echo house profiles: all checks passed
