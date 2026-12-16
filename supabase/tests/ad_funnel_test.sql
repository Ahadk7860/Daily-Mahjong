-- The ad funnel (20261216200000): track() keeps the sign-up code events, and
-- dashboard_ad_funnel() counts each step per ad.
begin;
insert into app.dashboard_sessions (token_hash, expires_at)
values (encode(extensions.digest('funnel-test', 'sha256'), 'hex'), now() + interval '1 hour');
-- Visitor 1: ad 111, phone, taps, gets a code and enters it. Visitor 2: ad 111, looks and leaves.
-- Visitor 3: a placeholder tag. Visitor 4: not from an ad.
select public.track('00000000-0000-4000-8000-0000000000f1', 'page_view', '/', '{}', '{"source":"meta","medium":"paid","content":"111","device":"phone"}');
select public.track('00000000-0000-4000-8000-0000000000f1', 'page_time', '/', '{"seconds":14}');
select public.track('00000000-0000-4000-8000-0000000000f1', 'cta_click', '/', '{"label":"Get Started"}');
select public.track('00000000-0000-4000-8000-0000000000f1', 'signup_started', '/join/', '{"from":"join"}');
select public.track('00000000-0000-4000-8000-0000000000f1', 'signup_method', '/join/', '{"method":"email"}');
select public.track('00000000-0000-4000-8000-0000000000f1', 'code_sent', '/join/');
select public.track('00000000-0000-4000-8000-0000000000f1', 'code_failed', '/join/', '{"code":"otp_expired"}');
select public.track('00000000-0000-4000-8000-0000000000f1', 'code_ok', '/join/');
select public.track('00000000-0000-4000-8000-0000000000f1', 'page_view', '/american/play/');
select public.track('00000000-0000-4000-8000-0000000000f1', 'hand_finished', '/american/play/');
select public.track('00000000-0000-4000-8000-0000000000f2', 'page_view', '/', '{}', '{"source":"meta","medium":"paid","content":"111","device":"desktop"}');
select public.track('00000000-0000-4000-8000-0000000000f2', 'page_time', '/', '{"seconds":3}');
select public.track('00000000-0000-4000-8000-0000000000f3', 'page_view', '/', '{}', '{"source":"meta","medium":"paid","content":"{{ad.id}}","device":"phone"}');
select public.track('00000000-0000-4000-8000-0000000000f4', 'page_view', '/', '{}', '{"source":"instagram","medium":"social","device":"phone"}');
do $$
declare
  d jsonb := public.dashboard_ad_funnel('funnel-test', now() - interval '1 day', now() + interval '1 day');
  r jsonb;
begin
  if (select count(*) from public.analytics_events where name in ('signup_method', 'code_sent', 'code_failed', 'code_ok')) <> 4 then raise exception 'code events not kept'; end if;
  if (d -> 'total' ->> 'visitors')::int <> 3 then raise exception 'total visitors %', d -> 'total'; end if;
  if jsonb_array_length(d -> 'rows') <> 2 then raise exception 'rows %', d -> 'rows'; end if;
  r := d -> 'rows' -> 0;
  if r ->> 'ad' <> '111' or (r ->> 'visitors')::int <> 2 or (r ->> 'phones')::int <> 1 or (r ->> 'stayed')::int <> 1
     or (r ->> 'tapped')::int <> 1 or (r ->> 'started')::int <> 1 or (r ->> 'code_sent')::int <> 1 or (r ->> 'code_ok')::int <> 1
     or (r ->> 'at_table')::int <> 1 or (r ->> 'hand')::int <> 1 or (r ->> 'returned')::int <> 0 or (r ->> 'accounts')::int <> 0 then
    raise exception 'ad 111 row %', r;
  end if;
  if d -> 'rows' -> 1 ->> 'ad' <> '(no ad id)' then raise exception 'placeholder row %', d -> 'rows' -> 1; end if;
  begin
    perform public.dashboard_ad_funnel('wrong', now() - interval '1 day', now());
    raise exception 'a bad token was accepted';
  exception when sqlstate '28000' then null;
  end;
end $$;
rollback;
\echo ad_funnel_test ok
