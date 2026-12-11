-- Tab and play-choice analytics for the team dashboard.
--  * track() also accepts nav_click (which tab a link leads to, and from where on the page) and
--    play_choice (what a player picked when they sat down: bots, online, friends, a friend's room,
--    a tournament table, with bot level, faan minimum and 2D or 3D).
--  * app.tab_of() names the tab a page path belongs to.
--  * dashboard_tabs() returns tab use, how people reach each tab, and what they choose to play.

create or replace function public.track(p_visitor uuid, p_name text, p_path text default null,
                             p_props jsonb default '{}', p_first jsonb default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_first jsonb := coalesce(p_first, '{}');
begin
  if p_visitor is null or p_name not in (
       'page_view', 'cta_click', 'page_time', 'signup_started', 'reminders_set',
       'room_joined', 'tournament_joined', 'game_started', 'hand_finished', 'game_finished', 'game_left',
       'nav_click', 'play_choice')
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

-- The tab a page belongs to. Unknown paths are 'other'.
create or replace function app.tab_of(p_path text) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_path is null then 'other'
    when p_path in ('/', '/index.html') then 'landing'
    when p_path like '/home/%' or p_path = '/home' then 'home'
    when p_path like '/lobby/%' or p_path = '/lobby' then 'play_menu'
    when p_path like '/play/%' or p_path = '/play' or p_path like '/r/%' or p_path = '/new' then 'table'
    when p_path like '/tournaments/%' or p_path = '/tournaments' then 'tournaments'
    when p_path like '/learn/%' or p_path = '/learn' or p_path like '/rules/%' then 'learn'
    when p_path like '/friends/%' or p_path = '/friends' then 'friends'
    when p_path like '/inbox/%' or p_path = '/inbox' then 'mailbox'
    when p_path like '/profile/%' or p_path like '/u/%' then 'profile'
    when p_path like '/settings/%' then 'settings'
    when p_path like '/account/%' then 'account'
    else 'other' end
$$;

create or replace function public.dashboard_tabs(p_token text, p_from timestamptz, p_to timestamptz,
                                                 p_source text default 'all')
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_bucket text := case when p_source = any(app.channel_keys()) then p_source else 'all' end;
  v_out jsonb;
begin
  perform app.dashboard_check(p_token);
  with ev as (
    select e.visitor_id, e.user_id, e.name, e.path, e.props, app.tab_of(e.path) as tab
    from public.analytics_events e join public.analytics_visitors v on v.visitor_id = e.visitor_id
    where e.at >= p_from and e.at < p_to and not app.is_staff(e.user_id)
      and (v_bucket = 'all' or app.source_bucket(v.first_source, v.first_medium, v.first_referrer) = v_bucket)
  ),
  active as (select count(distinct visitor_id) n from ev where name = 'page_view'),
  tabs as (
    select tab, count(distinct visitor_id) filter (where name = 'page_view') as visitors,
      count(*) filter (where name = 'page_view') as views,
      round(avg((props ->> 'seconds')::numeric) filter (where name = 'page_time' and (props ->> 'seconds') ~ '^[0-9]+$')) as avg_seconds
    from ev group by tab
  ),
  choice as (
    select coalesce(props ->> 'mode', 'unknown') as mode, visitor_id, props from ev where name = 'play_choice'
  )
  select jsonb_build_object(
    'active', (select n from active),
    'tabs', coalesce((select jsonb_agg(jsonb_build_object('tab', tab, 'visitors', visitors, 'views', views,
                        'avg_seconds', avg_seconds) order by visitors desc, views desc)
                      from tabs where views > 0), '[]'),
    'entries', coalesce((select jsonb_agg(jsonb_build_object('tab', t, 'place', pl, 'clicks', n, 'people', p)
                                          order by n desc) from (
                select left(coalesce(props ->> 'tab', 'other'), 40) t, left(coalesce(props ->> 'place', 'page'), 40) pl,
                  count(*) n, count(distinct visitor_id) p
                from ev where name = 'nav_click' group by 1, 2 order by 3 desc limit 40) x), '[]'),
    'choices', coalesce((select jsonb_agg(jsonb_build_object('mode', mode, 'picks', n, 'people', p) order by n desc) from (
                select mode, count(*) n, count(distinct visitor_id) p from choice group by 1) x), '[]'),
    'bot_levels', coalesce((select jsonb_agg(jsonb_build_object('level', l, 'picks', n) order by l) from (
                select props ->> 'skill' l, count(*) n from choice
                where mode = 'bots' and props ->> 'skill' in ('0', '1', '2') group by 1) x), '[]'),
    'views', coalesce((select jsonb_agg(jsonb_build_object('view', vw, 'picks', n) order by n desc) from (
                select props ->> 'view' vw, count(*) n from choice where props ->> 'view' in ('2d', '3d') group by 1) x), '[]'),
    'games', jsonb_build_object(
      'bots', (select count(*) from ev where name in ('game_finished', 'game_left') and props ->> 'kind' = 'solo'),
      'rooms', (select count(*) from public.games g where g.kind = 'room' and g.status = 'finished'
                  and g.ended_at >= p_from and g.ended_at < p_to),
      'tournament', (select count(*) from public.games g where g.kind = 'tournament' and g.status = 'finished'
                  and g.ended_at >= p_from and g.ended_at < p_to))
  ) into v_out;
  return v_out;
end $$;
revoke all on function public.dashboard_tabs(text, timestamptz, timestamptz, text) from public;
grant execute on function public.dashboard_tabs(text, timestamptz, timestamptz, text) to anon, authenticated;
