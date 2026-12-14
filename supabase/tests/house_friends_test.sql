-- Friend requests to house players: kept, never answered, cancellable. One transaction, rolled back.
\set ON_ERROR_STOP 1
\o /dev/null
begin;
create schema t;
grant usage on schema t to anon, authenticated, service_role;
create function t.as_user(p_sub uuid, p_anon boolean default false) returns void language sql as $$
  select set_config('request.jwt.claims',
    jsonb_build_object('sub', p_sub, 'role', 'authenticated', 'is_anonymous', p_anon, 'aal', 'aal1')::text, true)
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
grant execute on all functions in schema t to anon, authenticated, service_role;

insert into auth.users (id, email, is_anonymous) values
  ('00000000-0000-0000-0000-0000000000a1', 'hf1@example.test', false),
  ('00000000-0000-0000-0000-0000000000a2', null, true);
update public.profiles set is_guest = false where id = '00000000-0000-0000-0000-0000000000a1';

set local role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000a1');
do $$ begin
  if public.send_house_friend_request('Gwen.Green') <> 'sent' then raise exception 'send failed'; end if;
  if public.send_house_friend_request('gwen.green') <> 'sent' then raise exception 'resend failed'; end if;
  if (select count(*) from public.my_house_friend_requests()) <> 1 then raise exception 'expected one waiting request'; end if;
  if (select name from public.my_house_friend_requests()) <> 'gwen.green' then raise exception 'name not kept lowercase'; end if;
end $$;
select t.throws($$select public.send_house_friend_request('not_a_house_player')$$, 'no player has that username');
-- Never accepted: no friendship appears.
do $$ begin
  if exists (select 1 from public.my_friends()) then raise exception 'house request became a friendship'; end if;
end $$;
select public.cancel_house_friend_request('gwen.green');
do $$ begin
  if exists (select 1 from public.my_house_friend_requests()) then raise exception 'cancel did not remove it'; end if;
end $$;
-- Guests cannot send.
select t.as_user('00000000-0000-0000-0000-0000000000a2', true);
select t.throws($$select public.send_house_friend_request('gwen.green')$$, 'guest');
reset role;
-- Players cannot read the table directly.
set local role authenticated;
select t.throws($$select * from app.house_friend_requests$$, 'permission denied');
reset role;

\o
select 'house friends: all checks passed';
rollback;
