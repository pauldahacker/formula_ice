// Trackside decor: deterministic, terrain-snapped, strictly cosmetic. Both
// worlds scatter over the whole terrain - bare winter trees and sized igloos
// in trial, cactuses + the same dead trees in survival. Every decision is a
// hash of the spot - same world every load.
import * as THREE from 'three';
import type { BuiltTrack } from '../sim/track';
import type { TerrainSurface } from './terrain';
import { buildCactus, buildDeadTree } from './props';
import { buildIgloo } from './igloo';
import { createPlayerObject } from './cube';
import { deviceTier } from '../core/quality';

// Both worlds scatter over the WHOLE terrain (Paul: road-anchored props
// packed the corridor and left the back country dead): a jittered grid, one
// candidate per cell. Trial's winter is sparser than survival's desert.
const FIELD_GRID_M = 21;
const FIELD_RATE_SURVIVAL = 0.5;
const FIELD_RATE_TRIAL = 0.3;
// Igloo sizes vary per home (Paul): big landmarks down to outbuildings.
const IGLOO_MIN = 1.3;
const IGLOO_SPAN = 1.3; // scale = MIN + hash * SPAN, i.e. 1.3-2.6
const DENSITY = deviceTier() >= 1 ? 0.5 : 1; // weak devices halve the scatter

const hash01 = (a: number, b: number): number => {
  const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return x - Math.floor(x);
};

export type IglooSpot = { x: number; z: number; face: number; scale: number };

// ON or NEAR any road, coarsely - on forked maps the sibling branch is the
// one this catches.
function nearRoad(track: BuiltTrack, x: number, z: number, pad: number): boolean {
  for (let i = 0; i < track.samples.length; i += 3) {
    const s = track.samples[i];
    const dx = x - s.x;
    const dz = z - s.z;
    const keep = s.width / 2 + pad;
    if (dx * dx + dz * dz < keep * keep) return true;
  }
  return false;
}

// The homes around a lap, chosen BEFORE the terrain exists: the ground is
// flattened under each (createTerrain pads), so the pick only needs road
// clearance. Six anchors, each with its own size draw.
export function iglooSpots(track: BuiltTrack): IglooSpot[] {
  const samples = track.samples;
  const spots: IglooSpot[] = [];
  for (const anchor of [0.06, 0.22, 0.38, 0.54, 0.7, 0.86]) {
    const at = Math.floor(anchor * samples.length);
    const scale = IGLOO_MIN + hash01(at, 12) * IGLOO_SPAN;
    for (let d = 0; d < 60; d += 4) {
      const s = samples[(at + d) % samples.length];
      const side = hash01(at, 8) < 0.5 ? -1 : 1;
      const out = s.width / 2 + 8 + scale * 2.4;
      const x = s.x + s.right.x * side * out;
      const z = s.z + s.right.z * side * out;
      if (nearRoad(track, x, z, 4)) continue;
      spots.push({ x, z, face: Math.atan2(s.x - x, s.z - z), scale });
      break;
    }
  }
  return spots;
}

export function scatterProps(
  scene: THREE.Scene,
  track: BuiltTrack,
  terrain: TerrainSurface,
  survival: boolean,
  homes: IglooSpot[],
  lavaY = -Infinity
): void {
  const samples = track.samples;
  // Cliff faces rejected: a prop on a carve wall floats on one side.
  const flatEnough = (x: number, z: number): boolean => {
    const c = terrain.heightAt(x, z);
    return (
      Math.abs(terrain.heightAt(x + 1.4, z) - c) < 1.1 &&
      Math.abs(terrain.heightAt(x, z + 1.4) - c) < 1.1
    );
  };

  // ---- The scatter ----
  type Placement = { x: number; y: number; z: number; rot: number; scale: number };
  const lots: Record<string, Placement[]> = { a: [], b: [] };
  const consider = (x: number, z: number, seed: number) => {
    if (nearRoad(track, x, z, 2.5) || !flatEnough(x, z)) return;
    // Never inside an igloo's yard - a tree through a dome roof was real.
    for (const h of homes) if (Math.hypot(x - h.x, z - h.z) < h.scale * 3.2 + 1.5) return;
    const ground = terrain.heightAt(x, z);
    if (ground < lavaY + 1.5) return; // NEVER in the lava (photographed once)
    const kind = !survival || hash01(seed, 4) < 0.8 ? 'a' : 'b';
    // Cactuses run big; trees grew too (Paul) - up to full dead-oak height.
    const scale =
      kind === 'a' && survival ? 0.7 + hash01(seed, 5) * 2.3 : 1.2 + hash01(seed, 5) * 1.2;
    lots[kind].push({ x, y: ground - 0.12, z, rot: hash01(seed, 6) * Math.PI * 2, scale });
  };
  // Field pass, the terrain's own footprint (sizing rule mirrored from
  // createTerrain): one jittered candidate per grid cell.
  {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const smp of samples) {
      minX = Math.min(minX, smp.x); maxX = Math.max(maxX, smp.x);
      minZ = Math.min(minZ, smp.z); maxZ = Math.max(maxZ, smp.z);
    }
    const rate = (survival ? FIELD_RATE_SURVIVAL : FIELD_RATE_TRIAL) * DENSITY;
    let n = 0;
    for (let gx = minX - 70; gx <= maxX + 70; gx += FIELD_GRID_M) {
      for (let gz = minZ - 70; gz <= maxZ + 70; gz += FIELD_GRID_M) {
        n++;
        if (hash01(n, 1) > rate) continue; // sparse - gaps read as natural
        consider(
          gx + (hash01(n, 2) - 0.5) * FIELD_GRID_M * 0.9,
          gz + (hash01(n, 3) - 0.5) * FIELD_GRID_M * 0.9,
          n
        );
      }
    }
  }
  const instance = (template: THREE.Mesh, spots: Placement[]) => {
    if (spots.length === 0) return;
    const mesh = new THREE.InstancedMesh(template.geometry, template.material, spots.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    spots.forEach((p, i) => {
      q.setFromAxisAngle(up, p.rot);
      m.compose(new THREE.Vector3(p.x, p.y, p.z), q, new THREE.Vector3(p.scale, p.scale, p.scale));
      mesh.setMatrixAt(i, m);
    });
    scene.add(mesh);
  };
  instance(survival ? buildCactus() : buildDeadTree(), lots.a);
  if (survival) instance(buildDeadTree(), lots.b);
  if (import.meta.env.DEV) {
    console.debug(`[scatter] ${survival ? 'ember' : 'ice'}: ${lots.a.length}a + ${lots.b.length}b`);
  }

  // ---- The igloos: trial only, on the flat pads the terrain grew for them.
  if (survival) return;
  for (let k = 0; k < homes.length; k++) {
    const spot = homes[k];
    // Grounded on the LOWEST point under the footprint: the carve can
    // re-tilt a pad edge, and a centre-set igloo hovered (photographed).
    // Slightly nestled into the high side beats floating.
    let y = terrain.heightAt(spot.x, spot.z);
    for (let a = 0; a < 8; a++) {
      const r = spot.scale * 2.5;
      y = Math.min(y, terrain.heightAt(spot.x + Math.sin(a) * r, spot.z + Math.cos(a) * r));
    }
    const igloo = buildIgloo();
    igloo.scale.setScalar(spot.scale);
    igloo.position.set(spot.x, y - 0.2, spot.z);
    igloo.rotation.y = spot.face; // doorway (+z) toward the road
    scene.add(igloo);
    if (import.meta.env.DEV) {
      console.debug(`[scatter] igloo ${k}: ${spot.x.toFixed(0)},${y.toFixed(1)},${spot.z.toFixed(0)}`);
    }
    // The resident's ride, parked at the igloo's FLANK - at two of the three
    // homes, so spotting the one with a cube outside stays a small delight.
    // Toward-the-door put it on the tarmac once (photographed); each side is
    // clearance-checked and a cube with no clear spot simply stays home.
    if (hash01(k, 9) < 0.67) {
      for (const flank of [1.35, -1.35]) {
        const px = spot.x + Math.sin(spot.face + flank) * spot.scale * 2.7;
        const pz = spot.z + Math.cos(spot.face + flank) * spot.scale * 2.7;
        if (nearRoad(track, px, pz, 2)) continue;
        const parked = createPlayerObject();
        parked.traverse((o) => o.layers.set(0)); // ordinary lights, not the cube's layer
        parked.position.set(px, terrain.heightAt(px, pz) + 0.55, pz);
        parked.rotation.y = spot.face + hash01(k, 10);
        scene.add(parked);
        break;
      }
    }
  }
}
