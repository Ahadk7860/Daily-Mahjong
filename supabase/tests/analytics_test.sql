-- Cloud Mahjong · analytics and dashboard tests. Run after migrations, as a superuser
-- (supabase/tests/run-local-pg.sh does). One transaction, rolled back at the end.
\set ON_ERROR_STOP 1
\o /dev/null
begin;

-- A test password only: the real one is never written in the repo.
update app.dashboard_auth set password_hash = extensions.crypt('test-only-pass', extensions.gen_salt('bf', 4));

create schema ta;
create function ta.claims(p_sub uuid) returns void language sql as $$
  select set_config('request.jwt.claims',
    case when p_sub is null then '{"role":"anon"}' else jsonb_build_object('sub', p_sub, 'role', 'authenticated')::text end, true)
$$;
create function ta.check(p_ok boolean, p_what text) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'analytics test failed: %', p_what; end if;
end $$;
grant usage on schema ta to anon, authenticated;
grant execute on all functions in schema ta to anon, authenticated;

-- Visitor A arrives from a Meta ad, signs up as Mei, picks a username and finishes a solo game.
-- Visitor B arrives directly and only clicks Play. Visitor C comes from Instagram and bounces.
insert into auth.users (id, email, is_anonymous) values
  ('00000000-0000-0000-0000-0000000000a1', null, true),
  ('00000000-0000-0000-0000-0000000000a5', 'staff@example.test', false);
insert into public.user_roles (user_id, role) values ('00000000-0000-0000-0000-0000000000a5', 'admin');

set local role anon;
select ta.claims(null);
select public.track('aaaaaaaa-0000-0000-0000-000000000001', 'page_view', '/', '{}',
  '{"source":"meta","medium":"paid","campaign":"120001","content":"ad9","fbclid":true,"device":"phone","path":"/"}');
select public.track('bbbbbbbb-0000-0000-0000-000000000002', 'page_view', '/', '{}', '{"device":"desktop"}');
select public.track('bbbbbbbb-0000-0000-0000-000000000002', 'cta_click', '/', '{"label":"Play"}');
select public.track('cccccccc-0000-0000-0000-000000000003', 'page_view', '/', '{}', '{"referrer":"https://l.instagram.com/x"}');
-- Junk is dropped without an error.
select public.track('cccccccc-0000-0000-0000-000000000003', 'drop_tables', '/', '{}');
select public.track(null, 'page_view', '/', '{}');
-- The public cannot read the tables.
do $$ begin
  perform 1 from public.analytics_events;
  raise exception 'anon read analytics_events';
exception when insufficient_privilege then null; end $$;

-- A's browser gets a guest session, then the guest signs up and picks a name.
set local role authenticated;
select ta.claims('00000000-0000-0000-0000-0000000000a1');
select public.track('aaaaaaaa-0000-0000-0000-000000000001', 'cta_click', '/', '{"label":"Sign up"}');
select public.track('aaaaaaaa-0000-0000-0000-000000000001', 'signup_started', '/');
reset role;
update auth.users set is_anonymous = false where id = '00000000-0000-0000-0000-0000000000a1';
update public.profiles set display_name = 'mei' where id = '00000000-0000-0000-0000-0000000000a1';
set local role authenticated;
select ta.claims('00000000-0000-0000-0000-0000000000a1');
select public.track('aaaaaaaa-0000-0000-0000-000000000001', 'game_started', '/play/', '{"game":"g1"}');
select public.track('aaaaaaaa-0000-0000-0000-000000000001', 'game_finished', '/play/', '{"game":"g1","seconds":1500,"hands":16}');
reset role;

select ta.check((select user_id from public.analytics_visitors where visitor_id = 'aaaaaaaa-0000-0000-0000-000000000001')
  = '00000000-0000-0000-0000-0000000000a1', 'visitor tied to the player');
select ta.check((select count(*) from public.analytics_events where name = 'account_created' and user_id = '00000000-0000-0000-0000-0000000000a1') = 1, 'account_created by trigger');
select ta.check((select count(*) from public.analytics_events where name = 'username_set') = 1, 'username_set by trigger');
select ta.check((select count(*) from public.analytics_events where name = 'drop_tables') = 0, 'unknown event dropped');
select ta.check(app.source_bucket('meta', 'paid', null) = 'meta_ads', 'meta bucket');
select ta.check(app.source_bucket(null, null, 'https://l.instagram.com/x') = 'instagram', 'instagram bucket');
select ta.check(app.source_bucket(null, null, null) = 'direct', 'direct bucket');
select ta.check(app.source_bucket(null, null, 'https://www.google.com.hk/') = 'google_search', 'google search');
select ta.check(app.source_bucket(null, null, 'https://duckduckgo.com/') = 'other_search', 'other search');
select ta.check(app.source_bucket('instagram', 'social', null) = 'instagram', 'instagram profile link');
select ta.check(app.source_bucket('tiktok', 'social', null) = 'tiktok', 'tiktok link');
select ta.check(app.source_bucket(null, null, 'https://m.facebook.com/') = 'facebook', 'facebook referrer');
select ta.check(app.source_bucket(null, null, 'https://notgoogle.example/') = 'referral', 'other referral');
select ta.check(app.source_bucket(null, null, 'https://chatgpt.com/') = 'ai_assistant', 'chatgpt referrer');
select ta.check(app.source_bucket(null, null, 'https://gemini.google.com/app') = 'ai_assistant', 'gemini is not google search');
select ta.check(app.source_bucket(null, null, 'https://www.perplexity.ai/search?q=x') = 'ai_assistant', 'perplexity referrer');
select ta.check(app.source_bucket('chatgpt.com', null, null) = 'ai_assistant', 'chatgpt utm_source');
select ta.check(app.source_bucket(null, null, 'https://notchatgpt.com/') = 'referral', 'lookalike host is a referral');
select ta.check('ai_assistant' = any (app.channel_keys()), 'ai channel listed');

-- Sign-in: wrong password, then right one; the data needs the token.
set local role anon;
select ta.claims(null);
select ta.check(public.dashboard_login('nope') ->> 'error' = 'wrong', 'wrong password refused');
create temp table tok as select public.dashboard_login('test-only-pass') ->> 'token' as t;
select ta.check((select t from tok) ~ '^[0-9a-f]{64}$', 'token issued');
do $$ begin
  perform public.dashboard_data('bad', now() - interval '1 day', now() + interval '1 hour', 'all');
  raise exception 'bad token accepted';
exception when sqlstate '28000' then null; end $$;

create temp table d as
  select public.dashboard_data((select t from tok), now() - interval '1 day', now() + interval '1 hour', 'all') as j;
select ta.check((select j -> 'cards' ->> 'visitors' from d)::int = 3, 'three visitors');
select ta.check((select j -> 'cards' ->> 'new_players' from d)::int = 1, 'one new player');
select ta.check((select j -> 'cards' ->> 'usernames' from d)::int = 1, 'one username');
select ta.check((select j -> 'cards' ->> 'first_games' from d)::int = 1, 'one first game');
select ta.check((select (j -> 'funnel' -> 0 ->> 'count')::int from d) = 3, 'funnel stage 1 = 3');
select ta.check((select (j -> 'funnel' -> 1 ->> 'count')::int from d) = 2, 'funnel stage 2 = 2');
select ta.check((select (j -> 'funnel' -> 8 ->> 'count')::int from d) = 1, 'funnel stage 9 = 1');
select ta.check((select (j -> 'playtime' -> 'all' ->> 'avg')::numeric from d) = 25, 'solo game 25 minutes');
select ta.check((select (j -> 'recent' -> 0 ->> 'stage')::int from d) = 9, 'recent player reached stage 9');
select ta.check((select j -> 'recent' -> 0 ->> 'source' from d) = 'meta_ads', 'recent player source');

select ta.check((select (x ->> 'signups')::int from d, jsonb_array_elements(j -> 'channels') x
                 where x ->> 'channel' = 'meta_ads') = 1, 'meta ads channel has one sign-up');
select ta.check((select count(*) from d, jsonb_array_elements(j -> 'links') x where x ->> 'campaign' = '120001') = 1, 'tagged link listed');
create temp table du as select public.dashboard_users((select t from tok)) as j;
select ta.check((select (j ->> 'total')::int from du) = 1, 'one account, staff left out of the total');
select ta.check((select count(*) from du, jsonb_array_elements(j -> 'users') x where x ->> 'username' = 'mei' and x ->> 'channel' = 'meta_ads'
                 and (x ->> 'games')::int = 1) = 1, 'mei listed with channel and games');
select ta.check(jsonb_array_length(public.dashboard_users((select t from tok), 'zzz') -> 'users') = 0, 'search narrows');
do $$ begin
  perform public.dashboard_users('bad');
  raise exception 'users without token';
exception when sqlstate '28000' then null; end $$;
create temp table dm as
  select public.dashboard_data((select t from tok), now() - interval '1 day', now() + interval '1 hour', 'meta_ads') as j;
select ta.check((select (j -> 'funnel' -> 0 ->> 'count')::int from dm) = 1, 'meta filter');

select ta.check(jsonb_array_length(public.dashboard_stage_players((select t from tok),
  now() - interval '1 day', now() + interval '1 hour', 'all', 2)) = 2, 'stage 2 players');

-- Meta ads join to the players they brought.
reset role;
insert into public.ads_daily (day, ad_id, ad_name, campaign_id, campaign_name, spend_cents, impressions, clicks)
values ((now() at time zone 'Asia/Hong_Kong')::date, 'ad9', 'Video 4', '120001', 'Launch', 5000, 4000, 80);
set local role anon;
create temp table da as
  select public.dashboard_data((select t from tok), now() - interval '1 day', now() + interval '1 hour', 'all') as j;
select ta.check((select (j -> 'ads' -> 'campaigns' -> 0 ->> 'first_games')::int from da) = 1, 'ad brought a first game');
select ta.check((select (j -> 'ads' -> 'campaigns' -> 0 ->> 'spend_cents')::int from da) = 5000, 'ad spend');

-- Tabs: which pages people use, how they get there, and what they pick to play.
select public.track('bbbbbbbb-0000-0000-0000-000000000002', 'page_view', '/lobby/', '{}');
select public.track('bbbbbbbb-0000-0000-0000-000000000002', 'nav_click', '/home/', '{"tab":"play_menu","place":"side_rail"}');
select public.track('bbbbbbbb-0000-0000-0000-000000000002', 'play_choice', '/play/', '{"mode":"bots","skill":2,"view":"3d"}');
select public.track('cccccccc-0000-0000-0000-000000000003', 'play_choice', '/play/', '{"mode":"friends","view":"2d"}');
select public.track('cccccccc-0000-0000-0000-000000000003', 'page_time', '/tournaments/', '{"seconds":30}');
select public.track('cccccccc-0000-0000-0000-000000000003', 'page_view', '/tournaments/', '{}');
create temp table dt as
  select public.dashboard_tabs((select t from tok), now() - interval '1 day', now() + interval '1 hour', 'all') as j;
select ta.check((select count(*) from dt, jsonb_array_elements(j -> 'tabs') x where x ->> 'tab' = 'play_menu'
                 and (x ->> 'visitors')::int = 1) = 1, 'play menu tab counted');
select ta.check((select (x ->> 'avg_seconds')::int from dt, jsonb_array_elements(j -> 'tabs') x where x ->> 'tab' = 'tournaments') = 30,
                'time on the tournaments tab');
select ta.check((select count(*) from dt, jsonb_array_elements(j -> 'entries') x where x ->> 'place' = 'side_rail') = 1, 'nav click place');
select ta.check((select count(*) from dt, jsonb_array_elements(j -> 'choices') x where x ->> 'mode' in ('bots', 'friends')) = 2, 'play choices');
select ta.check((select (j -> 'bot_levels' -> 0 ->> 'level') from dt) = '2', 'bot level');
reset role;
select ta.check(app.tab_of('/u/mei') = 'profile' and app.tab_of('/play/') = 'table' and app.tab_of('/x') = 'other', 'tab_of');
set local role anon;
do $$ begin
  perform public.dashboard_tabs('bad', now() - interval '1 day', now(), 'all');
  raise exception 'tabs without token';
exception when sqlstate '28000' then null; end $$;

-- Five wrong passwords lock the door.
select public.dashboard_login('x') from generate_series(1, 5);
select ta.check(public.dashboard_login('test-only-pass') ->> 'error' = 'locked', 'locked after five failures');
select public.dashboard_logout((select t from tok));
do $$ begin
  perform public.dashboard_data((select t from tok), now() - interval '1 day', now(), 'all');
  raise exception 'logged-out token accepted';
exception when sqlstate '28000' then null; end $$;

\o
select 'all analytics tests passed';
rollback;
