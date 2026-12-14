-- The Tournaments page asked the database once per event for player counts and once per finished
-- event for results: 19 calls a visit, repeated every minute. These two functions answer for a
-- list of events in one call each. The single-event functions stay (the account pages use them),
-- and the page falls back to them where these do not exist yet, so this is safe to apply before
-- or after the site deploy.

-- Seats taken for up to 40 published tournaments, real players and house players. No names.
create or replace function public.tournament_fields(p_ids uuid[])
returns table (tournament_id uuid, registered int, paid int, checked_in int, seats_left int, house int, players int)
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
    where t.id in (select x from unnest(p_ids[1:40]) as x) and t.status <> 'draft'
    group by t.id
  )
  select id, registered, paid, checked_in, greatest(max_players - registered, 0)::int, house, registered + house
  from f
$$;
revoke all on function public.tournament_fields(uuid[]) from public;
grant execute on function public.tournament_fields(uuid[]) to anon, authenticated, service_role;

-- Final places for up to 40 completed tournaments.
create or replace function public.tournament_results_many(p_ids uuid[])
returns table (tournament_id uuid, place int, user_id uuid, display_name text, avatar text, points int,
               prize_cents bigint)
language sql stable security definer set search_path = '' as $$
  select e.tournament_id, e.place, e.user_id, p.display_name, p.avatar, e.points, e.prize_cents
  from public.entries e
  join public.tournaments t on t.id = e.tournament_id
  join public.profiles p on p.id = e.user_id
  where e.tournament_id in (select x from unnest(p_ids[1:40]) as x) and t.status = 'completed' and e.place is not null
  order by e.tournament_id, e.place, p.display_name
$$;
revoke all on function public.tournament_results_many(uuid[]) from public;
grant execute on function public.tournament_results_many(uuid[]) to anon, authenticated, service_role;
