-- Mahjong8 · Functions the browser and admin console call (Supabase RPC).
--
-- Player functions check the caller's account; staff functions call app.require_staff(), which
-- also enforces the two-factor rule, and write the audit log. All are SECURITY DEFINER with an
-- empty search_path so table names are always schema-qualified.

-- =============================================================================================
-- Public reads (lobby and results pages; cached at the edge, so cheap to call)
-- =============================================================================================

-- Seats taken and confirmed for a published tournament. No names.
create function public.tournament_field(p_tournament_id uuid)
returns table (registered int, paid int, checked_in int, seats_left int)
language sql stable security definer set search_path = '' as $$
  select count(*) filter (where e.status in ('registered', 'paid', 'checked_in'))::int,
         count(*) filter (where e.status in ('paid', 'checked_in'))::int,
         count(*) filter (where e.status = 'checked_in')::int,
         greatest(t.max_players
                  - count(*) filter (where e.status in ('registered', 'paid', 'checked_in')), 0)::int
  from public.tournaments t
  left join public.entries e on e.tournament_id = t.id
  where t.id = p_tournament_id and t.status <> 'draft'
  group by t.id, t.max_players
$$;

-- Final places of a completed tournament: display name and avatar only.
create function public.tournament_results(p_tournament_id uuid)
returns table (place int, user_id uuid, display_name text, avatar text, points int,
               prize_cents bigint)
language sql stable security definer set search_path = '' as $$
  select e.place, e.user_id, p.display_name, p.avatar, e.points, e.prize_cents
  from public.entries e
  join public.tournaments t on t.id = e.tournament_id
  join public.profiles p on p.id = e.user_id
  where e.tournament_id = p_tournament_id and t.status = 'completed' and e.place is not null
  order by e.place, p.display_name
$$;

-- =============================================================================================
-- Player: tournament entry
-- =============================================================================================

create function public.register_for_tournament(p_tournament_id uuid)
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
  if v_t.status <> 'registration' or now() < v_t.reg_opens_at then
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

create function public.withdraw_from_tournament(p_tournament_id uuid)
returns public.entries
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := app.require_full_account();
  v_t     public.tournaments;
  v_entry public.entries;
begin
  select * into v_t from public.tournaments where id = p_tournament_id;
  if not found or v_t.status not in ('registration', 'check_in') then
    raise exception 'withdrawals are closed' using errcode = '55000';
  end if;
  update public.entries set status = 'withdrawn'
  where tournament_id = p_tournament_id and user_id = v_uid
    and status in ('registered', 'paid', 'checked_in')
  returning * into v_entry;
  if not found then
    raise exception 'no active entry' using errcode = 'P0002';
  end if;
  -- A paid withdrawal shows up for staff to refund (entry status withdrawn + entry ledger row).
  return v_entry;
end $$;

create function public.check_in(p_tournament_id uuid)
returns public.entries
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := app.require_full_account();
  v_t     public.tournaments;
  v_entry public.entries;
begin
  select * into v_t from public.tournaments where id = p_tournament_id;
  if not found or not (v_t.status = 'check_in'
                       or (v_t.status = 'registration'
                           and now() between v_t.start_at - interval '30 minutes' and v_t.start_at))
  then
    raise exception 'check-in is not open' using errcode = '55000';
  end if;
  update public.entries set status = 'checked_in'
  where tournament_id = p_tournament_id and user_id = v_uid and status in ('paid', 'checked_in')
  returning * into v_entry;
  if not found then
    raise exception 'only paid entries can check in' using errcode = '55000';
  end if;
  return v_entry;
end $$;

-- Winner confirms a prize arrived.
create function public.mark_prize_received(p_ledger_id bigint)
returns public.ledger_status
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_full_account();
  v_row record;
begin
  select l.id, l.user_id, l.type, l.status into v_row
  from public.ledger_current l where l.id = p_ledger_id;
  if not found or v_row.user_id is distinct from v_uid or v_row.type <> 'prize' then
    raise exception 'prize not found' using errcode = 'P0002';
  end if;
  if v_row.status = 'received' then
    return 'received';
  end if;
  if v_row.status <> 'sent' then
    raise exception 'prize has not been sent yet' using errcode = '55000';
  end if;
  insert into public.ledger_status_events (ledger_id, status, actor_id)
  values (p_ledger_id, 'received', v_uid);
  return 'received';
end $$;

-- =============================================================================================
-- Guest -> full account when linking is impossible
--
-- Normal upgrade keeps the same user id (linkIdentity / updateUser on the guest session), so
-- nothing moves. If the Google account or email already belongs to an existing account, the
-- client: (1) as the guest, calls create_guest_merge_token(); (2) signs in to the existing
-- account; (3) calls merge_guest_account(token). Seats, hosted games and stats move over.
-- =============================================================================================

create table app.guest_merge_tokens (
  token_hash text primary key,
  guest_id   uuid not null references auth.users (id) on delete cascade,
  expires_at timestamptz not null default now() + interval '1 hour'
);
revoke all on app.guest_merge_tokens from public, anon, authenticated;

create function public.create_guest_merge_token()
returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid   uuid := auth.uid();
  v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if v_uid is null or app.is_full_account() then
    raise exception 'only a guest session can create a merge token' using errcode = '42501';
  end if;
  delete from app.guest_merge_tokens where guest_id = v_uid or expires_at < now();
  insert into app.guest_merge_tokens (token_hash, guest_id)
  values (encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), v_uid);
  return v_token;
end $$;

create function public.merge_guest_account(p_token text)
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
    biggest_faan = greatest(st.biggest_faan, g.biggest_faan),
    points       = st.points + g.points,
    best_streak  = greatest(st.best_streak, g.best_streak),
    updated_at   = now()
  where st.user_id = v_uid;
  update public.player_stats set hands = 0, wins = 0, self_draws = 0, deal_ins = 0,
    total_faan = 0, biggest_faan = 0, points = 0, current_streak = 0, best_streak = 0,
    updated_at = now()
  where user_id = v_guest;
  end if;

  perform app.audit('account.merge_guest', 'user:' || v_uid,
                    jsonb_build_object('guest_id', v_guest),
                    jsonb_build_object('seats_moved', v_seats));
  return jsonb_build_object('status', 'merged', 'seats_moved', v_seats);
end $$;

-- =============================================================================================
-- Staff: tournaments, entries, ledger, roles. Each writes the audit log.
-- =============================================================================================

create function public.staff_create_tournament(p_fields jsonb)
returns public.tournaments
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_staff();
  v_t   public.tournaments;
  v_in  public.tournaments := jsonb_populate_record(null::public.tournaments, p_fields);
begin
  insert into public.tournaments (name, start_at, reg_opens_at, entry_cents, cut_bps,
    cut_flat_cents, added_cents, guarantee_cents, payout_table, min_players, max_players,
    format, unit_cents, created_by)
  values (v_in.name, v_in.start_at, coalesce(v_in.reg_opens_at, now()),
    coalesce(v_in.entry_cents, 0), coalesce(v_in.cut_bps, 1000), coalesce(v_in.cut_flat_cents, 0),
    coalesce(v_in.added_cents, 0), coalesce(v_in.guarantee_cents, 0), v_in.payout_table,
    coalesce(v_in.min_players, 4), coalesce(v_in.max_players, 256),
    coalesce(v_in.format, '{"rounds": 3, "hands_per_round": 8, "round_cap_minutes": 25,
                            "final_hands": 8, "carry_over_pct": 50}'),
    coalesce(v_in.unit_cents, 1), v_uid)
  returning * into v_t;
  perform app.audit('tournament.create', 'tournament:' || v_t.id, null, to_jsonb(v_t));
  return v_t;
end $$;

create function public.staff_set_tournament_status(p_tournament_id uuid,
                                                   p_status public.tournament_status)
returns public.tournaments
language plpgsql security definer set search_path = '' as $$
declare
  v_old public.tournaments;
  v_new public.tournaments;
begin
  perform app.require_staff();
  select * into v_old from public.tournaments where id = p_tournament_id for update;
  if not found then
    raise exception 'tournament not found' using errcode = 'P0002';
  end if;
  if v_old.status in ('completed', 'cancelled') then
    raise exception 'tournament is %', v_old.status using errcode = '55000';
  end if;
  update public.tournaments set status = p_status where id = p_tournament_id
  returning * into v_new;
  perform app.audit('tournament.status', 'tournament:' || p_tournament_id,
                    jsonb_build_object('status', v_old.status),
                    jsonb_build_object('status', v_new.status));
  return v_new;
end $$;

-- Confirms an entry fee was received: entry -> paid, plus a confirmed 'entry' ledger row.
-- Idempotent per entry (the ledger idempotency key is 'entry:<entry id>').
create function public.staff_confirm_payment(p_entry_id uuid, p_paid_via text, p_paid_ref text)
returns public.entries
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := app.require_staff();
  v_old   public.entries;
  v_new   public.entries;
  v_t     public.tournaments;
  v_lid   bigint;
begin
  select * into v_old from public.entries where id = p_entry_id for update;
  if not found then
    raise exception 'entry not found' using errcode = 'P0002';
  end if;
  if v_old.status in ('paid', 'checked_in') then
    return v_old;
  end if;
  if v_old.status <> 'registered' then
    raise exception 'entry is %', v_old.status using errcode = '55000';
  end if;
  select * into v_t from public.tournaments where id = v_old.tournament_id;

  update public.entries set status = 'paid', paid_via = p_paid_via, paid_ref = p_paid_ref
  where id = p_entry_id returning * into v_new;

  insert into public.ledger (user_id, tournament_id, entry_id, type, amount_cents, external_ref,
                             idempotency_key, created_by)
  values (v_old.user_id, v_old.tournament_id, p_entry_id,
          case when p_paid_via = 'ticket' then 'ticket' else 'entry' end::public.ledger_type,
          v_t.entry_cents, p_paid_ref, 'entry:' || p_entry_id, v_uid)
  on conflict (idempotency_key) do nothing
  returning id into v_lid;
  if v_lid is not null then
    insert into public.ledger_status_events (ledger_id, status, external_ref, actor_id)
    values (v_lid, 'confirmed', p_paid_ref, v_uid);
  end if;

  perform app.audit('entry.confirm_payment', 'entry:' || p_entry_id,
                    to_jsonb(v_old), to_jsonb(v_new));
  return v_new;
end $$;

create function public.staff_set_entry_status(p_entry_id uuid, p_status public.entry_status,
                                              p_reason text)
returns public.entries
language plpgsql security definer set search_path = '' as $$
declare
  v_old public.entries;
  v_new public.entries;
begin
  perform app.require_staff();
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'a reason is required' using errcode = '23502';
  end if;
  select * into v_old from public.entries where id = p_entry_id for update;
  if not found then
    raise exception 'entry not found' using errcode = 'P0002';
  end if;
  update public.entries set status = p_status where id = p_entry_id returning * into v_new;
  perform app.audit('entry.status', 'entry:' || p_entry_id,
                    to_jsonb(v_old), to_jsonb(v_new) || jsonb_build_object('reason', p_reason));
  return v_new;
end $$;

-- Records final place, points and prize for an entry (results adjustments use this too).
create function public.staff_set_entry_result(p_entry_id uuid, p_place int, p_points int,
                                              p_prize_cents bigint, p_reason text default null)
returns public.entries
language plpgsql security definer set search_path = '' as $$
declare
  v_old public.entries;
  v_new public.entries;
begin
  perform app.require_staff();
  select * into v_old from public.entries where id = p_entry_id for update;
  if not found then
    raise exception 'entry not found' using errcode = 'P0002';
  end if;
  if v_old.place is not null and coalesce(btrim(p_reason), '') = '' then
    raise exception 'changing a recorded result needs a reason' using errcode = '23502';
  end if;
  update public.entries set place = p_place, points = p_points, prize_cents = p_prize_cents
  where id = p_entry_id returning * into v_new;
  perform app.audit('entry.result', 'entry:' || p_entry_id, to_jsonb(v_old),
                    to_jsonb(v_new) || jsonb_build_object('reason', p_reason));
  return v_new;
end $$;

-- Adds a ledger row with a signed amount (see the sign convention in the tournaments
-- migration; refunds, prizes and house cut are negative). Initial status defaults to 'pending'
-- for prizes and 'confirmed' otherwise, as in the payouts package. Pass p_idempotency_key to
-- make retries safe, e.g. 'prize:<tournament>:<user>'.
create function public.staff_add_ledger(
  p_type            public.ledger_type,
  p_amount_cents    bigint,
  p_user_id         uuid default null,
  p_tournament_id   uuid default null,
  p_entry_id        uuid default null,
  p_note            text default null,
  p_external_ref    text default null,
  p_status          public.ledger_status default null,
  p_idempotency_key text default null
) returns public.ledger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_staff();
  v_row public.ledger;
begin
  if p_type = 'entry' then
    raise exception 'use staff_confirm_payment for entry fees' using errcode = '22023';
  end if;
  insert into public.ledger (user_id, tournament_id, entry_id, type, amount_cents, external_ref,
                             note, idempotency_key, created_by)
  values (p_user_id, p_tournament_id, p_entry_id, p_type, p_amount_cents, p_external_ref,
          p_note, p_idempotency_key, v_uid)
  on conflict (idempotency_key) do nothing
  returning * into v_row;
  if v_row.id is null then
    select * into v_row from public.ledger where idempotency_key = p_idempotency_key;
    return v_row;
  end if;
  insert into public.ledger_status_events (ledger_id, status, external_ref, actor_id)
  values (v_row.id, coalesce(p_status, case when p_type = 'prize' then 'pending'
                                             else 'confirmed' end::public.ledger_status),
          p_external_ref, v_uid);
  perform app.audit('ledger.add', 'ledger:' || v_row.id, null, to_jsonb(v_row));
  return v_row;
end $$;

-- Moves a ledger row to a new status, e.g. 'sent' with the Venmo transaction id.
create function public.staff_set_ledger_status(p_ledger_id bigint, p_status public.ledger_status,
                                               p_external_ref text default null,
                                               p_note text default null)
returns public.ledger_status
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_staff();
  v_old public.ledger_status;
begin
  select status into v_old from public.ledger_current where id = p_ledger_id;
  if not found then
    raise exception 'ledger row not found' using errcode = 'P0002';
  end if;
  insert into public.ledger_status_events (ledger_id, status, external_ref, note, actor_id)
  values (p_ledger_id, p_status, p_external_ref, p_note, v_uid);
  perform app.audit('ledger.status', 'ledger:' || p_ledger_id,
                    jsonb_build_object('status', v_old),
                    jsonb_build_object('status', p_status, 'external_ref', p_external_ref,
                                       'note', p_note));
  return p_status;
end $$;

create function public.staff_review_flag(p_flag_id uuid, p_status text, p_note text)
returns public.flags
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_staff();
  v_old public.flags;
  v_new public.flags;
begin
  select * into v_old from public.flags where id = p_flag_id for update;
  if not found then
    raise exception 'flag not found' using errcode = 'P0002';
  end if;
  update public.flags set status = p_status, review_note = p_note, reviewed_by = v_uid,
    reviewed_at = now()
  where id = p_flag_id returning * into v_new;
  perform app.audit('flag.review', 'flag:' || p_flag_id,
                    jsonb_build_object('status', v_old.status),
                    jsonb_build_object('status', v_new.status, 'note', p_note));
  return v_new;
end $$;

-- Admin only. p_role null removes the staff role.
create function public.admin_set_role(p_user_id uuid, p_role public.staff_role)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_staff(true);
  v_old public.staff_role;
begin
  if p_user_id = v_uid then
    raise exception 'admins cannot change their own role' using errcode = '42501';
  end if;
  if p_role is not null and not exists (
       select 1 from public.profiles where id = p_user_id and not is_guest) then
    raise exception 'staff must have a full account' using errcode = '42501';
  end if;
  select role into v_old from public.user_roles where user_id = p_user_id;
  if p_role is null then
    delete from public.user_roles where user_id = p_user_id;
  else
    insert into public.user_roles (user_id, role, granted_by) values (p_user_id, p_role, v_uid)
    on conflict (user_id) do update
      set role = excluded.role, granted_by = excluded.granted_by, granted_at = now();
  end if;
  perform app.audit('role.set', 'user:' || p_user_id,
                    jsonb_build_object('role', v_old), jsonb_build_object('role', p_role));
end $$;

-- =============================================================================================
-- Grants: deny by default, then open each function to the roles that may call it.
-- =============================================================================================
revoke execute on all functions in schema public from public, anon, authenticated;

grant execute on function public.tournament_field(uuid) to anon, authenticated;
grant execute on function public.tournament_results(uuid) to anon, authenticated;
grant execute on function public.my_recent_hands(int, timestamptz) to authenticated;

grant execute on function public.register_for_tournament(uuid) to authenticated;
grant execute on function public.withdraw_from_tournament(uuid) to authenticated;
grant execute on function public.check_in(uuid) to authenticated;
grant execute on function public.mark_prize_received(bigint) to authenticated;
grant execute on function public.create_guest_merge_token() to authenticated;
grant execute on function public.merge_guest_account(text) to authenticated;

grant execute on function public.staff_create_tournament(jsonb) to authenticated;
grant execute on function public.staff_set_tournament_status(uuid, public.tournament_status)
  to authenticated;
grant execute on function public.staff_confirm_payment(uuid, text, text) to authenticated;
grant execute on function public.staff_set_entry_status(uuid, public.entry_status, text)
  to authenticated;
grant execute on function public.staff_set_entry_result(uuid, int, int, bigint, text)
  to authenticated;
grant execute on function public.staff_add_ledger(public.ledger_type, bigint, uuid, uuid, uuid,
                                                  text, text, public.ledger_status, text)
  to authenticated;
grant execute on function public.staff_set_ledger_status(bigint, public.ledger_status, text, text)
  to authenticated;
grant execute on function public.staff_review_flag(uuid, text, text) to authenticated;
grant execute on function public.admin_set_role(uuid, public.staff_role) to authenticated;

-- The game server (service role) may call everything in public.
grant execute on all functions in schema public to service_role;

-- Functions created later are closed to browsers until a migration opens them.
alter default privileges revoke execute on functions from public;
alter default privileges in schema public revoke execute on functions from anon, authenticated;
