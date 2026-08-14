-- Re-sync track_targets with the game, and add Snow Splits.
--
-- 0008 says this table "has to be updated when a track's ladder or trainer lap
-- changes". Half of that has been happening: checked against the live table on
-- 2026-08-11, trainer_ms and display_name are current on all five rows - they were
-- corrected in the database directly, so 0008's file no longer describes what is
-- deployed. The medal ladders were not, and every one of them still held the
-- pre-2026-08-10 numbers from before bronze moved onto the trainer time:
--
--   slug        bronze here -> should be    stale by
--   track2      14000          15600         1600ms
--   forkspike   14500          15809         1309ms
--   bumpyride   17000          18400         1400ms
--   firstreal   14500          16900         2400ms
--   track3      31000          36200         5200ms
--
-- (silver and gold are stale on all five too; ice on track2 and track3.)
--
-- That is not cosmetic. The gate section of the metrics page counts
-- `earned_a_medal` as time_ms < bronze_ms, so it has been scoring players against
-- a bronze up to 5.2s harder than the one the game actually awards - reporting a
-- medal rate for a ladder no player has been racing since 2026-08-10.
--
-- Snow Splits was missing outright, which is worse than it looks: v_player_progress
-- INNER joins this table, so laps on an unlisted track vanish from "laps per
-- player" and "tracks per player" as well as from the gate.
--
-- Values are copied from src/tracks.ts (medals) and public/tutors/<slug>_lap1.json
-- (trainer_ms), in menu order. Those two remain the source of truth; this is a
-- mirror so the SQL side can join against them.
--
-- Note for whoever reads the gate table next: bronze_ms now EQUALS trainer_ms on
-- every track by design, so `beat_trainer` and `earned_a_medal` are the same
-- population and will print the same number. That is the ladder working as
-- intended, not a bug - beating Professor Ice IS the first medal now.
insert into track_targets (track_slug, display_name, trainer_ms, bronze_ms, silver_ms, gold_ms, ice_ms)
values
  ('track2',    'Try Not To Drift',   15600, 15600, 14000, 13250, 12000),
  ('forkspike', 'Try Not To Drift 2', 15809, 15809, 14750, 13500, 12250),
  ('bumpyride', 'Bumpy Slide',        18400, 18400, 17750, 16250, 14750),
  ('firstreal', 'Icy Corners',        16900, 16900, 15000, 13500, 12250),
  ('track3',    'Cold Cuts',          36200, 36200, 32500, 29750, 26000),
  ('track6',    'Snow Splits',        33703, 33703, 30500, 27750, 25000)
on conflict (track_slug) do update set
  display_name = excluded.display_name,
  trainer_ms = excluded.trainer_ms,
  bronze_ms = excluded.bronze_ms,
  silver_ms = excluded.silver_ms,
  gold_ms = excluded.gold_ms,
  ice_ms = excluded.ice_ms;
