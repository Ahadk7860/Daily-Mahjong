-- Mahjong8 · Phase 1 · Games, seats, finished hands and lifetime stats.
--
-- Live table state lives in the game server and Redis. Postgres receives one transaction per
-- finished hand, through public.record_hand(), which only the service role may call. The call is
-- idempotent on (game_id, hand_no), so the server's outbox can retry safely.

create type public.game_kind as enum ('solo', 'room', 'tournament');
create type public.game_status as enum ('open', 'playing', 'finished', 'abandoned');

create table public.games (
  id            uuid primary key default gen_random_uuid(),
  kind          public.game_kind not null,
  room_code     text,
  rules         jsonb not null default '{}',
  status        public.game_status not null default 'open',
  host_id       uuid references public.profiles (id) on delete set null,
  tournament_id uuid,                                   -- FK added with the tournaments table
  round         int check (round >= 1),
  table_no      int check (table_no >= 1),
  created_at    timestamptz not null default now(),
  ended_at      timestamptz,
  constraint games_room_code_format check (room_code ~ '^[A-Z0-9]{6}$'),
  constraint games_rules_object check (jsonb_typeof(rules) = 'object'),
  constraint games_tournament_fields check (
    (kind = 'tournament') = (tournament_id is not null)
  )
);
-- A room code is only reserved while its room is live.
create unique index games_live_room_code_key on public.games (room_code)
  where room_code is not null and status in ('open', 'playing');
create index games_tournament_idx on public.games (tournament_id, round, table_no)
  where tournament_id is not null;

create table public.game_seats (
  game_id      uuid not null references public.games (id) on delete cascade,
  seat         smallint not null check (seat between 0 and 3),
  user_id      uuid references public.profiles (id) on delete set null,
  bot_level    smallint check (bot_level between 1 and 5),
  final_points int not null default 0,
  joined_at    timestamptz not null default now(),
  primary key (game_id, seat),
  constraint game_seats_human_or_bot check (user_id is null or bot_level is null)
);
create index game_seats_user_idx on public.game_seats (user_id, game_id);

create table public.hands (
  id             bigint generated always as identity primary key,
  game_id        uuid not null references public.games (id) on delete cascade,
  hand_no        int not null check (hand_no >= 1),
  seed           text not null,
  seed_hash      text not null,
  engine_version text not null,
  dealer         smallint not null check (dealer between 0 and 3),
  round_wind     smallint not null check (round_wind between 0 and 3),
  actions        jsonb not null check (jsonb_typeof(actions) = 'array'),
  result         jsonb not null check (jsonb_typeof(result) = 'object'),
  deltas         int[] not null,
  started_at     timestamptz,
  ended_at       timestamptz not null default now(),
  constraint hands_game_hand_key unique (game_id, hand_no),
  constraint hands_deltas_four check (array_length(deltas, 1) = 4 and array_lower(deltas, 1) = 1),
  constraint hands_seed_hash_hex check (seed_hash ~ '^[0-9a-f]{64}$')
);
create index hands_game_idx on public.hands (game_id, hand_no);

create table public.player_stats (
  user_id        uuid primary key references public.profiles (id) on delete cascade,
  hands          int not null default 0,
  wins           int not null default 0,
  self_draws     int not null default 0,
  deal_ins       int not null default 0,   -- hands lost by discarding the winning tile
  total_faan     int not null default 0,   -- summed over wins, for average faan
  biggest_faan   int not null default 0,
  points         bigint not null default 0,
  current_streak int not null default 0,   -- consecutive winning hands
  best_streak    int not null default 0,
  updated_at     timestamptz not null default now()
);

-- Skill rating is tracked silently from the first hand; players never read it in the MVP.
create table app.player_ratings (
  user_id    uuid primary key references public.profiles (id) on delete cascade,
  rating     numeric(7, 2) not null default 1500,
  hands      int not null default 0,
  updated_at timestamptz not null default now()
);
revoke all on app.player_ratings from public, anon, authenticated;
grant select, insert, update on app.player_ratings to service_role;

-- ---------------------------------------------------------------------------------------------
-- New auth user (guest or full) -> profile, private profile and stats rows.
-- ---------------------------------------------------------------------------------------------
create function app.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
begin
  loop
    v_name := 'Guest' || app.random_code(6);
    exit when not exists (select 1 from public.profiles p where lower(p.display_name) = lower(v_name));
  end loop;

  insert into public.profiles (id, display_name, is_guest)
  values (new.id, v_name, coalesce(new.is_anonymous, false));
  insert into public.profiles_private (user_id) values (new.id);
  insert into public.player_stats (user_id) values (new.id);
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function app.handle_new_user();

-- A guest who links Google or confirms an email stops being anonymous; mirror that.
create function app.handle_user_updated() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.profiles set is_guest = coalesce(new.is_anonymous, false)
  where id = new.id and is_guest is distinct from coalesce(new.is_anonymous, false);
  return new;
end $$;

create trigger on_auth_user_updated after update of is_anonymous on auth.users
  for each row execute function app.handle_user_updated();

-- ---------------------------------------------------------------------------------------------
-- record_hand: the game server's only write path for finished hands.
--
-- p_result shape (extra keys are kept as-is for replay and display):
--   { "winner": 0-3 | null,        -- null for a drawn hand
--     "self_draw": true | false,
--     "discarder": 0-3 | null,     -- seat that discarded the winning tile
--     "faan": int,                 -- winner's faan, 0 on a draw
--     "breakdown": [...] }
-- p_deltas: score change per seat, index 1..4 = seat 0..3, summing to zero.
-- seed_hash must be sha256(seed) in lowercase hex (published at hand start, Phase 6).
-- ---------------------------------------------------------------------------------------------
create function public.record_hand(
  p_game_id        uuid,
  p_hand_no        int,
  p_seed           text,
  p_seed_hash      text,
  p_engine_version text,
  p_dealer         smallint,
  p_round_wind     smallint,
  p_actions        jsonb,
  p_result         jsonb,
  p_deltas         int[],
  p_started_at     timestamptz default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_hand_id   bigint;
  v_winner    int := (p_result ->> 'winner')::int;
  v_discarder int := (p_result ->> 'discarder')::int;
  v_self_draw boolean := coalesce((p_result ->> 'self_draw')::boolean, false);
  v_faan      int := coalesce((p_result ->> 'faan')::int, 0);
  v_seat      record;
  v_won       boolean;
begin
  if (select sum(d) from unnest(p_deltas) d) <> 0 then
    raise exception 'deltas must sum to zero' using errcode = '22023';
  end if;
  if encode(sha256(convert_to(p_seed, 'UTF8')), 'hex') <> p_seed_hash then
    raise exception 'seed_hash does not match seed' using errcode = '22023';
  end if;
  if v_winner is not null and v_winner not between 0 and 3 then
    raise exception 'winner must be a seat 0-3' using errcode = '22023';
  end if;

  insert into public.hands (game_id, hand_no, seed, seed_hash, engine_version, dealer,
                            round_wind, actions, result, deltas, started_at)
  values (p_game_id, p_hand_no, p_seed, p_seed_hash, p_engine_version, p_dealer,
          p_round_wind, p_actions, p_result, p_deltas, p_started_at)
  on conflict (game_id, hand_no) do nothing
  returning id into v_hand_id;

  if v_hand_id is null then
    return jsonb_build_object('status', 'duplicate', 'game_id', p_game_id, 'hand_no', p_hand_no);
  end if;

  update public.games set status = 'playing'
  where id = p_game_id and status = 'open';

  for v_seat in
    select s.seat, s.user_id from public.game_seats s where s.game_id = p_game_id
  loop
    update public.game_seats set final_points = final_points + p_deltas[v_seat.seat + 1]
    where game_id = p_game_id and seat = v_seat.seat;

    continue when v_seat.user_id is null;
    v_won := v_winner is not null and v_winner = v_seat.seat;

    update public.player_stats st set
      hands          = st.hands + 1,
      wins           = st.wins + v_won::int,
      self_draws     = st.self_draws + (v_won and v_self_draw)::int,
      deal_ins       = st.deal_ins + (v_discarder is not null and v_discarder = v_seat.seat)::int,
      total_faan     = st.total_faan + case when v_won then v_faan else 0 end,
      biggest_faan   = greatest(st.biggest_faan, case when v_won then v_faan else 0 end),
      points         = st.points + p_deltas[v_seat.seat + 1],
      current_streak = case when v_won then st.current_streak + 1 else 0 end,
      best_streak    = greatest(st.best_streak, case when v_won then st.current_streak + 1 else 0 end),
      updated_at     = now()
    where st.user_id = v_seat.user_id;
  end loop;

  return jsonb_build_object('status', 'recorded', 'hand_id', v_hand_id);
end $$;

-- ---------------------------------------------------------------------------------------------
-- Read helper for the stats page: the caller's recent hands. SECURITY INVOKER, so RLS applies.
-- ---------------------------------------------------------------------------------------------
create function public.my_recent_hands(p_limit int default 20, p_before timestamptz default null)
returns table (
  hand_id    bigint,
  game_id    uuid,
  game_kind  public.game_kind,
  hand_no    int,
  seat       smallint,
  delta      int,
  won        boolean,
  self_draw  boolean,
  faan       int,
  ended_at   timestamptz
)
language sql stable set search_path = '' as $$
  select h.id, h.game_id, g.kind, h.hand_no, s.seat, h.deltas[s.seat + 1],
         coalesce((h.result ->> 'winner')::int = s.seat, false),
         coalesce((h.result ->> 'winner')::int = s.seat
                  and (h.result ->> 'self_draw')::boolean, false),
         case when (h.result ->> 'winner')::int = s.seat
              then coalesce((h.result ->> 'faan')::int, 0) else 0 end,
         h.ended_at
  from public.game_seats s
  join public.games g on g.id = s.game_id
  join public.hands h on h.game_id = s.game_id
  where s.user_id = auth.uid()
    and (p_before is null or h.ended_at < p_before)
  order by h.ended_at desc
  limit least(greatest(coalesce(p_limit, 20), 1), 100)
$$;

-- ---------------------------------------------------------------------------------------------
-- RLS: players read games they sat in (or host), their seats' tables and hands; staff read all.
-- No browser writes.
-- ---------------------------------------------------------------------------------------------
create function app.sat_in_game(p_game_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.game_seats s
                 where s.game_id = p_game_id and s.user_id = auth.uid())
$$;
grant execute on function app.sat_in_game(uuid) to authenticated;

alter table public.games enable row level security;
alter table public.game_seats enable row level security;
alter table public.hands enable row level security;
alter table public.player_stats enable row level security;

create policy games_select on public.games for select to authenticated
  using (host_id = (select auth.uid()) or app.sat_in_game(id) or (select app.is_staff()));
create policy game_seats_select on public.game_seats for select to authenticated
  using (app.sat_in_game(game_id) or (select app.is_staff()));
create policy hands_select on public.hands for select to authenticated
  using (app.sat_in_game(game_id) or (select app.is_staff()));
create policy player_stats_select on public.player_stats for select to authenticated
  using (user_id = (select auth.uid()) or (select app.is_staff()));

revoke all on public.games, public.game_seats, public.hands, public.player_stats
  from anon, authenticated;
grant select on public.games, public.game_seats, public.hands, public.player_stats to authenticated;

revoke execute on function public.record_hand(uuid, int, text, text, text, smallint, smallint,
                                              jsonb, jsonb, int[], timestamptz)
  from public, anon, authenticated;
grant execute on function public.record_hand(uuid, int, text, text, text, smallint, smallint,
                                             jsonb, jsonb, int[], timestamptz)
  to service_role;
revoke execute on function public.my_recent_hands(int, timestamptz) from public, anon;
grant execute on function public.my_recent_hands(int, timestamptz) to authenticated;
