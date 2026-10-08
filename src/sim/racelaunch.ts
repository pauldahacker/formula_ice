// A STANDING START FOR A LAP THAT NEVER HAD ONE, so the grid is always full.
//
// A race starts from rest, so the pack was drawn from standing-start laps only:
// a lap driven from time trial's rolling restart is already at full speed on its
// first frame, 26m up the road a second in. But a fast player's BEST lap is
// almost always a rolling one, so the faster the pack asked for, the fewer laps
// qualified - measured on track2, Glacier packs came back with 4 and 1 cubes and
// Blizzard with 3 and 0, however wide the search went. The better you were, the
// emptier your race (Paul).
//
// So a rolling lap is given the launch it skipped. The PATH is untouched; only
// its opening is re-timed, from rest BY THE PHYSICS' OWN LAW, until the cube is
// going as fast as the recording was at that point - from there the recorded
// frames carry on as driven. Laps two and three use the recording as it is: a
// rolling lap IS a flying lap. The inverse of racelap.ts flyingLap, and pure in the
// same way.
//
// THE LAW IS player.ts's, NOT v = a*t (Paul, 2026-09-21: "the ghosts around me seem
// to have a way better acceleration"). The engine's push fades as speed nears
// MAX_SPEED - dv = ACCELERATION * (1 - v / MAX_SPEED) * dt - and the first version
// here ramped speed in a straight line instead, which no cube can do. Measured
// against stepPlayer at full throttle on track2: the real cube is 57m up the road
// after two seconds and 106m after three; the straight-line ghost was at 70m and
// 157m, and that was before it was handed a recording faster still. At Blizzard
// nearly every ghost is a converted lap, so the whole pack out-dragged the player
// from a standstill. With the law, the same probe reads 54m and 107m - the few
// metres' difference is track2's start being slightly downhill. A test holds the
// launch to the physics, by driving both.
import type { GhostFrame, GhostRecording } from '../render/ghost';
import { ACCELERATION, MAX_SPEED, PHYSICS_TIMESTEP } from '../core/constants';

/** Metres per second over the recording's first tenth of a second. */
export function openingSpeed(rec: GhostRecording, dt = PHYSICS_TIMESTEP): number {
  const k = Math.min(rec.frames.length - 1, Math.round(0.1 / dt));
  if (k < 1) return 0;
  return Math.hypot(rec.frames[k].x - rec.frames[0].x, rec.frames[k].z - rec.frames[0].z) / (k * dt);
}
export const isRolling = (rec: GhostRecording): boolean => openingSpeed(rec) > 3;

/** `from`: the speed the cube already has (a lap joined to a faster one, racelap.ts); 0 is a standing start. */
export function standingLap(rec: GhostRecording, dt = PHYSICS_TIMESTEP, accel = ACCELERATION, from = 0): GhostRecording {
  const f = rec.frames;
  if (f.length < 3) return rec;
  const seg = (i: number) => Math.hypot(f[i + 1].x - f[i].x, f[i + 1].z - f[i].z);
  const out: GhostFrame[] = [{ ...f[0] }];
  let i = 0; // the recorded segment the cube is on
  let into = 0; // metres into it
  let v = Math.max(0, from);
  while (i < f.length - 2) {
    v += accel * Math.max(0, 1 - v / MAX_SPEED) * dt; // player.ts: the push fades toward top speed
    if (v >= seg(i) / dt) break; // as fast as it was driven here: the recording takes over
    into += v * dt;
    while (i < f.length - 2 && into >= seg(i)) into -= seg(i++);
    const len = seg(i) || 1;
    const t = Math.min(1, into / len);
    const a = f[i];
    const b = f[i + 1];
    out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t, heading: b.heading });
  }
  // The handover: the cube is partway along segment i, so the next recorded frame is less
  // than a step away. Closer than half a step, it is skipped - the join is then never more
  // than half a step out, for one frame.
  const next = into > seg(i) / 2 ? i + 2 : i + 1;
  return { frames: out.concat(f.slice(Math.min(next, f.length - 1))) };
}
