-- House player profiles: every match a house player plays is recorded, so their profile shows real figures
-- and a real history, the same as anyone's.
--
-- 1. app.house_results: one row per house player per match. Written by the game server: quick match and
--    tournament tables (real tables, hand by hand) and the house-only tournament matches it plays headless.
--    match_key makes a retry change nothing.
-- 2. house_profile(name): figures, rating and the last games for one house player. Anyone can read it.
-- 3. Game history names: a house player's seat stores no account, so the game keeps the names it was
--    played with in games.rules->'house' (an array by seat). profile_games now returns them, so a
--    player's history shows "auntie_wendy", not a level.

create table app.house_results (
  id          bigint generated always as identity primary key,
  name        text not null check (char_length(name) between 1 and 24),
  match_key   text not null check (char_length(match_key) between 1 and 120),
  kind        text not null check (kind in ('quick', 'tournament')),
  played_at   timestamptz not null default now(),
  place       smallint not null check (place between 1 and 4),
  points      int not null,
  hands       smallint not null check (hands between 0 and 64),
  wins        smallint not null default 0 check (wins >= 0),
  self_draws  smallint not null default 0 check (self_draws >= 0),
  deal_ins    smallint not null default 0 check (deal_ins >= 0),
  best_faan   smallint not null default 0 check (best_faan >= 0),
  total_faan  int not null default 0 check (total_faan >= 0),
  opponents   text[] not null default '{}',
  unique (name, match_key)
);
create index house_results_name_idx on app.house_results (name, played_at desc);
alter table app.house_results enable row level security;
revoke all on app.house_results from public, anon, authenticated;

-- Game server: saves house players' results. p_rows: [{ name, match_key, kind, played_at?, place, points,
-- hands, wins, self_draws, deal_ins, best_faan, total_faan, opponents }]. Returns how many were new.
create function public.save_house_results(p_rows jsonb)
returns int
language plpgsql security definer set search_path = '' as $$
declare v_done int;
begin
  insert into app.house_results (name, match_key, kind, played_at, place, points, hands, wins, self_draws, deal_ins, best_faan, total_faan, opponents)
  select r->>'name', r->>'match_key', r->>'kind', coalesce((r->>'played_at')::timestamptz, now()),
         (r->>'place')::smallint, (r->>'points')::int, (r->>'hands')::smallint,
         coalesce((r->>'wins')::smallint, 0), coalesce((r->>'self_draws')::smallint, 0), coalesce((r->>'deal_ins')::smallint, 0),
         coalesce((r->>'best_faan')::smallint, 0), coalesce((r->>'total_faan')::int, 0),
         coalesce(array(select jsonb_array_elements_text(r->'opponents')), '{}')
  from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) r
  on conflict (name, match_key) do nothing;
  get diagnostics v_done = row_count;
  return v_done;
end $$;
revoke all on function public.save_house_results(jsonb) from public, anon, authenticated;
grant execute on function public.save_house_results(jsonb) to service_role;

-- Game server: how many results are recorded (none yet = time to write the back history).
create function public.house_results_count()
returns bigint
language sql stable security definer set search_path = '' as $$ select count(*) from app.house_results $$;
revoke all on function public.house_results_count() from public, anon, authenticated;
grant execute on function public.house_results_count() to service_role;

-- One house player's profile: their figures (in profile_stats' shape), first match, matches, first places
-- and their last p_limit matches.
create function public.house_profile(p_name text, p_limit int default 5)
returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when count(*) = 0 then null else jsonb_build_object(
    'name', min(r.name),
    'since', min(r.played_at),
    'matches', count(*),
    'firsts', count(*) filter (where r.place = 1),
    'stats', jsonb_build_object('hands', sum(r.hands), 'wins', sum(r.wins), 'self_draws', sum(r.self_draws),
      'deal_ins', sum(r.deal_ins), 'total_faan', sum(r.total_faan), 'biggest_faan', max(r.best_faan), 'points', sum(r.points)),
    'games', (select coalesce(jsonb_agg(jsonb_build_object('match_key', g.match_key, 'kind', g.kind, 'played_at', g.played_at,
        'place', g.place, 'points', g.points, 'hands', g.hands, 'best_faan', g.best_faan, 'opponents', g.opponents)
        order by g.played_at desc), '[]'::jsonb)
      from (select * from app.house_results x where lower(x.name) = lower(p_name)
            order by x.played_at desc limit least(greatest(coalesce(p_limit, 5), 1), 50)) g)
  ) end
  from app.house_results r
  where lower(r.name) = lower(p_name)
$$;
revoke all on function public.house_profile(text, int) from public;
grant execute on function public.house_profile(text, int) to anon, authenticated;

-- Game history: house players' names from the game (see 3 above).
create or replace function public.profile_games(p_user uuid, p_limit int default 10, p_offset int default 0)
returns table (game_id uuid, kind public.game_kind, ended_at timestamptz, my_seat smallint,
               seats jsonb, best_faan int, hands_played int)
language sql stable security definer set search_path = '' as $$
  with mine as (
    select gs.game_id, gs.seat, g.kind, g.ended_at, g.rules
    from public.game_seats gs
    join public.games g on g.id = gs.game_id
    join public.profiles p on p.id = gs.user_id
    where gs.user_id = p_user and g.status = 'finished'
      and app.may_view(p.id, p.games_visibility)
    order by g.ended_at desc nulls last
    limit least(greatest(coalesce(p_limit, 10), 1), 50) offset greatest(coalesce(p_offset, 0), 0)
  )
  select m.game_id, m.kind, m.ended_at, m.seat,
    (select coalesce(jsonb_agg(jsonb_build_object(
        'seat', s.seat, 'user_id', s.user_id, 'bot_level', s.bot_level, 'points', s.final_points,
        'name', coalesce(pr.display_name, m.rules->'house'->>s.seat::int), 'avatar', pr.avatar,
        'house', m.rules->'house'->>s.seat::int is not null and s.user_id is null) order by s.seat), '[]'::jsonb)
     from public.game_seats s left join public.profiles pr on pr.id = s.user_id
     where s.game_id = m.game_id),
    (select coalesce(max((h.result->>'faan')::int), 0) from public.hands h
     where h.game_id = m.game_id and (h.result->>'winner')::int = m.seat),
    (select count(*)::int from public.hands h where h.game_id = m.game_id)
  from mine m
  order by m.ended_at desc nulls last
$$;
revoke all on function public.profile_games(uuid, int, int) from public;
grant execute on function public.profile_games(uuid, int, int) to anon, authenticated;

-- 4. House names are taken: a real player cannot pick one. Refused like any taken name. (Kept in step with
--    packages/server/src/house-players.ts by a test.)
create table app.reserved_names (name text primary key check (name = lower(name)));
alter table app.reserved_names enable row level security;
revoke all on app.reserved_names from public, anon, authenticated;
insert into app.reserved_names (name) values
  ('mahjongmama22'), ('tilenewbie'), ('grandpa_gee'), ('firsttimefaye'), ('slowpoke_sam'), ('auntie_wendy'),
  ('dumpling.dan'), ('priyapung'), ('wren.writes'), ('bubbletea_bri'), ('gwen.green'), ('kiki_learns'),
  ('tommyt_88'), ('nana_plays'), ('winnie.w'), ('ricebowl_rob'), ('lucky_lulu7'), ('joyofjade'),
  ('jadesleeve'), ('mochi_mia'), ('benny_bamboo'), ('sunny_sue'), ('cookie_kwan'), ('noraplays'),
  ('dragonbaby'), ('yanyan_tsui'), ('linlin.hk'), ('oscar.ow'), ('penny_pung'), ('happyhour_hal'),
  ('jojo.jo'), ('kimchi_kev'), ('ahlam.wins'), ('ivy_ivory'), ('lola_lol'), ('momo_mj'),
  ('jadetiger88'), ('peggy_plays'), ('hugohands'), ('quinn_q'), ('rosie.r'), ('tomas_tiles'),
  ('sleepy_stan'), ('tina_tiles'), ('uncle_ray88'), ('meimei_hk'), ('val_valley'), ('wally_w'),
  ('xinxin_x'), ('yoyo_yu'), ('zoe_zz'), ('tali_tsumo'), ('mrs.chan_sf'), ('raj_rolls'),
  ('pho_phil'), ('lilypad_lily'), ('teacup_tess'), ('otto_ottawa'), ('casual_cal'), ('baobun_bao'),
  ('ho_harbour'), ('yukiyuki'), ('dani_draws'), ('beabamboo'), ('leo.lucky'), ('chunwind'),
  ('solsticesol'), ('marcus8faan'), ('eli_endgame'), ('piapung'), ('northwindho'), ('felix_east'),
  ('ines_draws'), ('zed_zen'), ('kai_kong'), ('samiseven'), ('theo_tenpai'), ('adalovestiles'),
  ('luckybamboo'), ('hana.kong'), ('faiflowers'), ('junebug_mj'), ('redpeony_rosa'), ('cass_cascade'),
  ('rubyredtile'), ('fern.fan'), ('iris.wan'), ('bo_bobo'), ('noa.noa'), ('ming_mingle'),
  ('coco_chow'), ('vera_v8'), ('kitmongkok'), ('sukisuki'), ('rennoodles'), ('dimsumdev'),
  ('gus_gotit'), ('mara_mahj'), ('kowloonkit'), ('laukaming')
on conflict do nothing;

create function app.refuse_reserved_name() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.display_name is distinct from old.display_name
     and exists (select 1 from app.reserved_names r where r.name = lower(new.display_name)) then
    raise exception 'That username is taken' using errcode = '23505', constraint = 'profiles_display_name_key';
  end if;
  return new;
end $$;
create trigger profiles_refuse_reserved_name before update of display_name on public.profiles
  for each row execute function app.refuse_reserved_name();
