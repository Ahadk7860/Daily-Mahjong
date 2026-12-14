-- Cloud Mahjong · house players (bots that fill official events). Run after migrations, as a superuser
-- (supabase/tests/run-local-pg.sh does). One transaction, rolled back at the end.
\set ON_ERROR_STOP 1
\o /dev/null
begin;

do $$
declare
  s int; e int; f int; c int; prev int; h numeric;
  t0 timestamptz := '2027-01-10 03:00:00+00';
begin
  -- Every seed: 5-20 more than three days out, at least 10 and at most 30 in the last three days, never falling.
  for s in select generate_series(0, 2000, 7) loop
    e := app.house_count(s, t0, t0 - interval '5 days');
    assert e between 5 and 20, format('early count %s for seed %s', e, s);
    assert app.house_count(s, t0, t0 - interval '30 days') = e, 'early count is fixed';
    f := app.house_count(s, t0, t0);
    assert f between 10 and 30 and f >= e, format('final count %s for seed %s', f, s);
    prev := 0;
    for h in select generate_series(72, 0, -3) loop
      c := app.house_count(s, t0, t0 - make_interval(secs => h * 3600));
      assert c between 10 and 30, format('count %s at %s h for seed %s', c, h, s);
      assert c >= prev, 'count never falls';
      prev := c;
    end loop;
    assert app.house_count(s, t0, t0 + interval '10 minutes') = f, 'running event shows the final count';
  end loop;
  -- Seeds give different nights.
  assert (select count(distinct app.house_count(x, t0, t0)) from generate_series(0, 500) x) >= 15, 'counts vary night to night';
end $$;

-- tournament_field: a nightly row with no sign-ups still shows players; switching house players off shows 0.
do $$
declare tid uuid; r record;
begin
  insert into public.tournaments (name, kind, status, start_at, reg_opens_at, house_seed, format)
  values ('Test night', 'nightly', 'registration', now() + interval '1 day', now(), 123, '{"kind":"arena"}')
  returning id into tid;
  select * into r from public.tournament_field(tid);
  assert r.registered = 0, 'no real players';
  assert r.house between 10 and 30 and r.players = r.house, format('house players shown: %s', r.house);
  update public.tournaments set house_fill = false where id = tid;
  select * into r from public.tournament_field(tid);
  assert r.house = 0 and r.players = 0, 'house fill off';
  update public.tournaments set house_fill = true, kind = 'custom' where id = tid;
  assert (select house from public.tournament_field(tid)) = 0, 'no house players in player-made events';
end $$;

-- Anonymous visitors can read the counts; only the game server can read player levels.
set local role anon;
do $$ begin
  perform * from public.tournament_field((select id from public.tournaments limit 1));
  begin
    perform * from public.player_levels(array[gen_random_uuid()]);
    raise exception 'player_levels should be refused for anon';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- A player with no hands is a Beginner.
do $$ begin
  assert (select level from public.player_levels(array['00000000-0000-0000-0000-00000000ffff'::uuid])) = 0, 'new player is Beginner';
end $$;

\o
\echo 'house players tests passed'
rollback;
