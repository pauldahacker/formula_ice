// Is a claimed Grand Prix standing plausible? Pure, and deliberately free of any
// Deno or network import, so the game's own test suite can load it (tests/run.mjs)
// and hold it against the client's rules. These numbers MIRROR the client:
//   TIER_FROM, DEMOTION_BUFFER  src/sim/raceladder.ts  (TIERS, DEMOTION_BUFFER)
//   START, CEILING              src/sim/raceladder.ts  (START_RATING, CEILING)
//   MAX_PER_RACE                the table's best win + src/sim/racepace.ts MARGIN_CAPS
// If they drift, honest players are rejected, quietly, and fall off the board -
// which is why there is a test, and why it fails loudly.
//
// WHAT THIS CAN PROMISE (migration 0047 has the long version): nothing verifies a
// rating, so this bounds how FAST a row may move - to the speed of playing.
export const TIER_FROM = [0, 300, 500, 700, 850];
export const DEMOTION_BUFFER = 30;
export const CEILING = 2000; // icicles run on past the fastest pack since 2026-09-21 (raceladder.ts CEILING)
export const START = 200;
export const MAX_PER_RACE = 200; // a 100 win and the 100 margin cap (80 and 120 until 2026-12-04, the same 200); the most a ranked race can cost is 100
export const MIN_RACE_S = 30; // a race is three laps; the shortest are ~45s

export type Standing = { icicles: number; tier: number; races: number };

// The ranks these icicles allow: the one they fall in, or the one above while
// still inside its demotion buffer (a rank is held until 30 under its line).
export function tierAllowed(icicles: number, tier: number): boolean {
  let natural = 0;
  while (natural + 1 < TIER_FROM.length && icicles >= TIER_FROM[natural + 1]) natural++;
  if (tier === natural) return true;
  return tier === natural + 1 && icicles >= TIER_FROM[tier] - DEMOTION_BUFFER;
}

/** Null when acceptable, 'unchanged' when it is the row already held, else why not. `start`: where this ladder began - 200, or a veteran's seed. */
export function checkStanding(next: Standing, existing: (Standing & { updatedAtMs: number }) | null, nowMs: number, start = START): string | null {
  const { icicles, tier, races } = next;
  if (!Number.isFinite(icicles) || icicles < 0 || icicles > CEILING) return 'implausible icicles';
  if (!Number.isFinite(races) || races < 1 || races > 1_000_000) return 'implausible races';
  if (!Number.isInteger(tier) || tier < 0 || tier >= TIER_FROM.length || !tierAllowed(icicles, tier)) return 'rank does not match icicles';
  // Nobody is further from the start than their races could have carried them.
  if (Math.abs(icicles - Math.min(CEILING, start)) > MAX_PER_RACE * races) return 'too far for that many races';
  if (!existing) return null;
  const played = races - existing.races;
  // The same standing again (a retry, a second tab): nothing to do, and not an error.
  if (played === 0 && icicles === existing.icicles) return 'unchanged';
  // A ladder reset (?ladder=reset, cleared storage) starts the count again. Taken only
  // as a fresh start - the first check above already holds it near the beginning.
  if (played < 0 && races <= 3) return null;
  if (played < 1) return 'races must advance';
  if (Math.abs(icicles - existing.icicles) > MAX_PER_RACE * played) return 'moved too far';
  if (played > 1 + (nowMs - existing.updatedAtMs) / 1000 / MIN_RACE_S) return 'too many races for the time';
  return null;
}
