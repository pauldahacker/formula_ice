// WRONG WAY: the cube is travelling against the road (Paul, 2026-11-27). A newcomer
// who spins, or who meets a wall and comes off it facing backwards, drives on without
// knowing: a backwards crossing counts nothing in either mode, and in a race the ice
// runs out on a lap that will never be scored.
//
// Read off VELOCITY against the road's direction of travel, not off where the nose
// points: a drift points the nose anywhere, and a cube sliding backwards down the
// road IS going the wrong way whatever it faces - unless it is REVERSING (Paul,
// 2026-11-30): moving against its own nose is backing out of a wall, never the sign. It has to be held for a moment
// before the sign goes up (a spin passes through backwards, and the inside of a
// hairpin can answer with the road beside it for a step or two), and the sign stays
// up while stopped: facing the wrong way at rest is still the thing to be told.
// Pure, one instance per run; main.ts feeds it every physics step.
export const WRONG_WAY_AFTER_S = 0.7; // against the road this long before it says so
export const WRONG_WAY_CLEAR_S = 0.25; // with the road this long before it stops
export const WRONG_WAY_MIN_SPEED = 5; // slower than this is parked, not travelling
const AGAINST = -0.45; // cosine: more than ~117 degrees off the road's direction
const WITH = 0.2;

export type WrongWay = {
  /** Velocity, the road's direction and the cube's heading (player.ts convention); true while the sign should be up. */
  step(vx: number, vz: number, tx: number, tz: number, dt: number, heading?: number): boolean;
  reset(): void;
};

export function createWrongWay(): WrongWay {
  let against = 0;
  let along = 0;
  let on = false;
  return {
    step(vx, vz, tx, tz, dt, heading) {
      const speed = Math.hypot(vx, vz);
      const road = Math.hypot(tx, tz);
      if (speed < WRONG_WAY_MIN_SPEED || road === 0) return on; // parked: whatever was true still is
      if (heading !== undefined && vx * -Math.sin(heading) + vz * -Math.cos(heading) < 0) {
        against = along = 0; // reversing: never the sign, and it takes it down
        return (on = false);
      }
      const cos = (vx * tx + vz * tz) / (speed * road);
      if (cos < AGAINST) {
        against += dt;
        along = 0;
        if (against >= WRONG_WAY_AFTER_S) on = true;
      } else if (cos > WITH) {
        along += dt;
        against = 0;
        if (along >= WRONG_WAY_CLEAR_S) on = false;
      } else against = 0; // sideways is a slide, not a direction
      return on;
    },
    reset() {
      against = along = 0;
      on = false;
    },
  };
}
