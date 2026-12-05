-- Mahjong8 · Phase 1 · Foundation: internal schema, roles, config and shared helpers.
--
-- Conventions used in every migration:
--   * Money is integer cents (bigint). Times are timestamptz (UTC).
--   * Every table in `public` has row-level security on. Browsers (anon / authenticated) get
--     SELECT where a policy allows it and, at most, UPDATE on a few named columns of their own
--     profile rows. Every other write goes through a SECURITY DEFINER function that checks the
--     caller, or through the game server's service key.
--   * The `app` schema holds helpers and internal tables. It is not exposed by the Data API.

create schema if not exists app;
revoke all on schema app from public;
grant usage on schema app to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- Runtime config (one row). Local seed turns off the staff MFA requirement.
-- ---------------------------------------------------------------------------------------------
create table app.config (
  id                boolean primary key default true check (id),
  require_staff_mfa boolean not null default true,  -- admin/organizer powers need an aal2 session
  min_age_years     int     not null default 18 check (min_age_years between 13 and 25)
);
insert into app.config default values;
revoke all on app.config from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- Staff roles. A user with no row is a normal player.
-- ---------------------------------------------------------------------------------------------
create type public.staff_role as enum ('organizer', 'admin');

create table public.user_roles (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  role       public.staff_role not null,
  granted_by uuid references auth.users (id) on delete set null,
  granted_at timestamptz not null default now()
);
alter table public.user_roles enable row level security;

-- ---------------------------------------------------------------------------------------------
-- Helpers. SECURITY DEFINER so policies can call them without granting table access.
-- ---------------------------------------------------------------------------------------------

-- True when the caller signed in with Google or email, not as a guest.
create function app.is_full_account() returns boolean
language sql stable set search_path = '' as $$
  select auth.uid() is not null
     and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
$$;

-- The caller's staff role, or null. Ignores the MFA requirement (used for messages only).
create function app.staff_role_raw() returns public.staff_role
language sql stable security definer set search_path = '' as $$
  select r.role from public.user_roles r where r.user_id = auth.uid()
$$;

-- True when the caller's session satisfies the staff MFA rule.
create function app.staff_mfa_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select not c.require_staff_mfa or coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
  from app.config c
$$;

-- Staff powers (read or write) only count with a two-factor session, per the build plan.
create function app.is_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select app.staff_role_raw() is not null and app.staff_mfa_ok()
$$;

create function app.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select app.staff_role_raw() = 'admin' and app.staff_mfa_ok()
$$;

-- Raises unless the caller is staff (or admin when p_admin_only). Returns the caller's id.
create function app.require_staff(p_admin_only boolean default false) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  v_role public.staff_role := app.staff_role_raw();
begin
  if v_role is null or (p_admin_only and v_role <> 'admin') then
    raise exception 'not allowed' using errcode = '42501',
      hint = case when p_admin_only then 'admin role required' else 'staff role required' end;
  end if;
  if not app.staff_mfa_ok() then
    raise exception 'two-factor sign-in required' using errcode = '42501',
      hint = 'verify a TOTP factor so the session reaches aal2';
  end if;
  return auth.uid();
end $$;

create function app.require_full_account() returns uuid
language plpgsql stable set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  if not app.is_full_account() then
    raise exception 'guest accounts cannot do this' using errcode = '42501',
      hint = 'sign in with Google or an email link first';
  end if;
  return auth.uid();
end $$;

-- Generic updated_at trigger.
create function app.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- Append-only guard: attach BEFORE UPDATE/DELETE (row) and BEFORE TRUNCATE (statement).
create function app.forbid_change() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception '% is append-only: % is not allowed', tg_table_name, lower(tg_op)
    using errcode = '42501', hint = 'write a new row instead (for money, an adjustment)';
end $$;

-- Random code from an alphabet without look-alike characters (no 0/O, 1/I/L).
create function app.random_code(p_len int) returns text
language sql volatile set search_path = '' as $$
  select string_agg(substr('23456789ABCDEFGHJKMNPQRSTUVWXYZ',
                           1 + floor(random() * 31)::int, 1), '')
  from generate_series(1, p_len)
$$;

grant execute on all functions in schema app to anon, authenticated, service_role;

-- user_roles: everyone may read their own row (so the client can show the admin menu);
-- staff may read all. Only admin_set_role (later migration) writes.
create policy user_roles_select on public.user_roles for select
  to authenticated
  using (user_id = (select auth.uid()) or (select app.is_staff()));

revoke all on public.user_roles from anon, authenticated;
grant select on public.user_roles to authenticated;
