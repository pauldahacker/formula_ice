// The landscape around the track: one big plane, displaced by seeded noise,
// carved flat under the road, and painted with a baked texture.
import * as THREE from 'three';
import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js';
import type { BuiltTrack } from '../sim/track';
import { TERRAIN_STYLE } from './terrainstyle';
import { bakeTerrainTexture } from './terrainbake';
import { carveTerrainAlongTrack } from './terraincarve';

// Re-exported so importers (effects.ts reads sunDirection) keep one place to
// ask about the landscape.
export { TERRAIN_STYLE };

// What the landscape hands back: its baked texture, and the projection that
// puts any other world-space mesh onto the same pixels. The road takes both, so
// the tarmac is literally cut from the picture of the ground it runs over.
export type TerrainSurface = {
  texture: THREE.CanvasTexture;
  world: { x0: number; z0: number; size: number }; // texture footprint (trails.ts draws into the bake)
  /** Carved ground height at a world point - what props stand on. */
  heightAt(x: number, z: number): number;
  /** The unlit ground material - its color multiplier is survival dusk's one way in. */
  material: THREE.MeshBasicMaterial;
  /** Overwrites a WORLD-SPACE geometry's uv so it samples the landscape where it stands. */
  projectUv(geometry: THREE.BufferGeometry): void;
};

/** A flat circular shelf blended into the hills - what an igloo stands on. */
export type TerrainPad = { x: number; z: number; r: number };

export function createTerrain(scene: THREE.Scene, track: BuiltTrack, pads: TerrainPad[] = []): TerrainSurface {
  const S = TERRAIN_STYLE;
  // Fit the plane to the track's footprint, so a large map never runs off the
  // edge of the world: centered on the track, never smaller than worldSize.
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const s of track.samples) {
    minX = Math.min(minX, s.x); maxX = Math.max(maxX, s.x);
    minZ = Math.min(minZ, s.z); maxZ = Math.max(maxZ, s.z);
  }
  const size = Math.max(S.worldSize, maxX - minX + 2 * S.margin, maxZ - minZ + 2 * S.margin);
  const geometry = new THREE.PlaneGeometry(size, size, S.gridSize - 1, S.gridSize - 1);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate((minX + maxX) / 2, 0, (minZ + maxZ) / 2);

  // Height field from layered noise.
  const perlin = new ImprovedNoise();
  const vertices = geometry.attributes.position.array as Float32Array;
  for (let i = 0; i < S.gridSize * S.gridSize; i++) {
    const x = i % S.gridSize;
    const y = Math.floor(i / S.gridSize);
    let height = 0;
    let scale = S.baseScale;
    let amp = 1;
    for (let o = 0; o < S.octaves; o++) {
      const n = perlin.noise(x / scale, y / scale, S.seed);
      height += (S.ridged ? Math.abs(n) : (n + 1) / 2) * amp;
      scale *= 3;
      amp *= 2;
    }
    vertices[i * 3 + 1] = height * S.maxHeight - S.drop;
  }

  // VERY TALL mountains (Paul, twice: sparse -> a whole range), grown in
  // before the carve so the road always wins; spots kept clear of every road
  // sample and every pad, so no igloo spawns against a mountainside.
  {
    const h01 = (a: number) => {
      const v = Math.sin(a * 127.1 + 311.7) * 43758.5453;
      return v - Math.floor(v);
    };
    const cX = (minX + maxX) / 2;
    const cZ = (minZ + maxZ) / 2;
    const gMinX0 = cX - size / 2;
    const gMinZ0 = cZ - size / 2;
    const stepW = size / (S.gridSize - 1);
    let placed = 0;
    for (let k = 1; k <= 140 && placed < 7; k++) {
      const px = gMinX0 + (0.06 + h01(k * 3) * 0.88) * size;
      const pz = gMinZ0 + (0.06 + h01(k * 3 + 1) * 0.88) * size;
      const sigma = 38 + h01(k * 7) * 26;
      let clear = true;
      // Clearance grows with the shoulders: no massif bulging the corridor.
      for (let i = 0; i < track.samples.length && clear; i += 4) {
        const smp = track.samples[i];
        if (Math.hypot(px - smp.x, pz - smp.z) < 60 + sigma * 0.5) clear = false;
      }
      for (const pad of pads) {
        if (Math.hypot(px - pad.x, pz - pad.z) < 55) clear = false;
      }
      if (!clear) continue;
      placed++;
      const amp = 45 + h01(k * 3 + 2) * 40; // 45-85: ~12x the dunes
      const reach = sigma * 3;
      const cells = Math.ceil(reach / stepW);
      const ci = Math.round((px - gMinX0) / stepW);
      const cj = Math.round((pz - gMinZ0) / stepW);
      for (let j = Math.max(0, cj - cells); j <= Math.min(S.gridSize - 1, cj + cells); j++) {
        for (let i = Math.max(0, ci - cells); i <= Math.min(S.gridSize - 1, ci + cells); i++) {
          const dx = gMinX0 + i * stepW - px;
          const dz = gMinZ0 + j * stepW - pz;
          const d2 = dx * dx + dz * dz;
          if (d2 > reach * reach) continue;
          vertices[(j * S.gridSize + i) * 3 + 1] += amp * Math.exp(-d2 / (2 * sigma * sigma));
        }
      }
    }
  }

  carveTerrainAlongTrack(geometry, track);

  // Flatten the pads AFTER the carve: a pad cut first was simply re-buried by
  // it (photographed - an igloo half-sunk in the corridor wall). Cutting
  // second, the pad wins the hillside; near the road it fades out instead.
  const gMinX = (minX + maxX) / 2 - size / 2;
  const gMinZ = (minZ + maxZ) / 2 - size / 2;
  const step = size / (S.gridSize - 1);
  const roadClear = (x: number, z: number): number => {
    let best = Infinity;
    for (let k = 0; k < track.samples.length; k += 3) {
      const t = track.samples[k];
      const d = Math.hypot(x - t.x, z - t.z) - t.width / 2;
      if (d < best) best = d;
    }
    return best;
  };
  for (const pad of pads) {
    const ci = Math.round((pad.x - gMinX) / step);
    const cj = Math.round((pad.z - gMinZ) / step);
    const flat = vertices[(cj * S.gridSize + ci) * 3 + 1];
    const reach = pad.r * 2.0;
    const cells = Math.ceil(reach / step);
    for (let j = Math.max(0, cj - cells); j <= Math.min(S.gridSize - 1, cj + cells); j++) {
      for (let i = Math.max(0, ci - cells); i <= Math.min(S.gridSize - 1, ci + cells); i++) {
        const wx = gMinX + i * step;
        const wz = gMinZ + j * step;
        const d = Math.hypot(wx - pad.x, wz - pad.z);
        const rc = roadClear(wx, wz);
        if (d > reach || rc < 2) continue;
        const t = d < pad.r ? 1 : 1 - (d - pad.r) / (reach - pad.r);
        // Fade over 2-10m road clearance: a hard cutoff left a lip (Paul).
        const f = Math.min(1, (rc - 2) / 8);
        const k = t * t * (3 - 2 * t) * f * f * (3 - 2 * f);
        const idx = (j * S.gridSize + i) * 3 + 1;
        vertices[idx] = vertices[idx] * (1 - k) + flat * k;
      }
    }
  }

  // Heights back out of the carved geometry, for the texture bake - so the
  // cutting/embankment along the track is shaded like real landform too.
  const heights = new Float32Array(S.gridSize * S.gridSize);
  for (let i = 0; i < heights.length; i++) heights[i] = vertices[i * 3 + 1];

  const texture = bakeTerrainTexture(heights);
  // Ground height at any world point, bilinear over the CARVED grid - what
  // trackside props stand on (render/scatter.ts). Row 0 sits at minimum z.
  const originX = (minX + maxX) / 2 - size / 2;
  const originZ = (minZ + maxZ) / 2 - size / 2;
  const cell = size / (S.gridSize - 1);
  function heightAt(x: number, z: number): number {
    const gx = Math.min(Math.max((x - originX) / cell, 0), S.gridSize - 1.001);
    const gz = Math.min(Math.max((z - originZ) / cell, 0), S.gridSize - 1.001);
    const ix = Math.floor(gx), iz = Math.floor(gz);
    const fx = gx - ix, fz = gz - iz;
    const h = (X: number, Z: number) => heights[Z * S.gridSize + X];
    return (
      h(ix, iz) * (1 - fx) * (1 - fz) + h(ix + 1, iz) * fx * (1 - fz) +
      h(ix, iz + 1) * (1 - fx) * fz + h(ix + 1, iz + 1) * fx * fz
    );
  }
  // Unlit on purpose - the sunlight is painted into the texture. The material's
  // color is the one lever left: a white multiplier by day, tinted down by
  // survival's sky journey so the baked noon sand can still fall into dusk.
  const material = new THREE.MeshBasicMaterial({ map: texture });
  scene.add(new THREE.Mesh(geometry, material));

  // The inverse of what the plane above did to itself: PlaneGeometry's uv is
  // (localX + size/2) / size horizontally and the same in localY, and rotateX
  // (-90deg) maps world z onto -localY - hence the flip on v. Every road vertex
  // is already in world coordinates, so this is the whole mapping.
  const centerX = (minX + maxX) / 2;
  const centerZ = (minZ + maxZ) / 2;
  return {
    texture,
    world: { x0: originX, z0: originZ, size },
    material,
    heightAt,
    projectUv(target: THREE.BufferGeometry) {
      const position = target.attributes.position;
      const uv = new Float32Array(position.count * 2);
      for (let i = 0; i < position.count; i++) {
        uv[i * 2] = (position.getX(i) - centerX) / size + 0.5;
        uv[i * 2 + 1] = 0.5 - (position.getZ(i) - centerZ) / size;
      }
      target.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    },
  };
}

