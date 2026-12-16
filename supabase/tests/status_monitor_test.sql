-- Status monitor: state changes, incidents, alert bookkeeping, crash dedup, public summary.
begin;
do $$
declare
  k text := (select decrypted_secret from vault.decrypted_secrets where name = 'status_check_key');
  p jsonb;
  ok3 jsonb := '[{"id":"website","ok":true,"ms":100},{"id":"game_server","ok":true,"ms":80},{"id":"accounts","ok":true,"ms":60}]';
  gs_down jsonb := '[{"id":"website","ok":true,"ms":100},{"id":"game_server","ok":false,"ms":10000,"detail":"No answer"},{"id":"accounts","ok":true,"ms":60}]';
  s jsonb;
begin
  -- A wrong key is refused.
  begin
    perform public.status_record('nope', ok3);
    raise exception 'wrong key accepted';
  exception when insufficient_privilege then null;
  end;

  -- Make sure the tournaments check passes in this test database.
  insert into public.tournaments (name, status, start_at, kind)
    select 'Nightly 7', 'registration', now() + interval '2 hours', 'nightly'
    where not exists (select 1 from public.tournaments where kind = 'nightly' and start_at > now());
  update public.tournaments set status = 'completed' where status = 'registration' and start_at < now() - interval '15 minutes';

  p := public.status_record(k, ok3);
  assert jsonb_array_length(p->'down') = 0 and jsonb_array_length(p->'up') = 0, 'healthy run asks for no email: ' || p;
  assert (select state from app.status_components where id = 'tournaments') = 'up', 'tournaments should be up';

  -- One failed check: not down yet.
  p := public.status_record(k, gs_down);
  assert (select state from app.status_components where id = 'game_server') = 'up', 'one failure must not mark down';
  assert jsonb_array_length(p->'down') = 0, 'no alert after one failure';
  -- Second: down, one incident, one alert.
  p := public.status_record(k, gs_down);
  assert (select state from app.status_components where id = 'game_server') = 'down', 'two failures mark down';
  assert jsonb_array_length(p->'down') = 1 and p->'down'->0->>'component' = 'Game tables', 'down alert: ' || p;
  -- Unsent alerts are offered again; sent ones are not.
  p := public.status_record(k, gs_down);
  assert jsonb_array_length(p->'down') = 1, 'unsent alert offered again';
  assert (select count(*) from app.status_incidents) = 1, 'one incident only';
  perform public.status_mark_sent(k, array[(p->'down'->0->>'id')::bigint], '{}', '{}');
  p := public.status_record(k, gs_down);
  assert jsonb_array_length(p->'down') = 0, 'sent alert not repeated';
  -- Recovery closes the incident and asks for one recovery email.
  p := public.status_record(k, ok3);
  assert (select state from app.status_components where id = 'game_server') = 'up', 'recovered';
  assert jsonb_array_length(p->'up') = 1, 'recovery alert: ' || p;
  perform public.status_mark_sent(k, '{}', array[(p->'up'->0->>'id')::bigint], '{}');
  assert (select ended_at is not null and up_emailed_at is not null from app.status_incidents), 'incident closed and announced';

  -- Crashes: the server's report and website errors are grouped; skipped noise stays out.
  perform set_config('request.jwt.claim.role', 'service_role', true);
  perform public.status_report_crash('Crashed and restarted: TypeError: x is undefined', 'stack...', 'game server');
  perform public.status_report_crash('Crashed and restarted: TypeError: x is undefined', 'stack 2', 'game server');
  insert into public.analytics_events (visitor_id, name, path, props) values
    (null, 'js_error', '/play/', '{"message":"boom","file":"/play/table.js","line":12}'),
    (null, 'js_error', '/play/', '{"message":"boom","file":"/play/table.js","line":12}'),
    (null, 'js_error', '/', '{"message":"Script error.","file":""}'),
    (null, 'js_error', '/', '{"message":"ext","file":"chrome-extension://abc/x.js"}');
  p := public.status_record(k, ok3);
  assert jsonb_array_length(p->'crashes') = 2, 'two crash groups: ' || (p->'crashes');
  assert (select count from app.crash_reports where source = 'game_server') = 2, 'server crash counted twice';
  assert (select count from app.crash_reports where source = 'website') = 2, 'website error counted twice';
  perform public.status_mark_sent(k, '{}', '{}', array(select jsonb_array_elements(p->'crashes')->>'fingerprint'));
  -- Same crash again: not re-emailed within a day.
  perform public.status_report_crash('Crashed and restarted: TypeError: x is undefined', 'stack 3', 'game server');
  p := public.status_record(k, ok3);
  assert jsonb_array_length(p->'crashes') = 0, 'repeat within a day waits';
  update app.crash_reports set emailed_at = now() - interval '25 hours';
  p := public.status_record(k, ok3);
  assert jsonb_array_length(p->'crashes') = 1 and (p->'crashes'->0->>'new_count')::int = 1, 'daily repeat only for the one that happened again: ' || (p->'crashes');

  -- Public summary: names and states only, no private detail.
  s := public.status_summary();
  assert jsonb_array_length(s->'components') = 4, 'four parts';
  assert s::text not like '%No answer%' and s::text not like '%TypeError%', 'no private detail on the public page';
  assert jsonb_array_length(s->'incidents') = 1, 'incident listed';
  assert (public.status_heartbeat()->>'checks_running')::boolean, 'heartbeat sees checks';
end $$;

-- Browsers may read the summary and heartbeat, nothing else.
set local role anon;
select public.status_summary();
select public.status_heartbeat();
do $$ begin
  perform public.status_report_crash('x');
  raise exception 'anon could report a crash';
exception when insufficient_privilege then null;
end $$;
reset role;
rollback;
\echo 'status_monitor_test: ok'
