-- Mahjong8 · Tournaments, entries, the append-only ledger, payment imports.
--
-- The app never moves money. The ledger records every money event as an immutable row; its
-- status (pending -> confirmed -> sent -> received) is a separate append-only event stream, so
-- no ledger row is ever updated. Corrections are new 'adjustment' rows with a note.
--
-- Amount convention (same as packages/payouts/src/ledger.ts): signed from the event's prize
-- account. Money in is positive (entry, ticket, added, overlay); money out is negative (refund,
-- prize, house_cut); adjustment is either sign and needs a note. A settled event sums to zero.

create type public.tournament_status as enum
  ('draft', 'registration', 'check_in', 'running', 'final_table', 'completed', 'cancelled');
create type public.entry_status as enum
  ('registered', 'paid', 'checked_in', 'withdrawn', 'refunded', 'no_show');
create type public.ledger_type as enum
  ('entry', 'ticket', 'added', 'overlay', 'refund', 'prize', 'house_cut', 'adjustment');
create type public.ledger_status as enum ('pending', 'confirmed', 'sent', 'received');

create table public.tournaments (
  id              uuid primary key default gen_random_uuid(),
  number          int generated always as identity unique,   -- used in reference codes
  name            text not null check (char_length(name) between 3 and 80),
  status          public.tournament_status not null default 'draft',
  start_at        timestamptz not null,
  reg_opens_at    timestamptz not null default now(),
  entry_cents     bigint not null default 0 check (entry_cents >= 0),
  cut_bps         int not null default 1000 check (cut_bps between 0 and 10000),
  cut_flat_cents  bigint not null default 0 check (cut_flat_cents >= 0),
  added_cents     bigint not null default 0 check (added_cents >= 0),
  guarantee_cents bigint not null default 0 check (guarantee_cents >= 0),
  payout_table    jsonb,                                       -- null = default by field size
  min_players     int not null default 4 check (min_players >= 4),
  max_players     int not null default 256 check (max_players between 4 and 256),
  format          jsonb not null default
                    '{"rounds": 3, "hands_per_round": 8, "round_cap_minutes": 25,
                      "final_hands": 8, "carry_over_pct": 50}',
  unit_cents      int not null default 1 check (unit_cents in (1, 100)),
  created_by      uuid references auth.users (id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint tournaments_players_order check (min_players <= max_players),
  constraint tournaments_reg_before_start check (reg_opens_at <= start_at),
  constraint tournaments_format_object check (jsonb_typeof(format) = 'object')
);
create index tournaments_start_idx on public.tournaments (start_at) where status <> 'draft';
create trigger tournaments_touch before update on public.tournaments
  for each row execute function app.touch_updated_at();

alter table public.games
  add constraint games_tournament_fk foreign key (tournament_id)
  references public.tournaments (id) on delete restrict;

create table public.entries (
  id            uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments (id) on delete restrict,
  user_id       uuid not null references public.profiles (id) on delete restrict,
  ref_code      text not null unique,
  status        public.entry_status not null default 'registered',
  paid_via      text check (paid_via in ('venmo', 'zelle', 'ticket', 'manual')),
  paid_ref      text check (char_length(paid_ref) <= 120),
  place         int check (place >= 1),
  points        int,
  prize_cents   bigint check (prize_cents >= 0),
  registered_at timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint entries_one_per_player unique (tournament_id, user_id)
);
create index entries_user_idx on public.entries (user_id);
create trigger entries_touch before update on public.entries
  for each row execute function app.touch_updated_at();

create table public.ledger (
  id              bigint generated always as identity primary key,
  user_id         uuid references public.profiles (id) on delete restrict,  -- null = house row
  tournament_id   uuid references public.tournaments (id) on delete restrict,
  entry_id        uuid references public.entries (id) on delete restrict,
  type            public.ledger_type not null,
  amount_cents    bigint not null,
  external_ref    text check (char_length(external_ref) <= 120),
  note            text check (char_length(note) <= 500),
  idempotency_key text unique,
  created_by      uuid references auth.users (id) on delete set null,
  created_at      timestamptz not null default now(),
  constraint ledger_amount_sign check (
    case
      when type in ('entry', 'ticket', 'added', 'overlay') then amount_cents > 0
      when type in ('refund', 'prize', 'house_cut') then amount_cents < 0
      else amount_cents <> 0
    end
  ),
  constraint ledger_adjustment_reason check (type <> 'adjustment' or note is not null)
);
create index ledger_user_idx on public.ledger (user_id, created_at);
create index ledger_tournament_idx on public.ledger (tournament_id);

create table public.ledger_status_events (
  id           bigint generated always as identity primary key,
  ledger_id    bigint not null references public.ledger (id) on delete restrict,
  status       public.ledger_status not null,
  external_ref text check (char_length(external_ref) <= 120),
  note         text check (char_length(note) <= 500),
  actor_id     uuid references auth.users (id) on delete set null,
  at           timestamptz not null default now()
);
create index ledger_status_events_ledger_idx on public.ledger_status_events (ledger_id, id desc);

-- Allowed status moves (same as the payouts package): the first event sets the starting status;
-- after that pending -> confirmed | sent, sent -> received. Nothing else.
create function app.ledger_status_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_from public.ledger_status;
begin
  perform 1 from public.ledger where id = new.ledger_id for update;
  select se.status into v_from from public.ledger_status_events se
  where se.ledger_id = new.ledger_id order by se.id desc limit 1;
  if v_from is not null and not (
       (v_from = 'pending' and new.status in ('confirmed', 'sent'))
    or (v_from = 'sent' and new.status = 'received')) then
    raise exception 'cannot move ledger row % from % to %', new.ledger_id, v_from, new.status
      using errcode = '55000';
  end if;
  return new;
end $$;
create trigger ledger_status_guard before insert on public.ledger_status_events
  for each row execute function app.ledger_status_guard();

create table public.payment_imports (
  id            uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments (id) on delete restrict,
  file_name     text not null check (char_length(file_name) <= 200),
  rows          jsonb not null check (jsonb_typeof(rows) = 'array'),
  matched       int not null default 0,
  unmatched     int not null default 0,
  imported_by   uuid references auth.users (id) on delete set null,
  created_at    timestamptz not null default now()
);

-- Append-only enforcement, including for the table owner and the service role.
create trigger ledger_no_update before update or delete on public.ledger
  for each row execute function app.forbid_change();
create trigger ledger_no_truncate before truncate on public.ledger
  for each statement execute function app.forbid_change();
create trigger ledger_status_no_update before update or delete on public.ledger_status_events
  for each row execute function app.forbid_change();
create trigger ledger_status_no_truncate before truncate on public.ledger_status_events
  for each statement execute function app.forbid_change();

-- Each ledger row with its latest status. security_invoker: the caller's RLS applies.
create view public.ledger_current with (security_invoker = true) as
select l.*,
       coalesce(e.status, 'pending'::public.ledger_status) as status,
       e.external_ref as status_ref,
       e.at as status_at
from public.ledger l
left join lateral (
  select se.status, se.external_ref, se.at
  from public.ledger_status_events se
  where se.ledger_id = l.id
  order by se.id desc
  limit 1
) e on true;

-- Per-event balance, as eventBalance() in the payouts package: magnitudes per type, and the
-- signed net, which is zero once the event is settled.
create view public.tournament_balances with (security_invoker = true) as
select t.id as tournament_id,
       coalesce(sum(l.amount_cents) filter (where l.type = 'entry'), 0)        as entries_cents,
       coalesce(sum(l.amount_cents) filter (where l.type = 'ticket'), 0)       as tickets_cents,
       coalesce(sum(l.amount_cents) filter (where l.type = 'added'), 0)        as added_cents,
       coalesce(sum(l.amount_cents) filter (where l.type = 'overlay'), 0)      as overlay_cents,
       -coalesce(sum(l.amount_cents) filter (where l.type = 'refund'), 0)      as refunds_cents,
       -coalesce(sum(l.amount_cents) filter (where l.type = 'prize'), 0)       as prizes_cents,
       -coalesce(sum(l.amount_cents) filter (where l.type = 'house_cut'), 0)   as house_cut_cents,
       coalesce(sum(l.amount_cents) filter (where l.type = 'adjustment'), 0)   as adjustments_cents,
       coalesce(sum(l.amount_cents), 0)                                        as net_cents,
       coalesce(sum(l.amount_cents), 0) = 0                                    as balanced
from public.tournaments t
left join public.ledger l on l.tournament_id = t.id
group by t.id;

-- ---------------------------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------------------------
alter table public.tournaments enable row level security;
alter table public.entries enable row level security;
alter table public.ledger enable row level security;
alter table public.ledger_status_events enable row level security;
alter table public.payment_imports enable row level security;

-- Published events are public (lobby, results). Drafts are staff-only.
create policy tournaments_select on public.tournaments for select to anon, authenticated
  using (status <> 'draft' or (select app.is_staff()));

create policy entries_select on public.entries for select to authenticated
  using (user_id = (select auth.uid()) or (select app.is_staff()));

create policy ledger_select on public.ledger for select to authenticated
  using (user_id = (select auth.uid()) or (select app.is_staff()));

create policy ledger_status_events_select on public.ledger_status_events for select
  to authenticated
  using ((select app.is_staff())
         or exists (select 1 from public.ledger l
                    where l.id = ledger_id and l.user_id = (select auth.uid())));

create policy payment_imports_select on public.payment_imports for select to authenticated
  using ((select app.is_staff()));

-- Players already see games they sat in (games_select). Signed-in players may also see the
-- tables of a running or finished tournament (for "where is my table" and results drill-down).
create policy games_select_tournament on public.games for select to authenticated
  using (kind = 'tournament' and exists (
    select 1 from public.tournaments t
    where t.id = tournament_id and t.status in ('running', 'final_table', 'completed')));

revoke all on public.tournaments, public.entries, public.ledger, public.ledger_status_events,
              public.payment_imports, public.ledger_current, public.tournament_balances
  from anon, authenticated;
grant select on public.tournaments to anon, authenticated;
grant select on public.entries, public.ledger, public.ledger_status_events, public.payment_imports,
                public.ledger_current, public.tournament_balances
  to authenticated;
-- Nobody, not even the service role, may rewrite money history.
revoke update, delete, truncate on public.ledger, public.ledger_status_events from service_role;
