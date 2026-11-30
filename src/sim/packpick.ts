// PICKED BY RACE TIME (Paul, 2026-11-30: "the race should feel like a race"). The search
// slices the board by LAP time, but at slow paces a lap time says little about the race a
// cube drives: drawn live on track2 at 300 icicles and below, a 20.5s lap raced 61.8s and
// won while a 21.8s one raced 65.5s, and neighbours finished 4-8s apart. Above 500 they
// were ~1s apart. So each slice keeps several usable laps, every one's three-lap race is
// worked out, and the pack is chosen on THAT, one cube nearest each evenly spaced race time.
// Pure: entries in, entries out. net/ghostfield.ts does the fetching.
import { PHYSICS_TIMESTEP } from '../core/constants';
import { flyingLap } from './racelap';
import type { FieldEntry } from './meltrace';

/** A cube's race: its standing lap, then flying laps (what racelap.ts builds, seams aside). */
export function raceMsOf(e: Pick<FieldEntry, 'recording' | 'flying'>, laps: number): number {
  const fly = e.flying ?? flyingLap(e.recording);
  return (e.recording.frames.length + (laps - 1) * fly.frames.length) * PHYSICS_TIMESTEP * 1000;
}

/** The race times to aim at, fastest first: one per cube, evenly across the window around `centreMs`. */
export function raceTargets(centreMs: number, n: number, fast: number, slow: number): number[] {
  return Array.from({ length: n }, (_, s) => centreMs * (1 - fast + ((s + 0.5) * (fast + slow)) / n));
}

/** The race at the target lap time: the target lap scaled by the candidates' median race-over-lap ratio. */
export function centreRaceMs(targetLapMs: number, cands: { timeMs: number; raceMs: number }[]): number {
  const ratios = cands.map((c) => c.raceMs / c.timeMs).sort((a, b) => a - b);
  return targetLapMs * (ratios.length ? ratios[Math.floor(ratios.length / 2)] : 3);
}

/** For each target, fastest first, the nearest candidate not yet taken. Fewer back when there are fewer candidates. */
export function pickByRace<T extends { raceMs: number }>(cands: T[], targets: number[]): T[] {
  const left = [...cands];
  const out: T[] = [];
  for (const t of targets) {
    if (!left.length) break;
    let k = 0;
    for (let i = 1; i < left.length; i++) if (Math.abs(left[i].raceMs - t) < Math.abs(left[k].raceMs - t)) k = i;
    out.push(left.splice(k, 1)[0]);
  }
  return out;
}
