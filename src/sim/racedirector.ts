// THE RACE DIRECTOR (Paul, 2026-11-30: "the leading cube should get overtaken, not have
// positions set from beginning to end"). Each cube was one player's lap 1, then their own
// flying lap twice: faster on lap 1 meant faster everywhere. Drawn live on track2, the lap-1
// leader won 15 races of 15 and at most one pair in ten swapped after lap 1.
//
// So laps 2 and 3 are DEALT from the flying laps the search already downloaded: real laps,
// a slower one being a real lap with real mistakes in it. Each cube keeps its own lap 1 and
// is handed a finish (the evenly spaced race times of sim/packpick.ts) in an order that is
// NOT lap 1's: the lap-1 leader is caught (4 races in 5: always would be learned), and MIN_SWAPS..MAX_SWAPS pairs change places.
// A cube losing places gets its slower lap LAST (it fades late), one gaining its faster lap
// last (it charges). The cube's name is its lap-1 driver; the rival already works this way.
// Pure: lap times in, pool indices out. net/ghostfield.ts deals, main.ts builds.
import { PHYSICS_TIMESTEP } from '../core/constants';
import { flyingLap } from './racelap';
import { isRolling } from './racelaunch';
import { raceMsOf } from './packpick';
import type { FieldEntry } from './meltrace';

export const MIN_SWAPS = 3; // of the ten pairs in a pack of five
export const MAX_SWAPS = 6; // more and it reads as the order reversed, not raced
export const MAX_ERR_MS = 700; // a dealt finish this far off its target is not a deal
export const LEADER_HOLDS = 0.2; // the share of races the lap-1 leader is allowed to win

export type Deal = { laps: number[]; finishMs: number };

const pairsOrdered = (a: number[], b: number[]) => {
  let n = 0;
  for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) if ((a[i] - a[j]) * (b[i] - b[j]) < 0) n++;
  return n;
};

const permutations = (n: number): number[][] =>
  n <= 1 ? [[0]] : permutations(n - 1).flatMap((p) => Array.from({ length: n }, (_, k) => [...p.slice(0, k), n - 1, ...p.slice(k)]));

/** The two different pool laps whose sum is nearest `needMs`: one lap twice is the old, flat race. */
function bestPair(poolMs: number[], needMs: number): { a: number; b: number; err: number } {
  let best = { a: 0, b: 1, err: Infinity };
  for (let a = 0; a < poolMs.length; a++)
    for (let b = a + 1; b < poolMs.length; b++) {
      const err = Math.abs(poolMs[a] + poolMs[b] - needMs);
      if (err < best.err) best = { a, b, err };
    }
  return best;
}

/** Laps 2 and 3 for each cube, or null when the pool cannot make a race of it (the pack races as recorded). */
export function direct(lap1Ms: number[], targetsMs: number[], poolMs: number[], rng: () => number = Math.random): Deal[] | null {
  const n = lap1Ms.length;
  if (n < 2 || n > 6 || targetsMs.length !== n || poolMs.length < 2) return null;
  const targets = [...targetsMs].sort((x, y) => x - y);
  const leader = lap1Ms.indexOf(Math.min(...lap1Ms));
  // Every cube against every finish: the best pair of laps, and how far off it lands.
  const fit = lap1Ms.map((l1) => targets.map((t) => bestPair(poolMs, t - l1)));
  let best: { p: number[]; cost: number } | null = null;
  const holds = rng() < LEADER_HOLDS;
  for (const p of permutations(n)) {
    if (p[leader] === 0 && !holds) continue; // the lap-1 leader is caught
    const swaps = pairsOrdered(lap1Ms, p);
    if (swaps < Math.min(MIN_SWAPS, n - 1) || swaps > MAX_SWAPS) continue;
    if (p.some((t, i) => fit[i][t].err > MAX_ERR_MS)) continue;
    const cost = p.reduce((s, t, i) => s + fit[i][t].err ** 2, 0) * (0.85 + 0.3 * rng()); // a little chance between near-equal races
    if (!best || cost < best.cost) best = { p, cost };
  }
  if (!best) return null;
  const lap1Rank = lap1Ms.map((x) => lap1Ms.filter((y) => y < x).length);
  return best.p.map((t, i) => {
    const { a, b } = fit[i][t];
    const [slow, fast] = poolMs[a] >= poolMs[b] ? [a, b] : [b, a];
    // Losing places: the slow lap last, it fades. Gaining: the fast lap last, it charges. Level: either.
    const laps = t > lap1Rank[i] ? [fast, slow] : t < lap1Rank[i] ? [slow, fast] : rng() < 0.5 ? [slow, fast] : [fast, slow];
    return { laps, finishMs: lap1Ms[i] + poolMs[a] + poolMs[b] };
  });
}

/** Deals laps 2 and 3 to a searched pack in place (`dealt`), from the flying laps of everyone the search downloaded. */
export function dealPack(out: FieldEntry[], pool: Pick<FieldEntry, 'recording' | 'flying'>[], targetsMs: number[] | null, laps: number, rng: () => number = Math.random): void {
  if (laps !== 3 || out.some((e) => e.race)) return; // three laps is what the deal is built for; a whole recorded race is placed as is
  // Only true flying laps: a slow standing lap's "flying" form can still start from rest, and joined at the line it would stop dead.
  const flights = pool.map((e) => e.flying ?? flyingLap(e.recording)).filter((f) => isRolling(f));
  const ms = (r: { frames: unknown[] }) => r.frames.length * PHYSICS_TIMESTEP * 1000;
  const deals = direct(out.map((e) => ms(e.recording)), targetsMs ?? out.map((e) => raceMsOf(e, laps)), flights.map(ms), rng);
  deals?.forEach((d, i) => (out[i].dealt = d.laps.map((k) => flights[k])));
}
