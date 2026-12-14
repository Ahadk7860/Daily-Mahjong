-- Cloud Mahjong · first-party analytics and the team dashboard (dashboard.cloudmahjong.com).
--
--   analytics_visitors  one row per browser (a random id the site keeps in localStorage), with the
--                       first source it arrived from (UTM tags, fbclid, referrer) and, once that
--                       browser has a Supabase session, the player it belongs to.
--   analytics_events    page views, clicks and play events sent by /analytics.js through track(),
--                       plus account_created and username_set written by a trigger on profiles.
--   ads_daily           Meta ad spend and delivery per ad per day, written by the meta-ads-sync
--                       Edge Function (service role).
--   dashboard           one shared password, kept only as a bcrypt hash. dashboard_login() hands
--                       out a 12-hour token; every dashboard_* read checks it.
--
-- Nobody reads these tables through the API: RLS is on with no policies, and the functions below
-- are the only way in. track() is the one write the public may make.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------

create table public.analytics_visitors (
  visitor_id     uuid primary key,
  first_seen     timestamptz not null default now(),
  last_seen      timestamptz not null default now(),
  first_source   text check (char_length(first_source) <= 100),
  first_medium   text check (char_length(first_medium) <= 100),
  first_campaign text check (char_length(first_campaign) <= 200),
  first_content  text check (char_length(first_content) <= 200),
  fbclid         boolean not null default false,
  first_referrer text check (char_length(first_referrer) <= 300),
  first_path     text check (char_length(first_path) <= 200),
  device         text check (device in ('phone', 'tablet', 'desktop')),
  region         text check (char_length(region) <= 64),
  user_id        uuid references public.profiles (id) on delete set null
);
create index analytics_visitors_user_idx on public.analytics_visitors (user_id);
create index analytics_visitors_first_seen_idx on public.analytics_visitors (first_seen);

create table public.analytics_events (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default now(),
  visitor_id uuid references public.analytics_visitors (visitor_id) on delete cascade,
  user_id    uuid references public.profiles (id) on delete set null,
  name       text not null,
  path       text check (char_length(path) <= 200),
  props      jsonb not null default '{}' check (jsonb_typeof(props) = 'object')
);
create index analytics_events_at_idx on public.analytics_events (at);
create index analytics_events_visitor_idx on public.analytics_events (visitor_id, name);
create index analytics_events_user_idx on public.analytics_events (user_id, name);

create table public.ads_daily (
  day            date not null,
  ad_id          text not null,
  ad_name        text,
  adset_id       text,
  adset_name     text,
  campaign_id    text,
  campaign_name  text,
  spend_cents    bigint not null default 0,
  impressions    bigint not null default 0,
  clicks         bigint not null default 0,
  updated_at     timestamptz not null default now(),
  primary key (day, ad_id)
);
create index ads_daily_campaign_idx on public.ads_daily (campaign_id, day);

alter table public.analytics_visitors enable row level security;
alter table public.analytics_events enable row level security;
alter table public.ads_daily enable row level security;
revoke all on public.analytics_visitors, public.analytics_events, public.ads_daily from anon, authenticated;
-- The Meta sync writes with the service role.
grant select, insert, update on public.ads_daily to service_role;

create table app.dashboard_auth (
  id            boolean primary key default true check (id),
  password_hash text not null
);
create table app.dashboard_sessions (
  token_hash text primary key,
  expires_at timestamptz not null
);
create table app.dashboard_login_failures (
  at timestamptz not null default now()
);
revoke all on app.dashboard_auth, app.dashboard_sessions, app.dashboard_login_failures
  from public, anon, authenticated;

-- bcrypt (cost 12) of the dashboard password. To change it, run in the SQL editor:
--   update app.dashboard_auth set password_hash = extensions.crypt('<new password>', extensions.gen_salt('bf', 12));
--   delete from app.dashboard_sessions;
insert into app.dashboard_auth (password_hash)
values ('$2a$12$3jZRJ4qPlF4DkB5dizrz.O0O1VRzOWZjB0UmvkmJ6TUvsamJrBiAS');

-- ---------------------------------------------------------------------------------------------
-- Writing events
-- ---------------------------------------------------------------------------------------------

-- Called by /analytics.js with the publishable key, and with the browser's Supabase session when
-- it has one (so the visitor is tied to that player). p_first is read only on a visitor's first
-- event. Unknown names, oversized values and more than 600 events an hour from one visitor are
-- dropped without an error, so a broken or hostile client cannot break a page.
create function public.track(p_visitor uuid, p_name text, p_path text default null,
                             p_props jsonb default '{}', p_first jsonb default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_first jsonb := coalesce(p_first, '{}');
begin
  if p_visitor is null or p_name not in (
       'page_view', 'cta_click', 'page_time', 'signup_started', 'reminders_set',
       'room_joined', 'tournament_joined', 'game_started', 'hand_finished', 'game_finished', 'game_left')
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
      where e.visitor_id = p_visitor and e.at > now() - interval '1 hour') >= 600 then
    return;
  end if;

  insert into public.analytics_events (visitor_id, user_id, name, path, props)
  values (p_visitor, v_uid, p_name, left(p_path, 200), coalesce(p_props, '{}'));
end $$;
revoke all on function public.track(uuid, text, text, jsonb, jsonb) from public;
grant execute on function public.track(uuid, text, text, jsonb, jsonb) to anon, authenticated;

-- A guest who becomes a real account, and a player who picks a username, are recorded here, so the
-- funnel does not depend on the browser reporting them.
create function app.profile_analytics() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not new.is_guest and (tg_op = 'INSERT' or old.is_guest) then
    insert into public.analytics_events (user_id, name) values (new.id, 'account_created');
  end if;
  if new.display_name !~ '^Guest[0-9A-Z]{6}$'
     and (tg_op = 'INSERT' or old.display_name ~ '^Guest[0-9A-Z]{6}$') then
    insert into public.analytics_events (user_id, name) values (new.id, 'username_set');
  end if;
  return new;
end $$;
create trigger profiles_analytics after insert or update of is_guest, display_name on public.profiles
  for each row execute function app.profile_analytics();

-- ---------------------------------------------------------------------------------------------
-- Dashboard sign-in
-- ---------------------------------------------------------------------------------------------

-- Returns {"token": ...} or {"error": "wrong" | "locked"}. Five wrong passwords in 15 minutes
-- lock the door for 15 minutes. (Errors are returned, not raised, so the failure is recorded.)
create function public.dashboard_login(p_password text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_token text;
begin
  delete from app.dashboard_login_failures where at < now() - interval '1 day';
  delete from app.dashboard_sessions where expires_at < now();
  if (select count(*) from app.dashboard_login_failures where at > now() - interval '15 minutes') >= 5 then
    return jsonb_build_object('error', 'locked');
  end if;
  if not exists (select 1 from app.dashboard_auth
                 where password_hash = extensions.crypt(coalesce(p_password, ''), password_hash)) then
    insert into app.dashboard_login_failures default values;
    return jsonb_build_object('error', 'wrong');
  end if;
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into app.dashboard_sessions (token_hash, expires_at)
  values (encode(extensions.digest(v_token, 'sha256'), 'hex'), now() + interval '12 hours');
  return jsonb_build_object('token', v_token);
end $$;

create function public.dashboard_logout(p_token text) returns void
language sql security definer set search_path = '' as $$
  delete from app.dashboard_sessions
  where token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
$$;

create function app.dashboard_check(p_token text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from app.dashboard_sessions
                 where token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
                   and expires_at > now()) then
    raise exception 'dashboard session expired' using errcode = '28000';
  end if;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Dashboard queries
-- ---------------------------------------------------------------------------------------------

-- Where a visitor came from: 'meta' (paid Meta ads, tagged with UTM), 'instagram', 'direct'
-- (no tags, no referrer) or 'other'.
create function app.source_bucket(p_source text, p_medium text, p_referrer text) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_source in ('meta', 'facebook_ads', 'fb_ads', 'meta_ads')
      or (p_source in ('facebook', 'fb', 'instagram', 'ig')
          and p_medium in ('paid', 'cpc', 'ads', 'paid_social', 'paidsocial')) then 'meta'
    when p_source in ('instagram', 'ig') or p_referrer ilike '%instagram.com%' then 'instagram'
    when p_source is null and p_referrer is null then 'direct'
    else 'other'
  end
$$;

-- Staff accounts are left out of every number.
create function app.is_staff(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_user is not null and exists (select 1 from public.user_roles r where r.user_id = p_user)
$$;

-- The furthest funnel stage (1-9) a visitor (and the player it belongs to) has reached. Doing a
-- later step counts as having passed the earlier ones.
create function app.visitor_stage(p_visitor uuid, p_user uuid) returns int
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
    when exists (select 1 from ev where name = 'reminders_set') then 6
    when exists (select 1 from p where display_name !~ '^Guest[0-9A-Z]{6}$') then 5
    when exists (select 1 from p where not is_guest) then 4
    when exists (select 1 from ev where name = 'signup_started') then 3
    when exists (select 1 from ev where name = 'cta_click') then 2
    else 1 end
$$;

-- Each visitor first seen in [p_from, p_to), with its source and furthest stage.
create function app.dash_cohort(p_from timestamptz, p_to timestamptz, p_bucket text)
returns table (visitor_id uuid, user_id uuid, first_seen timestamptz, bucket text,
               campaign text, stage int)
language sql stable security definer set search_path = '' as $$
  select v.visitor_id, v.user_id, v.first_seen, b.bucket, v.first_campaign,
    app.visitor_stage(v.visitor_id, v.user_id)
  from public.analytics_visitors v
  cross join lateral (select app.source_bucket(v.first_source, v.first_medium, v.first_referrer) as bucket) b
  where v.first_seen >= p_from and v.first_seen < p_to and not app.is_staff(v.user_id)
    and (p_bucket = 'all' or b.bucket = p_bucket)
$$;

-- The first time each player (or, for solo play without an account, each visitor) finished a game.
create function app.dash_first_play() returns table (who text, first_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select who, min(at) from (
    select gs.user_id::text as who, g.ended_at as at
    from public.game_seats gs join public.games g on g.id = gs.game_id
    where g.status = 'finished' and gs.user_id is not null and not app.is_staff(gs.user_id)
    union all
    select coalesce(e.user_id::text, e.visitor_id::text), e.at
    from public.analytics_events e
    where e.name in ('game_finished', 'game_left') and not app.is_staff(e.user_id)
  ) x group by who
$$;

create function app.dash_cards(p_from timestamptz, p_to timestamptz, p_bucket text) returns jsonb
language sql stable security definer set search_path = '' as $$
  with player_bucket as (
    select distinct on (v.user_id) v.user_id,
      app.source_bucket(v.first_source, v.first_medium, v.first_referrer) as bucket
    from public.analytics_visitors v where v.user_id is not null
    order by v.user_id, v.first_seen
  ), visitor_bucket as (
    select v.visitor_id, app.source_bucket(v.first_source, v.first_medium, v.first_referrer) as bucket
    from public.analytics_visitors v
  )
  select jsonb_build_object(
    'visitors', (select count(distinct e.visitor_id) from public.analytics_events e
                 join visitor_bucket vb on vb.visitor_id = e.visitor_id
                 where e.name = 'page_view' and e.at >= p_from and e.at < p_to
                   and not app.is_staff(e.user_id) and (p_bucket = 'all' or vb.bucket = p_bucket)),
    'new_players', (select count(*) from public.analytics_events e
                    left join player_bucket pb on pb.user_id = e.user_id
                    where e.name = 'account_created' and e.at >= p_from and e.at < p_to
                      and not app.is_staff(e.user_id) and (p_bucket = 'all' or pb.bucket = p_bucket)),
    'usernames', (select count(*) from public.analytics_events e
                  left join player_bucket pb on pb.user_id = e.user_id
                  where e.name = 'username_set' and e.at >= p_from and e.at < p_to
                    and not app.is_staff(e.user_id) and (p_bucket = 'all' or pb.bucket = p_bucket)),
    'first_games', (select count(*) from app.dash_first_play() f
                    left join player_bucket pb on pb.user_id::text = f.who
                    left join visitor_bucket vb on vb.visitor_id::text = f.who
                    where f.first_at >= p_from and f.first_at < p_to
                      and (p_bucket = 'all' or coalesce(pb.bucket, vb.bucket) = p_bucket))
  )
$$;

-- Everything the dashboard's first screen shows, in one call.
create function public.dashboard_data(p_token text, p_from timestamptz, p_to timestamptz,
                                      p_source text default 'all') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_bucket text := case when p_source in ('meta', 'instagram', 'direct', 'other') then p_source else 'all' end;
  v_len interval := p_to - p_from;
  v_out jsonb;
begin
  perform app.dashboard_check(p_token);
  if p_from is null or p_to is null or p_to <= p_from or v_len > interval '400 days' then
    raise exception 'bad date range' using errcode = '22023';
  end if;

  with cohort as (select * from app.dash_cohort(p_from, p_to, v_bucket)),
  funnel as (
    select jsonb_agg(jsonb_build_object('stage', k,
             'count', (select count(*) from cohort c where c.stage >= k)) order by k) as rows
    from generate_series(1, 9) k
  ),
  online as (
    select g.kind::text as kind, extract(epoch from g.ended_at - g.created_at) / 60 as minutes
    from public.games g
    where g.status = 'finished' and g.ended_at >= p_from and g.ended_at < p_to
      and g.ended_at > g.created_at
  ),
  solo as (
    select (e.props ->> 'seconds')::numeric / 60 as minutes
    from public.analytics_events e
    where e.name in ('game_finished', 'game_left') and e.at >= p_from and e.at < p_to
      and e.props ? 'seconds' and (e.props ->> 'seconds') ~ '^[0-9]+(\.[0-9]+)?$'
      and not app.is_staff(e.user_id)
  ),
  play_all as (
    select 'solo'::text as kind, minutes from solo
    union all select kind, minutes from online where kind <> 'solo'
  ),
  tour as (
    select extract(epoch from max(h.ended_at) - min(coalesce(h.started_at, h.ended_at))) / 60 as minutes
    from public.hands h join public.games g on g.id = h.game_id
    join public.game_seats gs on gs.game_id = g.id and gs.user_id is not null
    where g.kind = 'tournament' and h.ended_at >= p_from and h.ended_at < p_to
    group by g.tournament_id, gs.user_id
  ),
  pv as (
    select e.*, app.source_bucket(v.first_source, v.first_medium, v.first_referrer) as bucket
    from public.analytics_events e join public.analytics_visitors v on v.visitor_id = e.visitor_id
    where e.at >= p_from and e.at < p_to and not app.is_staff(e.user_id)
      and (v_bucket = 'all' or app.source_bucket(v.first_source, v.first_medium, v.first_referrer) = v_bucket)
  ),
  ads as (
    select a.campaign_id, max(a.campaign_name) as campaign_name,
      sum(a.spend_cents) as spend_cents, sum(a.impressions) as impressions, sum(a.clicks) as clicks
    from public.ads_daily a
    where a.day >= (p_from at time zone 'Asia/Hong_Kong')::date
      and a.day < (p_to at time zone 'Asia/Hong_Kong')::date + 1
    group by a.campaign_id
  ),
  ads_cohort as (
    select c.campaign, count(*) filter (where c.stage >= 4) as signups,
      count(*) filter (where c.stage >= 5) as usernames,
      count(*) filter (where c.stage >= 9) as first_games
    from app.dash_cohort(p_from, p_to, 'meta') c group by c.campaign
  )
  select jsonb_build_object(
    'range', jsonb_build_object('from', p_from, 'to', p_to, 'source', v_bucket),
    'cards', app.dash_cards(p_from, p_to, v_bucket),
    'previous', app.dash_cards(p_from - v_len, p_from, v_bucket),
    'funnel', (select rows from funnel),
    'playtime', jsonb_build_object(
      'all', (select jsonb_build_object('games', count(*), 'avg', round(avg(minutes), 1),
                'median', round((percentile_cont(0.5) within group (order by minutes))::numeric, 1)) from play_all),
      'by_kind', (select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'games', n, 'avg', a, 'median', m)), '[]')
                  from (select kind, count(*) n, round(avg(minutes), 1) a,
                          round((percentile_cont(0.5) within group (order by minutes))::numeric, 1) m
                        from play_all group by kind) k),
      'tournament', (select jsonb_build_object('players', count(*), 'avg', round(avg(minutes)::numeric, 1)) from tour)),
    'landing', jsonb_build_object(
      'daily', (select coalesce(jsonb_agg(jsonb_build_object('day', d, 'visitors', n) order by d), '[]') from (
                  select (at at time zone 'Asia/Hong_Kong')::date d, count(distinct visitor_id) n
                  from pv where name = 'page_view' group by 1) x),
      'sources', (select coalesce(jsonb_agg(jsonb_build_object('source', s, 'visitors', n) order by n desc), '[]') from (
                  select coalesce(v.first_source, case app.source_bucket(v.first_source, v.first_medium, v.first_referrer)
                           when 'direct' then 'direct' else regexp_replace(v.first_referrer, '^https?://(www\.)?([^/]+).*$', '\2') end) s,
                         count(*) n
                  from public.analytics_visitors v
                  where v.first_seen >= p_from and v.first_seen < p_to and not app.is_staff(v.user_id)
                    and (v_bucket = 'all' or app.source_bucket(v.first_source, v.first_medium, v.first_referrer) = v_bucket)
                  group by 1 order by 2 desc limit 10) x),
      'pages', (select coalesce(jsonb_agg(jsonb_build_object('path', path, 'views', n) order by n desc), '[]') from (
                  select path, count(*) n from pv where name = 'page_view' group by path order by 2 desc limit 10) x),
      'clicks', (select coalesce(jsonb_agg(jsonb_build_object('label', l, 'clicks', n) order by n desc), '[]') from (
                  select props ->> 'label' l, count(*) n from pv where name = 'cta_click' group by 1 order by 2 desc limit 10) x),
      'devices', (select coalesce(jsonb_agg(jsonb_build_object('device', d, 'visitors', n) order by n desc), '[]') from (
                  select coalesce(v.device, 'unknown') d, count(*) n from public.analytics_visitors v
                  where v.first_seen >= p_from and v.first_seen < p_to and not app.is_staff(v.user_id)
                    and (v_bucket = 'all' or app.source_bucket(v.first_source, v.first_medium, v.first_referrer) = v_bucket)
                  group by 1) x),
      'landing_seconds', (select round(avg((props ->> 'seconds')::numeric)) from pv
                          where name = 'page_time' and path = '/' and (props ->> 'seconds') ~ '^[0-9]+$')),
    'ads', jsonb_build_object(
      'connected', exists (select 1 from public.ads_daily),
      'last_sync', (select max(updated_at) from public.ads_daily),
      'campaigns', (select coalesce(jsonb_agg(jsonb_build_object(
                      'campaign_id', a.campaign_id, 'campaign', a.campaign_name, 'spend_cents', a.spend_cents,
                      'impressions', a.impressions, 'clicks', a.clicks,
                      'signups', coalesce(c.signups, 0), 'usernames', coalesce(c.usernames, 0),
                      'first_games', coalesce(c.first_games, 0)) order by a.spend_cents desc), '[]')
                    from ads a left join ads_cohort c on c.campaign = a.campaign_id)),
    'recent', (select coalesce(jsonb_agg(r order by r ->> 'at' desc), '[]') from (
                 select jsonb_build_object('username', p.display_name, 'at', e.at,
                   'source', coalesce((select app.source_bucket(v.first_source, v.first_medium, v.first_referrer)
                                       from public.analytics_visitors v where v.user_id = p.id
                                       order by v.first_seen limit 1), 'unknown'),
                   'stage', greatest(app.visitor_stage(null, p.id), coalesce((select max(app.visitor_stage(v.visitor_id, p.id))
                                      from public.analytics_visitors v where v.user_id = p.id), 1))) r
                 from public.analytics_events e join public.profiles p on p.id = e.user_id
                 where e.name = 'account_created' and not app.is_staff(p.id)
                 order by e.at desc limit 50) x)
  ) into v_out;
  return v_out;
end $$;

-- The people behind one funnel bar: visitors from the cohort who reached at least that stage.
create function public.dashboard_stage_players(p_token text, p_from timestamptz, p_to timestamptz,
                                               p_source text, p_stage int) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_bucket text := case when p_source in ('meta', 'instagram', 'direct', 'other') then p_source else 'all' end;
begin
  perform app.dashboard_check(p_token);
  if p_to - p_from > interval '400 days' then raise exception 'bad date range' using errcode = '22023'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
            'username', case when p.display_name ~ '^Guest[0-9A-Z]{6}$' then null else p.display_name end,
            'account', p.id is not null and not p.is_guest,
            'first_seen', c.first_seen, 'source', c.bucket, 'campaign', c.campaign, 'stage', c.stage)
            order by c.stage desc, c.first_seen desc), '[]')
          from (select * from app.dash_cohort(p_from, p_to, v_bucket) where stage >= p_stage
                order by stage desc, first_seen desc limit 200) c
          left join public.profiles p on p.id = c.user_id);
end $$;

revoke all on function public.dashboard_login(text), public.dashboard_logout(text),
  public.dashboard_data(text, timestamptz, timestamptz, text),
  public.dashboard_stage_players(text, timestamptz, timestamptz, text, int) from public;
grant execute on function public.dashboard_login(text), public.dashboard_logout(text),
  public.dashboard_data(text, timestamptz, timestamptz, text),
  public.dashboard_stage_players(text, timestamptz, timestamptz, text, int) to anon, authenticated;
revoke all on function app.dashboard_check(text), app.dash_cohort(timestamptz, timestamptz, text),
  app.dash_first_play(), app.dash_cards(timestamptz, timestamptz, text),
  app.visitor_stage(uuid, uuid) from public, anon, authenticated;

-- Raw events older than 13 months are removed. Run nightly (pg_cron) or by hand:
--   select app.analytics_cleanup();
create function app.analytics_cleanup() returns void
language sql security definer set search_path = '' as $$
  delete from public.analytics_events where at < now() - interval '13 months';
$$;
