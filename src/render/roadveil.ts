// VEILS OF LIGHT in the air of the endless road (Paul, 2026-12-21: "maybe addition of aurora-like fog... immersive
// things"). The sky dome has its own curtains, far away and painted on; these HANG IN THE WORLD, so they pass by: a
// sheet of light with a bright lower edge that fades upward, streaked top to bottom, slowly folding like cloth.
// BACKGROUND ONLY (Paul, 2026-12-21: "they seem to block vision on the track sometimes, as they are laid out on the
// track, and seem like some sort of green finish mark, they should only be part of the background"): they stood
// alongside, across the road overhead and across it at road height. Now alongside alone, and the WHOLE SHEET must be
// clear of the road by 30m on every level, from its foot to its top: an askew sheet 400m long crossed the road it
// stood beside, and on a road that winds, the stretch after it.
// Their two colours and how strong they are belong to the world (render/roadworlds.ts): faint by day, the whole sky at
// night. NOT ADDED TO WHAT IS BEHIND, BLENDED OVER IT, and never brighter than 0.7 of their colour: light added to a
// bright sky is a white screen (the bloom). Fogged like everything else. PURELY COSMETIC, seen in stills only.
import * as THREE from 'three';
import { flow } from './liquid';
import { worldNow } from './roadworlds';
import { fogNow } from './roadsea';
import { rand } from './roadwonders';
import type { Here, Stage } from './roadwonders';

function veilMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uFlow: flow, uVeil0: worldNow.veil[0], uVeil1: worldNow.veil[1], uVeils: worldNow.veils, ...fogNow },
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: `uniform float uFlow; varying vec2 vUv; varying float vPhase, vFar;
      void main() {
        float phase = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453);
        vec3 p = position;
        p.z += (sin(p.x * 9.0 + uFlow * 0.22 + phase * 40.0) * 0.05 + sin(p.x * 23.0 - uFlow * 0.15 + phase * 9.0) * 0.018) * (0.4 + 0.6 * p.y); // folds, wider toward the top
        vec4 at = modelViewMatrix * instanceMatrix * vec4(p, 1.0);
        vUv = uv; vPhase = phase; vFar = -at.z;
        gl_Position = projectionMatrix * at;
      }`,
    fragmentShader: `uniform float uFlow, uVeils, uNear, uFar; uniform vec3 uVeil0, uVeil1; varying vec2 vUv; varying float vPhase, vFar;
      float hash(float n) { return fract(sin(n) * 43758.5453); }
      float rays(float x) { float i = floor(x), f = fract(x); return mix(hash(i), hash(i + 1.0), f * f * (3.0 - 2.0 * f)); }
      void main() {
        float ray = rays(vUv.x * 70.0 + vPhase * 50.0 + uFlow * 0.25) * 0.6 + rays(vUv.x * 190.0 - uFlow * 0.4) * 0.4;
        float up = smoothstep(0.0, 0.06, vUv.y) * pow(1.0 - vUv.y, 1.5 + ray * 2.0); // a bright lower edge; the rays reach up unevenly
        float ends = smoothstep(0.0, 0.12, vUv.x) * smoothstep(1.0, 0.88, vUv.x);
        float a = up * ends * (0.35 + 0.65 * ray) * uVeils * 1.6 * smoothstep(8.0, 60.0, vFar) * (1.0 - smoothstep(uNear, uFar, vFar));
        gl_FragColor = vec4(mix(uVeil0, uVeil1, clamp(vUv.y * 1.3 + ray * 0.3, 0.0, 1.0)) * 0.7, clamp(a, 0.0, 0.85));
      }`,
  });
}

const CLEAR_M = 30; // every part of a sheet stands this far from every stretch of road

export function createVeils(st: Stage): { at(h: Here): void } {
  const veils = st.batch(new THREE.PlaneGeometry(1, 1, 64, 4).translate(0, 0.5, 0), veilMaterial(), 1, true);
  const Z = new THREE.Vector3(0, 0, 1);
  return {
    at({ n, s, u, half, across, side }) {
      if (n % 5 !== 2 || rand(n, 140) > 0.45 + st.tide(u, 3, 0.7) * 0.5) return;
      const len = 160 + rand(n, 142) * 260, tall = 60 + rand(n, 143) * 90, t = s.tangent;
      const p = across(side(144) * (half + 70 + rand(n, 145) * 200)), a = Math.atan2(t.z, t.x) + (rand(n, 146) - 0.5) * 0.7, y = s.y - 35 + rand(n, 147) * 50;
      const ax = Math.cos(a), az = Math.sin(a); // the sheet's length runs this way
      for (let k = -4; k <= 4; k++) if (!st.clear(p.x + ax * len * k / 8, y, y + tall, p.z + az * len * k / 8, CLEAR_M)) return;
      st.stand(veils, p.x, y, p.z, len, tall, len, 0xffffff, new THREE.Vector3(-az, 0, ax), Z);
    },
  };
}
