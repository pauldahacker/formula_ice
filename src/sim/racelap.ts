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

const smooth = (t: number) => t * t * (3 - 2 * t);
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
};

// A GRID SLOT: `lat` metres to the right of the spawn (negative is left), `back`
// metres behind it. The offset eases out over the first three seconds, and a
// slot further back first WAITS on the grid for as long as that extra distance
// costs at the ghost's own launch pace - so nobody gains ground from where they
// were put, and the finish time grows by exactly that wait.
export type GridSlot = { lat: number; back: number };
const GRID_BLEND = 360;

export function gridStart(frames: GhostFrame[], slot: GridSlot, dt = PHYSICS_TIMESTEP): GhostFrame[] {
  const w = Math.min(GRID_BLEND, frames.length - 1);
  if (w < 10 || (slot.lat === 0 && slot.back === 0)) return frames;
  // Travel direction off the grid: the first frame three metres on.
  const a = frames[0];
  let b = frames[w];
  for (let i = 1; i <= w; i++) if (Math.hypot(frames[i].x - a.x, frames[i].z - a.z) >= 3) { b = frames[i]; break; }
  const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  const fx = (b.x - a.x) / len;
  const fz = (b.z - a.z) / len;
  const ox = -fz * slot.lat - fx * slot.back; // right is (-fz, fx)
  const oz = fx * slot.lat - fz * slot.back;
  let covered = 0;
  for (let i = 1; i <= w; i++) covered += Math.hypot(frames[i].x - frames[i - 1].x, frames[i].z - frames[i - 1].z);
  const pace = covered / (w * dt);
  const hold = slot.back > 0 && pace > 0.5 ? Math.round(slot.back / pace / dt) : 0;
  const out: GhostFrame[] = [];
  for (let i = 0; i < hold; i++) out.push({ ...a, x: a.x + ox, z: a.z + oz });
  frames.forEach((f, i) => {
    const k = i < w ? 1 - smooth(i / w) : 0;
    out.push(k > 0 ? { ...f, x: f.x + ox * k, z: f.z + oz * k } : f);
  });
  return out;
}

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

/** `flown`: the flying lap to use, when the standing one was made from it (racelaunch.ts); else it is derived. */
export function buildRaceRecording(standing: GhostRecording, laps: number, dt = PHYSICS_TIMESTEP, slot?: GridSlot, groundAt?: GroundAt, flown?: GhostRecording): RaceRecording {
  const copy = (r: GhostRecording) => r.frames.map((f) => ({ ...f }));
  let frames = copy(standing);
  const flying = flown ?? flyingLap(standing, dt);
  const seams: number[] = [];
  let raced = frames.length;
  for (let lap = 1; lap <= laps; lap++) {
    if (lap === laps) raced = frames.length; // what follows is the cool-down
    const next = copy(flying);
    joinSeam(frames, next);
    seams.push(frames.length);
    for (const f of next) frames.push(f);
  }
  const before = frames.length;
  if (slot) frames = gridStart(frames, slot, dt);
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
  return { recording: { frames }, finishStep, finishMs: finishStep * dt * 1000 };
}
