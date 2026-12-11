-- Public profile: a showcase the player picks, and who can see their stats and games.
--
--   profiles.showcase          up to 3 things to show at the top of the profile, in order.
--   profiles.stats_visibility  'everyone' | 'friends' | 'only_me'. Default everyone.
--   profiles.games_visibility  same choices. Default friends.
--
-- player_stats, game_seats and hands stay private to the player (their RLS is unchanged). Other
-- people read them only through the two functions below, which check the owner's choice:
--   public.profile_stats(user)                 the stats row, or nothing
--   public.profile_games(user, limit, offset)  finished games with seats and best hand, or nothing
-- A player who has blocked the viewer shows nothing either way.

alter table public.profiles
  add column if not exists showcase text[] not null default array['best_hand', 'win_rate', 'best_streak'],
  add column if not exists stats_visibility text not null default 'everyone',
  add column if not exists games_visibility text not null default 'friends';

alter table public.profiles drop constraint if exists profiles_showcase_valid;
alter table public.profiles add constraint profiles_showcase_valid check (
  cardinality(showcase) <= 3 and showcase <@ array[
    'best_hand', 'win_rate', 'best_streak', 'hands_won', 'hands_played',
    'self_draw_rate', 'average_faan', 'awards', 'member_since'
  ]::text[]
);
alter table public.profiles drop constraint if exists profiles_visibility_valid;
alter table public.profiles add constraint profiles_visibility_valid check (
  stats_visibility in ('everyone', 'friends', 'only_me')
  and games_visibility in ('everyone', 'friends', 'only_me')
);

grant update (showcase, stats_visibility, games_visibility) on public.profiles to authenticated;

-- Whether the current viewer may see something the owner set to p_visibility.
create or replace function app.may_view(p_owner uuid, p_visibility text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case
    when auth.uid() = p_owner then true
    when auth.uid() is not null and app.is_blocked(p_owner, auth.uid()) then false
    when p_visibility = 'everyone' then true
    when p_visibility = 'friends' then auth.uid() is not null and app.are_friends(p_owner, auth.uid())
    else false
  end
$$;

create or replace function public.profile_stats(p_user uuid)
returns table (hands int, wins int, self_draws int, deal_ins int, total_faan int,
               biggest_faan int, current_streak int, best_streak int)
language sql stable security definer set search_path = '' as $$
  select s.hands, s.wins, s.self_draws, s.deal_ins, s.total_faan, s.biggest_faan,
         s.current_streak, s.best_streak
  from public.player_stats s
  join public.profiles p on p.id = s.user_id
  where s.user_id = p_user and app.may_view(p.id, p.stats_visibility)
$$;

create or replace function public.profile_games(p_user uuid, p_limit int default 10, p_offset int default 0)
returns table (game_id uuid, kind public.game_kind, ended_at timestamptz, my_seat smallint,
               seats jsonb, best_faan int, hands_played int)
language sql stable security definer set search_path = '' as $$
  with mine as (
    select gs.game_id, gs.seat, g.kind, g.ended_at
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
        'name', pr.display_name, 'avatar', pr.avatar) order by s.seat), '[]'::jsonb)
     from public.game_seats s left join public.profiles pr on pr.id = s.user_id
     where s.game_id = m.game_id),
    (select coalesce(max((h.result->>'faan')::int), 0) from public.hands h
     where h.game_id = m.game_id and (h.result->>'winner')::int = m.seat),
    (select count(*)::int from public.hands h where h.game_id = m.game_id)
  from mine m
  order by m.ended_at desc nulls last
$$;

revoke all on function app.may_view(uuid, text) from public;
revoke all on function public.profile_stats(uuid) from public;
revoke all on function public.profile_games(uuid, int, int) from public;
grant execute on function public.profile_stats(uuid) to anon, authenticated;
grant execute on function public.profile_games(uuid, int, int) to anon, authenticated;
