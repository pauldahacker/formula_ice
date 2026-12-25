// The endless world's look test (wonders.html, dev only, never bundled): the things of the road's sky up close, each
// in its own liquid material and lit as the road is, because in the game they stand a hundred metres off.
//   ?world=3     the colours of that world (render/roadworlds.ts)      ?t=12   the clock held there (a still)
// No game boot, no SDK, no analytics: it imports the shapes and the liquid.
import * as THREE from 'three';
import { liquid, flow } from '../render/liquid';
import { jellyBell, jellyBody, fish } from '../render/jellyfish';
import { weed, river, galaxy } from '../render/roadoddities';
import { ROAD_WORLDS, setWorld } from '../render/roadworlds';
import { ROAD_DAY } from '../render/roadsky';

const params = new URLSearchParams(location.search);
const world = Number(params.get('world') ?? 2), held = params.get('t');
setWorld(ROAD_DAY, world, world, 0);
const W = ROAD_WORLDS[world % ROAD_WORLDS.length];

document.body.style.cssText = 'margin:0;overflow:hidden;font:600 15px system-ui,sans-serif;color:#fff';
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.setScissorTest(true);
document.body.appendChild(renderer.domElement);

type Part = { geo: THREE.BufferGeometry; mat: THREE.Material; tint: number };
const one = (geo: THREE.BufferGeometry, mat: THREE.Material, tint: number): Part => ({ geo, mat, tint });
const jelly = (tint: number): Part[] => [
  one(jellyBody(), liquid({ pulse: 0.2, sway: 0.03, always: true }, { side: THREE.DoubleSide }), tint),
  one(jellyBell(), liquid({ glass: true, rim: 0.6, pulse: 0.2, bands: 16, always: true }, { side: THREE.DoubleSide }), tint),
];
// Each cell: a label, its parts, where the camera stands (back, up) and what it looks at (height).
const CELLS: { label: string; parts: Part[]; back: number; up: number; look: number; yaw?: number }[] = [
  { label: 'jellyfish', parts: jelly(0xff62c0), back: 9, up: 0.5, look: -1.6 },
  { label: 'jellyfish, from under', parts: jelly(0x3fd0ff), back: 6.5, up: -5, look: -0.6 },
  { label: 'the bell', parts: jelly(0xffb23d), back: 3.6, up: 1.1, look: 0.1 },
  { label: 'fish', parts: [one(fish(), liquid({ swim: 0.22, always: true }), 0x45f0b4)], back: 3.4, up: 0.6, look: 0, yaw: 1.2 },
  { label: 'weed', parts: [one(weed(), liquid({ sway: 0.14, wobble: 0.004, always: true }), 0x9a6bff)], back: 1.9, up: 0.6, look: 0.5 },
  { label: 'river', parts: [one(river(1), liquid({ bands: 26, wobble: 0.006, always: true }), 0x3fd0ff)], back: 3.4, up: 0.6, look: 0 },
  { label: 'galaxy', parts: [one(galaxy(), liquid({ spin: 0.12, always: true }), 0xff7a5c)], back: 2.4, up: 1.3, look: 0 },
  { label: 'knot, banded', parts: [one(new THREE.TorusKnotGeometry(1, 0.2, 160, 14, 2, 3), liquid({ spin: 0.2, bands: 12, always: true }), 0xffb23d)], back: 5, up: 0.5, look: 0 },
];
const cells = CELLS.map((c) => {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(W.background);
  scene.add(new THREE.AmbientLight(W.ambient, W.ambientIntensity));
  const sun = new THREE.DirectionalLight(W.sun, 1);
  sun.position.set(5, 10, 5);
  scene.add(sun);
  const turn = new THREE.Group();
  for (const p of c.parts) {
    const mesh = new THREE.InstancedMesh(p.geo, p.mat, 1); // instanced, as in the game: the tint is the instance's colour
    mesh.setMatrixAt(0, new THREE.Matrix4());
    mesh.setColorAt(0, new THREE.Color(p.tint).multiplyScalar(0.55));
    p.geo.setAttribute('aCell', new THREE.InstancedBufferAttribute(new Float32Array([0]), 1));
    turn.add(mesh);
  }
  turn.rotation.y = c.yaw ?? 0;
  scene.add(turn);
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
  camera.position.set(0, c.up, c.back);
  camera.lookAt(0, c.look, 0);
  const label = document.createElement('div');
  label.textContent = c.label;
  label.style.cssText = 'position:fixed;text-shadow:0 1px 3px #000;padding:6px 10px';
  document.body.appendChild(label);
  return { scene, camera, turn, label };
});

function frame(now: number) {
  const w = innerWidth, h = innerHeight, cols = 4, rows = Math.ceil(cells.length / cols), cw = w / cols, ch = h / rows;
  renderer.setSize(w, h);
  flow.value = held === null ? now / 1000 : Number(held);
  cells.forEach((c, i) => {
    const x = (i % cols) * cw, y = Math.floor(i / cols) * ch;
    if (held === null) c.turn.rotation.y = now / 4000;
    c.camera.aspect = cw / ch;
    c.camera.updateProjectionMatrix();
    renderer.setViewport(x, h - y - ch, cw, ch);
    renderer.setScissor(x, h - y - ch, cw, ch);
    renderer.render(c.scene, c.camera);
    c.label.style.left = `${x}px`; c.label.style.top = `${y}px`;
  });
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
