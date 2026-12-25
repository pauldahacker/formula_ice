// The hats, built in code from hatparts.ts. A hat is a Group whose origin sits on the
// middle of the cube's top face, +z the cube's front. Three for now: the look test.
// Every hat starts with a SEAT, a short collar going down into the cube: the ice is
// bumpy, and without it daylight shows under the brim.
import * as THREE from 'three';
import { part, lathe, sweep, ring, HAT_SCALE } from './hatparts';

export type HatKind = 'witch' | 'straw' | 'santa';
export const HAT_KINDS: HatKind[] = ['witch', 'straw', 'santa'];

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

function witch(): THREE.Group {
  const FELT = 0x35264f;
  const g = new THREE.Group();
  g.add(part(lathe([[0.3, -0.12], [0.31, 0], [0.68, 0], [0.71, 0.022], [0.67, 0.045], [0.33, 0.085], [0, 0.085]]), FELT));
  // The cone leans and curls at the tip: a straight one reads as a traffic cone.
  g.add(part(sweep([v(0, 0.06, 0), v(0, 0.42, 0), v(0.07, 0.74, 0), v(0.25, 0.95, 0)], 0.33, 0.012, 14, 0.05), FELT));
  g.add(part(lathe([[0.332, 0.08], [0.345, 0.09], [0.292, 0.2], [0.272, 0.2]]), 0xff8a1f));
  const buckle = part(new THREE.BoxGeometry(0.14, 0.11, 0.035), 0xffd24a);
  buckle.position.set(0, 0.142, 0.318);
  buckle.rotation.x = -0.42;
  g.add(buckle);
  g.rotation.z = -0.09;
  return g;
}

function straw(): THREE.Group {
  const g = new THREE.Group();
  const body = lathe([[0.35, -0.12], [0.36, 0], [0.78, 0], [0.805, 0.02], [0.77, 0.036], [0.4, 0.052], [0.386, 0.07], [0.376, 0.24], [0.34, 0.31], [0.24, 0.356], [0, 0.372]]);
  // A brim that sags and waves a little: a perfect disc is a plate.
  const p = body.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const out = Math.max(0, (Math.hypot(p.getX(i), p.getZ(i)) - 0.4) / 0.4);
    if (out > 0) p.setY(i, p.getY(i) + Math.sin(Math.atan2(p.getZ(i), p.getX(i)) * 2 + 0.6) * 0.04 * out - 0.03 * out * out);
  }
  body.computeVertexNormals();
  g.add(part(body, 0xe9c46a));
  g.add(part(lathe([[0.388, 0.058], [0.402, 0.068], [0.394, 0.15], [0.378, 0.15]]), 0xd8342b));
  return g;
}

function santa(): THREE.Group {
  const WHITE = 0xf6f8ff;
  const FUR = 0.95; // nearly all self-lit: snow on the menu, no lamp in a race (hatparts.ts `own`)
  const g = new THREE.Group();
  const trim = part(ring(0.355, 0.098), WHITE, FUR);
  trim.rotation.x = Math.PI / 2;
  trim.position.y = 0.09;
  g.add(trim);
  g.add(part(lathe([[0.3, -0.12], [0.32, 0.09]]), WHITE, FUR)); // the seat
  // A tall cone that leans, the tip nodding over. It flopped right over and hung at first: Paul, 2026-12-17, "the curve looks quite bad".
  const TIP = v(0.22, 0.82, 0); // with the pom, no taller than the witch
  g.add(part(sweep([v(0, 0.08, 0), v(0.01, 0.36, 0), v(0.07, 0.62, 0), TIP], 0.34, 0.05), 0xd62828));
  const pom = part(new THREE.SphereGeometry(0.115, 20, 14), WHITE, FUR);
  pom.position.copy(TIP).add(v(0.05, 0.03, 0));
  g.add(pom);
  return g;
}

const BUILD: Record<HatKind, () => THREE.Group> = { witch, straw, santa };
export const isHat = (s: string | null): s is HatKind => !!s && s in BUILD;

export function createHat(kind: HatKind): THREE.Group {
  const hat = new THREE.Group();
  hat.name = 'hat'; // cubecut.ts leaves it whole
  hat.add(BUILD[kind]());
  hat.scale.setScalar(HAT_SCALE);
  return hat;
}
