// Scattered trackside props (cactus, dead trees) - the igloo lives in
// igloo.ts. The game's own recipes throughout: flat-shaded primitives, colors
// BAKED into vertex colors, deterministic jitter, no textures or model files.
// Strictly cosmetic - nothing in sim/ knows props exist.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// cube.ts's frostJitter trick: deterministic, same facets every load.
function noise3(x: number, y: number, z: number): number {
  const s =
    Math.sin(x * 31.7 + y * 47.3 + z * 12.1) + Math.sin(x * 71.9 - z * 53.7 + y * 23.3) * 0.5;
  return s / 1.5;
}

// Bake a two-tone ramp + crystal relief into a geometry: color runs low->high
// with height, vertices get nudged along their normal by the noise so flat
// shading shows uneven facets instead of machine-perfect primitives.
// `curve` bends the height ramp: >1 keeps the low colour dominant and pushes
// the high colour up into a cap (a rock is stone with snow ON TOP, not a
// snowball - the linear ramp painted the whole boulder white, photographed).
function bake(geo: THREE.BufferGeometry, low: number, high: number, jitter: number, curve = 1): void {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  geo.computeBoundingBox();
  const { min, max } = geo.boundingBox!;
  const span = Math.max(1e-6, max.y - min.y);
  const colors = new Float32Array(pos.count * 3);
  const lowC = new THREE.Color(low);
  const highC = new THREE.Color(high);
  const c = new THREE.Color();
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const normal = geo.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const bump = noise3(v.x, v.y, v.z);
    n.fromBufferAttribute(normal, i).multiplyScalar(bump * jitter);
    pos.setXYZ(i, v.x + n.x, v.y + n.y, v.z + n.z);
    // Height carries the ramp, noise breaks it up so faces vary either side.
    const t = Math.pow(Math.min(1, Math.max(0, (v.y - min.y) / span + bump * 0.18)), curve);
    c.copy(lowC).lerp(highC, t);
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

// One shared material recipe per prop, the barrier's: white base so the baked
// vertex colors carry the hue, flat shaded, a little environment sheen.
function propMaterial(rough: number, env: number): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: rough,
    metalness: 0,
    flatShading: true,
    envMapIntensity: env,
  });
}

// A saguaro cactus: capsule trunk, two arms at different heights. Faceted the
// same way - chunky silhouette, no spines (texture-land, off style).
export function buildCactus(): THREE.Mesh {
  const parts: THREE.BufferGeometry[] = [];
  const trunk = new THREE.CapsuleGeometry(0.38, 2.4, 2, 7).toNonIndexed().translate(0, 1.55, 0);
  parts.push(trunk);
  for (const [side, h, lift] of [
    [1, 1.5, 1.1],
    [-1, 2.1, 0.8],
  ] as const) {
    const elbow = new THREE.CapsuleGeometry(0.24, 0.55, 2, 6)
      .toNonIndexed()
      .rotateZ(Math.PI / 2)
      .translate(side * 0.62, h, 0);
    const arm = new THREE.CapsuleGeometry(0.24, lift, 2, 6)
      .toNonIndexed()
      .translate(side * 0.95, h + lift / 2 + 0.1, 0);
    parts.push(elbow, arm);
  }
  const geo = mergeGeometries(parts);
  // Dusty desert green, sun-bleached toward the tips - keyed to sit in the
  // ember world's sunset light rather than read as lawn green.
  bake(geo, 0x2e5c38, 0x8fae62, 0.05);
  return new THREE.Mesh(geo, propMaterial(0.85, 0.4));
}

// A boulder cluster: one big faceted chunk shouldered by two smaller ones,
// partially buried. The same shapes serve both worlds - dark blue-grey stone
// ramping to a snowy white cap in trial, sun-baked red-brown rock in ember -
// because the ground plane needs WEIGHT, not more thin vertical props.
export function buildRock(snowy: boolean): THREE.Mesh {
  const parts: THREE.BufferGeometry[] = [];
  for (const [r, x, z, sy, sx, rot] of [
    [1.6, 0, 0, 0.7, 1.25, 0],
    [0.9, 1.9, 0.5, 0.85, 1, 2.1],
    [0.6, -1.4, 0.8, 0.9, 1.1, 4.4],
  ] as const) {
    const g = new THREE.DodecahedronGeometry(r, 0); // polyhedra are already non-indexed - three warns if asked twice
    g.scale(sx, sy, 1);
    g.rotateZ(0.16); // tilted strata - a level top read as a squashed box
    g.rotateY(rot);
    g.translate(x, r * sy * 0.5, z);
    parts.push(g);
  }
  const geo = mergeGeometries(parts);
  // Deep-dark stone (the ice world's bright sun lifts everything two stops -
  // a mid-navy rendered light grey) with a dusting on the crown, curve 4.5.
  if (snowy) bake(geo, 0x161f30, 0xb9c8d8, 0.3, 4.5);
  else bake(geo, 0x2a1a15, 0x8a5940, 0.3, 2);
  // env 0 like the trees: any sky-bake reflection washes dark stone pale.
  return new THREE.Mesh(geo, propMaterial(0.95, 0));
}

// A dried-up dead tree for the ember world: bare tapered trunk with a few
// gnarled branches, no leaves (Paul's spec - the cone pines read as alive).
// Brown-black, matte, built from low-seg cylinders bent at the joints.
export function buildDeadTree(): THREE.Mesh {
  const parts: THREE.BufferGeometry[] = [];
  // Every limb starts 0.15 BELOW its base point, so its root is buried in the
  // parent - branch bases floated free of the trunk once the trees grew
  // (photographed), and an embedded root forgives every joint.
  const limb = (r0: number, r1: number, len: number, x: number, y: number, z: number, tiltZ: number, rotY: number) => {
    const g = new THREE.CylinderGeometry(r1, r0, len, 5, 1).toNonIndexed();
    g.translate(0, len / 2 - 0.15, 0);
    g.rotateZ(tiltZ);
    g.rotateY(rotY);
    g.translate(x, y, z);
    parts.push(g);
  };
  limb(0.22, 0.13, 1.75, 0, 0.15, 0, 0.06, 0); // lower trunk
  limb(0.13, 0.05, 1.45, 0.1, 1.55, 0, -0.22, 0.4); // upper trunk, kinked
  // Branch bases sit ON the trunk axes (lower trunk leans +x at 0.06 rad, the
  // upper one at -0.22 rotated 0.4), not at eyeballed offsets.
  limb(0.09, 0.03, 1.1, 0.07, 1.2, 0, 0.9, 1.9); // low branch, off the lower trunk
  limb(0.07, 0.02, 0.9, 0.17, 1.9, -0.03, -0.95, 3.6); // mid branch, off the upper
  limb(0.06, 0.02, 0.8, 0.25, 2.3, -0.07, 0.55, 5.1); // high branch, off the upper
  limb(0.04, 0.015, 0.55, 0.17, 1.9, -0.03, 1.25, 2.6); // twig, same joint as mid
  const geo = mergeGeometries(parts);
  bake(geo, 0x1d130c, 0x4a3826, 0.04);
  return new THREE.Mesh(geo, propMaterial(1, 0));
}

