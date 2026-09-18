-- Two corrections to how time-trial players are placed on the Grand Prix rank
-- board (0047), both from looking at the real board the day it went up.
--
-- 1. A SEED IS A PLAYER'S BEST BOARD, NOT THEIR AVERAGE. 0047 averaged the
--    percentile over every track a player has a time on, and the top of Blizzard
--    came out wrong in a way anyone who knows the game could see (Paul):
--      romeoyadunno  #1 of 6046 on track2, #2, #2, #4, #4 elsewhere -> 998
--      Guest-49353   #8 on track2 and no other track at all          -> 999
--    Averaging punishes breadth, and thin boards hardest: a place costs 1.5 points
--    on a board of 654 and 0.17 on the board of 6046. The best all-rounder in the
--    game was placed under two players who had only ever driven one track.
--    So: the best percentile among their boards. A board under 300 players is left
--    out unless it is all they have - #1 of 81 on track6 is a fine lap and thin
--    evidence, and would otherwise hand out 1000s.
--
-- 2. A VETERAN STARTS GRAND PRIX AT FROST, NOT AT THEIR SEED (Paul). Started at
--    their seed, the best drivers began at the ladder's ceiling: nothing to climb,
--    a table that costs a mid-pack Blizzard icicles, and no tracks to open by rank
--    any more - nothing to gain, and a rank to lose. Now their PACE is seeded (the
--    game knows they are fast from the first race, src/sim/racepace.ts
--    seededLadder) and their icicles start at Frost's line, or at 200 for a seed
--    below it, never under a newcomer's. The winning-margin bonus and the pull
--    toward pace then carry them up a rank a race. `start_icicles` is what
--    submit-gp measures "how far could they have come" from, so it follows:
--    least(300, greatest(200, seed)) - the same rule as the client's.
--
-- The rank BOARD still shows the seed itself: that is where they drive. Only
-- seeded rows are touched, as in 0047; none were earned yet when this ran.
create or replace function gp_seed_from_time_trial() returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  with lap as (
    select s.user_id,
           1 - percent_rank() over (partition by s.track_slug order by s.time_ms) as pace,
           count(*) over (partition by s.track_slug) as board
    from scores s
    join tracks t on t.slug = s.track_slug and t.active and t.version = s.track_version
  ),
  pace as (
    select user_id,
           least(1000, greatest(0, round(coalesce(max(pace) filter (where board >= 300), max(pace)) * 1000)))::int as icicles
    from lap group by user_id
  )
  insert into gp_ladder (user_id, icicles, start_icicles, tier, races, seeded, updated_at)
  select p.user_id, p.icicles, least(300, greatest(200, p.icicles)),
         case when p.icicles >= 850 then 4 when p.icicles >= 700 then 3
              when p.icicles >= 500 then 2 when p.icicles >= 300 then 1 else 0 end,
         0, true, now()
  from pace p
  join players pl on pl.user_id = p.user_id
  on conflict (user_id) do update
    set icicles = excluded.icicles, start_icicles = excluded.start_icicles, tier = excluded.tier, updated_at = excluded.updated_at
    where gp_ladder.seeded;
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function gp_seed_from_time_trial() from public, anon, authenticated;
grant execute on function gp_seed_from_time_trial() to service_role;

select gp_seed_from_time_trial();
