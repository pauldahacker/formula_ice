// The loading screen's cube (core/loading.html), drawn once and kept as pictures: `node scripts/makeloading.mjs` opens loadshot.html,
// calls `sheet()` and saves what it gives. Dev only, never bundled. The 8 is the ribbon of Hong Kong's Octopus card (Paul,
// 2026-12-25), its middle line read off his picture and laid on the ground under a tilted camera, so that the far loop is the small one.
import * as THREE from 'three';
import { createPlayerObject, CUBE_LAYER } from '../render/cube';
import { wearCube } from '../render/cubeink';
const W = 448, H = 304, N = 72, SPRITE = 100, POINTS = 144, COLS = 9;
const RIBBON = [[505, 315], [715, 328], [900, 328], [1060, 285], [1170, 208], [1203, 130], [1165, 68], [1075, 52], [960, 95], [865, 190], [805, 300], [755, 410], [680, 540], [560, 672], [400, 770], [240, 785], [130, 710], [90, 595], [118, 480], [215, 385], [350, 332]]; // on 1280 x 807
const HALF = 0.4, FILL = 0.8, DIST = 12.5, PITCH = (44 * Math.PI) / 180, SLIP = 0.85; // the trail's half width, the 8's share of the picture, the camera, the drift's widest angle

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setSize(W, H);
document.body.append(renderer.domElement);
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(30, W / H, 0.1, 100);
camera.layers.enable(CUBE_LAYER);
camera.position.set(0, Math.sin(PITCH) * DIST, Math.cos(PITCH) * DIST);
camera.lookAt(0, 0, 0);
camera.updateMatrixWorld();
const ambient = new THREE.AmbientLight(0xffffff, 0.55), sun = new THREE.DirectionalLight(0xffffff, 1);
sun.position.set(5, 10, 5);
for (const l of [ambient, sun]) l.layers.set(CUBE_LAYER);
const cube = createPlayerObject();
wearCube(cube, {});
const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1.25, 1.1), new THREE.MeshBasicMaterial({ color: 0x06122a, transparent: true, opacity: 0.4 }));
shadow.rotation.order = 'YXZ';
shadow.renderOrder = -1;
scene.add(ambient, sun, cube, shadow);

const ray = new THREE.Raycaster(), ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.5);
const curve = new THREE.CatmullRomCurve3(RIBBON.map(([x, y]) => {
  ray.setFromCamera(new THREE.Vector2(((x / 1280) * 2 - 1) * FILL, -((y / 807) * 2 - 1) * FILL - 0.02), camera);
  return ray.ray.intersectPlane(ground, new THREE.Vector3())!;
}), true, 'centripetal');
curve.arcLengthDivisions = 1200;
const M = 720, at = Array.from({ length: M }, (_, i) => curve.getPointAt(i / M)), along = at.map((_, i) => curve.getTangentAt(i / M));
const wrap = (i: number) => ((i % M) + M) % M, heading = along.map((t) => Math.atan2(-t.x, -t.z));
const turning = heading.map((_, i) => { const d = heading[wrap(i + 8)] - heading[wrap(i - 8)]; return Math.atan2(Math.sin(d), Math.cos(d)); });
// How far the nose is turned into the bend: the bend itself, smoothed, and a little ahead of it, as a drift is thrown.
const slip = turning.map((_, i) => { let s = 0, w = 0; for (let k = -45; k <= 45; k++) { const g = Math.exp(-(k * k) / 700); (s += g * turning[wrap(i + k + 12)]), (w += g); } return Math.max(-1, Math.min(1, (s / w) * 5.2)) * SLIP; });
const onScreen = (v: THREE.Vector3) => { const p = v.clone().project(camera); return [((p.x + 1) / 2) * W, ((1 - p.y) / 2) * H].map((n) => Math.round(n * 10) / 10); };

(window as unknown as { sheet: () => object }).sheet = () => {
  const page = document.createElement('canvas'), pen = page.getContext('2d')!;
  page.width = SPRITE * COLS;
  page.height = SPRITE * (N / COLS);
  for (let k = 0; k < N; k++) {
    const i = Math.round((k / N) * M), p = at[i], h = heading[i] + slip[i];
    cube.position.set(p.x, 0, p.z);
    cube.rotation.set(0, h, 0);
    shadow.position.set(p.x - 0.16, -0.49, p.z + 0.1);
    shadow.rotation.set(-Math.PI / 2, h, 0);
    renderer.render(scene, camera);
    const [x, y] = onScreen(cube.position).map((n) => Math.round(n) - SPRITE / 2);
    pen.drawImage(renderer.domElement, x, y, SPRITE, SPRITE, (k % COLS) * SPRITE, Math.floor(k / COLS) * SPRITE, SPRITE, SPRITE);
  }
  // The see-through edges in sixteen steps: a browser keeps them exactly, and they were half of the file.
  const ink = pen.getImageData(0, 0, page.width, page.height);
  for (let i = 3; i < ink.data.length; i += 4) ink.data[i] = Math.round(ink.data[i] / 17) * 17;
  pen.putImageData(ink, 0, 0);
  // Each point of the way round: the trail's two edges and the cube's middle, six numbers.
  const path = Array.from({ length: POINTS }, (_, k) => {
    const i = Math.round((k / POINTS) * M), p = at[i], t = along[i], side = new THREE.Vector3(-t.z, 0, t.x).multiplyScalar(HALF);
    return [...onScreen(p.clone().add(side)), ...onScreen(p.clone().sub(side)), ...onScreen(new THREE.Vector3(p.x, 0, p.z))];
  }).flat();
  return { image: page.toDataURL('image/webp', 0.55), path: { w: W, h: H, sprite: SPRITE, cols: COLS, frames: N, path } };
};
