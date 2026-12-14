-- Sign-up v2 (14 Dec 2026): sign in with a 6-digit email code, a short "about you" step, the
-- welcome email and one "finish signing up" reminder.
--
--  * profiles_private gains heard_from (+ an optional detail) and signup_completed_at.
--  * complete_signup() is called by /join/ when a new player finishes the last step. It stamps
--    signup_completed_at once, keeps their answer to "how did you hear about us", and queues the
--    welcome email. It returns first = true only the first time, so the page logs
--    signup_completed once.
--  * app.signup_emails remembers which of the two emails each player has had, so nobody gets
--    either twice. Only the Edge Functions (service role) read or write it, through
--    claim_welcome_email() and signup_reminder_batch().
--  * track() also accepts the sign-up steps (signup_method, code_sent, code_resent, code_failed,
--    signup_step, signup_completed) and the tournament events the site already sends.
--  * Funnel stage 6 is now "Finished sign-up" (it was "Reminders set", which is shelved).
--  * dashboard_signup_steps() shows where people drop out of sign-up, and what they answered.

-- ---------------------------------------------------------------------------------------------
-- What a new player tells us
-- ---------------------------------------------------------------------------------------------
alter table public.profiles_private
  add column if not exists heard_from text,
  add column if not exists heard_from_detail text,
  add column if not exists signup_completed_at timestamptz;

alter table public.profiles_private drop constraint if exists pp_heard_from;
alter table public.profiles_private add constraint pp_heard_from check (heard_from in (
  'friend', 'instagram', 'facebook', 'tiktok', 'youtube', 'search', 'reddit', 'club', 'ad', 'other'));
alter table public.profiles_private drop constraint if exists pp_heard_from_detail;
alter table public.profiles_private add constraint pp_heard_from_detail
  check (char_length(heard_from_detail) <= 80);

create table if not exists app.signup_emails (
  user_id          uuid primary key references auth.users (id) on delete cascade,
  lang             text not null default 'en' check (lang in ('en', 'zh-Hans', 'yue')),
  queued_at        timestamptz not null default now(),
  welcome_sent_at  timestamptz,
  reminder_sent_at timestamptz
);
revoke all on app.signup_emails from public, anon, authenticated;

-- Finishes sign-up for the signed-in player (not a guest). Safe to call again: only the first
-- call stamps the time; a later call with an answer still saves the answer.
create or replace function public.complete_signup(p_heard_from text default null,
                                                  p_detail text default null,
                                                  p_lang text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_first boolean;
  v_lang text := case when p_lang in ('en', 'zh-Hans', 'yue') then p_lang else 'en' end;
begin
  if v_me is null or not app.is_full_account() then raise exception 'sign in first'; end if;
  if p_heard_from is not null and p_heard_from not in (
       'friend', 'instagram', 'facebook', 'tiktok', 'youtube', 'search', 'reddit', 'club', 'ad', 'other') then
    raise exception 'unknown answer';
  end if;

  select signup_completed_at is null into v_first from public.profiles_private where user_id = v_me;
  update public.profiles_private
     set signup_completed_at = coalesce(signup_completed_at, now()),
         heard_from = coalesce(p_heard_from, heard_from),
         heard_from_detail = case when p_heard_from is not null
                                  then nullif(left(btrim(coalesce(p_detail, '')), 80), '')
                                  else heard_from_detail end
   where user_id = v_me;

  insert into app.signup_emails (user_id, lang) values (v_me, v_lang)
  on conflict (user_id) do nothing;

  return jsonb_build_object('first', coalesce(v_first, false));
end $$;
revoke all on function public.complete_signup(text, text, text) from public, anon;
grant execute on function public.complete_signup(text, text, text) to authenticated;

-- For send-welcome: the player's address, name and language, once. Returns nothing when the
-- welcome email was already sent (or sign-up is not finished), and marks it sent in the same step.
create or replace function public.claim_welcome_email(p_user uuid)
returns table (email text, display_name text, lang text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
begin
  return query
  with claimed as (
    update app.signup_emails s set welcome_sent_at = now()
     where s.user_id = p_user and s.welcome_sent_at is null
    returning s.user_id, s.lang
  )
  select u.email::text, p.display_name, c.lang
  from claimed c
  join auth.users u on u.id = c.user_id
  join public.profiles p on p.id = c.user_id
  where u.email is not null;
end $$;

-- If sending failed, let the next try send it again.
create or replace function public.release_welcome_email(p_user uuid)
returns void
language sql security definer set search_path = '' as $$
  update app.signup_emails set welcome_sent_at = null where user_id = p_user
$$;

-- For signup-reminders (hourly): people who started 3 hours to 7 days ago with an email address
-- and never finished (never entered the code, or never got past the name step). One reminder
-- each, ever. Marks them as reminded as it hands them out.
create or replace function public.signup_reminder_batch(p_limit int default 50)
returns table (user_id uuid, email text, lang text, confirmed boolean)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
begin
  return query
  with due as (
    select u.id, u.email::text as email, (u.email_confirmed_at is not null) as confirmed,
      coalesce(case when u.raw_user_meta_data ->> 'lang' in ('en', 'zh-Hans', 'yue')
                    then u.raw_user_meta_data ->> 'lang' end, 'en') as lang
    from auth.users u
    left join public.profiles_private pp on pp.user_id = u.id
    left join app.signup_emails s on s.user_id = u.id
    where not u.is_anonymous and u.email is not null
      and u.created_at between now() - interval '7 days' and now() - interval '3 hours'
      and pp.signup_completed_at is null
      and s.reminder_sent_at is null
      and not app.is_staff(u.id)
    order by u.created_at
    limit least(greatest(coalesce(p_limit, 50), 1), 500)
  ), marked as (
    insert into app.signup_emails as s (user_id, lang, reminder_sent_at)
    select d.id, d.lang, now() from due d
    on conflict (user_id) do update set reminder_sent_at = now()
    returning s.user_id
  )
  select d.id, d.email, d.lang, d.confirmed from due d join marked m on m.user_id = d.id;
end $$;

revoke all on function public.claim_welcome_email(uuid) from public, anon, authenticated;
revoke all on function public.release_welcome_email(uuid) from public, anon, authenticated;
revoke all on function public.signup_reminder_batch(int) from public, anon, authenticated;
grant execute on function public.claim_welcome_email(uuid) to service_role;
grant execute on function public.release_welcome_email(uuid) to service_role;
grant execute on function public.signup_reminder_batch(int) to service_role;

-- ---------------------------------------------------------------------------------------------
-- track(): the sign-up steps, and the tournament events pages already send
-- ---------------------------------------------------------------------------------------------
create or replace function public.track(p_visitor uuid, p_name text, p_path text default null,
                             p_props jsonb default '{}', p_first jsonb default null,
                             p_session uuid default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_first jsonb := coalesce(p_first, '{}');
begin
  if p_visitor is null or p_name not in (
       'page_view', 'cta_click', 'page_time', 'signup_started', 'reminders_set',
       'room_joined', 'tournament_joined', 'game_started', 'hand_finished', 'game_finished', 'game_left',
       'nav_click', 'play_choice', 'click', 'heartbeat', 'perf', 'js_error',
       'signup_method', 'code_sent', 'code_resent', 'code_failed', 'signup_step', 'signup_completed',
       'tournaments_viewed', 'tournament_rules_viewed', 'tournament_left', 'tournament_chat_sent', 'quick_seated')
     or char_length(coalesce(p_path, '')) > 200
     or jsonb_typeof(coalesce(p_props, '{}')) <> 'object'
     or char_length(coalesce(p_props, '{}')::text) > 1000
     or char_length(v_first::text) > 2000 then
    return;
  end if;
  if v_uid is not null and not exists (select 1 from public.profiles where id = v_uid) then
    v_uid := null;
  end if;

  insert into public.analytics_visitors as v (visitor_id, first_source, first_medium, first_campaign,
    first_content, fbclid, first_referrer, first_path, device, region, user_id)
  values (p_visitor,
    left(lower(nullif(v_first ->> 'source', '')), 100),
    left(lower(nullif(v_first ->> 'medium', '')), 100),
    left(nullif(v_first ->> 'campaign', ''), 200),
    left(nullif(v_first ->> 'content', ''), 200),
    coalesce((v_first ->> 'fbclid')::boolean, false),
    left(nullif(v_first ->> 'referrer', ''), 300),
    left(coalesce(nullif(v_first ->> 'path', ''), p_path), 200),
    case when v_first ->> 'device' in ('phone', 'tablet', 'desktop') then v_first ->> 'device' end,
    left(nullif(v_first ->> 'region', ''), 64),
    v_uid)
  on conflict (visitor_id) do update
    set last_seen = now(), user_id = coalesce(excluded.user_id, v.user_id);

  if (select count(*) from public.analytics_events e
      where e.visitor_id = p_visitor and e.at > now() - interval '1 hour') >= 900 then
    return;
  end if;

  insert into public.analytics_events (visitor_id, user_id, name, path, props, session_id)
  values (p_visitor, v_uid, p_name, left(p_path, 200), coalesce(p_props, '{}'), p_session);
end $$;
revoke all on function public.track(uuid, text, text, jsonb, jsonb, uuid) from public;
grant execute on function public.track(uuid, text, text, jsonb, jsonb, uuid) to anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- Funnel stage 6 is now "Finished sign-up"
-- ---------------------------------------------------------------------------------------------
create or replace function app.visitor_stage(p_visitor uuid, p_user uuid) returns int
language sql stable security definer set search_path = '' as $$
  with ev as (
    select distinct e.name from public.analytics_events e
    where (p_visitor is not null and e.visitor_id = p_visitor) or (p_user is not null and e.user_id = p_user)
  ), p as (select * from public.profiles where id = p_user)
  select case
    when exists (select 1 from ev where name in ('game_finished', 'game_left'))
      or exists (select 1 from public.game_seats gs join public.games g on g.id = gs.game_id
                 where gs.user_id = p_user and g.status = 'finished') then 9
    when exists (select 1 from ev where name in ('game_started', 'hand_finished'))
      or exists (select 1 from public.game_seats gs where gs.user_id = p_user) then 8
    when exists (select 1 from ev where name in ('room_joined', 'tournament_joined'))
      or exists (select 1 from public.entries en where en.user_id = p_user) then 7
    when exists (select 1 from ev where name in ('signup_completed', 'reminders_set'))
      or exists (select 1 from public.profiles_private pp
                 where pp.user_id = p_user and pp.signup_completed_at is not null) then 6
    when exists (select 1 from p where display_name !~ '^Guest[0-9A-Z]{6}$') then 5
    when exists (select 1 from p where not is_guest) then 4
    when exists (select 1 from ev where name = 'signup_started') then 3
    when exists (select 1 from ev where name = 'cta_click') then 2
    else 1 end
$$;

-- ---------------------------------------------------------------------------------------------
-- Dashboard: each sign-up step, and what new players answered
-- ---------------------------------------------------------------------------------------------
create or replace function public.dashboard_signup_steps(p_token text, p_from timestamptz, p_to timestamptz,
                                                          p_source text default 'all')
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_bucket text := case when p_source = any(app.channel_keys()) then p_source else 'all' end;
  v_out jsonb;
begin
  perform app.dashboard_check(p_token);
  with ev as (
    select e.visitor_id, e.user_id, e.name, e.props
    from public.analytics_events e join public.analytics_visitors v on v.visitor_id = e.visitor_id
    where e.at >= p_from and e.at < p_to and not app.is_staff(e.user_id)
      and (v_bucket = 'all' or app.source_bucket(v.first_source, v.first_medium, v.first_referrer) = v_bucket)
  ),
  steps(ord, key, label, people) as (
    select 1, 'started', 'Opened sign-up', count(distinct visitor_id) from ev where name = 'signup_started'
    union all select 2, 'google', 'Picked Google', count(distinct visitor_id) from ev
      where name = 'signup_method' and props ->> 'method' = 'google'
    union all select 3, 'email', 'Picked email', count(distinct visitor_id) from ev
      where name = 'signup_method' and props ->> 'method' = 'email'
    union all select 4, 'code_sent', 'Code emailed', count(distinct visitor_id) from ev where name = 'code_sent'
    union all select 5, 'code_failed', 'Typed a wrong or old code', count(distinct visitor_id) from ev where name = 'code_failed'
    union all select 6, 'signed_in', 'Signed in', count(distinct visitor_id) from ev
      where name = 'signup_step' and props ->> 'step' = 'name'
    union all select 7, 'named', 'Picked a username', count(distinct visitor_id) from ev
      where name = 'signup_step' and props ->> 'step' = 'about'
    union all select 8, 'completed', 'Finished sign-up', count(distinct visitor_id) from ev where name = 'signup_completed'
  ),
  done as (
    select pp.heard_from, p.experience
    from public.profiles_private pp join public.profiles p on p.id = pp.user_id
    where pp.signup_completed_at >= p_from and pp.signup_completed_at < p_to and not app.is_staff(pp.user_id)
      and (v_bucket = 'all' or exists (
        select 1 from public.analytics_visitors v where v.user_id = pp.user_id
          and app.source_bucket(v.first_source, v.first_medium, v.first_referrer) = v_bucket))
  )
  select jsonb_build_object(
    'steps', coalesce((select jsonb_agg(jsonb_build_object('key', key, 'label', label, 'people', people) order by ord) from steps), '[]'),
    'heard_from', coalesce((select jsonb_agg(jsonb_build_object('answer', a, 'people', n) order by n desc)
                            from (select coalesce(heard_from, 'skipped') a, count(*) n from done group by 1) x), '[]'),
    'experience', coalesce((select jsonb_agg(jsonb_build_object('answer', a, 'people', n) order by n desc)
                            from (select coalesce(experience, 'skipped') a, count(*) n from done group by 1) x), '[]'),
    'finished', (select count(*) from done))
  into v_out;
  return v_out;
end $$;
revoke all on function public.dashboard_signup_steps(text, timestamptz, timestamptz, text) from public;
grant execute on function public.dashboard_signup_steps(text, timestamptz, timestamptz, text) to anon, authenticated;
