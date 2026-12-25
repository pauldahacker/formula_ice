// THE JUMP's glue (sim/jump.ts has the rules and Paul's words): when the cube leaves the lip, what a landing says and
// pays, and when a miss has fallen out of sight. Called by core/endlessrun.ts after each physics step.
// A MISS COSTS A HIT, NOT THE RUN (Paul, 2026-12-21: "maybe it would be better if missing a landing from a jump counts
// the same as hitting a fin (-1)?"; it ended the run whatever ice was left, and a first-time driver fell four times in
// four). The run takes the hit (core/endlessrun.ts) and `back` stands the cube on the pad it missed, in the middle, along
// the road, at BACK_SPEED of what it can do there: slower than any landing. AT THE PAD'S NEAR EDGE, AND SOON (Paul, having
// driven the first: "missing a jump should position you at the edge of the destination ramp, with a blinking cube so that
// we understand we are back on track, and maybe reset the cube a bit earlier, rather than wait for the cube to descend
// completely in the abyss"): it was 16m into the pad after a 30m fall; now BACK_M in after FALL_M, about a third of a
// second, with the whole pad ahead. The blink is core/endlessrun.ts.
// A PERFECT landing pays like three close calls and builds the multiplier like one; a GOOD one pays a close call's worth
// and builds nothing; a rough one says so and pays nothing. First guesses. No clip of a landing ships: the wall's knock.
import type { BuiltTrack } from '../sim/tracktypes';
import type { PlayerState } from '../sim/player';
import { MAX_SPEED } from './constants';
import { launch } from '../sim/jump';
import { standAt } from './endlessback';
import type { JumpSpan, Touchdown } from '../sim/jump';

const FALL_M = 10; // under the landing by this much, a cube that missed is put back (45 while that ended the run, then 30: it is a wait)
export const BACK_M = 3, BACK_SPEED = 0.7; // where on the pad it is put back, and how fast, of the run's top speed there
const PAYS: Record<Touchdown['grade'], [string, number, number]> = { perfect: ['Perfect landing!', 300, 0.5], good: ['Landed!', 100, 0], rough: ['Rough landing', 0, 0] };

export type JumpRun = {
  /** After a physics step. True when the cube has missed and fallen out of sight. */
  step(p: PlayerState): boolean;
  /** Stands a cube that fell back on the pad it missed. The caller seats it on the road (core/roadloop.ts `seat`). */
  back(p: PlayerState): void;
  /** The landing made last, for a test to read. */
  last: Touchdown | null;
};

export function createJumpRun(track: BuiltTrack, spans: JumpSpan[], on: { award(points: number, by: number): number; call(text: string, points?: number): void; knock(): void; chime(): void; /** It has left a lip, for this many seconds. */ leave?(seconds: number): void; land?(t: Touchdown): void; /** How a jump ended, once each: the landing's grade or 'miss', and which lip (1-based). */ report?(landing: string, lip: number): void }): JumpRun {
  let lip = 0, told = true;
  return {
    last: null,
    step(p) {
      const i = p.lastTrackQuery?.index ?? -1;
      const span = p.air ? undefined : spans.find((j) => i > j.lip && i < j.land);
      if (span) {
        launch(p, track, span.lip, span.land, span.end); // past a lip there is no road; its landing reaches to the end of the turn after its pad
        const a = p.air!, drop = track.samples[span.lip].y - track.samples[span.land].y;
        on.leave?.((a.vy + Math.sqrt(a.vy * a.vy + 2 * a.g * Math.max(0, drop))) / a.g);
        lip = spans.indexOf(span) + 1;
        told = false;
      }
      const t = p.touchdown;
      if (t) {
        p.touchdown = undefined;
        this.last = t;
        const [text, points, by] = PAYS[t.grade];
        on.call(text, points ? on.award(points, by) : undefined);
        on.knock();
        on.land?.(t);
        if (!told) on.report?.(t.grade, lip);
        told = true;
        if (t.grade === 'perfect') on.chime();
      }
      const missed = !!p.air?.lost && p.y < track.samples[p.air.to].y - FALL_M;
      if (missed && !told) on.report?.('miss', lip);
      if (missed) told = true;
      return missed;
    },
    back(p) {
      if (!p.air) return;
      standAt(p, track, Math.min(p.air.end, p.air.to + BACK_M * 2), MAX_SPEED * (p.pace ?? 1) * BACK_SPEED); // samples are half a metre apart
    },
  };
}
