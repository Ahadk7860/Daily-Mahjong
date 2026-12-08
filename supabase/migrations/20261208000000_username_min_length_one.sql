-- Mahjong8 · usernames may be as short as one character.
--
-- Same shape as before (letters, numbers and dashes, no dash at either end, no two dashes
-- together, at most 16 long), but the shortest name is now 1 character instead of 3.
-- Loosening only: every name that passed before still passes, so no existing row changes.
--
-- Unchanged and still enforced:
--   uniqueness    profiles_display_name_key is unique on lower(display_name), so "A" and "a"
--                 are the same name.
--   blocked words app.display_name_allowed() matches blocked fragments (3+ letters) inside
--                 the name, so a 1 or 2 character name can never spell one.
--   held names    a name released in the last 14 days stays with its last owner.
--
-- The profiles_display_name_format check constraint calls this function, so replacing it is
-- the whole change.

create or replace function app.username_shape_ok(p_name text) returns boolean
language sql immutable set search_path = '' as $$
  select p_name ~ '^[A-Za-z0-9]+(-[A-Za-z0-9]+)*$' and char_length(p_name) between 1 and 16
$$;
