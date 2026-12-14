-- Mahjong8 · usernames, friends and mailbox tests. Run after migrations, as a superuser
-- (supabase/tests/run-local-pg.sh does). One transaction, rolled back at the end.
\set ON_ERROR_STOP 1
\o /dev/null
begin;

create schema t;
grant usage on schema t to anon, authenticated, service_role;
create function t.claims(p_sub uuid, p_anon boolean default false, p_aal text default 'aal1', p_role text default 'authenticated')
returns void language sql as $$
  select set_config('request.jwt.claims',
    jsonb_build_object('sub', p_sub, 'role', p_role, 'is_anonymous', p_anon, 'aal', p_aal)::text, true)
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
-- Act as a player for the statements that follow.
create function t.as_user(p_sub uuid, p_anon boolean default false) returns void language plpgsql as $$
begin
  perform t.claims(p_sub, p_anon);
end $$;
grant execute on all functions in schema t to anon, authenticated, service_role;

-- Players: 1 Mei, 2 Kai, 3 Lin, 4 a guest, 5 staff.
insert into auth.users (id, email, is_anonymous) values
  ('00000000-0000-0000-0000-000000000001', 'mei@example.test', false),
  ('00000000-0000-0000-0000-000000000002', 'kai@example.test', false),
  ('00000000-0000-0000-0000-000000000003', 'lin@example.test', false),
  ('00000000-0000-0000-0000-000000000004', null, true),
  ('00000000-0000-0000-0000-000000000005', 'staff@example.test', false);
insert into public.user_roles (user_id, role) values ('00000000-0000-0000-0000-000000000005', 'admin');
update public.profiles set is_guest = false where id <> '00000000-0000-0000-0000-000000000004';

-- ---------- usernames ----------
select t.claims('00000000-0000-0000-0000-000000000001');
set local role authenticated;
update public.profiles set display_name = 'Mei-Wong' where id = '00000000-0000-0000-0000-000000000001';
do $$ begin
  assert (select display_name from public.profiles where id = '00000000-0000-0000-0000-000000000001') = 'Mei-Wong', 'dashes are allowed';
  assert (select name_changed_at from public.profiles where id = '00000000-0000-0000-0000-000000000001') is null,
    'leaving the generated name does not use up the change';
  assert public.username_available('Mei-Wong') = 'ok', 'your own name is available to you';
  assert public.username_available('Fresh-Name') = 'ok';
  assert public.username_available('has_underscore') = 'invalid';
  assert public.username_available('-lead') = 'invalid';
  assert public.username_available('trail-') = 'invalid';
  assert public.username_available('dou--ble') = 'invalid';
  assert public.username_available('ab') = 'ok', 'two characters are enough';
  assert public.username_available('Q') = 'ok', 'one character is enough';
  assert public.username_available('7') = 'ok', 'a single digit too';
  assert public.username_available('') = 'invalid', 'empty is not a name';
  assert public.username_available('-') = 'invalid', 'a lone dash is not a name';
  assert public.username_available('seventeen-chars-x') = 'invalid';
  assert public.username_available('Ad-m1n') = 'not_allowed', 'dashes do not hide a blocked word';
end $$;
select t.throws($$update public.profiles set display_name = 'Mei_Wong' where id = '00000000-0000-0000-0000-000000000001'$$, 'display_name_format');
select t.throws($$update public.profiles set display_name = 'Mei Wong' where id = '00000000-0000-0000-0000-000000000001'$$, 'display_name_format');
select t.throws($$update public.profiles set name_changed_at = now() where id = '00000000-0000-0000-0000-000000000001'$$, 'permission denied');
-- First real change is allowed and starts the 30 days; a change of capitals only is always free.
update public.profiles set display_name = 'Mei-W' where id = '00000000-0000-0000-0000-000000000001';
update public.profiles set display_name = 'MEI-W' where id = '00000000-0000-0000-0000-000000000001';
select t.throws($$update public.profiles set display_name = 'Mei-Again' where id = '00000000-0000-0000-0000-000000000001'$$, 'username change limit');
-- The name Mei gave up is held for her: Kai cannot take it, Mei could.
select t.claims('00000000-0000-0000-0000-000000000002');
do $$ begin
  assert public.username_available('mei-wong') = 'taken', 'a released name is held';
  assert public.username_available('MEI-w') = 'taken', 'names are unique ignoring capitals';
end $$;
select t.throws($$update public.profiles set display_name = 'Mei-Wong' where id = '00000000-0000-0000-0000-000000000002'$$, 'held');
select t.throws($$update public.profiles set display_name = 'mei-w' where id = '00000000-0000-0000-0000-000000000002'$$, 'profiles_display_name_key');
update public.profiles set display_name = 'Kai' where id = '00000000-0000-0000-0000-000000000002';
reset role;
-- After 30 days Mei may change again; after 14 the held name is free.
update public.profiles set name_changed_at = now() - interval '31 days' where id = '00000000-0000-0000-0000-000000000001';
update app.held_names set until = now() - interval '1 minute';
select t.claims('00000000-0000-0000-0000-000000000003');
set local role authenticated;
update public.profiles set display_name = 'Mei-Wong' where id = '00000000-0000-0000-0000-000000000003';
update public.profiles set display_name = 'Lin' where id = '00000000-0000-0000-0000-000000000003';
reset role;
update public.profiles set name_changed_at = null where id = '00000000-0000-0000-0000-000000000003';
select t.claims('00000000-0000-0000-0000-000000000001');
set local role authenticated;
update public.profiles set display_name = 'Mei' where id = '00000000-0000-0000-0000-000000000001';

-- ---------- friend requests ----------
select t.throws($$select public.send_friend_request('Nobody-Here')$$, 'no player has that username');
select t.throws($$select public.send_friend_request('mei')$$, 'your own username');
do $$ begin
  assert public.send_friend_request(' kai ') = 'sent', 'request by username, any capitals';
  assert public.send_friend_request('Kai') = 'sent', 'asking twice changes nothing';
  assert (select count(*) from public.friend_requests) = 1, 'I see the request I sent';
  assert (select count(*) from public.my_friend_requests() where not incoming and display_name = 'Kai') = 1;
  assert (select count(*) from public.mail) = 0, 'I do not see Kai''s mail';
end $$;
select t.throws($$insert into public.friendships values ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002')$$, 'permission denied');
select t.throws($$select app.make_friends('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002')$$, 'permission denied');
select t.throws($$insert into public.mail (user_id, kind) values ('00000000-0000-0000-0000-000000000002', 'event')$$, 'permission denied');

-- A guest cannot use friends at all.
select t.claims('00000000-0000-0000-0000-000000000004', true);
select t.throws($$select public.send_friend_request('Kai')$$, 'guest accounts cannot do this');

-- Kai sees one unread letter and accepts.
select t.claims('00000000-0000-0000-0000-000000000002');
do $$
declare m record;
begin
  assert public.mail_unread_count() = 1, 'one unread';
  select * into m from public.my_mail() limit 1;
  assert m.kind = 'friend_request' and m.from_name = 'Mei' and m.done_at is null, 'the request is in the mailbox';
  assert public.answer_friend_request((m.data ->> 'request_id')::bigint, true) = 'accepted';
  assert (select count(*) from public.my_friends() where display_name = 'Mei') = 1, 'now friends';
  assert public.mail_unread_count() = 0, 'answering marks it read';
  assert (select done_at is not null from public.my_mail() limit 1), 'and done';
end $$;
select t.throws($$select public.answer_friend_request(1, true)$$, 'no longer open');
select t.claims('00000000-0000-0000-0000-000000000001');
do $$ begin
  assert (select count(*) from public.my_friends() where display_name = 'Kai') = 1, 'friends on both sides';
  assert (select kind from public.my_mail() limit 1) = 'friend_accepted', 'Mei is told';
  assert public.send_friend_request('Kai') = 'already_friends';
  assert public.mark_mail_read() = 1, 'mark all read';
  assert public.mail_unread_count() = 0, 'none left unread';
end $$;

-- Lin asks Mei; Mei asking Lin back is a yes.
select t.claims('00000000-0000-0000-0000-000000000003');
do $$ begin assert public.send_friend_request('Mei') = 'sent'; end $$;
select t.claims('00000000-0000-0000-0000-000000000001');
do $$ begin
  assert public.send_friend_request('Lin') = 'accepted', 'crossing requests make friends';
  assert (select count(*) from public.my_friends()) = 2;
end $$;

-- Remove, then decline: the asker is told nothing and cannot nag.
do $$ begin
  perform public.remove_friend('00000000-0000-0000-0000-000000000003');
  assert (select count(*) from public.my_friends()) = 1, 'removed';
end $$;
select t.claims('00000000-0000-0000-0000-000000000003');
do $$ begin assert public.send_friend_request('Mei') = 'sent'; end $$;
select t.claims('00000000-0000-0000-0000-000000000001');
do $$
declare v_id bigint;
begin
  select id into v_id from public.my_friend_requests() where incoming;
  assert public.answer_friend_request(v_id, false) = 'declined';
end $$;
select t.claims('00000000-0000-0000-0000-000000000003');
do $$ begin
  assert (select count(*) from public.my_mail()) = 1, 'Lin gets no letter about the decline (only the earlier yes)';
  assert public.send_friend_request('Mei') = 'sent', 'asking again looks the same';
end $$;
select t.claims('00000000-0000-0000-0000-000000000001');
do $$ begin
  assert (select count(*) from public.my_friend_requests() where incoming) = 0, 'but nothing reaches Mei for 30 days';
end $$;

-- Cancel: the letter disappears from the other mailbox.
do $$ begin perform public.remove_friend('00000000-0000-0000-0000-000000000002'); end $$;
do $$
declare v_id bigint;
begin
  assert public.send_friend_request('Kai') = 'sent';
  select id into v_id from public.my_friend_requests() where not incoming;
  perform public.cancel_friend_request(v_id);
end $$;
select t.claims('00000000-0000-0000-0000-000000000002');
do $$ begin
  assert (select count(*) from public.my_mail() where kind = 'friend_request' and done_at is null) = 0, 'cancelled request is gone';
end $$;

-- "Nobody may send me requests."
update public.profiles_private set friend_requests = 'nobody' where user_id = '00000000-0000-0000-0000-000000000002';
select t.throws($$update public.profiles_private set friend_requests = 'friends' where user_id = '00000000-0000-0000-0000-000000000002'$$, 'pp_friend_requests_choice');
select t.claims('00000000-0000-0000-0000-000000000001');
select t.throws($$select public.send_friend_request('Kai')$$, 'not taking friend requests');
select t.claims('00000000-0000-0000-0000-000000000002');
update public.profiles_private set friend_requests = 'everyone' where user_id = '00000000-0000-0000-0000-000000000002';

-- ---------- table invites ----------
select t.claims('00000000-0000-0000-0000-000000000001');
do $$ begin assert public.send_friend_request('Kai') = 'sent'; end $$;
select t.throws($$select public.invite_friend_to_table('00000000-0000-0000-0000-000000000002', 'ABCD12')$$, 'only invite friends');
select t.claims('00000000-0000-0000-0000-000000000002');
do $$ begin perform public.answer_friend_request((select id from public.my_friend_requests() where incoming), true); end $$;
select t.claims('00000000-0000-0000-0000-000000000001');
select t.throws($$select public.invite_friend_to_table('00000000-0000-0000-0000-000000000002', 'abc; drop')$$, 'not a table code');
do $$ begin
  perform public.invite_friend_to_table('00000000-0000-0000-0000-000000000002', 'ABCD12');
  perform public.invite_friend_to_table('00000000-0000-0000-0000-000000000002', 'ABCD12');
end $$;
select t.claims('00000000-0000-0000-0000-000000000002');
do $$ begin
  assert (select count(*) from public.my_mail() where kind = 'table_invite' and data ->> 'room' = 'ABCD12' and expires_at > now()) = 1,
    'one open invite per friend and table';
end $$;

-- ---------- blocking ----------
do $$ begin
  perform public.block_player('00000000-0000-0000-0000-000000000001');
  assert (select count(*) from public.my_friends()) = 0, 'blocking ends the friendship';
  assert (select count(*) from public.my_mail() where kind = 'table_invite') = 0, 'and clears their invites';
  assert (select count(*) from public.my_blocks() where display_name = 'Mei') = 1;
end $$;
select t.throws($$select public.send_friend_request('Mei')$$, 'you have blocked this player');
select t.claims('00000000-0000-0000-0000-000000000001');
do $$ begin
  assert (select count(*) from public.blocks) = 0, 'Mei cannot see that she is blocked';
  assert public.send_friend_request('Kai') = 'sent', 'a blocked player is told nothing';
end $$;
select t.throws($$select public.invite_friend_to_table('00000000-0000-0000-0000-000000000002', 'ABCD12')$$, 'only invite friends');
select t.claims('00000000-0000-0000-0000-000000000002');
do $$ begin
  assert (select count(*) from public.my_friend_requests()) = 0, 'and nothing arrives';
  perform public.unblock_player('00000000-0000-0000-0000-000000000001');
  assert (select count(*) from public.my_blocks()) = 0;
end $$;

-- ---------- special events ----------
select t.throws($$select public.send_event_mail('Lunar New Year Cup', 'Join us', '/tournaments/')$$, 'not allowed');
select t.claims('00000000-0000-0000-0000-000000000005');
select t.throws($$select public.send_event_mail('Lunar New Year Cup', 'Join us', 'https://evil.example/')$$, 'page on this site');
do $$ begin
  assert public.send_event_mail('Lunar New Year Cup', 'A special night with a bigger prize.', '/tournaments/', now() + interval '3 days') = 4,
    'every full account gets it, guests do not';
end $$;
select t.claims('00000000-0000-0000-0000-000000000003');
do $$
declare m record;
begin
  select * into m from public.my_mail() where kind = 'event';
  assert m.data ->> 'title' = 'Lunar New Year Cup' and m.from_user is null, 'event mail arrives';
  assert public.mail_unread_count() >= 1;
end $$;
select t.claims('00000000-0000-0000-0000-000000000004', true);
do $$ begin assert (select count(*) from public.my_mail()) = 0, 'no event mail for guests'; end $$;

-- ---------- limits ----------
reset role;
insert into auth.users (id, email, is_anonymous)
select ('10000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p' || g || '@example.test', false from generate_series(1, 21) g;
update public.profiles set is_guest = false, display_name = 'Bulk-' || right(id::text, 2) where id::text like '10000000-%';
select t.claims('00000000-0000-0000-0000-000000000003');
set local role authenticated;
do $$ begin
  for g in 1..20 loop perform public.send_friend_request('Bulk-' || lpad(g::text, 2, '0')); end loop;
end $$;
select t.throws($$select public.send_friend_request('Bulk-21')$$, 'too many requests');
reset role;

-- ---------- one-character names ----------
-- The bulk players have no change on record, so they may rename at once.
select t.claims('10000000-0000-0000-0000-000000000021');
set local role authenticated;
update public.profiles set display_name = 'Z' where id = '10000000-0000-0000-0000-000000000021';
reset role;
select t.claims('10000000-0000-0000-0000-000000000020');
set local role authenticated;
do $$ begin
  assert public.username_available('z') = 'taken', 'a one-character name is unique ignoring capitals';
end $$;
select t.throws($$update public.profiles set display_name = 'z' where id = '10000000-0000-0000-0000-000000000020'$$, 'profiles_display_name_key');
update public.profiles set display_name = '9' where id = '10000000-0000-0000-0000-000000000020';
do $$ begin
  assert public.send_friend_request('z') = 'sent', 'a one-character name can be found and asked';
end $$;
reset role;

-- ---------- the one-time conversion of old names ----------
do $$ begin
  assert app.username_shape_ok('A-b-c') and not app.username_shape_ok('a_b') and app.username_shape_ok('ab') and app.username_shape_ok('x')
    and not app.username_shape_ok(''), 'shape rule';
end $$;

\o
select 'all friends and mailbox tests passed' as result;
rollback;
