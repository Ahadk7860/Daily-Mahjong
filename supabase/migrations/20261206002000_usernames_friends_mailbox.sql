-- Mahjong8 · usernames, friends and the mailbox.
--
--   usernames   profiles.display_name is the player's one unique username. From here on it is
--               letters, numbers and dashes only (no underscore), 3 to 16 long, with no dash at
--               either end and no two dashes together. A player may change it once every 30
--               days; the old name is held for 14 days so nobody can take it to pose as them.
--   friends     friend_requests (pending / accepted / declined / cancelled), friendships (one
--               row per pair), blocks. Every write goes through a function below.
--   mailbox     mail: friend requests, "request accepted", table invites from friends, special
--               events from staff, results. No free text between players.
--
-- Players never write these tables directly: RLS lets them read their own rows and the
-- SECURITY DEFINER functions do the rest.

-- ---------------------------------------------------------------------------------------------
-- Usernames
-- ---------------------------------------------------------------------------------------------

-- The name filter ignored underscores; it now ignores dashes too ("ad-min" is still "admin").
create or replace function app.display_name_allowed(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (
    select 1 from app.blocked_name_fragments f
    where translate(lower(p_name), '0134578_-', 'oieastb') like '%' || f.fragment || '%'
  )
$$;

create function app.username_shape_ok(p_name text) returns boolean
language sql immutable set search_path = '' as $$
  select p_name ~ '^[A-Za-z0-9]+(-[A-Za-z0-9]+)*$' and char_length(p_name) between 3 and 16
$$;

alter table public.profiles add column name_changed_at timestamptz;

-- Names given up in the last 14 days. Only their last owner may take one back.
create table app.held_names (
  name     text primary key check (name = lower(name)),
  user_id  uuid not null references public.profiles (id) on delete cascade,
  until    timestamptz not null
);
revoke all on app.held_names from public, anon, authenticated;

-- Existing names: underscores become dashes, once. A name that would collide, or that would no
-- longer be a valid shape, gets a number or a fresh "Player" name.
alter table public.profiles disable trigger profiles_before_write;
do $$
declare
  r record;
  v_base text;
  v_try text;
  n int;
begin
  for r in select id, display_name from public.profiles
           where not app.username_shape_ok(display_name) order by created_at, id loop
    v_base := btrim(regexp_replace(replace(r.display_name, '_', '-'), '-+', '-', 'g'), '-');
    if not app.username_shape_ok(v_base) then
      v_base := 'Player-' || upper(substr(md5(r.id::text), 1, 6));
    end if;
    v_try := v_base;
    n := 1;
    while exists (select 1 from public.profiles p where lower(p.display_name) = lower(v_try) and p.id <> r.id) loop
      n := n + 1;
      v_try := left(v_base, 16 - char_length(n::text)) || n::text;
      v_try := regexp_replace(v_try, '-(\d+)$', '\1');      -- "name-" + "2" would end "-2": keep it tidy
    end loop;
    update public.profiles set display_name = v_try where id = r.id;
  end loop;
end $$;
alter table public.profiles enable trigger profiles_before_write;

alter table public.profiles drop constraint profiles_display_name_format;
alter table public.profiles add constraint profiles_display_name_format
  check (app.username_shape_ok(display_name));

create or replace function app.profiles_before_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_player boolean := auth.uid() is not null and not app.is_staff();
begin
  -- Generated guest names ("Guest" + code) skip the filter; anything a person types is checked.
  if (tg_op = 'INSERT' and new.display_name !~ '^Guest[0-9A-Z]{6}$')
     or (tg_op = 'UPDATE' and new.display_name is distinct from old.display_name) then
    if not app.display_name_allowed(new.display_name) then
      raise exception 'display name not allowed' using errcode = '23514';
    end if;
  end if;

  if tg_op = 'UPDATE' and lower(new.display_name) is distinct from lower(old.display_name) then
    -- Someone else's recently released name stays theirs for 14 days.
    if exists (select 1 from app.held_names h
               where h.name = lower(new.display_name) and h.user_id <> new.id and h.until > now()) then
      raise exception 'display name is held for its last owner' using errcode = '23505',
        constraint = 'profiles_display_name_key';
    end if;
    -- One change every 30 days. Leaving the generated guest name is free.
    if old.display_name !~ '^Guest[0-9A-Z]{6}$' then
      if v_player and old.name_changed_at is not null and old.name_changed_at > now() - interval '30 days' then
        raise exception 'username change limit: next change on %',
          to_char((old.name_changed_at + interval '30 days') at time zone 'UTC', 'YYYY-MM-DD')
          using errcode = '55000';
      end if;
      new.name_changed_at := now();
      insert into app.held_names (name, user_id, until)
      values (lower(old.display_name), new.id, now() + interval '14 days')
      on conflict (name) do update set user_id = excluded.user_id, until = excluded.until;
    end if;
    delete from app.held_names where name = lower(new.display_name);
  end if;
  new.updated_at := now();
  return new;
end $$;

-- For the "available / taken" hint while typing. Says nothing about who holds a name.
create function public.username_available(p_name text) returns text
language plpgsql stable security definer set search_path = '' as $$
declare v_me uuid := auth.uid();
begin
  if not app.username_shape_ok(p_name) then return 'invalid'; end if;
  if not app.display_name_allowed(p_name) then return 'not_allowed'; end if;
  if exists (select 1 from public.profiles p where lower(p.display_name) = lower(p_name) and p.id is distinct from v_me) then
    return 'taken';
  end if;
  if exists (select 1 from app.held_names h where h.name = lower(p_name) and h.user_id is distinct from v_me and h.until > now()) then
    return 'taken';
  end if;
  return 'ok';
end $$;

-- ---------------------------------------------------------------------------------------------
-- Friends
-- ---------------------------------------------------------------------------------------------
create type public.friend_request_status as enum ('pending', 'accepted', 'declined', 'cancelled');

create table public.friend_requests (
  id           bigint generated always as identity primary key,
  from_user    uuid not null references public.profiles (id) on delete cascade,
  to_user      uuid not null references public.profiles (id) on delete cascade,
  status       public.friend_request_status not null default 'pending',
  created_at   timestamptz not null default now(),
  answered_at  timestamptz,
  constraint friend_requests_not_self check (from_user <> to_user)
);
create unique index friend_requests_one_pending on public.friend_requests (from_user, to_user)
  where status = 'pending';
create index friend_requests_to_idx on public.friend_requests (to_user) where status = 'pending';

-- One row per pair, smaller id first.
create table public.friendships (
  user_a      uuid not null references public.profiles (id) on delete cascade,
  user_b      uuid not null references public.profiles (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (user_a, user_b),
  constraint friendships_ordered check (user_a < user_b)
);
create index friendships_b_idx on public.friendships (user_b);

create table public.blocks (
  blocker     uuid not null references public.profiles (id) on delete cascade,
  blocked     uuid not null references public.profiles (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (blocker, blocked),
  constraint blocks_not_self check (blocker <> blocked)
);

-- Who may send this player friend requests.
alter table public.profiles_private add column friend_requests text not null default 'everyone'
  constraint pp_friend_requests_choice check (friend_requests in ('everyone', 'nobody'));
grant update (friend_requests) on public.profiles_private to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Mailbox
-- ---------------------------------------------------------------------------------------------
create table public.mail (
  id           bigint generated always as identity primary key,
  user_id      uuid not null references public.profiles (id) on delete cascade,
  kind         text not null check (kind in ('friend_request', 'friend_accepted', 'table_invite', 'event', 'result')),
  from_user    uuid references public.profiles (id) on delete cascade,
  data         jsonb not null default '{}' check (jsonb_typeof(data) = 'object'),
  created_at   timestamptz not null default now(),
  read_at      timestamptz,
  done_at      timestamptz,          -- answered, or no longer open to act on
  expires_at   timestamptz
);
create index mail_user_idx on public.mail (user_id, id desc);
create index mail_unread_idx on public.mail (user_id) where read_at is null;

alter table public.friend_requests enable row level security;
alter table public.friendships enable row level security;
alter table public.blocks enable row level security;
alter table public.mail enable row level security;

create policy friend_requests_select_own on public.friend_requests for select to authenticated
  using (from_user = (select auth.uid()) or (to_user = (select auth.uid()) and status = 'pending'));
create policy friendships_select_own on public.friendships for select to authenticated
  using (user_a = (select auth.uid()) or user_b = (select auth.uid()));
create policy blocks_select_own on public.blocks for select to authenticated
  using (blocker = (select auth.uid()));
create policy mail_select_own on public.mail for select to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.friend_requests, public.friendships, public.blocks, public.mail from anon, authenticated;
grant select on public.friend_requests, public.friendships, public.blocks, public.mail to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------------------------
create function app.are_friends(p_a uuid, p_b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.friendships f
                 where f.user_a = least(p_a, p_b) and f.user_b = greatest(p_a, p_b))
$$;

create function app.is_blocked(p_blocker uuid, p_blocked uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.blocks b where b.blocker = p_blocker and b.blocked = p_blocked)
$$;

create function app.friend_count(p_user uuid) returns int
language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.friendships f where f.user_a = p_user or f.user_b = p_user
$$;

create function app.make_friends(p_a uuid, p_b uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if app.friend_count(p_a) >= 200 or app.friend_count(p_b) >= 200 then
    raise exception 'friends list is full' using errcode = '55000';
  end if;
  insert into public.friendships (user_a, user_b) values (least(p_a, p_b), greatest(p_a, p_b))
  on conflict do nothing;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Friend functions (all for full accounts only)
-- ---------------------------------------------------------------------------------------------

-- Sends a request to a username. Returns 'sent', 'accepted' (they had already asked you) or
-- 'already_friends'. A player who blocked you, or who declined in the last 30 days, also gets
-- 'sent': they are told nothing and so are you.
create function public.send_friend_request(p_username text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := app.require_full_account();
  v_them uuid;
  v_guest boolean;
  v_theirs bigint;
  v_id bigint;
begin
  select p.id, p.is_guest into v_them, v_guest from public.profiles p
  where lower(p.display_name) = lower(btrim(p_username));
  if v_them is null or v_guest then
    raise exception 'no player has that username' using errcode = 'P0002';
  end if;
  if v_them = v_me then
    raise exception 'that is your own username' using errcode = '23514';
  end if;
  if app.are_friends(v_me, v_them) then return 'already_friends'; end if;
  if app.is_blocked(v_me, v_them) then
    raise exception 'you have blocked this player' using errcode = '55000', hint = 'unblock them first';
  end if;

  -- They asked first: this is a yes.
  select r.id into v_theirs from public.friend_requests r
  where r.from_user = v_them and r.to_user = v_me and r.status = 'pending';
  if v_theirs is not null then
    perform public.answer_friend_request(v_theirs, true);
    return 'accepted';
  end if;

  if exists (select 1 from public.friend_requests r
             where r.from_user = v_me and r.to_user = v_them and r.status = 'pending') then
    return 'sent';
  end if;
  if (select count(*) from public.friend_requests r where r.from_user = v_me and r.status = 'pending') >= 20 then
    raise exception 'too many requests waiting for an answer' using errcode = '55000';
  end if;
  if app.friend_count(v_me) >= 200 then
    raise exception 'friends list is full' using errcode = '55000';
  end if;
  if (select pp.friend_requests from public.profiles_private pp where pp.user_id = v_them) = 'nobody' then
    raise exception 'this player is not taking friend requests' using errcode = '55000';
  end if;
  -- Quiet outcomes: blocked by them, or declined recently.
  if app.is_blocked(v_them, v_me)
     or exists (select 1 from public.friend_requests r
                where r.from_user = v_me and r.to_user = v_them and r.status = 'declined'
                  and r.answered_at > now() - interval '30 days') then
    return 'sent';
  end if;

  insert into public.friend_requests (from_user, to_user) values (v_me, v_them) returning id into v_id;
  insert into public.mail (user_id, kind, from_user, data)
  values (v_them, 'friend_request', v_me, jsonb_build_object('request_id', v_id));
  return 'sent';
end $$;

create function public.answer_friend_request(p_request_id bigint, p_accept boolean) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := app.require_full_account();
  r public.friend_requests;
begin
  select * into r from public.friend_requests q
  where q.id = p_request_id and q.to_user = v_me and q.status = 'pending' for update;
  if r.id is null then
    raise exception 'that request is no longer open' using errcode = 'P0002';
  end if;
  if p_accept then perform app.make_friends(r.from_user, r.to_user); end if;
  update public.friend_requests set status = case when p_accept then 'accepted' else 'declined' end::public.friend_request_status,
    answered_at = now() where id = r.id;
  update public.mail set done_at = now(), read_at = coalesce(read_at, now())
  where user_id = v_me and kind = 'friend_request' and (data ->> 'request_id')::bigint = r.id;
  if p_accept then
    insert into public.mail (user_id, kind, from_user) values (r.from_user, 'friend_accepted', v_me);
  end if;
  return case when p_accept then 'accepted' else 'declined' end;
end $$;

create function public.cancel_friend_request(p_request_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := app.require_full_account();
  v_to uuid;
begin
  update public.friend_requests set status = 'cancelled', answered_at = now()
  where id = p_request_id and from_user = v_me and status = 'pending' returning to_user into v_to;
  if v_to is null then
    raise exception 'that request is no longer open' using errcode = 'P0002';
  end if;
  delete from public.mail where user_id = v_to and kind = 'friend_request'
    and (data ->> 'request_id')::bigint = p_request_id;
end $$;

create function public.remove_friend(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := app.require_full_account();
begin
  delete from public.friendships where user_a = least(v_me, p_user) and user_b = greatest(v_me, p_user);
end $$;

-- Blocking ends the friendship and any open request either way. The other player is not told.
create function public.block_player(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := app.require_full_account();
begin
  if p_user = v_me then raise exception 'you cannot block yourself' using errcode = '23514'; end if;
  if not exists (select 1 from public.profiles p where p.id = p_user) then
    raise exception 'no such player' using errcode = 'P0002';
  end if;
  insert into public.blocks (blocker, blocked) values (v_me, p_user) on conflict do nothing;
  perform public.remove_friend(p_user);
  update public.friend_requests set status = 'cancelled', answered_at = now()
  where status = 'pending' and ((from_user = v_me and to_user = p_user) or (from_user = p_user and to_user = v_me));
  delete from public.mail where user_id = v_me and from_user = p_user and kind in ('friend_request', 'table_invite');
  delete from public.mail where user_id = p_user and from_user = v_me and kind in ('friend_request', 'table_invite');
end $$;

create function public.unblock_player(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := app.require_full_account();
begin
  delete from public.blocks where blocker = v_me and blocked = p_user;
end $$;

create function public.my_friends()
returns table (user_id uuid, display_name text, avatar text, since timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.id, p.display_name, p.avatar, f.created_at
  from public.friendships f
  join public.profiles p on p.id = case when f.user_a = auth.uid() then f.user_b else f.user_a end
  where auth.uid() in (f.user_a, f.user_b)
  order by lower(p.display_name)
$$;

-- Requests waiting: `incoming` true for ones to answer, false for ones you sent.
create function public.my_friend_requests()
returns table (id bigint, incoming boolean, user_id uuid, display_name text, avatar text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select r.id, r.to_user = auth.uid(), p.id, p.display_name, p.avatar, r.created_at
  from public.friend_requests r
  join public.profiles p on p.id = case when r.to_user = auth.uid() then r.from_user else r.to_user end
  where r.status = 'pending' and auth.uid() in (r.from_user, r.to_user)
  order by r.id desc
$$;

create function public.my_blocks()
returns table (user_id uuid, display_name text, avatar text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.display_name, p.avatar from public.blocks b
  join public.profiles p on p.id = b.blocked where b.blocker = auth.uid()
  order by lower(p.display_name)
$$;

-- ---------------------------------------------------------------------------------------------
-- Mailbox functions
-- ---------------------------------------------------------------------------------------------

-- Newest first, with the sender's name. Clears read mail older than 90 days on the way.
create function public.my_mail(p_limit int default 50)
returns table (id bigint, kind text, from_user uuid, from_name text, from_avatar text, data jsonb,
               created_at timestamptz, read_at timestamptz, done_at timestamptz, expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := auth.uid();
begin
  if v_me is null then raise exception 'sign in required' using errcode = '42501'; end if;
  delete from public.mail m where m.user_id = v_me
    and ((m.read_at is not null and m.read_at < now() - interval '90 days')
      or (m.expires_at is not null and m.expires_at < now() - interval '7 days'));
  return query
    select m.id, m.kind, m.from_user, p.display_name, p.avatar, m.data, m.created_at, m.read_at, m.done_at, m.expires_at
    from public.mail m left join public.profiles p on p.id = m.from_user
    where m.user_id = v_me
    order by m.id desc limit least(greatest(p_limit, 1), 200);
end $$;

create function public.mail_unread_count() returns int
language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.mail m
  where m.user_id = auth.uid() and m.read_at is null and (m.expires_at is null or m.expires_at > now())
$$;

create function public.mark_mail_read(p_ids bigint[] default null) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.mail set read_at = now()
  where user_id = auth.uid() and read_at is null and (p_ids is null or id = any (p_ids));
  get diagnostics n = row_count;
  return n;
end $$;

-- Invites a friend to the table you are at. At most 10 an hour; the invite lasts two hours.
create function public.invite_friend_to_table(p_user uuid, p_room text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := app.require_full_account();
begin
  if p_room !~ '^[A-Z0-9]{4,12}$' then
    raise exception 'that is not a table code' using errcode = '23514';
  end if;
  if not app.are_friends(v_me, p_user) or app.is_blocked(p_user, v_me) then
    raise exception 'you can only invite friends' using errcode = '42501';
  end if;
  if (select count(*) from public.mail m where m.from_user = v_me and m.kind = 'table_invite'
        and m.created_at > now() - interval '1 hour') >= 10 then
    raise exception 'too many invites in the last hour' using errcode = '55000';
  end if;
  -- One open invite per friend and table.
  delete from public.mail m where m.user_id = p_user and m.from_user = v_me and m.kind = 'table_invite'
    and m.data ->> 'room' = p_room and m.done_at is null;
  insert into public.mail (user_id, kind, from_user, data, expires_at)
  values (p_user, 'table_invite', v_me, jsonb_build_object('room', p_room), now() + interval '2 hours');
end $$;

-- Staff: a special event in every player's mailbox, or only those active in the last 30 days.
create function public.send_event_mail(p_title text, p_body text, p_url text default '/tournaments/',
                                       p_expires_at timestamptz default null, p_recent_only boolean default false)
returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform app.require_staff();
  if char_length(btrim(p_title)) not between 3 and 80 or char_length(btrim(p_body)) > 400 then
    raise exception 'title is 3 to 80 characters, body up to 400' using errcode = '23514';
  end if;
  if p_url !~ '^/[A-Za-z0-9/_?=&.#-]*$' then
    raise exception 'the link must be a page on this site, starting with /' using errcode = '23514';
  end if;
  insert into public.mail (user_id, kind, data, expires_at)
  select p.id, 'event', jsonb_build_object('title', btrim(p_title), 'body', btrim(p_body), 'url', p_url), p_expires_at
  from public.profiles p
  where not p.is_guest
    and (not p_recent_only or p.updated_at > now() - interval '30 days'
         or exists (select 1 from public.entries e where e.user_id = p.id and e.registered_at > now() - interval '30 days'));
  get diagnostics n = row_count;
  return n;
end $$;

-- The helpers that change or reveal friendships are for the functions above only.
revoke execute on function app.make_friends(uuid, uuid), app.are_friends(uuid, uuid),
  app.is_blocked(uuid, uuid), app.friend_count(uuid) from public, anon, authenticated;
grant execute on function app.username_shape_ok(text) to anon, authenticated, service_role;

revoke execute on function public.send_friend_request(text), public.answer_friend_request(bigint, boolean),
  public.cancel_friend_request(bigint), public.remove_friend(uuid), public.block_player(uuid),
  public.unblock_player(uuid), public.my_friends(), public.my_friend_requests(), public.my_blocks(),
  public.my_mail(int), public.mail_unread_count(), public.mark_mail_read(bigint[]),
  public.invite_friend_to_table(uuid, text),
  public.send_event_mail(text, text, text, timestamptz, boolean) from public, anon;
grant execute on function public.send_friend_request(text), public.answer_friend_request(bigint, boolean),
  public.cancel_friend_request(bigint), public.remove_friend(uuid), public.block_player(uuid),
  public.unblock_player(uuid), public.my_friends(), public.my_friend_requests(), public.my_blocks(),
  public.my_mail(int), public.mail_unread_count(), public.mark_mail_read(bigint[]),
  public.invite_friend_to_table(uuid, text),
  public.send_event_mail(text, text, text, timestamptz, boolean) to authenticated;
grant execute on function public.username_available(text) to anon, authenticated;
