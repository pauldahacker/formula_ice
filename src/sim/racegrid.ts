// THE GRID: where each ghost of a race starts, and how it gets from there onto
// its recording. Split from racelap.ts (which builds the race recording around it)
// when that file outgrew one job. Pure, and tested through racelap.ts's exports.
import type { GhostFrame } from '../render/ghost';

export const smooth = (t: number): number => t * t * (3 - 2 * t);

// A GRID SLOT: `lat` metres to the right of the spawn (negative is left), `back`
// metres behind it.
//
// THE SAME LAUNCH, FROM FURTHER BACK (Paul, 2026-09-21). A ghost in a slot behind
// the line leaves at the lights exactly as its recording did, and for the first
// three seconds is simply `back` metres behind where the recording was: the same
// driver, the same launch, started further down the grid. Then it is the recording
// again, late by however long those metres took, and its finish time grows by
// exactly that - nobody gains ground from where they were put.
//
// It used to WAIT on the grid for that time and then be slid forward over the three
// seconds, which was as fair on the clock and looked like cheating: a cube that sat
// still at the lights and then out-accelerated the physics by up to 7 m/s to catch
// its own recording up (14m of slot, eased over 3s). Now no ghost is ever moving
// faster than the lap it is a recording of. The sideways offset still eases out.
export type GridSlot = { lat: number; back: number };
export const GRID_BLEND = 360; // three seconds: the launch, and how long the sideways offset takes to ease out

export function gridStart(frames: GhostFrame[], slot: GridSlot): GhostFrame[] {
  const w = Math.min(GRID_BLEND, frames.length - 1);
  if (w < 10 || (slot.lat === 0 && slot.back === 0)) return frames;
  // Travel direction off the grid: the first frame three metres on.
  const a = frames[0];
  let b = frames[w];
  for (let i = 1; i <= w; i++) if (Math.hypot(frames[i].x - a.x, frames[i].z - a.z) >= 3) { b = frames[i]; break; }
  const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  const fx = (b.x - a.x) / len;
  const fz = (b.z - a.z) / len;
  const back = Math.max(0, slot.back);
  // Metres the recording has covered by each step of the launch.
  const run = [0];
  for (let i = 1; i <= w; i++) run.push(run[i - 1] + Math.hypot(frames[i].x - frames[i - 1].x, frames[i].z - frames[i - 1].z));
  // Where the recording was `d` metres into its lap, as a (fractional) frame; behind the line is negative metres.
  let j = 0;
  const at = (d: number): { x: number; y: number; z: number; heading: number; index: number } => {
    if (d <= 0) return { x: a.x + fx * d, y: a.y, z: a.z + fz * d, heading: a.heading, index: 0 };
    while (j < w - 1 && run[j + 1] < d) j++;
    const t = Math.min(1, (d - run[j]) / (run[j + 1] - run[j] || 1));
    const p = frames[j];
    const q = frames[j + 1];
    return { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t, z: p.z + (q.z - p.z) * t, heading: q.heading, index: j + t };
  };
  const out: GhostFrame[] = [];
  for (let i = 0; i < w; i++) {
    const p = at(run[i] - back);
    const k = slot.lat * (1 - smooth(i / w)); // right is (-fz, fx)
    out.push({ x: p.x - fz * k, y: p.y, z: p.z + fx * k, heading: p.heading });
  }
  // The handover: from here it is the recording, late by the frames those metres cost.
  const late = Math.max(0, Math.round(w - at(run[w] - back).index));
  return out.concat(frames.slice(w - late));
}

// THE GRID IS WHERE THE PLAYER IS, NOT WHERE THE RECORDING BEGAN (Paul, 2026-09-21:
// "some ghosts start in front of the start gate"). A slot was measured from the
// recording's first frame, and a rolling lap's first frame is wherever that player
// crossed the line: up to 2.6m past the spawn and 9.1m to one side of it on the laps
// measured, since a flying lap takes the line at the road's edge. So the front-row
// ghost could sit ahead of the gate, and "2.4m to the right" could be in a wall. The
// slot is re-expressed from the SPAWN: whatever the recording's start is ahead of it
// becomes metres further back, whatever it is to the side comes off the sideways
// offset, and gridStart eases both out as it always did.
export function slotFromSpawn(spawn: { x: number; z: number }, frames: GhostFrame[], slot: GridSlot): GridSlot {
  const a = frames[0];
  const b = frames.find((f) => Math.hypot(f.x - a.x, f.z - a.z) >= 3);
  if (!a || !b) return slot;
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  const fx = (b.x - a.x) / len;
  const fz = (b.z - a.z) / len;
  const along = (a.x - spawn.x) * fx + (a.z - spawn.z) * fz;
  const across = (a.x - spawn.x) * -fz + (a.z - spawn.z) * fx; // right is (-fz, fx)
  // Never ahead of the row it was given: a recording that begins BEHIND the spawn keeps its metres.
  return { lat: slot.lat - across, back: slot.back + Math.max(0, along) };
}
