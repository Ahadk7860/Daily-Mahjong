-- Member badges: the gold check beside a member's username (chat, tables, leaderboards, friends,
-- profiles) and the gold rim on their own account button.
--
-- Other players see one public fact only: "this username is a member right now". Nothing about
-- the plan, the price, dates, trial or billing leaves the memberships table.
--
-- Who shows it: a paying member, a member in their free week, or a past-due card in its three-day
-- grace. Unlike app.is_member, staff do not count: the badge means a membership. Cancelled, expired
-- and unpaid memberships lose it at once.
--
-- public.member_names(names): which of up to 200 usernames show the badge now. Anyone can ask,
-- signed in or not. Guests and house players (app.reserved_names) never show it.

create function public.member_names(p_names text[])
returns setof text
language sql stable security definer set search_path = '' as $$
  select p.display_name
  from public.profiles p
  join public.memberships m on m.user_id = p.id
  where lower(p.display_name) in (select lower(btrim(n)) from unnest(p_names[1:200]) n where n is not null)
    and not p.is_guest
    and not exists (select 1 from app.reserved_names r where r.name = lower(p.display_name))
    and (m.status in ('trialing', 'active')
         or (m.status = 'past_due' and m.current_period_end > now() - interval '3 days'))
$$;
revoke all on function public.member_names(text[]) from public;
grant execute on function public.member_names(text[]) to anon, authenticated;
