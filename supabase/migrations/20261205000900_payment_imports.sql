-- Mahjong8 · Keeps a record of each payment statement an organizer uploads.
--
-- The console matches the statement's rows to registrations in the browser and confirms each
-- match through staff_confirm_payment. This stores what was uploaded and how it matched, so a
-- later upload can skip transactions already seen and an audit can see the source.
create function public.staff_record_payment_import(p_tournament_id uuid, p_file_name text,
                                                   p_rows jsonb, p_matched int, p_unmatched int)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_staff();
  v_id  uuid;
begin
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 5000 then
    raise exception 'rows must be an array of at most 5000 items' using errcode = '22023';
  end if;
  insert into public.payment_imports (tournament_id, file_name, rows, matched, unmatched,
                                      imported_by)
  values (p_tournament_id, left(p_file_name, 200), p_rows, p_matched, p_unmatched, v_uid)
  returning id into v_id;
  perform app.audit('payment.import', 'tournament:' || p_tournament_id, null,
                    jsonb_build_object('import', v_id, 'file', left(p_file_name, 200),
                                       'matched', p_matched, 'unmatched', p_unmatched));
  return v_id;
end $$;

revoke execute on function public.staff_record_payment_import(uuid, text, jsonb, int, int)
  from public, anon;
grant execute on function public.staff_record_payment_import(uuid, text, jsonb, int, int)
  to authenticated, service_role;
