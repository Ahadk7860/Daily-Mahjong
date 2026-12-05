-- Mahjong8 · Settlement written by the game server when a tournament finishes.
--
-- The server works out the prize pool and the prizes with packages/payouts and hands the
-- result here, so the ledger rows and each entry's prize are written together or not at all.
-- Safe to repeat: every row carries an idempotency key and a repeat writes nothing twice.
--
-- p_rows:   [{user_id, type, amount_cents, status, note, idempotency_key}]
-- p_prizes: [{user_id, prize_cents}]
-- p_summary: the pool breakdown and payout table, kept in the audit log.
create function public.record_settlement(p_tournament_id uuid, p_rows jsonb, p_prizes jsonb,
                                         p_summary jsonb default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_row     jsonb;
  v_id      bigint;
  v_written int := 0;
  v_net     bigint;
begin
  perform 1 from public.tournaments where id = p_tournament_id for update;
  if not found then
    raise exception 'tournament not found' using errcode = 'P0002';
  end if;

  for v_row in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    if v_row->>'idempotency_key' is null then
      raise exception 'settlement rows need an idempotency key' using errcode = '22023';
    end if;
    v_id := null;
    insert into public.ledger (user_id, tournament_id, entry_id, type, amount_cents, note,
                               idempotency_key)
    values ((v_row->>'user_id')::uuid, p_tournament_id,
            (select e.id from public.entries e
              where e.tournament_id = p_tournament_id and e.user_id = (v_row->>'user_id')::uuid),
            (v_row->>'type')::public.ledger_type, (v_row->>'amount_cents')::bigint,
            v_row->>'note', v_row->>'idempotency_key')
    on conflict (idempotency_key) do nothing
    returning id into v_id;
    if v_id is not null then
      insert into public.ledger_status_events (ledger_id, status)
      values (v_id, coalesce(v_row->>'status', 'confirmed')::public.ledger_status);
      v_written := v_written + 1;
    end if;
  end loop;

  -- Every placed entry gets its prize; placed entries outside the money get 0.
  update public.entries e
  set prize_cents = coalesce((select (p->>'prize_cents')::bigint
                              from jsonb_array_elements(coalesce(p_prizes, '[]'::jsonb)) p
                              where (p->>'user_id')::uuid = e.user_id), 0)
  where e.tournament_id = p_tournament_id and e.place is not null;

  select coalesce(sum(amount_cents), 0) into v_net from public.ledger
  where tournament_id = p_tournament_id;
  if v_net <> 0 then
    raise exception 'event % does not balance after settlement: off by % cents',
      p_tournament_id, v_net using errcode = '23514';
  end if;

  if v_written > 0 then
    perform app.audit('tournament.settle', 'tournament:' || p_tournament_id, null,
                      jsonb_build_object('rows', v_written, 'summary', p_summary));
  end if;
  return jsonb_build_object('status', 'settled', 'rows_written', v_written);
end $$;

revoke execute on function public.record_settlement(uuid, jsonb, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.record_settlement(uuid, jsonb, jsonb, jsonb) to service_role;
