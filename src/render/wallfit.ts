// THE CUBE IS DRAWN INSIDE THE WALL, in every mode (Paul, 2026-12-19: "the cube looks like it sinks inside the side
// walls, fix this without affecting leaderboards"). DRAW ONLY: the physics, and so every recorded lap, is untouched.
// Why it sank, measured on every sample of every track: the physics measures the cube's place across the road against
// `right`, which leans on a banked road, so on a bank its wall is FURTHER OUT than the drawn edge and its ground LOWER
// on the high side: the cube's side went 0.36m past the edge on Short Circuit, 0.49m on Snow Splits, 1.55m on the
// endless road, and up to 0.1m into the road (0.5m on the endless one). And a cube turned against the wall has a
// corner 0.2m further out than its side. Both are put right here, for the player's cube and for ghosts.
import type * as THREE from 'three';
import type { BuiltTrack } from '../sim/tracktypes';
import { PLAYER_SIZE } from '../core/constants';

const SANE_M = 2.5; // the most the physics lets a cube past the edge is 1.55m (the endless road)
// DEV: `?wallfit=0` draws the cube where the physics has it, to see what this hides.
const OFF = import.meta.env.DEV && typeof location !== 'undefined' && new URLSearchParams(location.search).get('wallfit') === '0';

/** Moves a cube's DRAWN place (never its state) so its footprint stays inside the drawn edge, on the drawn surface. */
export function fitToRoad(at: THREE.Vector3, heading: number, track: BuiltTrack, index: number): void {
  const s = track.samples[index];
  if (!s || OFF) return;
  const c = Math.max(Math.hypot(s.right.x, s.right.z), 1e-6), rx = s.right.x / c, rz = s.right.z / c;
  const was = (at.x - s.x) * rx + (at.z - s.z) * rz; // metres across the road, level
  if (Math.abs(was) > s.width / 2 + SANE_M) return; // not this sample's road: a ghost's hint can be a fork or a level away, and a tilt forgives that where a move would not
  let d = was;
  const side = d >= 0 ? 1 : -1;
  if (!(side > 0 ? s.rightWallOpen : s.leftWallOpen)) {
    const a = Math.abs(-Math.sin(heading) * rx - Math.cos(heading) * rz); // how much the nose points across the road
    const reach = (PLAYER_SIZE / 2) * (a + Math.sqrt(Math.max(0, 1 - a * a))); // the footprint's reach across: half a cube square on, 0.71 at 45 degrees
    const over = Math.abs(d) + reach - (s.width / 2) * c;
    if (over > 0) { d -= side * over; at.x -= rx * side * over; at.z -= rz * side * over; }
  }
  at.y += (d / c - was * c) * s.right.y; // the physics' cross-slope term, replaced by the drawn ribbon's
}
