-- Cloud Mahjong · the American Arena moves to 7 PM Pacific, the same time as the Nightly 7.
--
-- Both events still run every night as separate tournaments with separate tables and
-- leaderboards (the American rows keep "variant": "american" in their format). Only the clock changes.
--
-- 1. ensure_american_arenas() now schedules each night's American Arena at 19:00 Los Angeles time.
-- 2. American Arena rows already on the schedule that have not started yet move from 18:00 to 19:00.
--    Their ids stay the same, so anyone who already joined stays entered. Events that have started
--    or finished are left alone.

create or replace function public.ensure_american_arenas(p_days int default 7)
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
    continue when exists (select 1 from public.tournaments t where t.name = 'American Arena' and t.start_at = v_start);
    insert into public.tournaments (name, kind, status, start_at, reg_opens_at, entry_cents, min_players, max_players, format)
    values ('American Arena', 'house', 'registration', v_start, least(now(), v_start), 0, 4, 256,
            '{"kind": "arena", "variant": "american", "minutes": 60, "join_minutes": 40, "match_hands": 4,
              "min_matches": 3, "bot_fill_seconds": 30}');
    v_made := v_made + 1;
  end loop;
  return v_made;
end $$;

revoke all on function public.ensure_american_arenas(int) from public, anon, authenticated;
grant execute on function public.ensure_american_arenas(int) to service_role;

update public.tournaments t
   set start_at = t.start_at + interval '1 hour'
 where t.name = 'American Arena'
   and t.status = 'registration'
   and t.start_at > now()
   and to_char(t.start_at at time zone 'America/Los_Angeles', 'HH24:MI') = '18:00'
   and not exists (select 1 from public.tournaments o
                    where o.name = 'American Arena' and o.start_at = t.start_at + interval '1 hour');

select public.ensure_american_arenas(7);
