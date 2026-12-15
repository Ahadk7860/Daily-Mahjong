-- Fixes from the 15 Dec 2026 scale, security and reliability audit.
--
--  1. Events up to 2,000 players. The limit was 256 in three places: the column check, the
--     nightly generators and the game server (MAX_TABLES). One process was measured at 2,000
--     players with room to spare. Scheduled events that have not started are raised too.
--  2. Leftover table rights. A table made in `public` or `app` gets Supabase's default grants,
--     so `anon` and `authenticated` held TRUNCATE, TRIGGER and REFERENCES on public.memberships.
--     Nothing in the API can use them today, but TRUNCATE ignores row-level security, so they go
--     from every table.
--  3. Row-level security on every `app` table. No browser role has a grant there, so this only
--     makes a stray GRANT harmless. Functions run as the owner and are not affected.
--  4. memberships_select_own evaluated auth.uid() once per row.
--  5. An index for every foreign key that had none (deletes and joins scan without one).
--  6. cron.job_run_details grew without end: trimmed to 14 days, daily.
--  7. Analytics heartbeats come once a minute instead of twice (half the writes of the busiest
--     call). A heartbeat now says how many seconds it stands for in props.s; one without it is
--     an old 30 second tick.

-- 1 ---------------------------------------------------------------------------------------------
alter table public.tournaments drop constraint tournaments_max_players_check;
alter table public.tournaments add constraint tournaments_max_players_check check (max_players between 4 and 2000);
alter table public.tournaments alter column max_players set default 2000;

update public.tournaments set max_players = 2000
where max_players = 256 and kind in ('nightly', 'house') and status in ('registration', 'check_in') and start_at > now();

do $$
declare
  f regprocedure;
  v_old text;
  v_new text;
begin
  foreach f in array array['public.ensure_nightly_tournaments(int)'::regprocedure, 'public.ensure_american_arenas(int)'::regprocedure] loop
    v_old := pg_get_functiondef(f);
    v_new := replace(v_old, ', 0, 4, 256,', ', 0, 4, 2000,');
    if v_new = v_old then raise exception '% no longer sets max_players the way this migration expects', f; end if;
    execute v_new;
  end loop;
end $$;

-- 2 ---------------------------------------------------------------------------------------------
do $$
declare t record;
begin
  for t in select n.nspname, c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname in ('public', 'app') and c.relkind in ('r', 'p') loop
    execute format('revoke truncate, trigger, references on table %I.%I from anon, authenticated', t.nspname, t.relname);
  end loop;
end $$;
alter default privileges in schema public revoke truncate, trigger, references on tables from anon, authenticated;
alter default privileges in schema app revoke all on tables from anon, authenticated;

-- 3 ---------------------------------------------------------------------------------------------
do $$
declare t record;
begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'app' and c.relkind in ('r', 'p') and not c.relrowsecurity loop
    execute format('alter table app.%I enable row level security', t.relname);
  end loop;
end $$;

-- 4 ---------------------------------------------------------------------------------------------
drop policy memberships_select_own on public.memberships;
create policy memberships_select_own on public.memberships for select to authenticated
  using (user_id = (select auth.uid()));

-- 5 ---------------------------------------------------------------------------------------------
do $$
declare k record;
begin
  for k in
    select n.nspname, c.relname, a.attname
    from pg_constraint con
    join pg_class c on c.oid = con.conrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid and a.attnum = con.conkey[1]
    where con.contype = 'f' and n.nspname in ('public', 'app') and array_length(con.conkey, 1) = 1
      and not exists (select 1 from pg_index i where i.indrelid = c.oid and i.indkey[0] = con.conkey[1])
    group by 1, 2, 3
  loop
    execute format('create index if not exists %I on %I.%I (%I)', left(k.relname || '_' || k.attname || '_fk_idx', 63), k.nspname, k.relname, k.attname);
  end loop;
end $$;

-- 6 ---------------------------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('cron-history-trim', '17 10 * * *', $job$delete from cron.job_run_details where end_time < now() - interval '14 days'$job$);
  end if;
exception when others then
  raise notice 'pg_cron not set up (%); cron history is not trimmed', sqlerrm;
end $$;

-- 7 ---------------------------------------------------------------------------------------------
do $$
declare
  v_old text := pg_get_functiondef('app.analytics_rollup(timestamptz)'::regprocedure);
  v_new text;
begin
  v_new := replace(v_old, $a$count(*) filter (where ev.name = 'heartbeat') as beats,$a$,
    $b$count(*) filter (where ev.name = 'heartbeat') as beats,
      coalesce(sum(case when (ev.props ->> 's') ~ '^[0-9]{1,3}$' then least((ev.props ->> 's')::int, 120) else 30 end)
        filter (where ev.name = 'heartbeat'), 0)::int as beat_seconds,$b$);
  v_new := replace(v_new, 'least(r.beats * 30, r.wall + 30)', 'least(r.beat_seconds, r.wall + 60)');
  if v_new = v_old or position('r.beat_seconds' in v_new) = 0 or position('as beat_seconds' in v_new) = 0 then
    raise exception 'app.analytics_rollup no longer counts heartbeats the way this migration expects';
  end if;
  execute v_new;
end $$;

-- 8 ---------------------------------------------------------------------------------------------
-- Tournament chat over Realtime Broadcast. The page used to listen with postgres_changes, where
-- the database checks every new line against every listener on one thread, and which tops out
-- with the number of viewers. Now each new line is sent once to the channel "tchat:<date>".
-- The channel is private: browsers may listen (the policy below) and have no policy to send, so
-- only the database can put a line on it. The table stays in the old publication until every
-- open page has the new script; a later migration takes it out.
create function app.tournament_chat_broadcast() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  begin
    perform realtime.send(
      jsonb_build_object('id', new.id, 'name', new.name, 'body', new.body, 'created_at', new.created_at),
      'msg', 'tchat:' || new.room::text, true);
  exception when others then
    -- The line is saved either way; pages also catch up by asking for what they missed.
    raise warning 'tournament chat broadcast failed: %', sqlerrm;
  end;
  return null;
end $$;
revoke all on function app.tournament_chat_broadcast() from public, anon, authenticated;
create trigger tournament_chat_broadcast after insert on public.tournament_chat
  for each row execute function app.tournament_chat_broadcast();

create policy tournament_chat_listen on realtime.messages for select to anon, authenticated
  using (extension = 'broadcast' and realtime.topic() ~ '^tchat:\d{4}-\d{2}-\d{2}$');
