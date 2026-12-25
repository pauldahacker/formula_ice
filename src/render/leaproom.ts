// ROOM FOR THE LEAP (sim/jellyleap.ts, core/endlesssecret.ts): the world is stood by chance and knew nothing of the giant
// jellyfish, so weeds grew where the cube flies and a hoop filled the screen on the way home. Nothing is stood about the
// bell, on the side the camera watches it from, nor on the line the cube comes home by.
import type { TrackSample } from '../sim/tracktypes';
import { leapAt, EDGE_M, HIT_AT, HOME_AT, LAND_M, LEAP_END } from '../sim/jellyleap';
import { MAX_SPEED } from '../core/constants';

const ABOUT_M = 48, ASIDE_M = 16, BY_M = 9; // clear round the bell; its middle, toward the camera; clear beside the way home (the camera follows on it)

/** Whether a thing `size` metres about (x, y, z) stands in the leap's way. */
export function leapRoom(S: TrackSample[], from: number): (x: number, y: number, z: number, size: number) => boolean {
  const e = S[from - EDGE_M * 2], land = S[from + LAND_M * 2], flat = Math.hypot(e.tangent.x, e.tangent.z);
  const ax = -e.tangent.x / flat, az = -e.tangent.z / flat, dx = land.x - e.x, dz = land.z - e.z;
  const home = { back: -(dx * ax + dz * az), up: land.y - e.y }, across = dx * az - dz * ax; // the side is UP x away: (az, -ax)
  const at = (t: number, k: number): [number, number, number] => { const l = leapAt(t, home, MAX_SPEED); return [e.x + ax * l.away + az * across * k, e.y + l.up, e.z + az * l.away - ax * across * k]; };
  const bell = at(HIT_AT, 0), bx = bell[0] + az * ASIDE_M, bz = bell[2] - ax * ASIDE_M;
  const way = Array.from({ length: 60 }, (_, i) => { const k = i / 59; return at(HOME_AT + (LEAP_END - HOME_AT) * k, k * k * (3 - 2 * k)); });
  return (x, y, z, size) => Math.hypot(x - bx, z - bz) < ABOUT_M + Math.min(size, 40) || way.some((w) => Math.hypot(x - w[0], y - w[1], z - w[2]) < BY_M + size * 1.1);
}
