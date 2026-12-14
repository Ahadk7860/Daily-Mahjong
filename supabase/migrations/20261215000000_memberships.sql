-- Cloud Mahjong membership: one Stripe subscription (monthly or yearly, first week free) that
-- unlocks the AI coach and tournament entry.
--
-- 1. public.memberships: one row per player, written only by the `billing` Edge Function (service
--    role) from Stripe's own records. Players can read their own row.
-- 2. app.is_member(uid): trialing or active (staff always count).
-- 3. public.my_membership(): what the site shows (status, plan, dates, whether a trial is left).
-- 4. app.config.membership_required: when on, a player's own tournament entry needs a membership.
--    Off by default so the switch can be flipped once checkout is live end to end.
--
-- Stripe is used for this subscription only, never for paid entry with cash prizes.

alter table app.config add column membership_required boolean not null default false;

create table public.memberships (
  user_id                uuid primary key references public.profiles (id) on delete cascade,
  stripe_customer_id     text unique check (stripe_customer_id ~ '^cus_[A-Za-z0-9]{1,64}$'),
  stripe_subscription_id text check (stripe_subscription_id ~ '^sub_[A-Za-z0-9]{1,64}$'),
  status                 text not null default 'none' check (status in ('none', 'trialing', 'active', 'past_due',
                           'canceled', 'unpaid', 'incomplete', 'incomplete_expired', 'paused')),
  plan                   text check (plan in ('monthly', 'yearly')),
  trial_used             boolean not null default false,
  trial_end              timestamptz,
  current_period_end     timestamptz,
  cancel_at_period_end   boolean not null default false,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);
create trigger memberships_touch before update on public.memberships
  for each row execute function app.touch_updated_at();

alter table public.memberships enable row level security;
create policy memberships_select_own on public.memberships for select
  to authenticated using (user_id = auth.uid());
revoke insert, update, delete on public.memberships from anon, authenticated;

-- Trialing or paid up. A past-due card keeps access for three days while Stripe retries it.
create function app.is_member(p_uid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.user_roles where user_id = p_uid)
      or exists (select 1 from public.memberships m
                 where m.user_id = p_uid
                   and (m.status in ('trialing', 'active')
                        or (m.status = 'past_due' and m.current_period_end > now() - interval '3 days')))
$$;

create function public.my_membership()
returns table (status text, plan text, is_member boolean, trial_available boolean, trial_end timestamptz,
               current_period_end timestamptz, cancel_at_period_end boolean, has_billing boolean,
               membership_required boolean)
language sql stable security definer set search_path = '' as $$
  select coalesce(m.status, 'none'), m.plan, app.is_member(auth.uid()), not coalesce(m.trial_used, false),
         m.trial_end, m.current_period_end, coalesce(m.cancel_at_period_end, false),
         m.stripe_customer_id is not null, (select c.membership_required from app.config c)
  from (select auth.uid() as uid) me
  left join public.memberships m on m.user_id = me.uid
  where me.uid is not null
$$;
revoke all on function public.my_membership() from public, anon;
grant execute on function public.my_membership() to authenticated;
revoke all on function app.is_member(uuid) from public, anon, authenticated;

-- A player entering a tournament themselves needs a membership while the switch is on. Entries the
-- game server or staff make (no signed-in player, or someone else's row) are not checked here.
create function app.entries_need_membership() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status in ('registered', 'paid', 'checked_in')
     and (tg_op = 'INSERT' or old.status not in ('registered', 'paid', 'checked_in'))
     and auth.uid() is not null and new.user_id = auth.uid()
     and (select c.membership_required from app.config c)
     and not app.is_member(new.user_id) then
    raise exception 'a Cloud Mahjong membership is needed to enter tournaments' using errcode = '42501',
      hint = 'membership';
  end if;
  return new;
end $$;
create trigger entries_need_membership before insert or update of status on public.entries
  for each row execute function app.entries_need_membership();
