-- Mahjong8 · rating unlock count and which game's rating a profile shows
--
-- 1. profiles.rating_display: which rating the player's profile shows: 'auto' (default: the game they
--    have settled a rating in, else the one they play more, see lib/rating-display.js), 'hk', 'american'
--    or 'both'. Hong Kong and American ratings were already kept apart (app.ratings is per variant).
-- 2. profile_rating() gains three columns:
--    to_unlock:  for the player's own provisional rating, about how many more rated matches until it
--                settles (rd under 110). Null for anyone else and once the rating is settled.
--                Each rated match against settled opponents (house players, rd 60) adds about 1.18e-5 to
--                1/rd² (packages/server/src/rating.ts, W = 0.5, three head-to-heads), so from rd 350 it
--                takes 7 matches. Against new players it can take a match or two more; the count is worked
--                out again from the real rd after every match.
--    settled_at: when the rating first settled (first rated match leaving rd under 110), or null.
--    display:    the player's rating_display choice.
--    New columns, so the function is dropped and made again (same rights as before).
-- 3. set_rating_prefs() takes p_display too (also dropped and made again; old calls still work).

alter table public.profiles
  add column if not exists rating_display text not null default 'auto'
    check (rating_display in ('auto', 'hk', 'american', 'both'));

drop function if exists public.profile_rating(uuid);
create function public.profile_rating(p_user uuid)
returns table (variant text, rating int, provisional boolean, matches int, recent jsonb, shown boolean,
               to_unlock int, settled_at timestamptz, display text)
language sql stable security definer set search_path = '' as $$
  select r.variant, r.rating, r.rd >= 110, r.matches,
         coalesce((select jsonb_agg(jsonb_build_object('at', h.at, 'after', h.after) order by h.at)
                   from (select at, after from app.rating_history
                         where user_id = r.user_id and variant = r.variant order by at desc limit 10) h), '[]'),
         p.show_rating,
         case when auth.uid() = p_user and r.rd >= 110
              then greatest(1, ceil((1 / 110.0 ^ 2 - 1 / (r.rd::float8 ^ 2)) / 1.18e-5))::int end,
         (select min(h.at) from app.rating_history h where h.user_id = r.user_id and h.variant = r.variant and h.rd < 110),
         p.rating_display
  from app.ratings r
  join public.profiles p on p.id = r.user_id
  where r.user_id = p_user
    and (auth.uid() = p_user or (p.show_rating and app.may_view(p.id, p.stats_visibility)))
  order by r.variant
$$;
grant execute on function public.profile_rating(uuid) to anon, authenticated;

drop function if exists public.set_rating_prefs(boolean, text);
create function public.set_rating_prefs(p_show boolean default null, p_experience text default null, p_display text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := auth.uid();
begin
  if v_me is null then raise exception 'sign in first'; end if;
  if p_show is not null then update public.profiles set show_rating = p_show where id = v_me; end if;
  if p_display is not null then
    if p_display not in ('auto', 'hk', 'american', 'both') then raise exception 'unknown rating display'; end if;
    update public.profiles set rating_display = p_display where id = v_me;
  end if;
  if p_experience is not null then
    if p_experience not in ('new', 'casual', 'experienced', 'expert') then raise exception 'unknown experience'; end if;
    if exists (select 1 from app.ratings where user_id = v_me) then raise exception 'your rating has already started'; end if;
    update public.profiles set experience = p_experience where id = v_me;
  end if;
end
$$;
revoke all on function public.set_rating_prefs(boolean, text, text) from public, anon;
grant execute on function public.set_rating_prefs(boolean, text, text) to authenticated;
