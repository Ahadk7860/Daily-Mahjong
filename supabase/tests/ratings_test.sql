-- Mahjong8 · ratings tests. Run after migrations, as a superuser (supabase/tests/run-local-pg.sh does).
-- One transaction, rolled back at the end.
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

-- 1 Mei (shows her rating), 2 Kai (hides it), 3 Lin (new, said "expert").
insert into auth.users (id, email, is_anonymous) values
  ('00000000-0000-0000-0000-0000000000b1', 'mei@example.test', false),
  ('00000000-0000-0000-0000-0000000000b2', 'kai@example.test', false),
  ('00000000-0000-0000-0000-0000000000b3', 'lin@example.test', false);

-- Players set their own preferences, and only theirs.
set local role authenticated;
select ts.claims('00000000-0000-0000-0000-0000000000b2');
select public.set_rating_prefs(false, null);
select ts.claims('00000000-0000-0000-0000-0000000000b3');
select public.set_rating_prefs(null, 'expert');
do $$ begin
  begin perform public.set_rating_prefs(null, 'grandmaster'); assert false, 'unknown experience refused';
  exception when raise_exception then null; end;
  begin perform count(*) from public.ratings_for(array['00000000-0000-0000-0000-0000000000b1'::uuid]); assert false, 'players cannot read the server view';
  exception when insufficient_privilege then null; end;
  begin perform public.save_ratings('x', 'hk', '[]'); assert false, 'players cannot save ratings';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- The game server reads start ratings, saves a match, and a repeat of the same save changes nothing.
set local role service_role;
do $$
declare r record;
begin
  select * into r from public.ratings_for(array['00000000-0000-0000-0000-0000000000b3'::uuid]);
  assert r.rating = 1500 and r.rd = 350 and not r.rated, 'an expert starts at 1500';
  select * into r from public.ratings_for(array['00000000-0000-0000-0000-0000000000b1'::uuid]);
  assert r.rating = 1000 and r.show, 'no answer starts at 1000, shown by default';
  assert public.save_ratings('t1:A-R1-T1', 'hk', '[
    {"user_id":"00000000-0000-0000-0000-0000000000b1","before":1000,"rating":1217,"rd":226.2},
    {"user_id":"00000000-0000-0000-0000-0000000000b2","before":1000,"rating":950,"rd":230}]') = 2;
  assert public.save_ratings('t1:A-R1-T1', 'hk', '[
    {"user_id":"00000000-0000-0000-0000-0000000000b1","before":1000,"rating":1400,"rd":200}]') = 0, 'a repeat is skipped';
  assert public.save_ratings('t1:A-R1-T2', 'hk', '[
    {"user_id":"00000000-0000-0000-0000-0000000000b1","before":1217,"rating":1230,"rd":190}]') = 1;
  select * into r from public.ratings_for(array['00000000-0000-0000-0000-0000000000b1'::uuid]);
  assert r.rating = 1230 and r.matches = 2 and r.rated;
  select * into r from public.ratings_for(array['00000000-0000-0000-0000-0000000000b1'::uuid], 'american');
  assert not r.rated, 'game types are rated apart';
  select * into r from public.ratings_for(array['00000000-0000-0000-0000-0000000000b2'::uuid]);
  assert not r.show, 'Kai hides his rating';
end $$;
reset role;

-- Profile page: visitors see Mei's rating, not Kai's; Kai sees his own, and cannot change his start level once rated.
set local role anon;
select ts.claims(null);
do $$ declare r record; begin
  select * into r from public.profile_rating('00000000-0000-0000-0000-0000000000b1');
  assert r.rating = 1230 and r.provisional and r.matches = 2 and jsonb_array_length(r.recent) = 2;
  assert r.to_unlock is null, 'only the player sees how many games are left';
  assert not exists (select 1 from public.profile_rating('00000000-0000-0000-0000-0000000000b2')), 'hidden ratings stay hidden';
  begin perform * from app.ratings; assert false, 'the table is private';
  exception when insufficient_privilege then null; end;
end $$;
set local role authenticated;
select ts.claims('00000000-0000-0000-0000-0000000000b2');
do $$ begin
  assert (select rating from public.profile_rating('00000000-0000-0000-0000-0000000000b2')) = 950, 'you always see your own';
  assert (select to_unlock from public.profile_rating('00000000-0000-0000-0000-0000000000b2')) = 6, 'rd 230: six more matches';
  assert (select display from public.profile_rating('00000000-0000-0000-0000-0000000000b2')) = 'auto';
  perform public.set_rating_prefs(null, null, 'american');
  assert (select display from public.profile_rating('00000000-0000-0000-0000-0000000000b2')) = 'american';
  assert (select settled_at from public.profile_rating('00000000-0000-0000-0000-0000000000b2')) is null, 'not settled yet';
  begin perform public.set_rating_prefs(null, null, 'riichi'); assert false, 'unknown display refused';
  exception when raise_exception then null; end;
  begin perform public.set_rating_prefs(null, 'new'); assert false, 'start level is fixed once rated';
  exception when raise_exception then null; end;
end $$;

reset role;
rollback;
\o
\echo 'ratings tests passed'
