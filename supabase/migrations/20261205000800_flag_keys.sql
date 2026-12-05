-- Mahjong8 · Review flags written by the game server when an event finishes.
--
-- Each finding carries a key (kind, event, players) so reporting the same finding again,
-- for example after a retry, stores it once.
alter table public.flags add column dedupe_key text unique
  check (dedupe_key is null or char_length(dedupe_key) <= 300);
