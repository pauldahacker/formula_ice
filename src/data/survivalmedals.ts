// Survival's medal ladder: the LAP you reached, not the time you set.
//
// Its own module rather than a flag through medals.ts, which is built around two
// assumptions survival breaks. Time trial is LOWER IS BETTER and its targets are
// DERIVED from the board's time distribution; survival is higher is better and
// has no board to derive from. Threading an asc/desc switch and an authored-only
// path through computeTargets, medalFor and nextTarget - and every caller of the
// three - would buy one mode's ladder at the cost of bending the other's.
//
// What IS shared is the vocabulary: MedalTier and MEDAL_ORDER come from there, so
// every tier-keyed rule in style.css (.medal.bronze, .medal.earned, .medal-line,
// .tw-cube.gold), the tile strip, the pause strip and the win animation all work
// on a survival medal untouched.
//
// WHY LAPS. Distance is the score and the tiebreak, but it has no ceiling - any
// threshold in metres is a guess that is either unearnable or handed out on the
// second run. Laps are bounded, integer, about six rungs deep, and already the
// number on screen while you drive.
import { MEDAL_ORDER } from './medals';
import type { MedalTier } from './medals';

/** Lap numbers AS DISPLAYED - `state.lap + 1`, the number the HUD and the result
 *  screen show. Authoring in the player's numbers rather than the 0-based index
 *  is what keeps tracks.ts readable; see lapReached() for the one conversion. */
export type SurvivalTargets = { bronze: number; silver: number; gold: number; ice?: number };

/** The displayed lap for a stored/live 0-based lap index. The single place the
 *  off-by-one lives - `state.lap` and `SurvivalBest.laps` are both 0-based. */
export function lapReached(lapIndex: number): number {
  return lapIndex + 1;
}

// Best tier a lap earns, or null for none. `>=`, so landing exactly on a target
// takes it - matching time trial's `<=`, which is generous at the same edge.
export function survivalMedalFor(lap: number, targets: SurvivalTargets): MedalTier | null {
  if (targets.ice !== undefined && lap >= targets.ice) return 'ice';
  if (lap >= targets.gold) return 'gold';
  if (lap >= targets.silver) return 'silver';
  if (lap >= targets.bronze) return 'bronze';
  return null;
}

// The next unbeaten rung above `lap` (null lap = nothing run yet). This is the
// "one more go" line - a player who knows they are two laps off silver has a
// reason to press retry that a player looking at a distance does not.
export function nextSurvivalTarget(
  lap: number | null,
  targets: SurvivalTargets
): { tier: MedalTier; lap: number } | null {
  const current = lap === null ? null : survivalMedalFor(lap, targets);
  const start = current === null ? 0 : MEDAL_ORDER.indexOf(current) + 1;
  for (let i = start; i < MEDAL_ORDER.length; i++) {
    const tier = MEDAL_ORDER[i];
    const target = targets[tier];
    if (target !== undefined) return { tier, lap: target };
  }
  return null;
}
