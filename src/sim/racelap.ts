// A ghost's whole race as ONE recording: its standing lap, then flying laps,
// joined so the cube never jumps at the gate. Split from meltrace.ts, which is
// the rule; this is only the replay.
//
// Why one recording and not a switch between two: a board recording is a
// single lap. It ends just past the line at racing speed and starts from the
// spawn at rest, so looping it - or handing over to a flying copy that still
// starts from the spawn - teleported every ghost a few metres at every
// crossing and snapped its heading (Paul, 2026-09-14). Built once per ghost when
// the field loads; main.ts then plays it by the race step and nothing else.
import type { GhostFrame, GhostRecording } from '../render/ghost';
import { PHYSICS_TIMESTEP, PLAYER_SIZE } from '../core/constants';
import { GRID_BLEND, gridStart, slotFromSpawn, smooth } from './racegrid';
import { standingLap } from './racelaunch';
import type { GridSlot } from './racegrid';

export { gridStart, slotFromSpawn };
export type { GridSlot };
import { followTrackIndex, sampleGroundHeight } from './track';
import type { BuiltTrack } from './track';

// A FLYING LAP from a standing one. A board recording is one lap from a
// standing start, and looping it made the pack stop dead on the line every lap
// - laps two and three were a gift. The resample keeps the recorded path but
// re-times its launch: from frame zero the ghost moves at the speed it CROSSED
// the line with (its last frames), until the recording has caught up to that
// speed on its own, then the original frames continue. Lap time drops by the
// launch it no longer needs, which is what a flying lap is. Pure, so it is
// tested; the frame-time is the physics step, same as a recording.
export function flyingLap(rec: GhostRecording, dt = PHYSICS_TIMESTEP): GhostRecording {
  const f = rec.frames;
  const W = 12; // a tenth of a second of frames: the speed window
  if (f.length < W * 4) return rec;
  const n = f.length;
  const span = (i: number, j: number) => Math.hypot(f[j].x - f[i].x, f[j].z - f[i].z);
  const vEnd = span(n - 1 - W, n - 1) / (W * dt);
  if (vEnd < 1) return rec;
  // The launch ends where the recording first moves as fast as it finishes.
  let k = 0;
  const cap = Math.min(n - 1, Math.round(6 / dt));
  for (let i = W; i <= cap; i++) {
    if (span(i - W, i) / (W * dt) >= vEnd) {
      k = i;
      break;
    }
  }
  if (k <= W) return rec;
  // Walk the launch polyline at the flying spacing.
  const spacing = vEnd * dt;
  const out = [f[0]];
  let carry = 0;
  for (let i = 1; i <= k; i++) {
    const a = f[i - 1];
    const b = f[i];
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    let along = spacing - carry;
    while (along <= len && len > 0) {
      const t = along / len;
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t, heading: b.heading });
      along += spacing;
    }
    carry = len > 0 ? len - (along - spacing) : carry;
  }
  return { frames: out.concat(f.slice(k + 1)) };
}

// Half a second either side of a seam carries the correction: long enough that
// a few metres of mismatch reads as a line, short enough to stay at the gate.
const SEAM_FRAMES = 60;

const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

// Bends the last frames of `prev` and the first of `next` toward each other so
// that next[0] lands one step past prev's end, travelling the way it was.
function joinSeam(prev: GhostFrame[], next: GhostFrame[]): void {
  const w = Math.min(SEAM_FRAMES, prev.length - 2, next.length - 1);
  if (w < 2) return;
  const a = prev[prev.length - 1];
  const before = prev[prev.length - 2];
  const b = next[0];
  // Where next[0] should be: one step on from a.
  const dx = a.x + (a.x - before.x) - b.x;
  const dy = a.y + (a.y - before.y) - b.y;
  const dz = a.z + (a.z - before.z) - b.z;
  const dh = wrapAngle(a.heading - b.heading);
  for (let i = 0; i < w; i++) {
    const k = 0.5 * smooth((i + 1) / w);
    const f = prev[prev.length - w + i];
    f.x -= dx * k;
    f.y -= dy * k;
    f.z -= dz * k;
    f.heading -= dh * k;
  }
  for (let i = 0; i < w; i++) {
    const k = 0.5 * smooth(1 - i / w);
    const f = next[i];
    f.x += dx * k;
    f.y += dy * k;
    f.z += dz * k;
    f.heading += dh * k;
  }
}

// AFTER THE LINE, A COOL-DOWN LAP. The recording used to end at the finish, so a
// ghost that beat you sat parked just past the line, and a slow player arrived at
// a row of stopped cubes (Paul). The player's own cube drives on by itself after
// the line (sim/racebot.ts); now the pack does too - one more flying lap, joined
// like any other - and when THAT runs out main.ts lets the cube vanish rather than
// park it. `finishStep` is where the race ended; everything that asks "has it
// finished" reads that, not the end of the frames.
export type RaceRecording = {
  recording: GhostRecording;
  /** The playback step at which this ghost crosses the last line; frames past it are the cool-down. */
  finishStep: number;
  /** finishStep x step, in ms: this ghost's race time. */
  finishMs: number;
  /** The playback step at which lap 2's frames begin. */
  secondLap: number;
  /** The last step at which every variant of this recording is still the same frame: the seam blend bends the half second BEFORE the line toward what follows it, so a rival switches here, not at the line (sim/rival.ts). */
  rivalStep: number;
};

// BACK ON THE ROAD. A grid slot and a seam both move a frame sideways or along
// the road and keep the height recorded where it WAS, so on a banked or sloping
// start the cube sat under the surface: 3.4m under on track2 from the back slot,
// 1.4m on bumpyride, a cube being 1m (measured; Paul saw ghosts sink). A cube's
// height is always the road plus half a cube (player.ts), so the moved frames
// take theirs from the road. Called in frame order: it follows the road by hint.
export type GroundAt = (x: number, z: number) => number;
export function roadFollower(track: BuiltTrack): GroundAt {
  let hint = 0;
  return (x, z) => {
    hint = followTrackIndex(track, x, z, hint);
    return sampleGroundHeight(track, hint, x, z) + PLAYER_SIZE / 2;
  };
}

/** A race already driven whole (the player's own best, data/bestrun.ts), put in a grid slot like any other. */
export function placeRaceRecording(race: RaceRecording, slot: GridSlot, groundAt?: GroundAt, spawn?: { x: number; z: number }): RaceRecording {
  let frames = race.recording.frames.map((f) => ({ ...f }));
  const before = frames.length;
  frames = gridStart(frames, spawn ? slotFromSpawn(spawn, frames, slot) : slot);
  const hold = frames.length - before;
  if (groundAt) frames.forEach((f, i) => void (i < hold + GRID_BLEND && (f.y = groundAt(f.x, f.z))));
  const ms = hold * PHYSICS_TIMESTEP * 1000;
  return { recording: { frames }, finishStep: race.finishStep + hold, finishMs: race.finishMs + ms, secondLap: race.secondLap + hold, rivalStep: race.rivalStep + hold };
}

/** `flown`: the flying lap to use, when the standing one was made from it (racelaunch.ts); else it is derived. A list is one per lap from lap 2, the last repeated (sim/racedirector.ts deals them). `spawn`: where the player starts - slots are measured from there (racegrid.ts). */
export function buildRaceRecording(standing: GhostRecording, laps: number, dt = PHYSICS_TIMESTEP, slot?: GridSlot, groundAt?: GroundAt, flown?: GhostRecording | GhostRecording[], spawn?: { x: number; z: number }, matchSpeed = false): RaceRecording {
  const copy = (r: GhostRecording) => r.frames.map((f) => ({ ...f }));
  let frames = copy(standing);
  const seq = Array.isArray(flown) ? flown : [flown ?? flyingLap(standing, dt)];
  const seams: number[] = [];
  let raced = frames.length;
  for (let lap = 1; lap <= laps; lap++) {
    const flying = seq[Math.min(lap - 1, seq.length - 1)];
    if (lap === laps) raced = frames.length; // what follows is the cool-down
    // A FASTER LAP IS ENTERED AT THE SPEED THE CUBE HAS (Paul, 2026-10-07: "careful with
    // the continuity between different laps"). A rival's chosen flying lap can be a
    // second a lap quicker than the lap it follows, and crosses the line that much
    // faster; played as recorded from the seam it would jump to that speed in a frame.
    // Its opening is re-timed from the speed the cube actually has at the line, by the
    // physics' own law (racelaunch.ts), so it speeds up as a cube can. ONLY for a rival's
    // candidate (`matchSpeed`): a lap joined to its own flying lap is what every ghost has
    // always been, and its line speeds differ by a few m/s that the blend has always
    // covered - re-timing those moved every finish by a second and broke the tests that
    // pin them. Slowing down is braking, which the blend covers.
    const exit = Math.hypot(frames[frames.length - 1].x - frames[frames.length - 2].x, frames[frames.length - 1].z - frames[frames.length - 2].z) / dt;
    const entry = Math.hypot(flying.frames[1].x - flying.frames[0].x, flying.frames[1].z - flying.frames[0].z) / dt;
    const next = matchSpeed && entry > exit + 0.5 ? copy(standingLap(flying, dt, undefined, exit)) : copy(flying);
    joinSeam(frames, next);
    seams.push(frames.length);
    for (const f of next) frames.push(f);
  }
  const before = frames.length;
  if (slot) frames = gridStart(frames, spawn ? slotFromSpawn(spawn, frames, slot) : slot);
  if (groundAt) {
    // Only the frames that were moved: the rest of the lap is as it was driven.
    const hold = frames.length - before;
    const grid = slot ? hold + GRID_BLEND : 0;
    const moved = (i: number) => i < grid || seams.some((s) => Math.abs(i - hold - s) <= SEAM_FRAMES);
    frames.forEach((f, i) => {
      const y = groundAt(f.x, f.z); // every frame, so the hint never has to jump
      if (moved(i)) f.y = y;
    });
  }
  const finishStep = raced + (frames.length - before); // a grid slot's wait comes first, and counts
  return { recording: { frames }, finishStep, finishMs: finishStep * dt * 1000, secondLap: seams[0] + (frames.length - before), rivalStep: seams[0] + (frames.length - before) - SEAM_FRAMES };
}
