-- Cloud Mahjong · the AI coach.
--
-- 1. public.coach_hands: hands a player finished against the house, uploaded by their browser when
--    the hand ends: the hand log (seed, setup, every action) and a short summary of the coach's
--    review. Practice only: a browser can forge these, so nothing here ever counts toward ratings,
--    standings or prizes. Players read, add and delete only their own; the newest 300 are kept.
--    A player can mark a hand as a saved replay (`saved`): saved replays are never trimmed, at most
--    200 each, and saving is part of the membership while the members-only switch is on.
-- 2. app.coach_usage: one row per question to the coach's language model (the `coach` Edge
--    Function), for the per-player daily limit and the monthly spend cap. Staff only.

create table public.coach_hands (
  id         uuid primary key,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  played_at  timestamptz not null default now(),
  seat       smallint not null check (seat between 0 and 3),
  names      jsonb not null check (jsonb_typeof(names) = 'array' and jsonb_array_length(names) = 4 and pg_column_size(names) < 600),
  level      smallint check (level between 0 and 9),
  log        jsonb not null check (jsonb_typeof(log) = 'object' and pg_column_size(log) < 40000),
  summary    jsonb not null check (jsonb_typeof(summary) = 'object' and pg_column_size(summary) < 4000),
  saved      boolean not null default false,
  created_at timestamptz not null default now()
);
create index coach_hands_user_played on public.coach_hands (user_id, played_at desc);

alter table public.coach_hands enable row level security;
create policy coach_hands_select_own on public.coach_hands for select to authenticated using (user_id = (select auth.uid()));
create policy coach_hands_insert_own on public.coach_hands for insert to authenticated with check (user_id = (select auth.uid()));
create policy coach_hands_delete_own on public.coach_hands for delete to authenticated using (user_id = (select auth.uid()));
revoke all on public.coach_hands from anon, authenticated;
create policy coach_hands_update_own on public.coach_hands for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, delete on public.coach_hands to authenticated;
grant update (saved) on public.coach_hands to authenticated;

-- Saving a replay: members only while the switch is on, and at most 200 saved per player.
create function app.coach_hands_save() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.saved and (tg_op = 'INSERT' or not old.saved) then
    if auth.uid() is not null and (select c.membership_required from app.config c) and not app.is_member(new.user_id) then
      raise exception 'a Cloud Mahjong membership is needed to save replays' using errcode = '42501', hint = 'membership';
    end if;
    if (select count(*) from public.coach_hands h where h.user_id = new.user_id and h.saved) >= 200 then
      raise exception 'saved replays are full' using errcode = '23514', hint = 'full';
    end if;
  end if;
  return new;
end $$;
create trigger coach_hands_save before insert or update of saved on public.coach_hands
  for each row execute function app.coach_hands_save();

-- Keep each player's newest 300 hands, and every saved replay.
create function app.coach_hands_trim() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.coach_hands h
  where h.user_id = new.user_id
    and h.id in (select o.id from public.coach_hands o where o.user_id = new.user_id and not o.saved order by o.played_at desc, o.id offset 300);
  return null;
end $$;
create trigger coach_hands_trim after insert on public.coach_hands
  for each row execute function app.coach_hands_trim();

create table app.coach_usage (
  id            bigint generated always as identity primary key,
  at            timestamptz not null default now(),
  user_id       uuid references public.profiles (id) on delete set null,
  question      text,
  model         text,
  input_tokens  int,
  output_tokens int,
  cost_usd      numeric(10, 4) not null default 0,
  error         text
);
create index coach_usage_user_at on app.coach_usage (user_id, at desc);
revoke all on app.coach_usage from public, anon, authenticated;
