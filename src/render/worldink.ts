// DEV look test (?ink=world), nothing shipped: the cube's ink line (cubeink.ts) on the
// WORLD. Every mesh NAMED below gets a hull (inkhull.ts). The road and the landscape are
// open sheets with no inside to turn out, so they cannot take one; the rails carry the
// road's line. Widths are a quarter of the first try: Paul, 2026-12-17, "too thick for
// the objects, perfect for the ice cube and hat".
import * as THREE from 'three';
import { INK } from './hatparts';
import { hullOf } from './inkhull';

// Ink width in metres, by mesh name. A rail's triangles face inward (it is drawn double-sided), so its hull is flipped.
const WIDTH: Record<string, { w: number; flip?: boolean }> = { rail: { w: 0.022, flip: true }, prop: { w: 0.02 } };

export function inkWorld(scene: THREE.Scene): void {
  const inks: THREE.Mesh[] = [];
  scene.traverse((o) => {
    const rule = WIDTH[o.name];
    if (!rule) return;
    const mesh = o as THREE.Mesh;
    const hull = hullOf(mesh.geometry, rule.w, !!rule.flip);
    const many = o as THREE.InstancedMesh;
    const ink = many.isInstancedMesh ? new THREE.InstancedMesh(hull, INK, many.count) : new THREE.Mesh(hull, INK);
    if (many.isInstancedMesh) (ink as THREE.InstancedMesh).instanceMatrix = many.instanceMatrix; // the same placements
    ink.frustumCulled = mesh.frustumCulled;
    inks.push(ink);
  });
  scene.add(...inks);
}
