-- Resync track_targets to the EASED trainers.
--
-- The trainers were slowed by 2s on 2026-08-13 (src/tracks.ts trainerEaseMs, and
-- src/trainer.ts, which stretches the recording's playback so the ghost crosses on
-- the new time rather than merely being quoted at it). The client moved; this
-- table did not, and it is what every gate and medal metric joins against.
--
-- So since that deploy the dashboard has been scoring players against a bar the
-- game no longer asks for - `beat_trainer` counted at 15.600s while the player was
-- being asked for 17.600s. Understated in one direction on every track: anyone
-- between the two times cleared the game's bar and not the table's.
--
-- The header on 0024 says it plainly and is worth repeating, because this is the
-- second time it has needed saying: src/tracks.ts and public/tutors/*.json are the
-- source of truth, this table is a MIRROR, and a change to either without a
-- matching row here silently corrupts the gate. Bronze still equals trainer on
-- every track, which is the ladder working as designed - beating Professor Ice IS
-- the first medal.
--
-- Snow Splits is deliberately unchanged. Its trainer (33.703s) is already SLOWER
-- than the median best on that board (29.605s) - 76.9% of players clear it - so
-- easing it further would make the gate meaningless rather than fair. It wants the
-- opposite treatment, off a board of 39 players.
insert into track_targets (track_slug, display_name, trainer_ms, bronze_ms, silver_ms, gold_ms, ice_ms)
values
  ('track2',    'Try Not To Drift',   17600, 17600, 14000, 13250, 12000),
  ('forkspike', 'Try Not To Drift 2', 17809, 17809, 14750, 13500, 12250),
  ('bumpyride', 'Bumpy Slide',        20400, 20400, 17750, 16250, 14750),
  ('firstreal', 'Icy Corners',        18900, 18900, 15000, 13500, 12250),
  ('track3',    'Cold Cuts',          38200, 38200, 32500, 29750, 26000),
  ('track6',    'Snow Splits',        33703, 33703, 30500, 27750, 25000)
on conflict (track_slug) do update set
  display_name = excluded.display_name,
  trainer_ms = excluded.trainer_ms,
  bronze_ms = excluded.bronze_ms,
  silver_ms = excluded.silver_ms,
  gold_ms = excluded.gold_ms,
  ice_ms = excluded.ice_ms;
