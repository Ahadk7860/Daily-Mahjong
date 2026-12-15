-- Cloud Mahjong · checks for the 15 Dec 2026 audit fixes: events up to 2,000 players, no stray
-- table rights for browser roles, row-level security on every app table, an index behind every
-- single-column foreign key, and one-minute heartbeats. One transaction, rolled back.
\set ON_ERROR_STOP 1
\o /dev/null
begin;

create schema th;
create function th.check(p_ok boolean, p_what text) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'audit hardening test failed: %', p_what; end if;
end $$;
grant usage on schema th to anon, authenticated;
grant execute on all functions in schema th to anon, authenticated;

-- Event size.
-- The generators make new events at the new size (the scheduled ones are removed first so they have to).
delete from public.tournaments where name in ('Nightly 7', 'American Arena') and start_at > now();
select public.ensure_nightly_tournaments(2);
select public.ensure_american_arenas(2);
select th.check((select count(*) >= 2 and min(max_players) = 2000 from public.tournaments
                 where name in ('Nightly 7', 'American Arena') and start_at > now()), 'new nightly events take 2,000 players');
insert into public.tournaments (name, start_at, reg_opens_at) values ('Default size', now() + interval '1 day', now());
select th.check((select max_players = 2000 from public.tournaments where name = 'Default size'), 'default event size');
do $$
begin
  insert into public.tournaments (name, start_at, reg_opens_at, max_players) values ('Too big', now() + interval '1 day', now(), 2001);
  raise exception 'audit hardening test failed: an event over 2,000 players was accepted';
exception when check_violation then null;
end $$;

-- Table rights and row-level security.
select th.check(not exists (
  select 1 from information_schema.role_table_grants
  where table_schema in ('public', 'app') and grantee in ('anon', 'authenticated')
    and privilege_type in ('TRUNCATE', 'TRIGGER', 'REFERENCES')), 'no truncate, trigger or references for browser roles');
select th.check(not exists (
  select 1 from information_schema.role_table_grants
  where table_schema = 'app' and grantee in ('anon', 'authenticated')), 'no table rights in app for browser roles');
select th.check(not exists (
  select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in ('public', 'app') and c.relkind in ('r', 'p') and not c.relrowsecurity), 'row-level security on every table');
create table app.th_new_table (id int);
select th.check(not has_table_privilege('authenticated', 'app.th_new_table', 'select'), 'a new app table gives browsers nothing');

-- Foreign keys.
select th.check(not exists (
  select 1 from pg_constraint con join pg_class c on c.oid = con.conrelid join pg_namespace n on n.oid = c.relnamespace
  where con.contype = 'f' and n.nspname in ('public', 'app') and array_length(con.conkey, 1) = 1
    and not exists (select 1 from pg_index i where i.indrelid = c.oid and i.indkey[0] = con.conkey[1])), 'every foreign key has an index');

-- Heartbeats: two one-minute ticks and one old 30 second tick are 150 seconds of use.
select public.track('dddddddd-0000-0000-0000-0000000000a1', 'page_view', '/play/', '{}', null, '11111111-0000-0000-0000-0000000000a1');
update public.analytics_events set at = now() - interval '10 minutes' where session_id = '11111111-0000-0000-0000-0000000000a1';
select public.track('dddddddd-0000-0000-0000-0000000000a1', 'heartbeat', '/play/', '{"s":60}', null, '11111111-0000-0000-0000-0000000000a1');
select public.track('dddddddd-0000-0000-0000-0000000000a1', 'heartbeat', '/play/', '{"s":60}', null, '11111111-0000-0000-0000-0000000000a1');
select public.track('dddddddd-0000-0000-0000-0000000000a1', 'heartbeat', '/play/', '{}', null, '11111111-0000-0000-0000-0000000000a1');
select app.analytics_rollup('-infinity');
select th.check((select active_seconds from public.analytics_sessions where session_id = '11111111-0000-0000-0000-0000000000a1') = 150,
  'active time from one-minute and old heartbeats');

-- Chat: a new line is broadcast once on today's private channel, and browsers may listen but not send.
insert into public.tournament_chat (room, name, body) values (public.chat_room_today(), 'Lin', 'gl all');
select th.check((select count(*) = 1 from realtime.messages m
  where m.topic = 'tchat:' || public.chat_room_today()::text and m.event = 'msg' and m.private
    and m.payload ->> 'body' = 'gl all' and m.payload ->> 'name' = 'Lin' and (m.payload ->> 'id') ~ '^[0-9]+$'
    and not m.payload ? 'user_id'), 'a chat line is broadcast with its public fields only');
select th.check((select count(*) = 1 and bool_and(cmd = 'SELECT') from pg_policies where schemaname = 'realtime' and tablename = 'messages'),
  'browsers can listen on realtime.messages and nothing else');
set local role anon;
select set_config('realtime.topic', 'tchat:' || public.chat_room_today()::text, true);
select th.check((select count(*) = 1 from realtime.messages), 'a visitor may hear the chat channel');
select set_config('realtime.topic', 'room:other', true);
select th.check((select count(*) = 0 from realtime.messages), 'a visitor hears no other channel');
do $$
begin
  insert into realtime.messages (topic, event, payload, private) values ('tchat:2026-12-15', 'msg', '{}', true);
  raise exception 'audit hardening test failed: a visitor sent to the chat channel';
exception when insufficient_privilege then null;
end $$;
reset role;

rollback;
