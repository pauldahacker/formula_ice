// DEV look test (?scenery=1, ember world), nothing shipped: a lap that passes through
// PLACES. Paul, 2026-12-17: random cacti and rocks spread evenly read as "empty tracks
// with a bit of decor"; a player should come to say "a sharper turn at the big cactus,
// straight on to the water". So the lap is cut into ZONES, each with its own plants and
// its own density, plus LANDMARKS: one oasis (water, grass, a palm grove) and one giant
// cactus by the road. Deterministic like scatter.ts: every choice is a hash of the spot.
import * as THREE from 'three';
import type { BuiltTrack } from '../sim/track';
import type { TerrainSurface } from './terrain';
import { nearRoad } from './scatter';
import { buildToonProp, toonMaterial } from './toonprops';
import type { PropKind } from './toonprops';
import { INK, toneMap } from './hatparts';
import { deviceTier } from '../core/quality';

export type Oasis = { x: number; z: number; r: number };
const GRID_M = 13; // scatter.ts is 21: "rather empty"
const BACK_COUNTRY_M = 55; // further than this from any road, a third as much
const DENSITY = deviceTier() >= 2 ? 0.5 : 1;
const OFFSET = 0.1; // the start line sits inside a zone, not on a border
// What grows in each quarter of the lap, as [kind, share], and how full it is.
const ZONES: { rate: number; mix: [PropKind, number][] }[] = [
  { rate: 0.8, mix: [['cactus', 0.7], ['bush', 0.2], ['rock', 0.1]] }, // cactus flats
  { rate: 0.5, mix: [['bush', 0.75], ['rock', 0.25]] }, // open scrub round the oasis
  { rate: 0.8, mix: [['rock', 0.75], ['bush', 0.15], ['cactus', 0.1]] }, // boulder field
  { rate: 0.7, mix: [['tree', 0.6], ['bush', 0.3], ['rock', 0.1]] }, // dead wood
];
const SIZE: Record<PropKind, [min: number, span: number, foot: number]> = { cactus: [0.8, 1.4, 0.9], rock: [0.6, 1.3, 2.6], palm: [0.9, 0.6, 1.2], bush: [0.8, 1.2, 1.1], tree: [1.2, 1.2, 0.8] };

const hash01 = (a: number, b: number): number => {
  const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return x - Math.floor(x);
};
const sampleAt = (track: BuiltTrack, lap: number) => Math.floor((((OFFSET + lap) % 1) + 1) % 1 * track.samples.length);

/** Chosen BEFORE the ground exists, like the igloos: the terrain is flattened under it. In the middle of the second zone. */
export function oasisSpots(track: BuiltTrack): Oasis[] {
  const at = sampleAt(track, 1.5 / ZONES.length);
  const r = 7;
  for (let d = 0; d < 80; d += 4) {
    const s = track.samples[(at + d) % track.samples.length];
    for (const side of hash01(at, 8) < 0.5 ? [-1, 1] : [1, -1]) {
      const out = s.width / 2 + 9 + r * 2;
      const [x, z] = [s.x + s.right.x * side * out, s.z + s.right.z * side * out];
      if (!nearRoad(track, x, z, r * 2 + 4)) return [{ x, z, r }];
    }
  }
  return [];
}

export function scatterScenery(scene: THREE.Scene, track: BuiltTrack, terrain: TerrainSurface, oases: Oasis[], lavaY: number): void {
  const samples = track.samples;
  type Placement = { x: number; y: number; z: number; rot: number; scale: number };
  const lots: Record<PropKind, Placement[]> = { cactus: [], rock: [], palm: [], bush: [], tree: [] };
  const placed: { x: number; z: number; r: number }[] = [];
  const flatEnough = (x: number, z: number) => {
    const c = terrain.heightAt(x, z);
    return Math.abs(terrain.heightAt(x + 1.4, z) - c) < 1.1 && Math.abs(terrain.heightAt(x, z + 1.4) - c) < 1.1;
  };
  const place = (kind: PropKind, x: number, z: number, scale: number, seed: number): void => {
    const foot = SIZE[kind][2] * scale;
    if (nearRoad(track, x, z, 2 + foot) || !flatEnough(x, z)) return;
    const ground = terrain.heightAt(x, z);
    if (ground < lavaY + 1.5) return;
    for (const q of placed) if (Math.hypot(x - q.x, z - q.z) < foot + q.r + 0.6) return;
    for (const o of oases) if (Math.hypot(x - o.x, z - o.z) < o.r + foot) return; // nothing stands in the water
    placed.push({ x, z, r: foot });
    lots[kind].push({ x, y: ground - 0.1 * scale, z, rot: hash01(seed, 6) * Math.PI * 2, scale });
  };
  // The landmark first, so nothing else takes its place: one giant on the outside of zone one's middle.
  {
    const s = samples[sampleAt(track, 0.5 / ZONES.length)];
    for (const side of [1, -1]) {
      const before = lots.cactus.length;
      place('cactus', s.x + s.right.x * side * (s.width / 2 + 7), s.z + s.right.z * side * (s.width / 2 + 7), 4.2, 1);
      if (lots.cactus.length > before) break;
    }
  }
  let [minX, maxX, minZ, maxZ] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const s of samples) [minX, maxX, minZ, maxZ] = [Math.min(minX, s.x), Math.max(maxX, s.x), Math.min(minZ, s.z), Math.max(maxZ, s.z)];
  let n = 0;
  for (let gx = minX - 70; gx <= maxX + 70; gx += GRID_M) {
    for (let gz = minZ - 70; gz <= maxZ + 70; gz += GRID_M) {
      n++;
      const x = gx + (hash01(n, 2) - 0.5) * GRID_M * 0.9;
      const z = gz + (hash01(n, 3) - 0.5) * GRID_M * 0.9;
      // The zone is the nearest road's: its place on the lap, in quarters.
      let [near, best] = [0, Infinity];
      for (let i = 0; i < samples.length; i += 3) {
        const d = (x - samples[i].x) ** 2 + (z - samples[i].z) ** 2;
        if (d < best) [near, best] = [i, d];
      }
      const zone = ZONES[Math.floor(((((near / samples.length - OFFSET) % 1) + 1) % 1) * ZONES.length)];
      const grove = oases.some((o) => Math.hypot(x - o.x, z - o.z) < o.r * 4.5); // round the water it is palms, whatever the zone
      const mix: [PropKind, number][] = grove ? [['palm', 0.65], ['bush', 0.35]] : zone.mix;
      const rate = (grove ? 1 : zone.rate * (Math.sqrt(best) > BACK_COUNTRY_M ? 0.35 : 1)) * DENSITY;
      if (hash01(n, 1) > rate) continue;
      let roll = hash01(n, 4);
      const kind = (mix.find(([, share]) => (roll -= share) < 0) ?? mix[0])[0];
      place(kind, x, z, SIZE[kind][0] + hash01(n, 5) * SIZE[kind][1], n);
    }
  }
  const [m, q, up] = [new THREE.Matrix4(), new THREE.Quaternion(), new THREE.Vector3(0, 1, 0)];
  for (const kind of Object.keys(lots) as PropKind[]) {
    const spots = lots[kind];
    if (spots.length === 0) continue;
    const prop = buildToonProp(kind);
    const paint = new THREE.InstancedMesh(prop.paint, toonMaterial(), spots.length);
    spots.forEach((p, i) => paint.setMatrixAt(i, m.compose(new THREE.Vector3(p.x, p.y, p.z), q.setFromAxisAngle(up, p.rot), new THREE.Vector3(p.scale, p.scale, p.scale))));
    const ink = new THREE.InstancedMesh(prop.ink, INK, spots.length);
    ink.instanceMatrix = paint.instanceMatrix; // the same placements
    scene.add(paint, ink);
  }
  if (import.meta.env.DEV) console.debug('[scenery]', Object.entries(lots).map(([k, l]) => `${l.length} ${k}`).join(', '));
  for (const o of oases) scene.add(pond(o, terrain));
}

/** Water on its flattened pad, grass round it, an ink line where they meet. Edges wander: a perfect circle of lawn read as pasted on. */
function pond(o: Oasis, terrain: TerrainSurface): THREE.Group {
  const sheet = (radius: (a: number) => number, color: number, lift: number, basic = false) => {
    const shape = new THREE.Shape(Array.from({ length: 48 }, (_, i) => (i / 48) * Math.PI * 2).map((a) => new THREE.Vector2(Math.cos(a) * radius(a), Math.sin(a) * radius(a))));
    const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), basic ? new THREE.MeshBasicMaterial({ color }) : new THREE.MeshToonMaterial({ color, gradientMap: toneMap() }));
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = lift;
    return mesh;
  };
  const shore = (a: number) => o.r * (1 + 0.1 * Math.sin(2 * a + 0.5) + 0.05 * Math.sin(5 * a));
  const group = new THREE.Group();
  group.position.set(o.x, terrain.heightAt(o.x, o.z), o.z);
  group.add(sheet((a) => o.r * (1.6 + 0.22 * Math.sin(3 * a + 1) + 0.1 * Math.sin(7 * a)), 0x5f9440, 0.05)); // grass
  group.add(sheet((a) => shore(a) + 0.12, 0x161020, 0.09, true)); // the ink line: a slightly bigger dark sheet under the water
  group.add(sheet(shore, 0x45b8dc, 0.13)); // water
  group.add(sheet((a) => shore(a) * 0.55, 0x86d9f0, 0.15)); // a paler middle: depth, in one flat tone
  return group;
}
