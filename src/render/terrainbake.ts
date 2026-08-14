// Baking the terrain's colour into a canvas texture: seeded noise for the
// height field, a soft ceiling on the peaks, and per-pixel sunlight. No image
// files anywhere - the landscape's entire appearance is computed here at load.
import * as THREE from 'three';
import { TERRAIN_STYLE } from './terrainstyle';

// Small seeded random generator so the grain speckle looks the same on
// every load (purely visual, but stable is nicer than shimmering).
function mulberry32(seed: number): () => number {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Paints the landscape texture: for every height-field cell, take the local
// slope, light it against the sun direction, tint by altitude, then upscale
// with a soft blur and per-pixel grain - the three.js terrain example's
// recipe, with the numbers exposed in TERRAIN_STYLE.
// Everything up to KNEE passes through untouched; above it the value eases onto
// CEIL instead of clipping. CEIL sits just under the bloom pass's threshold once
// sRGB is decoded to linear, so terrain stays crisp and the glow keeps belonging
// to the ice rails and frost.
const TERRAIN_KNEE = 150;
const TERRAIN_CEIL = 210;

// Returns the factor to multiply a colour by, given its brightest channel.
function softCeiling(peak: number): number {
  if (peak <= TERRAIN_KNEE) return 1;
  const span = TERRAIN_CEIL - TERRAIN_KNEE;
  const eased = TERRAIN_KNEE + span * (1 - Math.exp(-(peak - TERRAIN_KNEE) / span));
  return eased / peak;
}

export function bakeTerrainTexture(heights: Float32Array): THREE.CanvasTexture {
  const S = TERRAIN_STYLE;
  const size = S.gridSize;

  let minH = Infinity;
  let maxH = -Infinity;
  for (let i = 0; i < heights.length; i++) {
    minH = Math.min(minH, heights[i]);
    maxH = Math.max(maxH, heights[i]);
  }
  const heightRange = Math.max(maxH - minH, 1e-6);

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const image = ctx.createImageData(size, size);
  const data = image.data;

  const sun = new THREE.Vector3(S.sunDirection[0], S.sunDirection[1], S.sunDirection[2]).normalize();
  const slope = new THREE.Vector3();
  const clampIndex = (v: number) => Math.min(Math.max(v, 0), heights.length - 1);

  for (let j = 0; j < heights.length; j++) {
    // Local slope from neighboring cells, two apart, like the example.
    slope.x = (heights[clampIndex(j - 2)] - heights[clampIndex(j + 2)]) * S.reliefStrength;
    slope.y = 2;
    slope.z = (heights[clampIndex(j - size * 2)] - heights[clampIndex(j + size * 2)]) * S.reliefStrength;
    slope.normalize();
    const light = Math.max(slope.dot(sun), 0);

    const altitude = (heights[j] - minH) / heightRange;
    const brightness = S.brightnessFloor + altitude * S.heightContrast;

    const i = j * 4;
    const r = (S.baseColor[0] + light * S.sunColor[0]) * brightness;
    const g = (S.baseColor[1] + light * S.sunColor[1]) * brightness;
    const b = (S.baseColor[2] + light * S.sunColor[2]) * brightness;
    // A lit peak reaches ~435 here. Letting the array clip that per channel
    // turned crests into pure white - which is linear 1.0, well over the bloom
    // threshold, so the snow glared. Compress the top end instead, scaling all
    // three channels together so the colour keeps its hue on the way up.
    const scale = softCeiling(Math.max(r, g, b));
    data[i] = r * scale;
    data[i + 1] = g * scale;
    data[i + 2] = b * scale;
    data[i + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);

  // Upscale (softens the cell edges) and sprinkle grain over every pixel.
  const scaled = document.createElement('canvas');
  scaled.width = size * S.textureUpscale;
  scaled.height = size * S.textureUpscale;
  const scaledCtx = scaled.getContext('2d')!;
  scaledCtx.scale(S.textureUpscale, S.textureUpscale);
  scaledCtx.drawImage(canvas, 0, 0);

  if (S.grain > 0) {
    const grainImage = scaledCtx.getImageData(0, 0, scaled.width, scaled.height);
    const grainData = grainImage.data;
    const rand = mulberry32(S.seed);
    for (let i = 0; i < grainData.length; i += 4) {
      const speckle = (rand() - 0.5) * S.grain;
      grainData[i] += speckle;
      grainData[i + 1] += speckle;
      grainData[i + 2] += speckle;
    }
    scaledCtx.putImageData(grainImage, 0, 0);
  }

  const texture = new THREE.CanvasTexture(scaled);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}

