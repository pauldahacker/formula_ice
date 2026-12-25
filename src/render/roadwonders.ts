// THE STRANGER THINGS in the endless road's sky (render/roadscenery.ts stands them; Paul,
// 2026-12-19, after the first liquid world: "go even crazier with the world, have even more
// random objects in the sky"; and before it, "shapes and things that could never exist in the
// real world"). Still nothing with a point or a flat face. The kinds:
//  - WORLDS IN GLASS: a great bubble with a ball of liquid, its ring and a moon inside it.
//  - ORBITS: a ball of liquid with small moons standing round it on a tilted ring.
//  - COILS, turning on themselves like a screw, and RIBBONS with one side (a Mobius band).
//  - SCHOOLS: a few dozen small fish strung out along a wandering line, swimming on the spot.
//  - JELLYFISH (render/jellyfish.ts): a glass bell that pulses, and under it arms and tentacles that sway.
//  - GIANTS: an arc, a knot or a cluster a hundred metres and more across, far enough off
//    that the haze has half taken it. They are what makes the world deep.
// Each on its own tide along the road, like everything else. PURELY COSMETIC, stills only.
import * as THREE from 'three';
import { ParametricGeometry } from 'three/examples/jsm/geometries/ParametricGeometry.js';
import type { TrackSample } from '../sim/tracktypes';
import { liquid } from './liquid';
import { jellyBell, jellyBody, fish } from './jellyfish';

export type Batch = { geo: THREE.BufferGeometry; /** The same shape with fewer triangles, for when it is small on screen (render/sight.ts). */ low?: THREE.BufferGeometry; mat: THREE.Material; dim: number; at: THREE.Matrix4[]; tint: number[]; /** Each instance's square's draw: which worlds it stands in. */ cell: number[] };
/** What roadscenery.ts hands a kind so it can stand things: see there for each. */
export type Stage = {
  floorY: number;
  batch(geo: THREE.BufferGeometry, mat: THREE.Material, dim?: number, last?: boolean, low?: THREE.BufferGeometry): Batch;
  stand(b: Batch, x: number, y: number, z: number, sx: number, sy: number, sz: number, tint: number, aim?: THREE.Vector3, from?: THREE.Vector3): void;
  clear(x: number, y0: number, y1: number, z: number, r: number, self?: number): boolean;
  hue(u: number): number;
  tide(u: number, swells: number, phase: number): number;
};
/** One step along the road: its number, its sample, how far through the sequence, a point `lat` metres across, a side by chance. */
export type Here = { n: number; i: number; s: TrackSample; u: number; half: number; across(lat: number): THREE.Vector3; side(k: number): number };

export const rand = (a: number, b: number): number => { const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return x - Math.floor(x); };
const Z = new THREE.Vector3(0, 0, 1), UP = new THREE.Vector3(0, 1, 0);
const anyWay = (n: number, k: number) => new THREE.Vector3(rand(n, k) - 0.5, rand(k, n + 1) - 0.5, rand(n + 2, k) - 0.5).normalize();

/** A spring five turns tall, standing on its middle. */
function coil(steps = 220, round = 10): THREE.BufferGeometry {
  const pts = Array.from({ length: 81 }, (_, k) => { const a = (k / 80) * Math.PI * 10; return new THREE.Vector3(Math.cos(a), (k / 80 - 0.5) * 3.4, Math.sin(a)); });
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), steps, 0.14, round);
}
/** A band with a half twist in it: one side, one edge. */
function ribbon(): THREE.BufferGeometry {
  return new ParametricGeometry((u, v, out) => {
    const a = u * Math.PI * 2, w = (v - 0.5) * 0.7;
    out.set((1 + w * Math.cos(a / 2)) * Math.cos(a), w * Math.sin(a / 2), (1 + w * Math.cos(a / 2)) * Math.sin(a));
  }, 96, 8);
}
export function createWonders(st: Stage): { at(h: Here): void } {
  const ball = new THREE.SphereGeometry(1, 24, 16), light = new THREE.SphereGeometry(1, 14, 9);
  const glass = st.batch(ball, liquid({ glass: true, rim: 0.55 }), 0.7, true, light);
  const cores = st.batch(ball, liquid({ wobble: 0.04 }), 0.5, false, light);
  const rings = st.batch(new THREE.TorusGeometry(1, 0.035, 8, 72), liquid(), 0.5, false, new THREE.TorusGeometry(1, 0.035, 4, 40));
  const coils = st.batch(coil(), liquid({ spin: 0.5, bands: 14 }), 0.5, false, coil(100, 5));
  const ribbons = st.batch(ribbon(), liquid({ spin: 0.25 }, { side: THREE.DoubleSide }), 0.5);
  const school = st.batch(fish(), liquid({ swim: 0.22 }), 0.55, false, fish(true));
  // A jellyfish is two things in one place (render/jellyfish.ts): what is inside and under the bell, and the bell, which is glass.
  const bodies = st.batch(jellyBody(), liquid({ pulse: 0.2, sway: 0.03 }, { side: THREE.DoubleSide }), 0.5, false, jellyBody(true));
  const bells = st.batch(jellyBell(), liquid({ glass: true, rim: 0.6, pulse: 0.2, bands: 16 }, { side: THREE.DoubleSide }), 0.75, true, jellyBell(24));
  const farArcs = st.batch(new THREE.TorusGeometry(1, 0.07, 12, 96), liquid({ bands: 9 }), 0.45);
  const farKnots = st.batch(new THREE.TorusKnotGeometry(1, 0.17, 200, 14, 3, 4), liquid({ spin: 0.06, bands: 16 }), 0.45);

  return {
    at({ n, i, s, u, half, across, side }) {
      const strange = st.tide(u, 3, 0.45), alive = st.tide(u, 4, 0.2), far = st.tide(u, 2, 0.05);
      // A WORLD IN GLASS, or AN ORBIT: a ball of liquid with its ring and moons, the first inside a bubble.
      if (n % 6 === 1 && rand(n, 50) < 0.25 + strange * 0.55) {
        const R = 9 + rand(n, 51) * 18, p = across(side(52) * (half + 34 + R + rand(n, 53) * 230)), y = s.y - 25 + rand(n, 54) * 80, tint = st.hue(u * 3 + rand(n, 55)), tilt = anyWay(n, 56);
        if (st.clear(p.x, y - 2.4 * R, y + 2.4 * R, p.z, 2.4 * R, i)) {
          const bottled = rand(n, 57) < 0.5, core = bottled ? R * 0.42 : R * 0.6, orbit = bottled ? R * 0.72 : R * 1.9;
          if (bottled) st.stand(glass, p.x, y, p.z, R, R, R, st.hue(u * 3 + 0.5));
          st.stand(cores, p.x, y, p.z, core, core, core, tint);
          st.stand(rings, p.x, y, p.z, orbit, orbit, orbit, st.hue(u * 3 + 0.3), tilt, Z);
          const a1 = new THREE.Vector3().crossVectors(tilt, UP).normalize(), a2 = new THREE.Vector3().crossVectors(tilt, a1);
          for (let k = 0; k < (bottled ? 1 : 4); k++) {
            const a = rand(n, k + 58) * 6.283, m = core * (0.16 + rand(n, k + 62) * 0.2);
            st.stand(cores, p.x + (a1.x * Math.cos(a) + a2.x * Math.sin(a)) * orbit, y + (a1.y * Math.cos(a) + a2.y * Math.sin(a)) * orbit, p.z + (a1.z * Math.cos(a) + a2.z * Math.sin(a)) * orbit, m, m, m, st.hue(u * 3 + 0.6 + k * 0.1));
          }
        }
      }
      // COILS and RIBBONS, turning.
      if (n % 6 === 4 && rand(n, 66) < 0.2 + strange * 0.6) {
        const R = 5 + rand(n, 67) * 13, p = across(side(68) * (half + 30 + R + rand(n, 69) * 220)), y = s.y - 20 + rand(n, 70) * 75;
        if (st.clear(p.x, y - 2 * R, y + 2 * R, p.z, 2 * R, i)) st.stand(rand(n, 71) < 0.5 ? coils : ribbons, p.x, y, p.z, R, R, R, st.hue(u * 2 + rand(n, 72)), anyWay(n, 73));
      }
      // A SCHOOL: small drops strung along a line that wanders.
      if (n % 8 === 2 && rand(n, 74) < 0.2 + alive * 0.7) {
        const p = across(side(75) * (half + 14 + rand(n, 76) * 120)), y = s.y + 4 + rand(n, 77) * 40, dir = anyWay(n, 78).setY(0).normalize(), tint = st.hue(u * 4 + rand(n, 79));
        for (let k = 0; k < 18; k++) {
          const t = (k - 9) * 3.2, sway = Math.sin(k * 0.45 + n) * 6, r = 0.5 + rand(n, k + 80) * 0.8;
          const x = p.x + dir.x * t - dir.z * sway + (rand(k, n + 81) - 0.5) * 5, z = p.z + dir.z * t + dir.x * sway + (rand(k, n + 82) - 0.5) * 5, fy = y + Math.sin(k * 0.3) * 4 + (rand(n, k + 83) - 0.5) * 4;
          if (st.clear(x, fy - 2, fy + 2, z, 2, i)) st.stand(school, x, fy, z, r * 1.5, r * 1.5, r * 1.5, tint, dir, Z);
        }
      }
      // JELLYFISH, one or a drift of them.
      if (n % 7 === 6 && rand(n, 84) < 0.2 + alive * 0.65) {
        const p = across(side(85) * (half + 22 + rand(n, 86) * 210)), y = s.y - 10 + rand(n, 87) * 70;
        for (let k = 0; k < 1 + Math.floor(rand(n, 88) * 4); k++) {
          const R = 3.5 + rand(n, k + 89) ** 2 * 20, x = p.x + (rand(n, k + 92) - 0.5) * 60, z = p.z + (rand(k + 95, n) - 0.5) * 60, jy = y + (rand(n, k + 98) - 0.5) * 30;
          if (!st.clear(x, jy - 5.5 * R, jy + R, z, 1.5 * R, i)) continue;
          const tint = st.hue(u * 3 + k * 0.13 + 0.7), lean = anyWay(n, k + 101).setY(3).normalize();
          st.stand(bodies, x, jy, z, R, R, R, tint, lean);
          st.stand(bells, x, jy, z, R, R, R, tint, lean);
        }
      }
      // GIANTS, half lost in the haze.
      if (n % 30 === 9 && rand(n, 104) < 0.45 + far * 0.5) {
        const R = 110 + rand(n, 105) * 130, p = across(side(106) * (half + 150 + R * 0.5 + rand(n, 107) * 200)), tint = st.hue(u * 2 + rand(n, 108));
        if (rand(n, 109) < 0.6) { if (st.clear(p.x, st.floorY, st.floorY + R * 1.1, p.z, R * 1.1, i)) st.stand(farArcs, p.x, st.floorY - R * 0.25, p.z, R, R, R, tint, new THREE.Vector3(Math.cos(n), 0, Math.sin(n)), Z); }
        else if (st.clear(p.x, s.y - R, s.y + 2 * R, p.z, 1.3 * R, i)) st.stand(farKnots, p.x, s.y + 30 + R * 0.5, p.z, R * 0.6, R * 0.6, R * 0.6, tint, anyWay(n, 110));
      }
    },
  };
}
