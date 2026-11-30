// The pack melts too. Every ghost in a melt race carries its own melt under the
// SAME rule as the player (sim/meltrace.ts): leading costs, drafting saves, a
// snowflake or the line refreezes, and a ghost that runs dry is out - a DNF,
// parked where it melted, ranked below everyone who finished.
//
// The ghosts are real players' recorded laps and were never driven for flakes,
// so what they pick up is whatever their line happens to pass through. That is
// the point: the rows are laid across the road, and a pack that drove the
// centre line refreezes on the centre flake while one hugging a kerb does not.
//
// THE PACK IS NOT CHARGED FOR DRIFTING (Paul, 2026-09-18; it was, until then). A
// recording does not say it was drifting, so the charge was read off the frames
// as the angle between where a cube points and where it is going - which cannot
// tell a drift from a wall scrape or a sloppy line, the very thing the player
// stopped paying for (sim/meltrace.ts isDrifting).
//
// WHO MELTS OUT IS DECIDED, NOT ROLLED. Left to the rule, a ghost lives or dies on
// whether its recorded line happens to clip a flake: a Snowflake lap is ~20s and
// a full bar is 20s. Measured over nine real Snowflake packs on three tracks, the
// melt-outs per pack ran 1 1 0 3 0 2 4 3 3, half of them before the end of lap
// one, and only 5 of 17 were among the two slowest cubes. A hotter pack is a
// cliff, not a dial: x1.2 took the average from 1.9 to 3.1 with 22 of 28 on lap
// one, and heating only the later laps moved the deaths, not the count. The slide
// charge was a random multiplier in that same regime.
//
// What is wanted (Paul): a newcomer who finishes should find the last two melted
// below them and a score beside their own name. So it is set, like the eased
// trainer lap is: the slowest cubes of a low-rank pack run dry over the final lap
// (DOOM_AT), shrinking where a player at the back can watch it happen, and nobody
// else can drop out (SURVIVE_CAP) - they still melt and refreeze under the rule,
// which is what their size shows. How many is the ladder's (raceladder.ts
// packMeltOuts): two at Snowflake, one at Frost, none from Ice, where the rule
// on its own melted 0 of 36 anyway.
//
// Pure: positions in, melt and pickups out. main.ts owns the frames.
import { meltScale } from './meltrace';
import type { MeltRaceRule } from './meltrace';
import type { Flake } from './survival';

/** `doomAt`: the share of its own race at which this cube runs dry; undefined survives. */
export type PackRacer = { melt: number; out: boolean; outProgress: number; laps: number; doomAt?: number };

export const freshRacer = (doomAt?: number): PackRacer => ({ melt: 0, out: false, outProgress: 0, laps: 0, doomAt });

// The slowest goes first, early in the final lap's second half; the next hangs on
// almost to the line. Each spends DOOM_SPAN of its race visibly going.
export const DOOM_AT = [0.84, 0.93];
const DOOM_SPAN = 0.22;
const SURVIVE_CAP = 0.9; // a survivor's worst: nearly gone, never out

// Which cubes are set to melt out, by lap time: the `count` slowest, and never
// so many that fewer than two are left racing.
export function doomOrder(lapMs: number[], count: number): (number | undefined)[] {
  const out: (number | undefined)[] = lapMs.map(() => undefined);
  const k = Math.max(0, Math.min(count, DOOM_AT.length, lapMs.length - 2));
  lapMs
    .map((ms, i) => ({ ms, i }))
    .sort((a, b) => b.ms - a.ms)
    .slice(0, k)
    .forEach((x, n) => (out[x.i] = DOOM_AT[n]));
  return out;
}

/** One physics step for the whole pack. `player` is the player's progress, or null once it is no longer racing. */
export function stepPackMelt(
  racers: PackRacer[],
  /** `frac`: how far through its own race recording this cube is, 0..1 (what doomAt is read against). */
  at: { x: number; z: number; progress: number; finished: boolean; frac?: number }[],
  player: number | null,
  flakes: Flake[],
  rule: MeltRaceRule,
  lapMetres: number,
  meltFullS: number,
  reachSq: number,
  dt: number
): void {
  const inRace = (i: number) => !racers[i].out && !at[i].finished;
  for (let i = 0; i < racers.length; i++) {
    const r = racers[i];
    if (!inRace(i)) continue;
    const p = at[i];
    // The line refreezes, as it does the player.
    const laps = Math.floor(p.progress / Math.max(1, lapMetres));
    if (laps > r.laps) {
      r.laps = laps;
      r.melt = 0;
    }
    for (const f of flakes) {
      if (f.taken) continue;
      if ((f.x - p.x) ** 2 + (f.z - p.z) ** 2 > (f.reach ? f.reach * f.reach : reachSq)) continue;
      f.taken = true;
      f.byGhost = true;
      r.melt = 0;
    }
    const others: number[] = [];
    for (let j = 0; j < racers.length; j++) if (j !== i && inRace(j)) others.push(at[j].progress);
    if (player !== null) others.push(player);
    r.melt += (dt / meltFullS) * meltScale(p.progress, others, rule).scale * (rule.rate ?? 1);
    // Nobody drops out on the rule alone - the cubes set to go included, or one
    // melts on lap one after all (measured: 31% into a race it was due out of at
    // 93%). Then the script: never less melted than it says, whatever it refroze on.
    r.melt = Math.min(r.melt, SURVIVE_CAP);
    if (r.doomAt !== undefined) r.melt = Math.max(r.melt, ((p.frac ?? 0) - (r.doomAt - DOOM_SPAN)) / DOOM_SPAN);
    if (r.melt >= 1) {
      r.melt = 1;
      r.out = true;
      r.outProgress = p.progress;
    }
  }
}
