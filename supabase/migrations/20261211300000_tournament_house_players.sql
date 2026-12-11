-- Cloud Mahjong · House players: our own bots enter official tournaments, so a field is never empty.
--
-- 1. tournaments.kind tells the Nightly 7, other staff events and (later) player-made events apart.
-- 2. house_fill / house_seed: whether house players enter, and the seed that fixes this event's numbers.
-- 3. app.house_count() says how many have entered by a given time. The game server (house.ts) uses the
--    same rule, so the tournaments page and the standings agree:
--      more than 72 hours before the start   E = 5 + s % 16                   (5 to 20)
--      the last 72 hours                     max(E, 10) rising to F            (10 to 30)
--      from the start                        F = max(10 + (s / 16) % 21, E)    (10 to 30)
-- 4. tournament_field() adds `house` and `players` (real + house). `registered` keeps its meaning.
-- 5. player_levels() gives the game server the bot strength that suits each player.

alter table public.tournaments
  add column kind text not null default 'house' check (kind in ('nightly', 'house', 'custom')),
  add column house_fill boolean not null default true,
  add column house_seed int not null default floor(random() * 2147483647)::int check (house_seed >= 0);

update public.tournaments set kind = 'nightly' where name = 'Nightly 7';

create function app.house_count(p_seed int, p_start timestamptz, p_at timestamptz)
returns int language sql immutable set search_path = '' as $$
  with r as (
    select 5 + (abs(p_seed) % 16) as e,
           greatest(10 + ((abs(p_seed) / 16) % 21), 5 + (abs(p_seed) % 16)) as f,
           extract(epoch from (p_start - p_at)) / 3600.0 as h
  )
  select case
           when h > 72 then e
           when h <= 0 then f
           else greatest(e, 10) + floor((f - greatest(e, 10)) * power(1 - h / 72.0, 1.5))::int
         end
  from r
$$;

-- Seats taken for a published tournament, real players and house players. No names.
drop function public.tournament_field(uuid);
create function public.tournament_field(p_tournament_id uuid)
returns table (registered int, paid int, checked_in int, seats_left int, house int, players int)
language sql stable security definer set search_path = '' as $$
  with f as (
    select t.id, t.max_players,
           case when t.house_fill and t.kind <> 'custom' and t.status <> 'cancelled'
                then app.house_count(t.house_seed, t.start_at, now()) else 0 end as house,
           count(e.id) filter (where e.status in ('registered', 'paid', 'checked_in'))::int as registered,
           count(e.id) filter (where e.status in ('paid', 'checked_in'))::int as paid,
           count(e.id) filter (where e.status = 'checked_in')::int as checked_in
    from public.tournaments t
    left join public.entries e on e.tournament_id = t.id
    where t.id = p_tournament_id and t.status <> 'draft'
    group by t.id
  )
  select registered, paid, checked_in, greatest(max_players - registered, 0)::int, house, registered + house
  from f
$$;
grant execute on function public.tournament_field(uuid) to anon, authenticated;
grant execute on function app.house_count(int, timestamptz, timestamptz) to anon, authenticated, service_role;

-- The bot strength that suits each player: 0 Beginner (fewer than 40 finished hands), 1 Medium (40 to 400),
-- 2 Master (more than 400, or a top-3 finish in any event). Game server only.
create function public.player_levels(p_user_ids uuid[])
returns table (user_id uuid, hands int, best_place int, level int)
language sql stable security definer set search_path = '' as $$
  with u as (select distinct unnest(p_user_ids) as id),
  h as (
    select s.user_id, count(*)::int as hands
    from public.game_seats s
    join public.hands x on x.game_id = s.game_id
    where s.user_id in (select id from u)
    group by s.user_id
  ),
  b as (
    select e.user_id, min(e.place)::int as best_place
    from public.entries e
    where e.user_id in (select id from u) and e.place is not null
    group by e.user_id
  )
  select u.id, coalesce(h.hands, 0), b.best_place,
         case when coalesce(h.hands, 0) > 400 or coalesce(b.best_place, 99) <= 3 then 2
              when coalesce(h.hands, 0) >= 40 then 1
              else 0 end
  from u
  left join h on h.user_id = u.id
  left join b on b.user_id = u.id
$$;
revoke all on function public.player_levels(uuid[]) from public, anon, authenticated;
grant execute on function public.player_levels(uuid[]) to service_role;

-- New nightly rows are marked as such.
create or replace function public.ensure_nightly_tournaments(p_days int default 7)
returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'America/Los_Angeles')::date;
  v_start timestamptz;
  v_made  int := 0;
begin
  for d in 0 .. greatest(0, least(coalesce(p_days, 7), 30)) - 1 loop
    v_start := ((v_today + d) + time '19:00') at time zone 'America/Los_Angeles';
    continue when v_start + interval '40 minutes' <= now();
    continue when exists (select 1 from public.tournaments t where t.name = 'Nightly 7' and t.start_at = v_start);
    insert into public.tournaments (name, kind, status, start_at, reg_opens_at, entry_cents, min_players, max_players, format)
    values ('Nightly 7', 'nightly', 'registration', v_start, least(now(), v_start), 0, 4, 256,
            '{"kind": "arena", "minutes": 60, "join_minutes": 40, "match_hands": 4, "min_matches": 3,
              "bot_fill_seconds": 30, "min_faan": 3}');
    v_made := v_made + 1;
  end loop;
  return v_made;
end $$;
revoke all on function public.ensure_nightly_tournaments(int) from public, anon, authenticated;
grant execute on function public.ensure_nightly_tournaments(int) to service_role;
