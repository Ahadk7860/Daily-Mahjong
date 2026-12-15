-- Cloud Mahjong · American Arena: a free one-hour American Mahjong arena every night at 6 PM Pacific,
-- one hour before the Nightly 7.
--
-- It adds rows and two functions; it changes no existing row.
--
-- 1. ensure_american_arenas() keeps a week of American Arena events on the schedule. Their format
--    carries "variant": "american", which the game server reads to seat every table of the event at
--    an American table (scored in tournament points), and which /tournaments/ reads to list them
--    under American and keep them out of the Hong Kong list.
-- 2. The events are kind 'house' (a staff event), not 'nightly': 'nightly' stays the Nightly 7 alone,
--    which the tournament chat and the dashboard look up by that kind. House players enter them the
--    same way (house_fill defaults to true), so the field is never empty.
-- 3. ensure_nightly_tournaments() now also calls it, so the game server's hourly call and the
--    existing pg_cron job keep both events on the schedule with no change to either.

create function public.ensure_american_arenas(p_days int default 7)
returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'America/Los_Angeles')::date;
  v_start timestamptz;
  v_made  int := 0;
begin
  for d in 0 .. greatest(0, least(coalesce(p_days, 7), 30)) - 1 loop
    v_start := ((v_today + d) + time '18:00') at time zone 'America/Los_Angeles';
    continue when v_start + interval '40 minutes' <= now();
    continue when exists (select 1 from public.tournaments t where t.name = 'American Arena' and t.start_at = v_start);
    insert into public.tournaments (name, kind, status, start_at, reg_opens_at, entry_cents, min_players, max_players, format)
    values ('American Arena', 'house', 'registration', v_start, least(now(), v_start), 0, 4, 256,
            '{"kind": "arena", "variant": "american", "minutes": 60, "join_minutes": 40, "match_hands": 4,
              "min_matches": 3, "bot_fill_seconds": 30}');
    v_made := v_made + 1;
  end loop;
  return v_made;
end $$;

create unique index tournaments_american_arena_once on public.tournaments (start_at) where name = 'American Arena';

revoke all on function public.ensure_american_arenas(int) from public, anon, authenticated;
grant execute on function public.ensure_american_arenas(int) to service_role;

-- The Nightly 7 as before (20261211300000), then the American Arena.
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
  return v_made + public.ensure_american_arenas(p_days);
end $$;
revoke all on function public.ensure_nightly_tournaments(int) from public, anon, authenticated;
grant execute on function public.ensure_nightly_tournaments(int) to service_role;

select public.ensure_american_arenas(7);
