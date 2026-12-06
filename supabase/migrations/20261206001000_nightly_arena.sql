-- Mahjong8 · The Nightly 7: a free one-hour arena every night at 7 PM Pacific.
--
-- 1. An arena has no check-in and lets players enter after it has started, until its join
--    window closes (format.join_minutes, 40 by default).
-- 2. ensure_nightly_tournaments() puts the coming nights on the schedule. The game server calls
--    it every hour; where pg_cron is available the database also calls it itself, so the list
--    stays full even if the game server is down.

-- A whole number from an event's format, or the default when it is missing or not a number.
create function app.format_int(p_format jsonb, p_key text, p_default int)
returns int language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p_format -> p_key) = 'number'
              then greatest(0, least(100000, (p_format ->> p_key)::numeric))::int
              else p_default end
$$;

create or replace function public.register_for_tournament(p_tournament_id uuid)
returns public.entries
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := app.require_full_account();
  v_t     public.tournaments;
  v_pp    public.profiles_private;
  v_cfg   app.config;
  v_taken int;
  v_entry public.entries;
begin
  select * into v_t from public.tournaments where id = p_tournament_id for update;
  if not found or v_t.status = 'draft' then
    raise exception 'tournament not found' using errcode = 'P0002';
  end if;
  -- Open while registration is, and for an arena also after the start, until its join window closes.
  if now() < v_t.reg_opens_at
     or not (v_t.status = 'registration'
             or (v_t.status = 'running' and coalesce(v_t.format->>'kind', '') = 'arena'
                 and now() < v_t.start_at + make_interval(mins => app.format_int(v_t.format, 'join_minutes', 40)))) then
    raise exception 'registration is not open' using errcode = '55000';
  end if;

  select * into v_cfg from app.config;
  select * into v_pp from public.profiles_private where user_id = v_uid;
  if v_pp.birth_date is null then
    raise exception 'birth date required' using errcode = '23502',
      hint = 'add your date of birth to your profile';
  end if;
  if v_pp.birth_date > (current_date - make_interval(years => v_cfg.min_age_years))::date then
    raise exception 'you must be % or older to enter', v_cfg.min_age_years using errcode = '42501';
  end if;

  select * into v_entry from public.entries
  where tournament_id = p_tournament_id and user_id = v_uid;
  if found and v_entry.status in ('registered', 'paid', 'checked_in') then
    return v_entry;                                       -- already in; idempotent
  end if;
  if found and v_entry.status <> 'withdrawn' then
    raise exception 'entry is %', v_entry.status using errcode = '55000';
  end if;

  select count(*) into v_taken from public.entries
  where tournament_id = p_tournament_id and status in ('registered', 'paid', 'checked_in');
  if v_taken >= v_t.max_players then
    raise exception 'tournament is full' using errcode = '55000';
  end if;

  if v_entry.id is not null then
    update public.entries set status = 'registered', registered_at = now()
    where id = v_entry.id returning * into v_entry;
  else
    loop
      begin
        insert into public.entries (tournament_id, user_id, ref_code)
        values (p_tournament_id, v_uid, 'MJ-' || v_t.number || '-' || app.random_code(3))
        returning * into v_entry;
        exit;
      exception when unique_violation then
        -- ref_code collision: try another. A duplicate (tournament, user) cannot happen here
        -- because the tournament row is locked and we checked above.
        null;
      end;
    end loop;
  end if;
  return v_entry;
end $$;

-- The next p_days nights at 19:00 America/Los_Angeles (daylight saving included). A night whose
-- join window has already closed is skipped. Safe to call as often as you like.
create function public.ensure_nightly_tournaments(p_days int default 7)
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
    insert into public.tournaments (name, status, start_at, reg_opens_at, entry_cents, min_players, max_players, format)
    values ('Nightly 7', 'registration', v_start, least(now(), v_start), 0, 4, 256,
            '{"kind": "arena", "minutes": 60, "join_minutes": 40, "match_hands": 4, "min_matches": 3,
              "bot_fill_seconds": 30, "min_faan": 3}');
    v_made := v_made + 1;
  end loop;
  return v_made;
end $$;

-- One Nightly 7 per start time, even if two callers race.
create unique index tournaments_nightly_once on public.tournaments (start_at) where name = 'Nightly 7';

revoke all on function public.ensure_nightly_tournaments(int) from public, anon, authenticated;
grant execute on function public.ensure_nightly_tournaments(int) to service_role;
grant execute on function app.format_int(jsonb, text, int) to anon, authenticated, service_role;

-- Where pg_cron can be had (Supabase), top the schedule up every hour from inside the database.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('nightly-7', '5 * * * *', 'select public.ensure_nightly_tournaments(7)');
  end if;
exception when others then
  raise notice 'pg_cron not set up (%); the game server keeps the schedule instead', sqlerrm;
end $$;

select public.ensure_nightly_tournaments(7);
