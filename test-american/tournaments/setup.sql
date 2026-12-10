-- American Arena: a free one-hour American mahjong arena every night at 6 PM Pacific.
--
-- NOT a migration on purpose: nothing in this file runs until someone decides the American
-- events should exist in the live database and applies it by hand (move it into
-- supabase/migrations/ then). It adds rows only; it changes nothing that exists.
--
-- The game server reads format.variant = 'american' and seats every table of the event at an
-- American table. The events are listed at /test-american/tournaments/.
--
-- BEFORE applying: the main /tournaments/ page lists every published event and would show these
-- rows with a link to the Hong Kong table. First make it skip rows that have format.variant
-- (one line in buildEvents() in tournaments/tournaments.js: rows.filter(r => !r.format?.variant)).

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
    insert into public.tournaments (name, status, start_at, reg_opens_at, entry_cents, min_players, max_players, format)
    values ('American Arena', 'registration', v_start, least(now(), v_start), 0, 4, 256,
            '{"kind": "arena", "variant": "american", "minutes": 60, "join_minutes": 40, "match_hands": 4,
              "min_matches": 3, "bot_fill_seconds": 30}');
    v_made := v_made + 1;
  end loop;
  return v_made;
end $$;

create unique index tournaments_american_arena_once on public.tournaments (start_at) where name = 'American Arena';

revoke all on function public.ensure_american_arenas(int) from public, anon, authenticated;
grant execute on function public.ensure_american_arenas(int) to service_role;

-- Keep a week on the schedule from inside the database where pg_cron is available.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('american-arena', '7 * * * *', 'select public.ensure_american_arenas(7)');
  end if;
exception when others then
  raise notice 'pg_cron not set up (%): call ensure_american_arenas() by hand', sqlerrm;
end $$;

select public.ensure_american_arenas(7);
