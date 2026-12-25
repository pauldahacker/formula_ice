// THE JUMP, ENDLESS ONLY (Paul, 2026-12-21: "a gap in the track, with a ledge on point a rising up, then a drop, and
// further back, the continuation of the track... a lot of air time (maybe 1.5 seconds), the user can fail if his ice
// cube is not directed properly to point b... in the air, we cannot control the cube anymore, but we can direct it in a
// way that makes landing more smooth. i think landing should be done in respect to physics, looking like a cube sliding,
// and having a bit of time before gaining back control, kind of like a car too. but i do want to make users feel like
// they can nail or slightly miss a landing, or completely fail by falling into the abyss").
// Everywhere else the cube follows the ground (sim/player.ts, stage 6) and nothing here runs: `air`, `landing` and
// `touchdown` are optional on PlayerState, set by core/endlessjump.ts alone. Unset, stepPlayer does what it did: the one
// number this adds to its sums is a grip scale that is then exactly 1, and a product by 1 is the same number.
//   IN THE AIR (`stepAir`): a thrown stone. The speed and the line it left with, a gravity fixed at the lip (the game's slopes' pull at top speed, more for a faster cube so the arc is the same: what a slope
//   pushes with), the nose where it was. No input reaches it: what the player did before the lip is the whole jump.
//   LEAVING (`launch`): up at the lip's grade times the speed along the road. THE RAMP IS A LAUNCHER: no slower than
//   LAUNCH_FLOOR of top speed, whatever the cube arrived at, so the gap is missed by aim and never by a fin hit just
//   before it. A first guess, like every number here: nobody has driven it.
//   COMING DOWN: on road, a TOUCHDOWN, graded by how far the line of travel is off the road's and the nose off the line
//   of travel (the worse of the two): perfect, good, rough. In the gap or beside the road, more than SINK_M under its
//   surface: LOST, and it keeps falling (the page ends the run).
//   LANDING (`settle`, called by stepPlayer while `landing` seconds are left): no steering and no drift, the tires at
//   LOOSE of their sideways hold so it SLIDES on the line it came down on, the nose swinging round to that line the way
//   a car's does, and from a rough one some speed gone. 0.15s after a perfect landing, a second after the worst.
import type { PlayerState } from './player';
import type { MapSystem } from './map';
import type { MoveInput } from '../input/input';
import type { BuiltTrack } from './tracktypes';
import { SAMPLE_SPACING } from './tracktypes';
import { UP_M, DOWN_M, type Road, type Pt } from './endlessroad';
import { lateralOffset, sampleGroundHeight, sampleGrip } from './trackquery';
import { MAX_SPEED, PLAYER_SIZE } from '../core/constants';

// THE POP (Paul, 2026-12-21, after a friend drove it: "it does not feel satisfying at all. someone said it was missing a
// "pop"... there is no real sensation, no wow factor"). The cube left at the ramp's own 11 degrees and sailed: nothing
// happened at the lip. Now THE LIP KICKS: POP m/s straight up on top of what the ramp gives (at the game's top speed;
// more for a faster cube, like the gravity), so it leaves at 15 degrees, goes 2m higher and comes down 30% harder, over
// the same distance in the same time: the gravity went from 25 (the pull of the game's slopes) to 32 to pay for it.
export const GRAVITY = 32, POP = 5.3; // m/s2 and m/s AT THE GAME'S TOP SPEED. A flight's own are set in `launch`.
export const LAUNCH_FLOOR = 0.9; // of top speed (MAX_SPEED times the run's pace)
export const PERFECT_DEG = 6, GOOD_DEG = 14, WORST_DEG = 35;
const EDGE_M = 0.4; // a cube this far over the road's edge still lands on it: the wall puts it back
const SINK_M = 0.6; // under the surface by more than this, it has missed
const SETTLE_S = [0.15, 1] as const; // without control: after a perfect landing, after the worst
const SCRUB = 0.3; // of its speed, the worst landing costs
export const LOOSE = 0.15; // of the tires' sideways hold, while it settles
const NOSE_PER_S = 4; // how fast the nose comes round to the line of travel

/** A jump in a built road's samples: `clear` to `end` nothing stands on the road; past `lip` and before `land` there is no road. `side`: 1 when the landing is off to the left. */
export type JumpSpan = { clear: number; lip: number; land: number; end: number; side: number; /** Where its crest's climb begins: from here to `end` no tunnel, and nothing that hides the view. */ open: number };

export function jumpSpans(track: BuiltTrack, road: Road): JumpSpan[] {
  const S = track.samples;
  const at = (p: Pt) => { // the sample nearest a point of the sequence, looked for around where the road's own lengths say it is
    const about = Math.round((road.lead + p.s) / SAMPLE_SPACING);
    let best = 0, d = Infinity;
    for (let i = Math.max(0, about - 1500); i < Math.min(S.length, about + 1500); i++) { const q = (S[i].x - p.x) ** 2 + (S[i].z - p.z) ** 2 + (S[i].y - p.y) ** 2 * 4; if (q < d) { d = q; best = i; } }
    return best;
  };
  return road.jumps.map((j) => ({ clear: at(j.from), lip: at(j.lip), land: at(j.land), end: at(j.to), side: j.side, open: at(j.from) - Math.round((UP_M + DOWN_M) / SAMPLE_SPACING) }));
}

/** `from`, `to`: the samples between which there is no road. `end`: the last sample it may come down on. `at`: the sample it is over. `g`: the gravity of this flight. `lost`: it has gone under the road and will not land. */
export type Air = { vy: number; g: number; from: number; to: number; end: number; at: number; t: number; lost: boolean };
export type Touchdown = { grade: 'perfect' | 'good' | 'rough'; skew: number; slip: number; hard: number; air: number };

const between = (ax: number, az: number, bx: number, bz: number): number =>
  (Math.acos(Math.max(-1, Math.min(1, (ax * bx + az * bz) / ((Math.hypot(ax, az) || 1) * (Math.hypot(bx, bz) || 1))))) * 180) / Math.PI;

/** The cube leaves the road at sample `from`; there is road again at `to`, and it is this jump's landing as far as `end`. */
export function launch(state: PlayerState, track: BuiltTrack, from: number, to: number, end: number): void {
  const t = track.samples[from].tangent, flat = Math.hypot(t.x, t.z) || 1;
  const floor = LAUNCH_FLOOR * MAX_SPEED * (state.pace ?? 1), speed = Math.hypot(state.vx, state.vz);
  if (speed < floor) {
    const [dx, dz] = speed > 1 ? [state.vx / speed, state.vz / speed] : [-Math.sin(state.heading), -Math.cos(state.heading)];
    state.vx = dx * floor;
    state.vz = dz * floor;
  }
  // THE SAME ARC AT EVERY SPEED: gravity goes with the square of the launch speed, so a cube twice as fast flies the same
  // path in half the time and comes down on the same spot. With the game's one gravity a faster cube flew further (115m
  // at top speed, 250m at the run's ceiling) and the landing had to be 200m of straight: "a plane landing strip" (Paul).
  // A CHEAT ON PHYSICS, and mine: it is what lets the landing be a pad with a turn straight after it.
  const v = Math.hypot(state.vx, state.vz);
  state.air = { vy: Math.max(0, (state.vx * t.x + state.vz * t.z) / flat) * (t.y / flat) + POP * (v / MAX_SPEED), g: GRAVITY * (v / MAX_SPEED) ** 2, from, to, end, at: from, t: 0, lost: false };
  state.isSliding = false;
  state.touchingWall = false;
}

/** One step in the air. Sets `touchdown` and `landing` and clears `air` on the step it comes down on road. */
export function stepAir(state: PlayerState, mapSystem: MapSystem, dt: number): void {
  const a = state.air!;
  a.vy -= a.g * dt;
  a.t += dt;
  state.x += state.vx * dt;
  state.z += state.vz * dt;
  state.y += a.vy * dt;
  if (a.lost) return; // falling beside the road, the nearest road is anywhere: the first miss read 1,400m of distance gained on the way down
  // ONLY THIS JUMP'S LANDING IS A LANDING, AND THE CUBE IS OVER THE PART OF IT NEAREST TO IT. The game's own query is not
  // asked: far from the road it looks the whole track over for any cross-section the point is in line with, and the first
  // angled jump "landed" on a stretch a level below running the other way, and on the run-out 190m ahead of where it was.
  const track = mapSystem.builtTrack;
  for (let i = a.at, best = Infinity; i <= Math.min(a.end, a.at + 30); i++) { const d = (track.samples[i].x - state.x) ** 2 + (track.samples[i].z - state.z) ** 2; if (d < best) { best = d; a.at = i; } }
  const feet = state.y - PLAYER_SIZE / 2, s = track.samples[a.at];
  state.lastTrackQuery = { index: a.at, groundHeight: sampleGroundHeight(track, a.at, state.x, state.z), grip: sampleGrip(track, a.at) };
  // Over the gap there is nothing to come down on: the line the track keeps there is for measuring, not for standing. The
  // surface that counts is the road's where there is road, and the landing's first metre while the cube is still short of it.
  const gap = a.at < a.to, ground = gap ? track.samples[a.to].y : state.lastTrackQuery.groundHeight;
  if (feet > ground) return;
  if (feet < ground - SINK_M) { a.lost = true; return; }
  if (gap || Math.abs(lateralOffset(track, a.at, state.x, state.z)) > s.width / 2 + EDGE_M) return; // level with the road and short of it or beside it: the next steps say which
  mapSystem.reattach(state.x, state.z, ground); // the game's query takes over from here: its search starts where the cube came down
  const skew = between(state.vx, state.vz, s.tangent.x, s.tangent.z), slip = between(state.vx, state.vz, -Math.sin(state.heading), -Math.cos(state.heading));
  const off = Math.max(skew, slip), rough = Math.max(0, Math.min(1, (off - PERFECT_DEG) / (WORST_DEG - PERFECT_DEG)));
  state.y = ground + PLAYER_SIZE / 2;
  state.vx *= 1 - SCRUB * rough;
  state.vz *= 1 - SCRUB * rough;
  state.landing = SETTLE_S[0] + (SETTLE_S[1] - SETTLE_S[0]) * rough;
  state.touchdown = { grade: off <= PERFECT_DEG ? 'perfect' : off <= GOOD_DEG ? 'good' : 'rough', skew, slip, hard: -a.vy, air: a.t };
  state.air = undefined;
}

/** One step of a landing: the nose comes round to the line of travel. Returns what is left of the player's input: the throttle. */
export function settle(state: PlayerState, input: MoveInput, dt: number): MoveInput {
  if (Math.hypot(state.vx, state.vz) > 5) {
    let turn = Math.atan2(-state.vx, -state.vz) - state.heading; // forward is (-sin h, -cos h)
    turn -= Math.round(turn / (2 * Math.PI)) * 2 * Math.PI;
    state.heading += turn * (1 - Math.exp(-NOSE_PER_S * dt));
  }
  state.landing = state.landing! > dt ? state.landing! - dt : undefined;
  return { forward: input.forward, turn: 0, drift: false };
}
