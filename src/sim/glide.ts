// The endless mode's wall. Its own file because player.ts is at its limit of functions; called from stepPlayer's wall code.
import type { PlayerState } from './player';

// ENDLESS ONLY (`state.glide`; Paul, 2026-12-19: "hitting the side ramps at an angle too perpendicular makes us stuck way
// too easily... the cube should slide off the sides of the ramps as if it was going straight, and you should be able to
// steer without rubbing against the sides and slowing down"). Everywhere else a wall (sim/player.ts, stage 6) deletes the speed into it, charges
// up to 70% for a square hit and grinds while touched; with the nose still in the wall the engine pushes into it, and
// that is the stuck he means. Here the wall TURNS the cube: all of its speed is kept and laid along the wall, the way
// the road goes when the hit is too square to say, and the nose is swung along the wall too, faster than steering can
// swing it back, so the engine pushes down the road and the tires have no sideways speed to scrub.
const GLIDE_TURN = 12; // rad/s the nose is swung along the wall
export function glideOff(state: PlayerState, nx: number, nz: number, roadX: number, roadZ: number, dt: number): void {
  let tx = -nz, tz = nx; // along the wall
  const speed = Math.hypot(state.vx, state.vz), along = state.vx * tx + state.vz * tz;
  if ((Math.abs(along) > 0.25 * speed ? along : tx * roadX + tz * roadZ) < 0) { tx = -tx; tz = -tz; }
  if (state.vx * nx + state.vz * nz > 0) { state.vx = tx * speed; state.vz = tz * speed; }
  // Forward is (-sin h, -cos h): the heading that points along the wall, and the short way round to it.
  let turn = Math.atan2(-tx, -tz) - state.heading;
  turn -= Math.round(turn / (2 * Math.PI)) * 2 * Math.PI;
  if (-Math.sin(state.heading) * nx - Math.cos(state.heading) * nz > 0) state.heading += Math.max(-GLIDE_TURN * dt, Math.min(GLIDE_TURN * dt, turn)); // only while the nose points into the wall
}

// THE WALL STANDS WHERE IT IS DRAWN, here. The game's own limit is measured against `right`, which leans on a banked
// road: its wall is further out than the drawn edge, by up to 1.55m on this road (render/wallfit.ts has the sums and
// hides it in the modes whose laps are recorded). `c` is the level length of `right`; the answer is in the units
// stepPlayer compares, the offset along `right`.
export const glideLimit = (width: number, c: number, size: number): number => ((width / 2) * c - size / 2) * c;

// RIDING A WALL COSTS, A BOUNCE DOES NOT (Paul, 2026-12-19: "just hugging one side makes it practically impossible to
// crash, and you go way too quick"). Past WALL_FREE_S of contact the cube loses WALL_DRAIN of its speed a second (full
// throttle then settles near 47 m/s of 80). SPEED IS ALL IT COSTS: for two days the road also paid nothing there and
// the multiplier was lost, until blades stood against the walls ("sliding on the ramps should still bring points as
// usual now that there are fins on the sides", 2026-12-21). Contact is "touched in the last WALL_GAP_S": a cube
// sliding flush along a straight wall touches it every other step.
export const WALL_FREE_S = 0.4, WALL_DRAIN = 0.3, WALL_GAP_S = 0.1;
export type Ride = { held: number; away: number };
/** One step of it: true while the cube is riding a wall, and its speed is drained. */
export function rideWall(p: { touchingWall?: boolean; vx: number; vz: number }, ride: Ride, dt: number): boolean {
  ride.away = p.touchingWall ? 0 : ride.away + dt;
  ride.held = ride.away < WALL_GAP_S ? ride.held + dt : 0;
  if (ride.held <= WALL_FREE_S) return false;
  const keep = Math.max(0, 1 - WALL_DRAIN * dt);
  p.vx *= keep; p.vz *= keep;
  return true;
}
