// WHERE THE FINISH CAMERA HOLDS THE CUBE ON THE SCREEN (Paul, 2026-12-18: on a tall window the
// result sat in the top half and the cube at the very bottom, half under the band). The race
// page measures the free span between the standings and the band and puts the cube, hat and
// all, in the middle of it; render/finishcam.ts tilts to hold it there. Sums, not a guess: he
// was sent a still where things overlapped, and asked for maths. No three in here: the race
// page's entry imports it, and must stay small.
export const FRONT_AHEAD = 7.5; // metres the front camera stands ahead of the cube
export const FRONT_UP = 1.6; // ...and above its middle
export const FOV_FRONT = 62; // its lens, vertical degrees

const HALF = 0.65; // metres from the cube's middle to clear: half a 1m cube, and its lean in a turn
const HAT_UP = 1.1; // metres a hat stands over the cube's top (the witch: 0.95 x hatparts.ts HAT_SCALE)
export const CUBE_REACH = 1.0; // metres to either side: a leaning cube, a straw hat's brim

/** Pixels a metre covers at the cube in a window `h` tall: the lens's focal length over the cube's distance. */
export const pxPerMetre = (h: number): number => h / 2 / Math.tan((FOV_FRONT * Math.PI) / 360) / Math.hypot(FRONT_AHEAD, FRONT_UP);

export const BACK_MAX = 2.5; // the camera backs off no further than this many times its distance

export type CubePlace = { at: number; back: number; top: number; bottom: number; reach: number; room: number };
/**
 * The cube and its hat in the middle of the span from `above` to `below` (px from the top).
 * `at` is where the cube's MIDDLE goes, as a share of `h`. A SPAN TOO SHORT FOR THEM MOVES THE
 * CAMERA BACK (`back`, times its distance), which shrinks them until they fit with some air
 * either side. `room` is what is then left over: negative only past BACK_MAX.
 */
export function cubePlace(above: number, below: number, h: number, hat: boolean): CubePlace {
  const tall = 2 * HALF + (hat ? HAT_UP : 0);
  const air = Math.max(6, 0.02 * h);
  const back = Math.min(BACK_MAX, Math.max(1, (tall * pxPerMetre(h)) / Math.max(1, below - above - 2 * air)));
  const m = pxPerMetre(h) / back;
  const up = (HALF + (hat ? HAT_UP : 0)) * m;
  const down = HALF * m;
  const mid = (above + below + up - down) / 2;
  return { at: mid / h, back, top: mid - up, bottom: mid + down, reach: CUBE_REACH * m, room: below - above - up - down };
}

let aim: { at: number; back: number } | null = null;
/** `at`: 0 is the top of the window and 1 the bottom. `back`: how far the camera stands, times its own distance. null hands the framing back to the camera. */
export const aimCubeAt = (at: number | null, back = 1): void => {
  aim = at === null ? null : { at: Math.max(0.4, Math.min(0.92, at)), back: Math.max(1, Math.min(BACK_MAX, back)) };
};
export const cubeAim = (): { at: number; back: number } | null => aim;
