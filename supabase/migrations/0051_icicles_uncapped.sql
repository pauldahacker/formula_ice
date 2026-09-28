-- Icicles run on past 1000.
--
-- The ladder stopped at 980 - the pace of the fastest pack there is - so the best
-- players had nothing left to win (Paul, 2026-09-21). The client's guard is now 2000
-- (src/sim/raceladder.ts CEILING, mirrored by submit-gp's _shared/gpcheck.ts), with
-- the pull toward pace as the real, soft top: someone winning every Blizzard race
-- rests near 1300.
--
-- TWO PLACES ON THE SERVER SAID "AT MOST 1000", and both refuse quietly:
--   gp_ladder.icicles      the rank board's row - a refused standing is a lost place
--   events.race_icicles    the insert policy - a refused race_finish is a lost RESULT,
--                          the same silent hole 0049 had to close
-- Both bounds become a sanity limit far above anything the rules can produce, so the
-- next change to the cap is not another migration. PUSH THIS BEFORE SHIPPING A BUILD
-- THAT CAN PASS 1000, and redeploy submit-gp with it.
--
-- start_icicles is untouched: a seed is a time-trial pace, and that still ends at 1000.
alter table gp_ladder drop constraint if exists gp_ladder_icicles_check;
alter table gp_ladder add constraint gp_ladder_icicles_check check (icicles between 0 and 100000);

-- 0049's policy, with the one bound changed.
drop policy if exists events_insert on events;
create policy events_insert on events for insert to anon, authenticated
  with check (
    char_length(event) <= 32
    and (track_slug is null or char_length(track_slug) <= 64)
    and char_length(user_id) <= 80
    and (host is null or char_length(host) <= 120)
    and (device is null or char_length(device) <= 16)
    and (mode is null or mode in ('trial', 'survival', 'grandprix'))
    and (race_position is null or race_position between 1 and 64)
    and (race_field is null or race_field between 1 and 64)
    and (race_icicles is null or race_icicles between 0 and 100000)
  );
