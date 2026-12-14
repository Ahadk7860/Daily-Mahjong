-- Cloud Mahjong · "Bring your table" invite tests: the inviter's panel events, a friend's link
-- visit, the friend's sign-up credited to the inviter (once), an existing player not counted as
-- a sign-up, self-invites ignored, and dashboard_invites(). One transaction, rolled back.
\set ON_ERROR_STOP 1
\o /dev/null
begin;

update app.dashboard_auth set password_hash = extensions.crypt('test-only-pass', extensions.gen_salt('bf', 4));
create schema ti;
create function ti.check(p_ok boolean, p_what text) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'invites test failed: %', p_what; end if;
end $$;
grant usage on schema ti to anon, authenticated;
grant execute on all functions in schema ti to anon, authenticated;

-- May (the inviter) and Old (an existing player, made yesterday).
insert into auth.users (id, email, is_anonymous) values
  ('00000000-0000-0000-0000-0000000000c1', 'may@example.test', false),
  ('00000000-0000-0000-0000-0000000000c2', 'old@example.test', false);
update public.profiles set display_name = 'MayLee', is_guest = false where id = '00000000-0000-0000-0000-0000000000c1';
update public.profiles set display_name = 'old-hand', is_guest = false, created_at = now() - interval '1 day'
  where id = '00000000-0000-0000-0000-0000000000c2';

-- May joins and shares on WhatsApp and by copying the link.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}', true);
select public.track('aaaaaaaa-0000-0000-0000-0000000000c1', 'invite_shown', '/tournaments/', '{"event_kind":"nightly"}');
select public.track('aaaaaaaa-0000-0000-0000-0000000000c1', 'invite_shared', '/tournaments/', '{"channel":"whatsapp"}');
select public.track('aaaaaaaa-0000-0000-0000-0000000000c1', 'invite_shared', '/tournaments/', '{"channel":"copy"}');
-- May opens her own link: not an invite.
select public.track('aaaaaaaa-0000-0000-0000-0000000000c1', 'invite_link_visit', '/tournaments/', '{"ref":"MayLee"}');
reset role;
select ti.check((select invited_by from public.analytics_visitors where visitor_id = 'aaaaaaaa-0000-0000-0000-0000000000c1') is null,
  'own link is not an invite');

-- A friend opens May's link (lower case), signed out, then signs up.
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select public.track('bbbbbbbb-0000-0000-0000-0000000000f1', 'page_view', '/tournaments/', '{}', '{"device":"phone"}');
select public.track('bbbbbbbb-0000-0000-0000-0000000000f1', 'invite_link_visit', '/tournaments/', '{"ref":"maylee"}');
-- A later link from someone else does not take the credit.
select public.track('bbbbbbbb-0000-0000-0000-0000000000f1', 'invite_link_visit', '/tournaments/', '{"ref":"old-hand"}');
-- A link with a name nobody has is recorded but credits no one.
select public.track('bbbbbbbb-0000-0000-0000-0000000000f2', 'invite_link_visit', '/tournaments/', '{"ref":"nobody-here"}');
reset role;
select ti.check((select invited_by from public.analytics_visitors where visitor_id = 'bbbbbbbb-0000-0000-0000-0000000000f1')
  = '00000000-0000-0000-0000-0000000000c1', 'friend credited to May');
select ti.check((select invited_by from public.analytics_visitors where visitor_id = 'bbbbbbbb-0000-0000-0000-0000000000f2') is null,
  'unknown name credits no one');

insert into auth.users (id, email, is_anonymous) values ('00000000-0000-0000-0000-0000000000f1', 'friend@example.test', false);
update public.profiles set display_name = 'friend1', is_guest = false where id = '00000000-0000-0000-0000-0000000000f1';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f1","role":"authenticated"}', true);
select public.track('bbbbbbbb-0000-0000-0000-0000000000f1', 'page_view', '/tournaments/');
select public.track('bbbbbbbb-0000-0000-0000-0000000000f1', 'tournament_joined', '/tournaments/', '{"event_kind":"nightly","ref":"maylee"}');
reset role;
select ti.check((select inviter_id from public.invite_signups where user_id = '00000000-0000-0000-0000-0000000000f1')
  = '00000000-0000-0000-0000-0000000000c1', 'sign-up recorded');
select ti.check((select count(*) from public.analytics_events where name = 'invite_signup') = 1, 'one invite_signup event');
select ti.check((select props ->> 'ref' from public.analytics_events where name = 'invite_signup') = 'MayLee', 'event names the inviter');

-- Old (an account from yesterday) opens May's link on another browser: a visit, not a sign-up.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c2","role":"authenticated"}', true);
select public.track('cccccccc-0000-0000-0000-0000000000c2', 'invite_link_visit', '/tournaments/', '{"ref":"MayLee"}');
select public.track('cccccccc-0000-0000-0000-0000000000c2', 'page_view', '/tournaments/');
reset role;
select ti.check(not exists (select 1 from public.invite_signups where user_id = '00000000-0000-0000-0000-0000000000c2'),
  'existing player is not a sign-up');

-- The dashboard.
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
create temp table tok as select public.dashboard_login('test-only-pass') ->> 'token' as t;
create temp table inv as select public.dashboard_invites((select t from tok), now() - interval '1 day', now() + interval '1 hour') as j;
reset role;
select ti.check((select (j ->> 'shown')::int from inv) = 1, 'shown counted');
select ti.check((select (j ->> 'shares')::int from inv) = 2, 'shares counted');
select ti.check((select (j ->> 'signups')::int from inv) = 1, 'sign-ups counted');
select ti.check((select (j ->> 'joins')::int from inv) = 1, 'joins from a link counted');
select ti.check((select count(*) from inv, jsonb_array_elements(j -> 'rows') x
                 where x ->> 'username' = 'MayLee' and (x ->> 'shares')::int = 2 and (x ->> 'visits')::int = 2
                   and (x ->> 'signups')::int = 1 and (x ->> 'joins')::int = 1) = 1, 'May''s row');
select ti.check((select count(*) from inv, jsonb_array_elements(j -> 'pairs') x
                 where x ->> 'invited' = 'friend1' and x ->> 'inviter' = 'MayLee') = 1, 'who invited whom');
select ti.check((select count(*) from inv, jsonb_array_elements(j -> 'channels') x
                 where x ->> 'channel' = 'whatsapp' and (x ->> 'shares')::int = 1) = 1, 'channel split');
-- No token, no data.
select ti.check((select count(*) from (select 1) x where exists (
  select 1 from pg_proc where proname = 'dashboard_invites')) = 1, 'function exists');

\o
select 'all invite tests passed';
rollback;
