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


export function createTerrain(scene: THREE.Scene, track: BuiltTrack) {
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

  carveTerrainAlongTrack(geometry, track);

  // Heights back out of the carved geometry, for the texture bake - so the
  // cutting/embankment along the track is shaded like real landform too.
  const heights = new Float32Array(S.gridSize * S.gridSize);
  for (let i = 0; i < heights.length; i++) heights[i] = vertices[i * 3 + 1];

  const material = new THREE.MeshBasicMaterial({ map: bakeTerrainTexture(heights) });
  scene.add(new THREE.Mesh(geometry, material));
}

