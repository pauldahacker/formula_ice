// MORE THAT IS LIQUID AND MAKES NO SENSE, for the endless road's sky (Paul, 2026-12-21: "add things that are even
// more liquid and random, i want trippy stuff in the style we currently have"). Stood by render/roadscenery.ts beside
// roadwonders.ts's kinds, each on its own tide, each in the worlds its square is drawn for (render/liquid.ts):
//  - WEED: groves of stalks that rise out of the sea as tall as the road is high, thick at the foot, beaded with
//    bulbs, swaying from the foot like kelp in a current.
//  - RIVERS: a tube of liquid wandering through the air for a few hundred metres, going nowhere, bands of colour
//    running along it as if something were pumped through.
//  - GALAXIES: a hundred and fifty drops in three spiral arms round a core, turning.
//  - TOTEMS: a stack of flattened drops standing on nothing, each swelling out of step.
// Nothing with a point or a flat face, like the rest. PURELY COSMETIC, seen in stills only.
import * as THREE from 'three';
import { liquid } from './liquid';
import { rand } from './roadwonders';
import { merged } from './jellyfish';
import type { Here, Stage } from './roadwonders';


/** A stalk 1 tall standing on y = 0: a tapering wavy stem with five bulbs along it and one at the tip. */
export function weed(low = false): THREE.BufferGeometry {
  const at = (d: number) => new THREE.Vector3(Math.sin(d * 7) * 0.06 * d, d, Math.cos(d * 5) * 0.06 * d);
  const stem = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(Array.from({ length: 13 }, (_, k) => at(k / 12))), low ? 14 : 32, 0.032, low ? 4 : 7);
  const p = stem.getAttribute('position'), v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) { // one stem, thinning to a quarter at the tip: six tubes end to end showed their joints
    const d = Math.min(1, Math.max(0, p.getY(i))), c = at(d);
    v.fromBufferAttribute(p, i).sub(c).multiplyScalar(1 - 0.75 * d).add(c);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  // Bulbs in pairs either side of the stem, smaller toward the tip, and one at the tip.
  const bulbs = [0.26, 0.4, 0.53, 0.65, 0.76, 0.86].flatMap((d, k) => [-1, 1].map((side) => new THREE.SphereGeometry(0.036 - 0.0035 * k, low ? 5 : 7, low ? 3 : 5).scale(1, 1.5, 1).translate(at(d).x + side * Math.cos(k * 1.9) * (0.05 - 0.004 * k), d + side * 0.012, at(d).z + side * Math.sin(k * 1.9) * (0.05 - 0.004 * k))));
  bulbs.push(new THREE.SphereGeometry(0.055, 12, 8).scale(1, 1.35, 1).translate(at(1).x, 1.02, at(1).z));
  return merged([stem, ...bulbs]);
}
/** A tube wandering about 3 long through a box 1 across. Keeps its uv: the bands run along it. */
export function river(seed: number): THREE.BufferGeometry {
  const pts = Array.from({ length: 9 }, (_, k) => new THREE.Vector3((k / 8 - 0.5) * 3, (rand(seed, k) - 0.5) * 0.9, (rand(k, seed + 3) - 0.5) * 0.9));
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 140, 0.028, 10);
}
/** Drops in three spiral arms round a core, in a disc 1 in radius lying flat. */
export function galaxy(low = false): THREE.BufferGeometry {
  const drops = [new THREE.SphereGeometry(0.11, 12, 8).scale(1, 0.6, 1)];
  for (let k = 0; k < 150; k++) {
    const d = 0.14 + 0.86 * (k / 150) ** 0.8, a = (k % 3) * 2.094 + d * 5.2 + (rand(k, 1) - 0.5) * 0.5, r = 0.012 + 0.028 * rand(k, 2) * (1.2 - d);
    drops.push(new THREE.SphereGeometry(r, low ? 4 : 6, low ? 2 : 4).translate(Math.cos(a) * d, (rand(k, 3) - 0.5) * 0.07 * (1.3 - d), Math.sin(a) * d));
  }
  return merged(drops);
}

export function createOddities(st: Stage): { at(h: Here): void } {
  const weeds = st.batch(weed(), liquid({ sway: 0.14, wobble: 0.004 }), 0.5, false, weed(true));
  const rivers = [1, 2, 3].map((seed) => st.batch(river(seed), liquid({ bands: 26, wobble: 0.006 }), 0.5));
  const galaxies = st.batch(galaxy(), liquid({ spin: 0.12 }), 0.6, false, galaxy(true));
  const totems = st.batch(new THREE.SphereGeometry(1, 20, 14), liquid({ wobble: 0.07 }), 0.5, false, new THREE.SphereGeometry(1, 12, 8));
  return {
    at({ n, i, s, u, half, across, side }) {
      const grown = st.tide(u, 4, 0.55), odd = st.tide(u, 3, 0.9);
      // WEED: a grove out of the sea, to about the road's height.
      if (n % 5 === 3 && rand(n, 160) < 0.25 + grown * 0.6) {
        const p = across(side(161) * (half + 22 + rand(n, 162) ** 2 * 200)), tint = st.hue(u * 3 + rand(n, 163));
        for (let k = 0; k < 3 + Math.floor(rand(n, 164) * 4); k++) {
          const H = Math.max(30, s.y - st.floorY + 20) * (0.6 + rand(n, k + 165) * 0.7), x = p.x + (rand(n, k + 175) - 0.5) * 40, z = p.z + (rand(k + 185, n) - 0.5) * 40;
          if (st.clear(x, st.floorY - 20, st.floorY + H, z, 0.2 * H + 4, i)) st.stand(weeds, x, st.floorY - 22, z, H, H, H, k % 3 ? tint : st.hue(u * 3 + 0.5 + k * 0.1));
        }
      }
      // A RIVER through the air, going nowhere.
      if (n % 11 === 4 && rand(n, 195) < 0.3 + odd * 0.6) {
        const R = 60 + rand(n, 196) * 90, p = across(side(197) * (half + 40 + R * 0.5 + rand(n, 198) * 160)), y = s.y - 10 + rand(n, 199) * 80;
        if (st.clear(p.x, y - 0.6 * R, y + 0.6 * R, p.z, 1.6 * R, i)) st.stand(rivers[n % 3], p.x, y, p.z, R, R, R, st.hue(u * 2 + rand(n, 200)), new THREE.Vector3(rand(n, 201) - 0.5, 2, rand(n, 202) - 0.5).normalize());
      }
      // A GALAXY of drops, tilted any way, turning.
      if (n % 13 === 6 && rand(n, 203) < 0.3 + odd * 0.6) {
        const R = 22 + rand(n, 204) * 45, p = across(side(205) * (half + 35 + R + rand(n, 206) * 190)), y = s.y - 15 + rand(n, 207) * 80;
        if (st.clear(p.x, y - R, y + R, p.z, R, i)) st.stand(galaxies, p.x, y, p.z, R, R, R, st.hue(u * 3 + rand(n, 208)), new THREE.Vector3(rand(n, 209) - 0.5, 0.8, rand(n, 210) - 0.5).normalize());
      }
      // A TOTEM: flattened drops, one on another, on nothing.
      if (n % 9 === 5 && rand(n, 211) < 0.2 + grown * 0.5) {
        const R = 5 + rand(n, 212) * 9, p = across(side(213) * (half + 26 + R + rand(n, 214) * 170)), count = 4 + Math.floor(rand(n, 215) * 4), y0 = s.y - 30 + rand(n, 216) * 50;
        if (!st.clear(p.x, y0 - R, y0 + count * R * 1.3, p.z, 1.4 * R, i)) return;
        for (let k = 0, y = y0; k < count; k++) { const r = R * (1 - k * 0.11) * (0.8 + rand(n, k + 217) * 0.4), h = r * (0.4 + rand(k + 225, n) * 0.25); st.stand(totems, p.x + (rand(n, k + 233) - 0.5) * R * 0.3, y + h, p.z + (rand(k + 241, n) - 0.5) * R * 0.3, r, h, r, st.hue(u * 4 + k * 0.09 + rand(n, 249))); y += h * 1.9; }
      }
    },
  };
}
