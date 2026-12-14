-- Quick match: "Play online" puts you in a queue with players near your rating; house players fill
-- the table after 20 seconds. Its games are recorded under their own kind.
alter type public.game_kind add value if not exists 'quick';
