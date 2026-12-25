// GOING THE WRONG WAY ON THE ENDLESS ROAD (Paul, 2026-12-24: "we can go the wrong way and nothing really happens... then i
// reached a section with no track at all... i think melting if going the wrong way is a solid idea here though, perhaps -25
// per second?"). Pure and tested:
//   THE DRAIN: DRAIN_HP health a second, DRAIN_AFTER_S after the "Wrong way!" sign goes up (sim/wrongway.ts, the same test):
//   a newcomer who spun out has time to turn round. Reversing out of a wall is never the wrong way.
// NOTHING PUTS THE CUBE BACK (the same day it did, 150m behind the furthest point; Paul: "i dont like that we get back on
// track when going the wrong way. i think we should just naturally melt off"): it shrinks as its health goes, to nothing.
// The way back past the START, on the first sequence, leads to the edge of the road (core/endlesssecret.ts).
import { createWrongWay } from './wrongway';
import { SAMPLE_SPACING } from './tracktypes';

export const DRAIN_HP = 25, DRAIN_AFTER_S = 2;
const NEAR = 12; // samples in one step: more is a cube that was moved

export type WayBack = {
  /** One physics step on the ground. `drain`: health lost, in points. */
  step(p: { vx: number; vz: number; heading: number }, tangent: { x: number; z: number }, dt: number): { drain: number; /** The drain has just begun. */ began: boolean };
  reset(): void;
};

export function createWayBack(): WayBack {
  const sign = createWrongWay();
  let held = 0;
  const out = { drain: 0, began: false };
  return {
    step(p, tangent, dt) {
      const was = held;
      held = sign.step(p.vx, p.vz, tangent.x, tangent.z, dt, p.heading) ? held + dt : 0;
      out.drain = held > DRAIN_AFTER_S ? DRAIN_HP * dt : 0;
      out.began = was <= DRAIN_AFTER_S && held > DRAIN_AFTER_S;
      return out;
    },
    reset() { held = 0; sign.reset(); },
  };
}

/** ROAD COVERED THE WRONG WAY, each metre once a run: what a drift going back is paid by (Paul: "drifting and close calls should still count"), so that
 *  sliding to and fro on the same stretch still pays nothing. */
export function createBackRoad(): { /** The metres new since the last step, the cube at sample `i`. */ step(i: number): number; /** The cube was put elsewhere on the same road: what it covered stays covered. */ moved(): void; /** The road was moved under it, or a new run. */ reset(): void } {
  const seen = new Set<number>();
  let last = -1;
  return {
    step(i) {
      let gained = 0;
      if (last > i && last - i < NEAR) for (let k = last - 1; k >= i; k--) if (!seen.has(k)) { seen.add(k); gained += SAMPLE_SPACING; }
      last = i;
      return gained;
    },
    moved() { last = -1; },
    reset() { seen.clear(); last = -1; },
  };
}
