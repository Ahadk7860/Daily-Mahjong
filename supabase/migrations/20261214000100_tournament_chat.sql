-- Tonight's tournament chat, on the Tournaments page.
--
-- One room per day (the Los Angeles date), so the chat starts fresh at midnight Pacific. Anyone can read
-- today's room; signed-in players (not guests) post through post_tournament_chat(), which checks the
-- message and the pace. House players' lines are posted by the game server (post_house_chat). Rows keep
-- the poster's name as it was, and the server's user id only for real players. Old rooms are deleted
-- after 30 days (purge_tournament_chat(), called by the game server once a day).

create table public.tournament_chat (
  id          bigint generated always as identity primary key,
  room        date not null,
  user_id     uuid references public.profiles (id) on delete cascade,
  name        text not null check (length(name) between 1 and 24),
  body        text not null check (length(body) between 1 and 200),
  created_at  timestamptz not null default now()
);
create index tournament_chat_room on public.tournament_chat (room, id);
create index tournament_chat_user on public.tournament_chat (user_id, created_at desc) where user_id is not null;

alter table public.tournament_chat enable row level security;
create policy tournament_chat_read on public.tournament_chat for select using (true);
revoke all on public.tournament_chat from public, anon, authenticated;
grant select (id, room, name, body, created_at) on public.tournament_chat to anon, authenticated;
grant select, insert, delete on public.tournament_chat to service_role;

-- Today's room: the date in Los Angeles.
create function public.chat_room_today() returns date
language sql stable set search_path = '' as $$ select (now() at time zone 'America/Los_Angeles')::date $$;
grant execute on function public.chat_room_today() to anon, authenticated, service_role;

-- Words that are not allowed in the chat (kept short; whole words, any case).
create function app.chat_blocked(p_body text) returns boolean
language sql immutable set search_path = '' as $$
  select p_body ~* '(https?://|www\.|\.(com|net|org|io|gg|ly)\M)'
      or p_body ~* '\m(fuck|shit|cunt|bitch|nigg\w*|fag\w*|retard\w*|kys)\M'
$$;

-- A signed-in player posts to today's room. Errors: sign_in, empty, too_long, links_or_words, slow_down.
-- Pace: one message every 3 seconds (10 for accounts under a day old), at most 20 in 10 minutes.
create function public.post_tournament_chat(p_body text)
returns table (id bigint, room date, name text, body text, created_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  v_me    uuid := auth.uid();
  v_name  text;
  v_guest boolean;
  v_new   boolean;
  v_body  text := btrim(regexp_replace(coalesce(p_body, ''), '\s+', ' ', 'g'));
  v_last  timestamptz;
begin
  select p.display_name, p.is_guest, p.created_at > now() - interval '1 day' into v_name, v_guest, v_new
  from public.profiles p where p.id = v_me;
  if v_me is null or v_name is null or v_guest then raise exception 'sign_in'; end if;
  if v_body = '' then raise exception 'empty'; end if;
  if length(v_body) > 200 then raise exception 'too_long'; end if;
  if app.chat_blocked(v_body) then raise exception 'links_or_words'; end if;
  select max(c.created_at) into v_last from public.tournament_chat c where c.user_id = v_me;
  if v_last is not null and v_last > now() - (case when v_new then interval '10 seconds' else interval '3 seconds' end) then
    raise exception 'slow_down';
  end if;
  if (select count(*) from public.tournament_chat c where c.user_id = v_me and c.created_at > now() - interval '10 minutes') >= 20 then
    raise exception 'slow_down';
  end if;
  return query
    insert into public.tournament_chat as c (room, user_id, name, body)
    values (public.chat_room_today(), v_me, left(v_name, 24), v_body)
    returning c.id, c.room, c.name, c.body, c.created_at;
end
$$;
revoke all on function public.post_tournament_chat(text) from public, anon;
grant execute on function public.post_tournament_chat(text) to authenticated;

-- Game server: a house player's line in today's room.
create function public.post_house_chat(p_name text, p_body text)
returns bigint
language sql security definer set search_path = '' as $$
  insert into public.tournament_chat (room, name, body)
  values (public.chat_room_today(), left(p_name, 24), left(p_body, 200))
  returning id
$$;
revoke all on function public.post_house_chat(text, text) from public, anon, authenticated;
grant execute on function public.post_house_chat(text, text) to service_role;

-- Game server: real players' messages in today's room after a given id, for house replies.
create function public.chat_from_players(p_after bigint)
returns table (id bigint, name text, body text)
language sql stable security definer set search_path = '' as $$
  select c.id, c.name, c.body from public.tournament_chat c
  where c.room = public.chat_room_today() and c.user_id is not null and c.id > coalesce(p_after, 0)
  order by c.id limit 50
$$;
revoke all on function public.chat_from_players(bigint) from public, anon, authenticated;
grant execute on function public.chat_from_players(bigint) to service_role;

create function public.purge_tournament_chat() returns int
language sql security definer set search_path = '' as $$
  with d as (delete from public.tournament_chat where room < public.chat_room_today() - 30 returning 1)
  select count(*)::int from d
$$;
revoke all on function public.purge_tournament_chat() from public, anon, authenticated;
grant execute on function public.purge_tournament_chat() to service_role;

-- New messages reach open pages at once (Supabase Realtime), where that is set up.
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.tournament_chat;
  end if;
end $$;
