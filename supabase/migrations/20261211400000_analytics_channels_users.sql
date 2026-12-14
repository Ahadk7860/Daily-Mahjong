-- Cloud Mahjong · analytics: named channels and the user list.
--
--   channels   Where a visitor came from, as one of a fixed set of channels: tagged links
--              (cloudmahjong.com/ig, /fb, /tt ... in vercel.json and _redirects, or UTM tags)
--              and, for untagged visits, the referring site (Google search, Instagram, ...).
--   users      dashboard_users(): every account (not guests), with email, sign-up time, region
--              (device time zone, or the country the player set), channel, first link, furthest
--              funnel step and games played.

create function app.channel_keys() returns text[]
language sql immutable set search_path = '' as $$
  select array['meta_ads', 'google_ads', 'instagram', 'facebook', 'tiktok', 'youtube', 'x', 'reddit',
               'linkedin', 'whatsapp', 'discord', 'email', 'qr', 'google_search', 'other_search',
               'direct', 'referral', 'other']
$$;

-- Replaces the four-way split: same arguments, finer answer. Tagged links win over the referrer.
create or replace function app.source_bucket(p_source text, p_medium text, p_referrer text) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_source in ('meta', 'facebook_ads', 'fb_ads', 'meta_ads', 'instagram_ads', 'ig_ads')
      or (p_source in ('facebook', 'fb', 'instagram', 'ig')
          and p_medium in ('paid', 'cpc', 'ads', 'paid_social', 'paidsocial')) then 'meta_ads'
    when p_source in ('google', 'google_ads', 'adwords') and p_medium in ('cpc', 'paid', 'ads', 'ppc') then 'google_ads'
    when p_source in ('instagram', 'ig') then 'instagram'
    when p_source in ('facebook', 'fb') then 'facebook'
    when p_source in ('tiktok', 'tt') then 'tiktok'
    when p_source in ('youtube', 'yt') then 'youtube'
    when p_source in ('x', 'twitter') then 'x'
    when p_source = 'reddit' then 'reddit'
    when p_source = 'linkedin' then 'linkedin'
    when p_source = 'whatsapp' then 'whatsapp'
    when p_source = 'discord' then 'discord'
    when p_source in ('email', 'newsletter') or p_medium = 'email' then 'email'
    when p_source in ('qr', 'flyer', 'print') or p_medium in ('qr', 'print', 'offline') then 'qr'
    when p_source is not null then 'other'
    when p_referrer ~* '^https?://([a-z0-9-]+\.)*google\.[a-z.]+(/|$)' then 'google_search'
    when p_referrer ~* '^https?://([a-z0-9-]+\.)*(bing\.com|duckduckgo\.com|yahoo\.[a-z.]+|baidu\.com|ecosia\.org|search\.brave\.com|yandex\.[a-z.]+)(/|$)' then 'other_search'
    when p_referrer ~* '^https?://([a-z0-9-]+\.)*instagram\.com(/|$)' then 'instagram'
    when p_referrer ~* '^https?://([a-z0-9-]+\.)*(facebook\.com|fb\.com|fb\.me|messenger\.com)(/|$)' then 'facebook'
    when p_referrer ~* '^https?://([a-z0-9-]+\.)*tiktok\.com(/|$)' then 'tiktok'
    when p_referrer ~* '^https?://([a-z0-9-]+\.)*(youtube\.com|youtu\.be)(/|$)' then 'youtube'
    when p_referrer ~* '^https?://([a-z0-9-]+\.)*(x\.com|twitter\.com|t\.co)(/|$)' then 'x'
    when p_referrer ~* '^https?://([a-z0-9-]+\.)*reddit\.com(/|$)' then 'reddit'
    when p_referrer ~* '^https?://([a-z0-9-]+\.)*(linkedin\.com|lnkd\.in)(/|$)' then 'linkedin'
    when p_referrer ~* '^https?://([a-z0-9-]+\.)*(whatsapp\.com|wa\.me)(/|$)' then 'whatsapp'
    when p_referrer ~* '^https?://([a-z0-9-]+\.)*(discord\.com|discord\.gg)(/|$)' then 'discord'
    when p_referrer is null then 'direct'
    else 'referral'
  end
$$;

-- Everything the dashboard's first screen shows, in one call.
create or replace function public.dashboard_data(p_token text, p_from timestamptz, p_to timestamptz,
                                      p_source text default 'all') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_bucket text := case when p_source = any (app.channel_keys()) then p_source else 'all' end;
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
    from app.dash_cohort(p_from, p_to, 'meta_ads') c group by c.campaign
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
    'channels', (select coalesce(jsonb_agg(jsonb_build_object('channel', bucket, 'visitors', n, 'signups', s,
                    'usernames', u, 'first_games', g) order by n desc), '[]') from (
                  select bucket, count(*) n, count(*) filter (where stage >= 4) s,
                    count(*) filter (where stage >= 5) u, count(*) filter (where stage >= 9) g
                  from cohort group by bucket) x),
    'links', (select coalesce(jsonb_agg(jsonb_build_object('source', src, 'campaign', camp, 'channel', bucket,
                    'visitors', n, 'signups', s, 'first_games', g) order by n desc), '[]') from (
                  select v.first_source src, v.first_campaign camp, c.bucket, count(*) n,
                    count(*) filter (where c.stage >= 4) s, count(*) filter (where c.stage >= 9) g
                  from cohort c join public.analytics_visitors v on v.visitor_id = c.visitor_id
                  where v.first_source is not null
                  group by 1, 2, 3 order by 4 desc limit 30) x),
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
create or replace function public.dashboard_stage_players(p_token text, p_from timestamptz, p_to timestamptz,
                                               p_source text, p_stage int) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_bucket text := case when p_source = any (app.channel_keys()) then p_source else 'all' end;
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


-- Every account (guests left out), newest first, with what the team needs to know about each.
-- p_search matches username or email; p_channel narrows to one channel ('all' for every one).
create function public.dashboard_users(p_token text, p_search text default null,
                                       p_channel text default 'all') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_channel text := case when p_channel = any (app.channel_keys()) then p_channel else 'all' end;
  v_search text := nullif(btrim(coalesce(p_search, '')), '');
begin
  perform app.dashboard_check(p_token);
  return (
    with acc as (
      select p.id, p.display_name, p.created_at, u.email, pp.country,
        (select min(e.at) from public.analytics_events e where e.user_id = p.id and e.name = 'account_created') as signed_up,
        fv.first_source, fv.first_campaign, fv.region, fv.device, fv.first_seen,
        coalesce(app.source_bucket(fv.first_source, fv.first_medium, fv.first_referrer), 'unknown') as channel,
        (select max(v.last_seen) from public.analytics_visitors v where v.user_id = p.id) as last_seen,
        app.is_staff(p.id) as staff
      from public.profiles p
      join auth.users u on u.id = p.id
      left join public.profiles_private pp on pp.user_id = p.id
      left join lateral (select v.* from public.analytics_visitors v where v.user_id = p.id
                         order by v.first_seen limit 1) fv on true
      where not p.is_guest
    ), picked as (
      select * from acc
      where (v_channel = 'all' or channel = v_channel)
        and (v_search is null or display_name ilike '%' || v_search || '%' or email ilike '%' || v_search || '%')
      order by coalesce(signed_up, created_at) desc
      limit 1000
    )
    select jsonb_build_object(
      'total', (select count(*) from acc where not staff),
      'guests', (select count(*) from public.profiles where is_guest),
      'regions', (select coalesce(jsonb_agg(jsonb_build_object('region', r, 'players', n) order by n desc), '[]') from (
                    select coalesce(country, region, 'Unknown') r, count(*) n from acc where not staff
                    group by 1 order by 2 desc limit 12) x),
      'channels', (select coalesce(jsonb_agg(jsonb_build_object('channel', channel, 'players', n) order by n desc), '[]') from (
                    select channel, count(*) n from acc where not staff group by 1) x),
      'users', (select coalesce(jsonb_agg(jsonb_build_object(
                  'username', case when display_name ~ '^Guest[0-9A-Z]{6}$' then null else display_name end,
                  'email', email, 'signed_up', coalesce(signed_up, created_at), 'country', country,
                  'region', region, 'device', device, 'channel', channel,
                  'link', nullif(concat_ws(' / ', first_source, first_campaign), ''),
                  'first_visit', first_seen, 'last_seen', last_seen, 'staff', staff,
                  'stage', greatest(app.visitor_stage(null, pk.id), coalesce((select max(app.visitor_stage(v.visitor_id, pk.id))
                             from public.analytics_visitors v where v.user_id = pk.id), 1)),
                  'games', (select count(*) from public.game_seats gs join public.games g on g.id = gs.game_id
                            where gs.user_id = pk.id and g.status = 'finished')
                          + (select count(*) from public.analytics_events e
                             where e.user_id = pk.id and e.name in ('game_finished', 'game_left'))
                ) order by coalesce(signed_up, created_at) desc), '[]') from picked pk)
    )
  );
end $$;

revoke all on function public.dashboard_users(text, text, text) from public;
grant execute on function public.dashboard_users(text, text, text) to anon, authenticated;
revoke all on function app.channel_keys() from anon, authenticated;
