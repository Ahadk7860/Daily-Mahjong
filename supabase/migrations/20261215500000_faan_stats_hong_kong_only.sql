-- Faan figures count Hong Kong hands only.
--
-- Bug (15 Dec 2026): a profile showed "Biggest hand: 60 faan". record_hand() read result.faan for every
-- hand, but the American engine puts the card value there (25, 30, 50, 60 points), so American wins
-- went into player_stats.total_faan and biggest_faan. Hong Kong faan never passes 13.
--
-- Fix:
--   1. player_stats.faan_wins: Hong Kong wins, the divisor for "average win" (wins still counts both games).
--   2. record_hand(): American hands leave total_faan, biggest_faan and faan_wins alone. Hands, wins,
--      streaks and points still count every game, as before.
--   3. merge_guest_account(): carries faan_wins across.
--   4. profile_stats() returns faan_wins; profile_games() gives best_faan 0 for American games.
--   5. Backfill: recompute the three faan columns from the recorded Hong Kong hands.

alter table public.player_stats add column if not exists faan_wins int not null default 0;
comment on column public.player_stats.faan_wins is 'Hong Kong winning hands: the divisor for average faan';

create or replace function public.record_hand(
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
  -- American hands put the card value (25, 30, 50, 60 points...) in result.faan. Those are not faan,
  -- so they never feed the faan figures (biggest hand, average win), which are Hong Kong only.
  v_hk        boolean := coalesce(p_engine_version, '') not like 'american%';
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
      total_faan     = st.total_faan + case when v_won and v_hk then v_faan else 0 end,
      biggest_faan   = greatest(st.biggest_faan, case when v_won and v_hk then v_faan else 0 end),
      faan_wins      = st.faan_wins + (v_won and v_hk)::int,
      points         = st.points + p_deltas[v_seat.seat + 1],
      current_streak = case when v_won then st.current_streak + 1 else 0 end,
      best_streak    = greatest(st.best_streak, case when v_won then st.current_streak + 1 else 0 end),
      updated_at     = now()
    where st.user_id = v_seat.user_id;
  end loop;

  return jsonb_build_object('status', 'recorded', 'hand_id', v_hand_id);
end $$;

create or replace function public.merge_guest_account(p_token text)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid   uuid := app.require_full_account();
  v_guest uuid;
  v_seats int;
  g       public.player_stats;
begin
  delete from app.guest_merge_tokens
  where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')
    and expires_at > now()
  returning guest_id into v_guest;
  if v_guest is null then
    raise exception 'merge link expired or already used' using errcode = 'P0002';
  end if;
  if v_guest = v_uid then
    return jsonb_build_object('status', 'same_account');
  end if;
  if not exists (select 1 from public.profiles where id = v_guest and is_guest) then
    raise exception 'only guest progress can be merged' using errcode = '42501';
  end if;

  update public.game_seats set user_id = v_uid where user_id = v_guest;
  get diagnostics v_seats = row_count;
  update public.games set host_id = v_uid where host_id = v_guest;

  select * into g from public.player_stats where user_id = v_guest;
  if found then
  update public.player_stats st set
    hands        = st.hands + g.hands,
    wins         = st.wins + g.wins,
    self_draws   = st.self_draws + g.self_draws,
    deal_ins     = st.deal_ins + g.deal_ins,
    total_faan   = st.total_faan + g.total_faan,
    faan_wins    = st.faan_wins + g.faan_wins,
    biggest_faan = greatest(st.biggest_faan, g.biggest_faan),
    points       = st.points + g.points,
    best_streak  = greatest(st.best_streak, g.best_streak),
    updated_at   = now()
  where st.user_id = v_uid;
  update public.player_stats set hands = 0, wins = 0, self_draws = 0, deal_ins = 0,
    total_faan = 0, biggest_faan = 0, faan_wins = 0, points = 0, current_streak = 0, best_streak = 0,
    updated_at = now()
  where user_id = v_guest;
  end if;

  perform app.audit('account.merge_guest', 'user:' || v_uid,
                    jsonb_build_object('guest_id', v_guest),
                    jsonb_build_object('seats_moved', v_seats));
  return jsonb_build_object('status', 'merged', 'seats_moved', v_seats);
end $$;

drop function if exists public.profile_stats(uuid);
create function public.profile_stats(p_user uuid)
returns table (hands int, wins int, self_draws int, deal_ins int, total_faan int,
               biggest_faan int, current_streak int, best_streak int, faan_wins int)
language sql stable security definer set search_path = '' as $$
  select s.hands, s.wins, s.self_draws, s.deal_ins, s.total_faan, s.biggest_faan,
         s.current_streak, s.best_streak, s.faan_wins
  from public.player_stats s
  join public.profiles p on p.id = s.user_id
  where s.user_id = p_user and app.may_view(p.id, p.stats_visibility)
$$;
revoke all on function public.profile_stats(uuid) from public;
grant execute on function public.profile_stats(uuid) to anon, authenticated;

create or replace function public.profile_games(p_user uuid, p_limit int default 10, p_offset int default 0)
returns table (game_id uuid, kind public.game_kind, ended_at timestamptz, my_seat smallint,
               seats jsonb, best_faan int, hands_played int)
language sql stable security definer set search_path = '' as $$
  with mine as (
    select gs.game_id, gs.seat, g.kind, g.ended_at, g.rules
    from public.game_seats gs
    join public.games g on g.id = gs.game_id
    join public.profiles p on p.id = gs.user_id
    where gs.user_id = p_user and g.status = 'finished'
      and app.may_view(p.id, p.games_visibility)
    order by g.ended_at desc nulls last
    limit least(greatest(coalesce(p_limit, 10), 1), 50) offset greatest(coalesce(p_offset, 0), 0)
  )
  select m.game_id, m.kind, m.ended_at, m.seat,
    (select coalesce(jsonb_agg(jsonb_build_object(
        'seat', s.seat, 'user_id', s.user_id, 'bot_level', s.bot_level, 'points', s.final_points,
        'name', coalesce(pr.display_name, m.rules->'house'->>s.seat::int), 'avatar', pr.avatar,
        'house', m.rules->'house'->>s.seat::int is not null and s.user_id is null) order by s.seat), '[]'::jsonb)
     from public.game_seats s left join public.profiles pr on pr.id = s.user_id
     where s.game_id = m.game_id),
    (select coalesce(max((h.result->>'faan')::int), 0) from public.hands h
     where h.game_id = m.game_id and (h.result->>'winner')::int = m.seat
       and h.engine_version not like 'american%'),
    (select count(*)::int from public.hands h where h.game_id = m.game_id)
  from mine m
  order by m.ended_at desc nulls last
$$;
revoke all on function public.profile_games(uuid, int, int) from public;
grant execute on function public.profile_games(uuid, int, int) to anon, authenticated;

-- Backfill from the recorded hands (only Hong Kong wins carry faan).
with calc as (
  select s.user_id,
         coalesce(sum((h.result ->> 'faan')::int), 0)::int as total_faan,
         coalesce(max((h.result ->> 'faan')::int), 0)::int as biggest_faan,
         count(*)::int as faan_wins
  from public.game_seats s
  join public.hands h on h.game_id = s.game_id and (h.result ->> 'winner')::int = s.seat
  where s.user_id is not null and h.engine_version not like 'american%'
  group by s.user_id
)
update public.player_stats st
set total_faan = coalesce(c.total_faan, 0),
    biggest_faan = coalesce(c.biggest_faan, 0),
    faan_wins = coalesce(c.faan_wins, 0)
from public.player_stats st2
left join calc c on c.user_id = st2.user_id
where st2.user_id = st.user_id;
