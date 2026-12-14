-- Player ratings (Glicko-1, the system chess.com uses). The maths lives in the game server
-- (packages/server/src/rating.ts); this keeps the numbers.
--
-- 1. app.ratings: one row per player per game type ('hk' Hong Kong, 'american'). rating is what is shown,
--    rd how unsure it is (350 new, never below 60; "provisional" while rd >= 110).
-- 2. app.rating_history: every change, one row per player per rated match. match_key makes a save safe to repeat.
-- 3. profiles.show_rating (default on): whether others see your rating. profiles.experience: the one
--    sign-up question that sets where a new player starts (new 800, casual 1000, experienced 1200, expert 1500).
-- 4. RPCs: ratings_for() and save_ratings() for the game server only; profile_rating() for the profile page
--    (respects show_rating; the owner always sees their own); set_rating_prefs() for the signed-in player.
-- app.player_ratings (5 Dec) was never written; it is replaced.

drop table if exists app.player_ratings;

create table app.ratings (
  user_id  uuid not null references public.profiles (id) on delete cascade,
  variant  text not null check (variant in ('hk', 'american')),
  rating   int not null check (rating >= 100),
  rd       numeric(5, 1) not null check (rd between 60 and 350),
  matches  int not null default 0 check (matches >= 0),
  last_at  timestamptz,
  primary key (user_id, variant)
);

create table app.rating_history (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  variant    text not null check (variant in ('hk', 'american')),
  match_key  text not null check (length(match_key) between 1 and 200),
  before     int not null,
  after      int not null,
  rd         numeric(5, 1) not null,
  at         timestamptz not null default now(),
  unique (user_id, match_key)
);
create index rating_history_user_at on app.rating_history (user_id, variant, at desc);

revoke all on app.ratings, app.rating_history from public, anon, authenticated;
grant select, insert, update on app.ratings, app.rating_history to service_role;

alter table public.profiles
  add column if not exists show_rating boolean not null default true,
  add column if not exists experience text check (experience in ('new', 'casual', 'experienced', 'expert'));

create function app.start_rating(p_experience text) returns int
language sql immutable set search_path = '' as $$
  select case p_experience when 'new' then 800 when 'experienced' then 1200 when 'expert' then 1500 else 1000 end
$$;

-- Game server: each player's rating for one game type. A player with no rated match yet gets their start
-- rating and rd 350 (rated = false). show = whether the table and standings may show it.
create function public.ratings_for(p_user_ids uuid[], p_variant text default 'hk')
returns table (user_id uuid, rating int, rd numeric, matches int, last_at timestamptz, rated boolean, show boolean)
language sql stable security definer set search_path = '' as $$
  select p.id, coalesce(r.rating, app.start_rating(p.experience)), coalesce(r.rd, 350), coalesce(r.matches, 0),
         r.last_at, r.user_id is not null, p.show_rating
  from public.profiles p
  left join app.ratings r on r.user_id = p.id and r.variant = p_variant
  where p.id = any (p_user_ids)
$$;
revoke all on function public.ratings_for(uuid[], text) from public, anon, authenticated;
grant execute on function public.ratings_for(uuid[], text) to service_role;

-- Game server: saves one match's new ratings. p_rows: [{ user_id, before, rating, rd }]. A player already
-- saved for this match_key is skipped, so a retry changes nothing. Returns how many players were updated.
create function public.save_ratings(p_match_key text, p_variant text, p_rows jsonb)
returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_row  jsonb;
  v_user uuid;
  v_done int := 0;
begin
  if p_variant not in ('hk', 'american') then raise exception 'unknown game type %', p_variant; end if;
  for v_row in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    v_user := (v_row->>'user_id')::uuid;
    continue when not exists (select 1 from public.profiles where id = v_user);
    insert into app.rating_history (user_id, variant, match_key, before, after, rd)
    values (v_user, p_variant, p_match_key, (v_row->>'before')::int, greatest(100, (v_row->>'rating')::int),
            least(350, greatest(60, (v_row->>'rd')::numeric)))
    on conflict (user_id, match_key) do nothing;
    continue when not found;
    insert into app.ratings as r (user_id, variant, rating, rd, matches, last_at)
    values (v_user, p_variant, greatest(100, (v_row->>'rating')::int), least(350, greatest(60, (v_row->>'rd')::numeric)), 1, now())
    on conflict (user_id, variant) do update
      set rating = excluded.rating, rd = excluded.rd, matches = r.matches + 1, last_at = now();
    v_done := v_done + 1;
  end loop;
  return v_done;
end
$$;
revoke all on function public.save_ratings(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.save_ratings(text, text, jsonb) to service_role;

-- Profile page: a player's ratings, if they show them (always to themselves). One row per game type played,
-- with the change over their last 10 rated matches.
create function public.profile_rating(p_user uuid)
returns table (variant text, rating int, provisional boolean, matches int, recent jsonb, shown boolean)
language sql stable security definer set search_path = '' as $$
  select r.variant, r.rating, r.rd >= 110, r.matches,
         coalesce((select jsonb_agg(jsonb_build_object('at', h.at, 'after', h.after) order by h.at)
                   from (select at, after from app.rating_history
                         where user_id = r.user_id and variant = r.variant order by at desc limit 10) h), '[]'),
         p.show_rating
  from app.ratings r
  join public.profiles p on p.id = r.user_id
  where r.user_id = p_user
    and (auth.uid() = p_user or (p.show_rating and app.may_view(p.id, p.stats_visibility)))
  order by r.variant
$$;
grant execute on function public.profile_rating(uuid) to anon, authenticated;

-- The signed-in player's rating settings. Experience can only be set before their first rated match.
create function public.set_rating_prefs(p_show boolean default null, p_experience text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := auth.uid();
begin
  if v_me is null then raise exception 'sign in first'; end if;
  if p_show is not null then update public.profiles set show_rating = p_show where id = v_me; end if;
  if p_experience is not null then
    if p_experience not in ('new', 'casual', 'experienced', 'expert') then raise exception 'unknown experience'; end if;
    if exists (select 1 from app.ratings where user_id = v_me) then raise exception 'your rating has already started'; end if;
    update public.profiles set experience = p_experience where id = v_me;
  end if;
end
$$;
revoke all on function public.set_rating_prefs(boolean, text) from public, anon;
grant execute on function public.set_rating_prefs(boolean, text) to authenticated;
