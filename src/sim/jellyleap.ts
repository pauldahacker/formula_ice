// THE SECRET BEHIND THE START LINE (Paul, 2026-12-24: "a hidden achievement when going the wrong way: reach the void and
// get a special cinematic cut-scene maybe of the cube leaping off the edge, and going straight into a giant jellyfish at
// full speed, sinking into it like it would sink into a trampoline, and bouncing off it at great speed, back where it came
// from at extreme speed, to go back to the start line with a bit of speed, kind of like getting a rocket in mario kart").
// This is its timing, as plain numbers: where the cube is and how the jellyfish is bent, `t` seconds after it left the
// edge. No physics: the cube is carried. Pure, tested; drawn by render/trampoline.ts, staged by core/endlesssecret.ts.
export const EDGE_M = 500; // the road ends this far behind the start line, on a straight that runs as the start's does (185, then 300, in a straight line; Paul: "can you make it even further... not a straight line?"): sim/endlessroad.ts lays it so
export const LAND_M = 14; // past the start line, where it comes down
export const LEAP_S = 1.7, SINK_S = 0.75, HOLD_S = 0.4, SNAP_S = 0.13, HOME_S = 1.6;
export const HIT_AT = LEAP_S, SNAP_AT = LEAP_S + SINK_S + HOLD_S, HOME_AT = SNAP_AT + SNAP_S, LEAP_END = HOME_AT + HOME_S;
export const JELLY_R = 18, SINK_M = 11; // the bell's radius, and how deep the cube goes into it
const OUT_M = 80, DOWN_M = 6, ARC_M = 13; // the crown is this far off the edge and below it; how high the leap goes over the line between
const HOME_ARC_M = 17, BIG = 1.8;
/** The crown leans toward the road: its axis, as shares of "away from the road" and "up". */
export const AXIS = { away: -0.55, up: Math.sqrt(1 - 0.55 * 0.55) };

/** `away`: metres off the edge, away from the road (negative over it); `up`: over the edge. */
export type Leap = {
  away: number; up: number; /** Radians the cube has tumbled forward, and rolled like a rocket. */ tumble: number; roll: number;
  /** Its shape, 0 to 1 each: pressed flat into the bell; stretched along its flight. */ flat: number; streak: number;
  /** Metres the bell is pushed in, and how much of its rise from below is done, 0 to 1. */ dent: number; risen: number;
  /** The cube is drawn this many times its size: from the side it was a speck on the bell. */ big: number;
  /** Seconds since it let go of the cube, or -1. */ rung: number;
};
const smooth = (k: number): number => { const t = Math.min(1, Math.max(0, k)); return t * t * (3 - 2 * t); };
const mix = (a: number, b: number, k: number): number => a + (b - a) * k;

/** `home`: where it comes down, metres of road back from the edge and height over it; `speed`: what it must be doing there, m/s. */
export function leapAt(t: number, home: { back: number; up: number }, speed: number): Leap {
  const risen = 1 - (1 - Math.min(1, t / 1.25)) ** 3;
  const out: Leap = { away: 0, up: 0, tumble: Math.PI * 2, roll: 0, flat: 0, streak: 0, dent: 0, risen, big: 1 + BIG * smooth((t - 0.2) / 1.1) * (1 - smooth((t - HOME_AT) / 0.6)), rung: -1 };
  if (t < HIT_AT) { // off the edge: fast, slow over the top, fast into the bell
    const k = Math.max(0, t / LEAP_S), u = k + 0.085 * Math.sin(k * Math.PI * 2);
    return Object.assign(out, { away: OUT_M * u, up: -DOWN_M * u + 4 * ARC_M * u * (1 - u), tumble: Math.PI * 2 * smooth(k) });
  }
  if (t < HOME_AT) {
    const s = Math.min(1, (t - HIT_AT) / SINK_S), snap = Math.max(0, (t - SNAP_AT) / SNAP_S);
    const strain = t > HIT_AT + SINK_S ? Math.sin((t - HIT_AT - SINK_S) * 55) * 0.35 : 0; // it trembles at the bottom
    const dent = (SINK_M * (1 - (1 - s) ** 3) + strain) * (1 - snap * snap);
    return Object.assign(out, { away: OUT_M - AXIS.away * dent, up: -DOWN_M - AXIS.up * dent, dent, flat: smooth(s * 2) * (1 - snap), streak: snap });
  }
  // HOME: as fast as it takes to come down at `speed`, slowing all the way: four hundred metres a second off the bell.
  const far = Math.hypot(OUT_M + home.back, home.up + DOWN_M), T = HOME_S, k = Math.min(1, (t - HOME_AT) / T), w1 = (speed * T) / far, w0 = 2 - w1;
  const w = w0 * k + ((w1 - w0) * k * k) / 2;
  return Object.assign(out, {
    away: mix(OUT_M, -home.back, w), up: mix(-DOWN_M, home.up, w) + 4 * HOME_ARC_M * w * (1 - w),
    roll: Math.PI * 4 * (1 - (1 - k) ** 2), streak: 1 - smooth(k * 1.1), rung: t - HOME_AT,
  });
}
