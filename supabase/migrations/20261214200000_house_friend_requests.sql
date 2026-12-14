-- Friend requests to house players. A house player's profile has an Add friend button like anyone's,
-- and the request is kept, but a house player never answers: it stays "Request sent. Waiting for an
-- answer." until the player cancels it. House players have no accounts, so these live apart from
-- public.friend_requests and are keyed by the house name (app.reserved_names).

create table app.house_friend_requests (
  user_id    uuid not null references auth.users (id) on delete cascade,
  name       text not null references app.reserved_names (name) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, name)
);
alter table app.house_friend_requests enable row level security;
revoke all on app.house_friend_requests from public, anon, authenticated;

-- Sends one. Returns 'sent' (or 'sent' again when it was already waiting). Full accounts only, like
-- send_friend_request; at most 50 waiting at once.
create function public.send_house_friend_request(p_name text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := app.require_full_account();
  v_name text := lower(trim(coalesce(p_name, '')));
begin
  if not exists (select 1 from app.reserved_names r where r.name = v_name) then
    raise exception 'no player has that username' using errcode = 'P0002';
  end if;
  if (select count(*) from app.house_friend_requests h where h.user_id = v_me) >= 50
     and not exists (select 1 from app.house_friend_requests h where h.user_id = v_me and h.name = v_name) then
    raise exception 'too many requests waiting' using errcode = 'P0001';
  end if;
  insert into app.house_friend_requests (user_id, name) values (v_me, v_name) on conflict do nothing;
  return 'sent';
end $$;
revoke all on function public.send_house_friend_request(text) from public, anon;
grant execute on function public.send_house_friend_request(text) to authenticated;

create function public.cancel_house_friend_request(p_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := app.require_full_account();
begin
  delete from app.house_friend_requests h where h.user_id = v_me and h.name = lower(trim(coalesce(p_name, '')));
end $$;
revoke all on function public.cancel_house_friend_request(text) from public, anon;
grant execute on function public.cancel_house_friend_request(text) to authenticated;

-- The caller's waiting requests to house players, newest first.
create function public.my_house_friend_requests() returns table (name text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select h.name, h.created_at from app.house_friend_requests h
  where h.user_id = auth.uid() order by h.created_at desc
$$;
revoke all on function public.my_house_friend_requests() from public, anon;
grant execute on function public.my_house_friend_requests() to authenticated;

-- Win rate is no longer a profile stat (user's call, 14 Dec). New profiles start with Hands won in its
-- place, and anyone who had picked it gets Hands won instead (or loses the card if Hands won is there).
alter table public.profiles alter column showcase set default array['best_hand', 'hands_won', 'best_streak'];
update public.profiles set showcase = case when 'hands_won' = any(showcase) then array_remove(showcase, 'win_rate')
                                           else array_replace(showcase, 'win_rate', 'hands_won') end
where 'win_rate' = any(showcase);
