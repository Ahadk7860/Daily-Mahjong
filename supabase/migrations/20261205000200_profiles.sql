-- Mahjong8 · Phase 1 · Profiles.
--
--   profiles          public face of a player: display name, preset avatar, guest flag.
--                     Anyone may read it. The owner may update display_name and avatar only.
--   profiles_private  Venmo handle, Zelle contact, birth date, country/state, settings.
--                     Only the player and staff may read it.
--
-- A row in each (plus player_stats, next migration) is created when an auth user is created,
-- including guests (Supabase anonymous users), so the client never has to "create" a profile.

create table public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  display_name text not null,
  avatar       text not null default 'lantern',
  is_guest     boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint profiles_display_name_format check (display_name ~ '^[A-Za-z0-9_]{3,16}$'),
  constraint profiles_avatar_format check (avatar ~ '^[a-z0-9-]{1,32}$')
);
create unique index profiles_display_name_key on public.profiles (lower(display_name));

create table public.profiles_private (
  user_id       uuid primary key references public.profiles (id) on delete cascade,
  venmo_handle  text,
  zelle_contact text,
  birth_date    date,
  country       text,
  state         text,
  settings      jsonb not null default '{}',
  updated_at    timestamptz not null default now(),
  constraint pp_venmo_format check (venmo_handle ~ '^[A-Za-z0-9_-]{5,30}$'),
  constraint pp_zelle_format check (char_length(zelle_contact) between 5 and 254),
  constraint pp_birth_date_range check (birth_date between date '1900-01-01' and current_date),
  constraint pp_country_format check (country ~ '^[A-Z]{2}$'),
  constraint pp_state_format check (state ~ '^[A-Z0-9]{1,3}$'),
  constraint pp_settings_object check (jsonb_typeof(settings) = 'object'
                                       and pg_column_size(settings) <= 8192)
);
-- One Venmo handle per account (build plan, Phase 6 account rules).
create unique index profiles_private_venmo_key on public.profiles_private (lower(venmo_handle))
  where venmo_handle is not null;

-- ---------------------------------------------------------------------------------------------
-- Display-name filter. Staff can add fragments; names containing one (after undoing common
-- digit swaps such as 4->a, 3->e) are refused.
-- ---------------------------------------------------------------------------------------------
create table app.blocked_name_fragments (
  fragment text primary key check (fragment = lower(fragment) and char_length(fragment) >= 3)
);
insert into app.blocked_name_fragments (fragment) values
  ('admin'), ('moderator'), ('organizer'), ('support'), ('official'), ('staff'),
  ('mahjong8'), ('system'), ('guest');
revoke all on app.blocked_name_fragments from public, anon, authenticated;

create function app.display_name_allowed(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (
    select 1 from app.blocked_name_fragments f
    where translate(lower(p_name), '0134578_', 'oieastb') like '%' || f.fragment || '%'
  )
$$;

create function app.profiles_before_write() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Generated guest names ("Guest" + code) skip the filter; anything a person types is checked.
  if (tg_op = 'INSERT' and new.display_name !~ '^Guest[0-9A-Z]{6}$')
     or (tg_op = 'UPDATE' and new.display_name is distinct from old.display_name) then
    if not app.display_name_allowed(new.display_name) then
      raise exception 'display name not allowed' using errcode = '23514';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger profiles_before_write before insert or update on public.profiles
  for each row execute function app.profiles_before_write();

create function app.profiles_private_before_write() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.venmo_handle := nullif(ltrim(btrim(new.venmo_handle), '@'), '');
  new.zelle_contact := nullif(btrim(new.zelle_contact), '');
  new.country := upper(nullif(btrim(new.country), ''));
  new.state := upper(nullif(btrim(new.state), ''));
  -- Birth date is set once by the player (it gates tournament entry); only staff may change it.
  if tg_op = 'UPDATE' and old.birth_date is not null
     and new.birth_date is distinct from old.birth_date
     and auth.uid() is not null and not app.is_staff() then
    raise exception 'birth date can only be changed by support' using errcode = '42501';
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger profiles_private_before_write before insert or update on public.profiles_private
  for each row execute function app.profiles_private_before_write();

-- ---------------------------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.profiles_private enable row level security;

create policy profiles_select_all on public.profiles for select
  to anon, authenticated using (true);
create policy profiles_update_own on public.profiles for update
  to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

create policy profiles_private_select on public.profiles_private for select
  to authenticated
  using (user_id = (select auth.uid()) or (select app.is_staff()));
create policy profiles_private_update_own on public.profiles_private for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on public.profiles, public.profiles_private from anon, authenticated;
grant select on public.profiles to anon, authenticated;
grant update (display_name, avatar) on public.profiles to authenticated;
grant select on public.profiles_private to authenticated;
grant update (venmo_handle, zelle_contact, birth_date, country, state, settings)
  on public.profiles_private to authenticated;
