-- Phone table events (20261216100000): track() keeps table_panel and table_exit, and
-- app.table_dropoff keeps the last exit of each table visit.
begin;
select public.track('00000000-0000-4000-8000-0000000000a1', 'table_panel', '/play/', '{"panel":"discards","open":false,"game":"hk","layout":"phone_upright"}');
select public.track('00000000-0000-4000-8000-0000000000a1', 'table_exit', '/play/', '{"stage":"before_first_discard","visit":"v1","game":"hk","layout":"phone_upright","hands":0,"turns":0,"seconds":20}');
select public.track('00000000-0000-4000-8000-0000000000a1', 'table_exit', '/play/', '{"stage":"mid_hand","visit":"v1","game":"hk","layout":"phone_upright","hands":0,"turns":3,"seconds":80}');
do $$
begin
  if (select count(*) from public.analytics_events where name = 'table_panel') <> 1 then raise exception 'table_panel not kept'; end if;
  if (select count(*) from public.analytics_events where name = 'table_exit') <> 2 then raise exception 'table_exit not kept'; end if;
  if (select stage from app.table_dropoff where visit = 'v1') <> 'mid_hand' then raise exception 'drop-off should keep the last exit'; end if;
  if (select count(*) from ask.table_dropoff) <> 1 then raise exception 'ask view'; end if;
end $$;
rollback;
\echo table_events_test ok
