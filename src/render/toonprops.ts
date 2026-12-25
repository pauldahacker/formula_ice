// Trackside props in the CARTOON look (hatparts.ts): round shapes, three flat tones, an
// ink line. DEV look test for now (?scenery=1, scenery.ts); props.ts is what ships.
// A prop is two geometries, the paint (colours baked per vertex) and its ink hull, so a
// whole field of them is two instanced draws. Origin on the ground, metres.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hullOf } from './inkhull';
import { toneMap } from './hatparts';
import { buildDeadTree } from './props';

export type ToonProp = { paint: THREE.BufferGeometry; ink: THREE.BufferGeometry };
export type PropKind = 'cactus' | 'rock' | 'palm' | 'bush' | 'tree';
const INK_W = 0.022; // at scale 1; an instance's scale widens it, so big things carry a bolder line

let material: THREE.MeshToonMaterial | null = null;
export const toonMaterial = (): THREE.MeshToonMaterial => (material ??= new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toneMap() }));

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const Z = v(0, 0, 1);
const UP = v(0, 1, 0);
const lump = (x: number, y: number, z: number) => (Math.sin(x * 3.1 + y * 4.7 + 1.3) + Math.sin(z * 3.7 - y * 2.9) * 0.7) / 1.7;

/** One colour, position and normal only: what every part must look like to be merged. */
function painted(g: THREE.BufferGeometry, color: number): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  for (const name of Object.keys(out.attributes)) if (name !== 'position' && name !== 'normal') out.deleteAttribute(name);
  const c = new THREE.Color(color);
  const colors = new Float32Array(out.attributes.position.count * 3);
  for (let i = 0; i < colors.length; i += 3) colors.set([c.r, c.g, c.b], i);
  out.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return out;
}

/** A round tube through `path`. `radius(t)` may fall to zero to close an end; `squash` flattens it into a leaf; `ref` is any direction the tube never runs along. */
function tube(path: THREE.Vector3[], radius: (t: number) => number, ref: THREE.Vector3, radial = 9, rings = 8, squash = 1): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(path);
  const pos: number[] = [];
  const idx: number[] = [];
  const [side, lift, tan] = [v(0, 0, 0), v(0, 0, 0), v(0, 0, 0)];
  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    const c = curve.getPointAt(t);
    curve.getTangentAt(t, tan);
    side.crossVectors(tan, ref).normalize();
    lift.crossVectors(side, tan).normalize();
    const r = Math.max(0.002, radius(t));
    for (let j = 0; j < radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const [x, y] = [Math.cos(a) * r, Math.sin(a) * r * squash];
      pos.push(c.x + x * side.x + y * lift.x, c.y + x * side.y + y * lift.y, c.z + x * side.z + y * lift.z);
    }
  }
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * radial + j;
      const b = i * radial + ((j + 1) % radial);
      idx.push(a, a + radial, b, b, a + radial, b + radial); // side x lift = -tan: this order faces outward
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** A lumpy ball, smooth-shaded, stretched by (sx, sy, sz) and moved to `at`. */
function blob(r: number, at: THREE.Vector3, sx = 1, sy = 1, sz = 1, bumps = 0, detail = 1): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.attributes.position as THREE.BufferAttribute;
  const n = v(0, 0, 0);
  for (let i = 0; i < p.count; i++) {
    n.fromBufferAttribute(p, i).normalize();
    (g.attributes.normal as THREE.BufferAttribute).setXYZ(i, n.x, n.y, n.z);
    const d = r * (1 + bumps * lump(n.x + at.x, n.y, n.z + at.z));
    p.setXYZ(i, n.x * d * sx + at.x, n.y * d * sy + at.y, n.z * d * sz + at.z);
  }
  return g;
}

// A rounded end: full radius until `from`, then a quarter circle down to nothing.
const capped = (r: number, from = 0.8) => (t: number) => (t < from ? r : r * Math.sqrt(Math.max(0, 1 - ((t - from) / (1 - from)) ** 2)));

function cactus(): THREE.BufferGeometry[] {
  const GREEN = 0x3f8f4f; // deeper than lawn: the ember sun lifts every green two stops
  const parts = [painted(tube([v(0, -0.3, 0), v(0, 1.5, 0), v(0, 3.2, 0)], capped(0.42, 0.84), Z, 10, 10), GREEN)];
  for (const [side, h, rise] of [[1, 1.4, 1.2], [-1, 2.0, 0.8]]) {
    parts.push(painted(tube([v(side * 0.2, h, 0), v(side * 0.78, h, 0), v(side * 0.98, h + 0.3, 0), v(side * 0.98, h + 0.3 + rise, 0)], capped(0.24, 0.75), Z, 8, 9), GREEN));
  }
  parts.push(painted(blob(0.17, v(0, 3.2, 0), 1, 0.6, 1), 0xff6fa0)); // a flower on the crown
  return parts;
}

function rock(): THREE.BufferGeometry[] {
  const chunks: [number, number, number, number][] = [[1.5, 0, 0, 0.72], [0.9, 1.75, 0.4, 0.8], [0.6, -1.35, 0.75, 0.85]];
  return chunks.map(([r, x, z, sy], i) => painted(blob(r, v(x, r * sy * 0.42, z), 1.15, sy, 1, 0.13, i === 0 ? 2 : 1), 0xa5694a));
}

function palm(): THREE.BufferGeometry[] {
  const top = v(1.25, 4.5, 0);
  const parts = [painted(tube([v(0, -0.3, 0), v(0.2, 1.5, 0), v(0.65, 3.1, 0), top], (t) => 0.27 - 0.1 * t, Z, 8, 8), 0xa87545)];
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * Math.PI * 2 + 0.3;
    const out = (d: number, y: number) => v(top.x + Math.cos(a) * d, top.y + y, top.z + Math.sin(a) * d);
    // A frond: wide in the middle, pointed at both ends, flat, and it droops.
    parts.push(painted(tube([out(0, 0), out(0.9, 0.45), out(1.9, 0.2), out(2.7, -0.65)], (t) => 0.46 * Math.sin(Math.PI * t) ** 0.6, UP, 6, 7, 0.2), 0x3f9443));
  }
  for (const [x, z] of [[0.2, 0.1], [-0.12, 0.18], [0, -0.2]]) parts.push(painted(blob(0.17, v(top.x + x, top.y - 0.22, top.z + z)), 0x6b4423));
  return parts;
}

function bush(): THREE.BufferGeometry[] {
  const puffs: [number, number, number][] = [[0.7, 0, 0], [0.5, 0.62, 0.2], [0.46, -0.52, 0.3], [0.42, 0.1, -0.56]];
  return puffs.map(([r, x, z]) => painted(blob(r, v(x, r * 0.5, z), 1, 0.8, 1, 0.1), 0x6c8a3c));
}

const BUILD: Record<PropKind, () => THREE.BufferGeometry[]> = { cactus, rock, palm, bush, tree: () => [painted(buildDeadTree().geometry, 0x4a3323)] };

export function buildToonProp(kind: PropKind): ToonProp {
  const paint = mergeGeometries(BUILD[kind]());
  return { paint, ink: hullOf(paint, INK_W) };
}
