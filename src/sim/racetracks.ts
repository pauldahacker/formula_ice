// WHICH TRACKS ARE OPEN IN GRAND PRIX: by RANK (Paul, 2026-12-04).
//
// "Reaching every new rank up to a certain point unlocks maps": the first is open to
// anyone, Frost opens the next two, Ice two more, Glacier the last. The ranks are
// near: a win is 100 icicles in Snowflake and in Frost (sim/raceladder.ts TIERS), so
// one win from 200 is Frost and two more are Ice - five tracks of six in three wins.
// A rank is never lost (heldRank), so neither is a track.
//
// THE THIRD RULE. Ranks opened them until 2026-09-18, one track a rank up to
// Blizzard, and were dropped because the top ranks are where most players never get:
// the median player was kept off two tracks of six for good. Races FINISHED opened
// them until 2026-11-30, then a WIN on the track before. What is different this
// time is where the gates are - only the last track asks for a rank that takes
// staying (on 2026-12-04, 11 of the 15 ladders with five races or more held Glacier).
//
// Pure. `rank` is the rank HELD (raceladder.ts rankOf), never read off icicles alone.
import type { Ladder } from './raceladder';

/** The rank that opens each track, in TRACKS order. A track past the table opens with the last. */
export const TRACK_RANK = [0, 1, 1, 2, 2, 3];
export const trackRank = (index: number): number => TRACK_RANK[Math.max(0, Math.min(TRACK_RANK.length - 1, index))];
/** `kept`: how many tracks an older rule had already opened for this ladder (below). */
export const mapOpen = (index: number, rank: number, kept = 0): boolean => index < kept || rank >= trackRank(index);

// NOBODY LOSES A TRACK TO A CHANGE OF RULE. A ladder stored under an older one keeps
// the tracks it had, counted ONCE, on the first load under this rule (data/racemode.ts,
// `kept`): what races finished had opened (`opened`, itself counted once on 2026-11-30)
// and what wins opened after it, a gold on the track before.
export const LEGACY_TRACK_RACES = [0, 0, 3, 8, 15, 25];

/** Races finished. A ladder stored before this was counted reads its races run: generous to a handful of old ladders, once. */
export const finishedOf = (l: Ladder): number => l.finished ?? l.races;
/** How many tracks the races-finished rule had opened. */
export const legacyOpened = (l: Ladder): number => LEGACY_TRACK_RACES.filter((n) => finishedOf(l) >= n).length;
/** How many tracks the older rules had opened, first to last. `opened`: the stored count from the races-finished rule, if any. `order`: the track urls, in TRACKS order. */
export function legacyKept(l: Ladder, opened: number | undefined, order: string[]): number {
  const had = opened ?? legacyOpened(l);
  let n = 1;
  while (n < order.length && (n < had || l.medals[order[n - 1]] === 'gold')) n++;
  return n;
}
