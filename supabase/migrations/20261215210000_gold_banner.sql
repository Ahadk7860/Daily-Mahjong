-- Members' gold tile header: a member can show gold mahjong tiles behind the header of their public
-- profile. profiles.gold_banner is their on/off choice (on unless they turn it off); the page shows
-- the tiles only while public.member_names() says they are a member, so the choice does nothing for
-- anyone else and goes quiet when a membership ends.

alter table public.profiles add column if not exists gold_banner boolean not null default true;
grant update (gold_banner) on public.profiles to authenticated;
