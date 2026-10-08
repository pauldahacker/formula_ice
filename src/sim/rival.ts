// THE RIVAL: the pack's leader in a newcomer's first races answers the player's
// first lap (Paul, 2026-10-07). Measured on Short Circuit: 27 of 35 newcomers won
// race one, the median by thirteen seconds, because the shipped pack was drawn
// from time-trial FIRST laps (median 20s) and a newcomer in a race runs 16-17s laps
// by lap two. One fixed leader cannot be a race for a 39-second player and a
// 60-second one both.
//
// So the leader ships with several candidate flying laps (public/packs, made by
// scripts/makepack.mjs --rivals), real laps by real players, and at the step where
// its own lap 2 would begin, main.ts picks the one closest to what the player's own
// first lap predicts, A HAIR SLOWER: race one is still the hook, won narrowly rather
// than by a street. The leader's lap 1 is never touched; its lap 2, 3 and cool-down
// are the chosen lap, joined at the line with the physics' own acceleration
// (racelap.ts). Only real laps, chosen once, from the player's own driving.
//
// Pure: the page stores nothing; the tests drive it.
export const FLYING_OVER_FIRST = 0.9; // a newcomer's flying lap over their first: 50.4s races = ~18s + 2 x 16.2s (measured)
export const HAIR = 1.02; // the rival's lap over the player's predicted one

/** The player's lap 1, predicted mid-lap: time so far over the share of the lap covered. Known outright once run. */
export function projectLap1(elapsedMs: number, lapFraction: number, lap1Ms: number | null): number {
  if (lap1Ms !== null) return lap1Ms;
  return elapsedMs / Math.max(0.2, Math.min(1, lapFraction)); // under a fifth of a lap the estimate is noise: read it as a fifth
}

export const rivalTargetMs = (lap1Ms: number): number => lap1Ms * FLYING_OVER_FIRST * HAIR;

/** Which candidate (by flying-lap ms) is nearest the target; a tie goes to the slower one. -1 for no candidates. */
export function pickRival(candidatesMs: number[], targetMs: number): number {
  let best = -1;
  for (let i = 0; i < candidatesMs.length; i++) {
    if (best < 0) best = i;
    else {
      const d = Math.abs(candidatesMs[i] - targetMs);
      const b = Math.abs(candidatesMs[best] - targetMs);
      if (d < b || (d === b && candidatesMs[i] > candidatesMs[best])) best = i;
    }
  }
  return best;
}
