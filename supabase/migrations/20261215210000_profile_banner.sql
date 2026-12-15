-- Profile headers: the picture behind the top of a player's public profile. profiles.banner is the
-- header they picked in Edit profile: 'plain' (the green header everyone has) or 'gold' (members'
-- gold mahjong tiles; picked for them by default). The page shows a members-only header only while
-- public.member_names() says they are a member, so it falls back to plain when a membership ends.
-- New headers are added by widening the check below.

alter table public.profiles add column if not exists banner text not null default 'gold';
alter table public.profiles drop constraint if exists profiles_banner_check;
alter table public.profiles add constraint profiles_banner_check check (banner in ('plain', 'gold'));
grant update (banner) on public.profiles to authenticated;
