// THE JELLYFISH of the endless road's sky, made properly (Paul, 2026-12-21: they "look cool in principle, but are
// executed in a cheap, undetailed, and lazy fashion"). It was half a ball with seven straight threads. Now, in two
// pieces because one is glass and one is not:
//  - THE BELL: a dome turned on a lathe with a real wall (an outer skin, a lip curled under, an inner skin), its rim
//    cut into sixteen scallops, see-through with only its edges showing, striped from crown to rim.
//  - THE BODY inside and under it: a stomach and four lobes showing through the crown, four frilled arms that hang
//    twisting from the middle, sixteen thin tentacles of different lengths from the rim, and a bead of light on the
//    rim over each.
// Both PULSE together (the bell draws in from the rim up, as a jellyfish swims) and everything under the bell SWAYS
// more the further down it hangs (render/liquid.ts `pulse`, `sway`). About 5,000 triangles: there are a few dozen in sight.
// The same builder makes the FISH of the schools: a drop with a forked tail, which swims by bending (`swim`).
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ParametricGeometry } from 'three/examples/jsm/geometries/ParametricGeometry.js';

const draw = (a: number, b: number): number => { const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return x - Math.floor(x); };
/** Several shapes as one, INDEXED: a school is two thousand fish and unshared corners were four million vertices a frame. */
export const merged = (parts: THREE.BufferGeometry[]) => mergeGeometries(parts.map((g) => (g.deleteAttribute('uv'), g)))!;

/** The bell: unit radius at the rim, its crown 0.8 up, a lip curled under, scalloped. Keeps its uv (the stripes run round it). */
export function jellyBell(round = 48, steps = 12): THREE.BufferGeometry {
  const outer = Array.from({ length: steps + 1 }, (_, k) => { const a = (k / steps) * Math.PI / 2; return new THREE.Vector2(Math.sin(a), Math.cos(a) * 0.8); });
  const lip = [new THREE.Vector2(1.02, -0.07), new THREE.Vector2(0.95, -0.13), new THREE.Vector2(0.86, -0.08)];
  const half = steps / 2, inner = Array.from({ length: half + 1 }, (_, k) => { const a = ((half - k) / half) * Math.PI / 2; return new THREE.Vector2(Math.sin(a) * 0.84, Math.cos(a) * 0.66 - 0.02); });
  const bell = new THREE.LatheGeometry([...outer, ...lip, ...inner], round);
  const p = bell.getAttribute('position');
  for (let i = 0; i < p.count; i++) { // sixteen scallops, only near the rim
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), near = Math.max(0, 1 - Math.abs(y + 0.03) / 0.3), k = 1 + 0.07 * near * Math.cos(Math.atan2(z, x) * 16);
    p.setXYZ(i, x * k, y - 0.05 * near * (1 - Math.cos(Math.atan2(z, x) * 16)), z * k);
  }
  bell.computeVertexNormals();
  return bell;
}

/** A frilled arm: a strip hanging 2.6 down from near the middle, twisting, narrowing, its edges ruffled. */
function arm(t: number, low: boolean): THREE.BufferGeometry {
  const a0 = (t / 4) * Math.PI * 2 + 0.4;
  return new ParametricGeometry((u, v, out) => {
    const twist = a0 + u * (3.2 + draw(t, 3)), w = (v - 0.5) * 0.34 * (1 - 0.65 * u), ruffle = Math.sin(u * 30 + t) * 0.07 * Math.abs(v - 0.5) * 2 * (1 - u * 0.5);
    const cx = Math.cos(a0) * 0.16 * (1 - u), cz = Math.sin(a0) * 0.16 * (1 - u);
    out.set(cx + Math.cos(twist) * w - Math.sin(twist) * ruffle, 0.3 - u * (2.3 + 0.6 * draw(t, 5)), cz + Math.sin(twist) * w + Math.cos(twist) * ruffle);
  }, low ? 14 : 26, low ? 2 : 4);
}

/** Everything that is not the bell: stomach, lobes, arms, tentacles, rim beads. */
export function jellyBody(low = false): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [new THREE.SphereGeometry(0.26, 12, 8).scale(1, 0.7, 1).translate(0, 0.42, 0)];
  for (let t = 0; t < 4; t++) {
    const a = (t / 4) * Math.PI * 2 + 0.4 + Math.PI / 4;
    parts.push(new THREE.TorusGeometry(0.15, 0.05, low ? 4 : 6, low ? 8 : 14).rotateX(Math.PI / 2).translate(Math.cos(a) * 0.4, 0.5, Math.sin(a) * 0.4), arm(t, low));
  }
  for (let t = 0; t < 16; t++) {
    const a = (t / 16) * Math.PI * 2, len = 2.2 + 3.2 * draw(t, 1) ** 2, r = 0.93;
    const pts = Array.from({ length: 8 }, (_, k) => { const d = k / 7, curl = Math.sin(d * 5 + t) * 0.16 * d; return new THREE.Vector3(Math.cos(a) * (r - 0.1 * d) + Math.cos(a + 1.6) * curl, -0.08 - d * len, Math.sin(a) * (r - 0.1 * d) + Math.sin(a + 1.6) * curl); });
    parts.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), low ? 8 : 18, 0.02 + 0.012 * draw(t, 2), low ? 3 : 4), new THREE.SphereGeometry(0.055, low ? 4 : 6, low ? 2 : 4).translate(Math.cos(a) * 0.98, -0.06, Math.sin(a) * 0.98));
  }
  return merged(parts);
}

/** A fish: a drop 2 long with its head toward +z, and a forked tail. */
export function fish(low = false): THREE.BufferGeometry {
  const body = new THREE.LatheGeometry(Array.from({ length: low ? 6 : 8 }, (_, k) => { const d = k / (low ? 5 : 7); return new THREE.Vector2(Math.sin(d * Math.PI) ** 0.5 * (0.34 - 0.23 * d) + 0.004, 1 - d * 1.75); }), low ? 6 : 12).rotateX(Math.PI / 2).scale(0.55, 1, 1);
  const fluke = (s: number) => new THREE.SphereGeometry(0.3, low ? 4 : 6, low ? 3 : 4).scale(0.08, 0.5, 1.15).rotateX(s * 0.6).translate(0, s * 0.17, -0.9); // rooted in the tail's end
  const fin = new THREE.SphereGeometry(0.2, low ? 4 : 6, low ? 3 : 4).scale(0.07, 0.55, 1.1).rotateX(-0.35).translate(0, 0.27, 0.12);
  return merged([body, fluke(1), fluke(-1), fin]);
}
