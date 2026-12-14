-- Mahjong8 · tournament chat tests. Run after migrations, as a superuser (supabase/tests/run-local-pg.sh does).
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

-- 1 Mei (a week-old account), 2 Kai (signed up today), 3 a guest.
insert into auth.users (id, email, is_anonymous) values
  ('00000000-0000-0000-0000-0000000000c1', 'mei@example.test', false),
  ('00000000-0000-0000-0000-0000000000c2', 'kai@example.test', false),
  ('00000000-0000-0000-0000-0000000000c3', null, true);
update public.profiles set created_at = now() - interval '7 days', display_name = 'Mei' where id = '00000000-0000-0000-0000-0000000000c1';

set local role authenticated;
select ts.claims('00000000-0000-0000-0000-0000000000c1');
do $$
declare r record;
begin
  select * into r from public.post_tournament_chat('  hi   everyone  ');
  assert r.body = 'hi everyone' and r.name = 'Mei' and r.room = public.chat_room_today(), 'posted, tidied';
  begin perform public.post_tournament_chat('again'); assert false, 'too fast';
  exception when raise_exception then assert sqlerrm = 'slow_down'; end;
  begin perform public.post_tournament_chat('see www.spam.com'); assert false, 'links refused';
  exception when raise_exception then assert sqlerrm = 'links_or_words'; end;
  begin perform public.post_tournament_chat(repeat('a', 201)); assert false, 'too long';
  exception when raise_exception then assert sqlerrm = 'too_long'; end;
  begin perform public.post_tournament_chat('   '); assert false, 'empty';
  exception when raise_exception then assert sqlerrm = 'empty'; end;
  begin insert into public.tournament_chat (room, name, body) values (current_date, 'x', 'y'); assert false, 'no direct writes';
  exception when insufficient_privilege then null; end;
  begin perform public.post_house_chat('gus_gotit', 'yo'); assert false, 'players cannot post as house';
  exception when insufficient_privilege then null; end;
end $$;

select ts.claims('00000000-0000-0000-0000-0000000000c3');
do $$ begin
  begin perform public.post_tournament_chat('hello'); assert false, 'guests cannot post';
  exception when raise_exception then assert sqlerrm = 'sign_in'; end;
end $$;
reset role;

-- The game server posts house lines and reads players' messages for replies.
set local role service_role;
do $$ begin
  assert public.post_house_chat('gus_gotit', 'deadass ready') > 0;
  assert (select count(*) from public.chat_from_players(0)) = 1, 'only real players'' messages';
  assert (select name from public.chat_from_players(0)) = 'Mei';
end $$;
reset role;

-- Anyone reads today's room, but not who posted by account.
set local role anon;
select ts.claims(null);
do $$ begin
  assert (select count(*) from public.tournament_chat where room = public.chat_room_today()) = 2;
  begin perform user_id from public.tournament_chat; assert false, 'user ids stay private';
  exception when insufficient_privilege then null; end;
end $$;

reset role;
rollback;
\o
\echo 'tournament chat tests passed'
