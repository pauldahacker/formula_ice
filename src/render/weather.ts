// Ambient weather, strictly cosmetic: slow snowfall in the ice world, embers
// drifting up in the ember world. One THREE.Points cloud living in a wrap box
// that follows the cube, so the weather never ends and never shows an edge -
// and one draw call, because motion sells "alive" far cheaper than props do.
// Nothing in sim/ knows weather exists.
import * as THREE from 'three';
import { deviceTier } from '../core/quality';

const BOX = 84; // wrap cube side, metres, centred on the cube

const hash01 = (a: number, b: number): number => {
  const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return x - Math.floor(x);
};

export type Weather = { update(cx: number, cy: number, cz: number, dt: number): void };

export function createWeather(scene: THREE.Scene, ember: boolean): Weather {
  // Snow is much sparser than embers on Paul's call (twice) - a light drift.
  const full = ember ? 220 : 70;
  const count = deviceTier() >= 1 ? Math.round(full / 2) : full;
  const pos = new Float32Array(count * 3);
  const vel = new Float32Array(count * 3);
  const phase = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    for (let k = 0; k < 3; k++) pos[i * 3 + k] = (hash01(i, k + 1) - 0.5) * BOX;
    // Snow falls, embers rise; both drift a little sideways on their own.
    vel[i * 3] = (hash01(i, 5) - 0.5) * 0.7;
    vel[i * 3 + 1] = ember ? 0.9 + hash01(i, 4) * 1.4 : -(1.4 + hash01(i, 4) * 1.8);
    vel[i * 3 + 2] = (hash01(i, 6) - 0.5) * 0.7;
    phase[i] = hash01(i, 7) * Math.PI * 2;
  }
  const geo = new THREE.BufferGeometry();
  const attr = new THREE.BufferAttribute(pos, 3);
  geo.setAttribute('position', attr);
  // A soft radial sprite: bare Points render as hard SQUARES (photographed).
  const cvs = document.createElement('canvas');
  cvs.width = cvs.height = 32;
  const ctx = cvs.getContext('2d')!;
  const grad = ctx.createRadialGradient(16, 16, 2, 16, 16, 15);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 32, 32);
  // Additive embers catch the bloom pass and glow; snow stays plain white.
  const mat = new THREE.PointsMaterial({
    color: ember ? 0xff8a3d : 0xe6eefb,
    size: ember ? 0.22 : 0.3,
    map: new THREE.CanvasTexture(cvs),
    transparent: true,
    opacity: ember ? 0.8 : 0.75,
    depthWrite: false,
    blending: ember ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false; // the cloud is always around the camera
  scene.add(points);

  let t = 0;
  const update = (cx: number, cy: number, cz: number, dt: number) => {
    if (dt <= 0) return; // paused: the air holds still
    t += dt;
    for (let i = 0; i < count; i++) {
      // A per-point breathing sway, so the fall reads as air and not as rails.
      pos[i * 3] += (vel[i * 3] + Math.sin(t * 0.8 + phase[i]) * 0.4) * dt;
      pos[i * 3 + 1] += vel[i * 3 + 1] * dt;
      pos[i * 3 + 2] += (vel[i * 3 + 2] + Math.cos(t * 0.7 + phase[i]) * 0.4) * dt;
      // Wrap each axis into the box around the cube: a flake leaving the
      // bottom is the next one entering at the top.
      for (let k = 0; k < 3; k++) {
        const c = k === 0 ? cx : k === 1 ? cy : cz;
        const d = ((((pos[i * 3 + k] - c + BOX / 2) % BOX) + BOX) % BOX) - BOX / 2;
        pos[i * 3 + k] = c + d;
      }
    }
    attr.needsUpdate = true;
  };
  return { update };
}
