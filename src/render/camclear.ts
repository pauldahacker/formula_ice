// THE CHASE CAMERA KNOWS NOTHING OF THE ROAD (render/chasecamera.ts): it rides up to 15.5m behind the cube's NOSE and 4m
// above THE CUBE. ENDLESS ONLY, and for the draw alone (pose/unpose, like the hit's jolt, so the chase camera never
// smooths it), it is lifted until it SEES the cube, and tipped down by as much as that moved the cube in its view.
// Two things got in the way:
// - A STEEP DESCENT: down a grade past a quarter the road behind the cube is higher than the camera, and the endless
//   road is a sheet over a sea, so the picture was the road's underside (the descent before a jump is 37%).
// - THE SIDE OF THE ROAD (Paul, 2026-12-21: "sometimes when the track is going downward and we are steering, our vision
//   is blocked by the sides of the track"). Steering swings the nose in and the camera OUT, over the outside edge of the
//   bend: the bank lifts that edge (0.2 a metre across, so 3m at the edge of a 30m road), a rail stands on it, and on
//   any descent the camera has little height left to spare. The first version looked at the road's MIDDLE under the
//   camera alone and saw none of this.
// So the line from the camera to the cube is walked, and at each point the road is asked how high it is THERE, across
// its bank, with its rail if the point is at an edge. Nothing when the line is already clear: a level road is as it was.
// MEASURED on every sixth sample of the road, the cube at three places across, the nose straight and half a radian either
// way, the camera at two speeds (48,492 poses): the cube was hidden in 1,034 with no lift (964 of them down a grade past
// 15%), in 395 with the first version (387 by a rail), in none now; and the camera is lifted in 14% of poses, where the
// first version lifted it in 15%. With 0.8m more air it was a quarter of poses: the camera bobbed for nothing.
import * as THREE from 'three';
import type { TrackSample } from '../sim/tracktypes';

const BACK = 70, AHEAD = 6; // samples either side of the cube's the road under the line is looked for in
const STEPS = 12; // points on the line, 1.3m apart at the camera's furthest
const RAIL_M = 0.75, EDGE_M = 0.6, RAMP_M = 0.5; // the rail's height (render/roadworld.ts); it counts from this far inside the edge, over this much: a ramp, not a step. Wider, a cube running along a wall lifted the camera for a rail BESIDE its line
const NEAR_M = 0.3, FAR_M = 1.7; // air kept under the line: this at the cube, this much more at the camera (2m: a level road at a standing start has 3.5m)
const RAIL_NEAR_M = 0.15, RAIL_FAR_M = 1.2; // and over a rail, on top of its height
const MAX_LIFT = 14, UP_S = 0.1, DOWN_S = 0.3; // the lift is eased toward what is asked: it comes fast and leaves slowly. A rate limit let every small jump through

export type CamClear = { pose(camera: THREE.Camera, cube: THREE.Vector3, index: number): void; unpose(camera: THREE.Camera): void };

/** How high the line of sight must be over `(x, z)`, `u` of the way from the cube back to the camera: the road there, its rail, and air. -Infinity off the road. */
export function sightFloor(S: TrackSample[], index: number, x: number, z: number, level: number, u: number): number {
  let at = -1, best = 30 * 30;
  for (let i = Math.max(0, index - BACK); i <= Math.min(S.length - 1, index + AHEAD); i++) {
    const d = (S[i].x - x) ** 2 + (S[i].z - z) ** 2;
    if (d < best && Math.abs(S[i].y - level) < 12) { best = d; at = i; } // another level of the road is not this one
  }
  if (at < 0) return -Infinity;
  const s = S[at], c = Math.max(Math.hypot(s.right.x, s.right.z), 1e-6), half = (s.width / 2) * c; // the drawn edge, measured level
  const across = ((x - s.x) * s.right.x + (z - s.z) * s.right.z) / c, on = Math.max(-half, Math.min(half, across));
  const open = across > 0 ? s.rightWallOpen : s.leftWallOpen;
  const rail = open ? 0 : Math.max(0, Math.min(1, (Math.abs(across) - (half - EDGE_M)) / RAMP_M));
  const air = NEAR_M + FAR_M * u + rail * (RAIL_M + RAIL_NEAR_M + RAIL_FAR_M * u - NEAR_M - FAR_M * u);
  // THE ROAD BETWEEN ITS SAMPLES, not the nearest sample's height: samples are half a metre apart, so on a 37% grade the
  // nearest one's height steps 18cm as the point moves on, and the camera TREMBLED on every descent (Paul, 2026-12-21:
  // "sometimes when we are going downward, the camera trembles a bit").
  const flat = Math.max(Math.hypot(s.tangent.x, s.tangent.z), 1e-6), along = ((x - s.x) * s.tangent.x + (z - s.z) * s.tangent.z) / flat;
  return s.y + along * (s.tangent.y / flat) + (on / c) * s.right.y + air;
}

/** How far the camera must rise for its line to the cube to clear the road and its rails. */
export function liftFor(S: TrackSample[], index: number, cam: { x: number; y: number; z: number }, cube: { x: number; y: number; z: number }): number {
  let lift = 0;
  for (let k = 0; k < STEPS - 2; k++) { // not the last 4m: a rail there hides the cube's foot at most
    const t = k / STEPS, u = 1 - t; // t: from the camera (0) toward the cube (1). Lifting the camera by L lifts this point by L * u.
    const need = sightFloor(S, index, cam.x + (cube.x - cam.x) * t, cam.z + (cube.z - cam.z) * t, cube.y, u) - (cam.y + (cube.y - cam.y) * t);
    if (need > 0) lift = Math.max(lift, need / u);
  }
  return Math.min(MAX_LIFT, lift);
}

/** The lift a frame `dt` later, on its way to `want`. */
export const easeLift = (eased: number, want: number, dt: number): number => eased + (want - eased) * (1 - Math.exp(-dt / (want > eased ? UP_S : DOWN_S)));

export function createCamClear(S: TrackSample[]): CamClear {
  const was = new THREE.Quaternion(), d0 = new THREE.Vector3(), d1 = new THREE.Vector3(), q = new THREE.Quaternion();
  let lift = 0, eased = 0, last = 0;
  return {
    pose(camera, cube, index) {
      const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000), want = liftFor(S, index, camera.position, cube);
      last = now;
      eased = easeLift(eased, want, dt);
      lift = eased < 0.01 ? 0 : eased;
      if (!lift) return;
      was.copy(camera.quaternion);
      d0.subVectors(cube, camera.position).normalize();
      camera.position.y += lift;
      d1.subVectors(cube, camera.position).normalize();
      camera.quaternion.premultiply(q.setFromUnitVectors(d0, d1));
    },
    unpose(camera) {
      if (!lift) return;
      camera.position.y -= lift;
      camera.quaternion.copy(was);
      lift = 0;
    },
  };
}
