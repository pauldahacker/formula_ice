// The hat look test (hats.html, dev only, never bundled): every hat on the game's own
// cube, inked, under the cube's own lights: from the front, from the race camera, and
// part melted, which is the one thing a still of a fresh cube cannot show.
//   ?still=1   no turning (for a saved picture)      ?hat=witch   one hat, bigger
// No game boot, no SDK, no analytics: it imports the cube, the melt and the hats.
import * as THREE from 'three';
import { createPlayerObject, CUBE_LAYER } from '../render/cube';
import { createMeltVisual } from '../render/melt';
import { wearCube } from '../render/cubeink';
import { ITEMS } from '../sim/locker';
import type { ItemId, Worn } from '../sim/locker';

const params = new URLSearchParams(location.search);
const still = params.get('still') === '1';
// Every item that is worn on the cube (a trail is not), or `?hat=<id>` alone; `?set=fairy|shark` is a whole outfit on one cube.
const SETS: Record<string, Worn> = { fairy: { top: 'fairy', side: 'wings', tail: 'pigtail' }, shark: { top: 'sharkfin', side: 'sharkfins', tail: 'sharktail' }, mix: { top: 'witch', side: 'wand', tail: 'lizardtail' }, cat: { top: 'catears', side: 'whiskers', tail: 'cattail' }, dragon: { top: 'horns', side: 'dragonwings', tail: 'dragontail' } };
const kinds: (ItemId | string)[] = params.get('set') ? params.get('set')!.split(',') : ITEMS.filter((i) => i.slot !== 'trail' && (!params.get('hat') || i.id === params.get('hat'))).map((i) => i.id);
const wornFor = (k: string): Worn => SETS[k] ?? { [ITEMS.find((i) => i.id === k)!.slot]: k as ItemId };
// Each column: a label, the camera's yaw and pitch in degrees, and how far melted the cube is.
const COLS: { label: string; yaw: number; pitch: number; melt: number }[] = [
  // The race camera rides behind the cube, at its +z (render/chasecamera.ts): these columns had the two faces the wrong way round until a tail showed it.
  { label: 'front', yaw: 212, pitch: 15, melt: 0 },
  { label: 'as raced', yaw: 12, pitch: 24, melt: 0 },
  { label: 'half melted', yaw: 12, pitch: 24, melt: 0.5 },
  { label: 'nearly gone', yaw: 12, pitch: 24, melt: 0.9 },
];

document.body.style.cssText = 'margin:0;overflow:hidden;background:radial-gradient(circle at 50% 40%,#2c4468,#0b1220 75%);font:600 17px system-ui,sans-serif;color:#dfeaff';
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.setScissorTest(true);
document.body.appendChild(renderer.domElement);

const DIST = 5.4;
type Cell = { scene: THREE.Scene; turn: THREE.Object3D; camera: THREE.PerspectiveCamera };
const cells: Cell[][] = kinds.map((kind) =>
  COLS.map((col) => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(26, 1, 0.1, 50);
    camera.layers.enable(CUBE_LAYER);
    // The cube's own rig (render/cube.ts lightCube), on its own layer as in the game.
    const ambient = new THREE.AmbientLight(0xffffff, 0.5);
    const sun = new THREE.DirectionalLight(0xffffff, 1);
    sun.position.set(5, 10, 5);
    for (const l of [ambient, sun]) l.layers.set(CUBE_LAYER);
    scene.add(ambient, sun);
    const cube = createPlayerObject();
    const melt = createMeltVisual(scene, cube);
    if (params.get('bare') !== '1') wearCube(cube, wornFor(kind), melt); // ?bare=1: the game's cube as it is today, to compare
    melt.apply(col.melt);
    scene.add(cube);
    const yaw = (col.yaw * Math.PI) / 180;
    const pitch = (col.pitch * Math.PI) / 180;
    camera.position.set(Math.sin(yaw) * Math.cos(pitch) * DIST, Math.sin(pitch) * DIST + 0.55, Math.cos(yaw) * Math.cos(pitch) * DIST);
    camera.lookAt(0, 0.55, 0);
    return { scene, turn: cube, camera };
  })
);

const TOP = 44;
const SIDE = 96;
const tag = (text: string) => {
  const d = document.createElement('div');
  d.textContent = text;
  d.style.cssText = 'position:absolute;text-align:center;letter-spacing:.04em;text-shadow:0 1px 3px #000;text-transform:capitalize';
  document.body.appendChild(d);
  return d;
};
const heads = COLS.map((c) => tag(c.label));
const rows = kinds.map((k) => tag(k));

function draw(t: number) {
  const W = innerWidth;
  const H = innerHeight;
  renderer.setSize(W, H);
  const cw = (W - SIDE) / COLS.length;
  const ch = (H - TOP) / kinds.length;
  heads.forEach((d, c) => Object.assign(d.style, { left: `${SIDE + c * cw}px`, top: '12px', width: `${cw}px` }));
  rows.forEach((d, r) => Object.assign(d.style, { left: '0', top: `${TOP + r * ch + ch / 2 - 10}px`, width: `${SIDE}px` }));
  cells.forEach((row, r) =>
    row.forEach((cell, c) => {
      if (!still) cell.turn.rotation.y = t * 0.0006;
      cell.camera.aspect = cw / ch;
      cell.camera.updateProjectionMatrix();
      const x = SIDE + c * cw;
      const y = H - TOP - (r + 1) * ch; // GL's origin is the bottom left
      renderer.setViewport(x, y, cw, ch);
      renderer.setScissor(x, y, cw, ch);
      renderer.render(cell.scene, cell.camera);
    })
  );
  if (!still) requestAnimationFrame(draw);
}
draw(0);
if (still) draw(0); // the hat takes its seat while a frame is drawn (cubeink.ts), so a still wants a second one
addEventListener('resize', () => still && draw(0));
