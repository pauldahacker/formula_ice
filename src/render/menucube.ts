// THE CUBE ON THE MENU (Paul, 2026-12-17: "the ice cube in the middle, medium-big,
// customizable with all items owned"). The player's own cube, inked, wearing whatever the
// locker shows (ui/locker.ts), turning slowly; a drag turns it by hand.
// NO CANVAS OF ITS OWN: it is a second pass of the menu background's renderer
// (render/menubg.ts `overlay`), scissored to the box the locker leaves empty in the page.
// A second WebGL context would be a second set of buffers on the phones that can least
// afford one. So with no background (it is optional, ui/home.ts) there is no cube either.
import * as THREE from 'three';
import { createPlayerObject, CUBE_LAYER } from './cube';
import { wearCube } from './cubeink';
import { createMenuTrail } from './menutrail';
import type { Worn } from '../sim/locker';

// CENTRED IN ITS BOX (Paul, 2026-12-17). The first version was drawn from the bottom edge
// of a box a third larger than its place, so its base sank behind the hat buttons and, with
// the road behind it, it read as a giant cube driving the track. A stand was tried under
// it to say "on show": "horrid", removed the same day. The cube alone, nothing under it.
const DIST = 5.6; // 5.3 cut the santa's pom at the top of the box
const DIST_WIDE = 7.4; // with wings, a tail or a trail on: they reach a cube's width past its faces, and the cube turns
const PITCH = (17 * Math.PI) / 180;
const PITCH_TRAIL = (27 * Math.PI) / 180; // a trail lies flat: from a little higher there is more of it
const LOOK_Y = 0.42; // the cube is centred on its own origin: base at -0.5, the witch's tip near 1.35
const SPIN = 0.45; // rad/s when left alone

export type MenuCube = { wear(worn: Worn): void; draw(renderer: THREE.WebGLRenderer, dt: number): void };

export function createMenuCube(stage: HTMLElement): MenuCube {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(26, 1, 0.1, 50);
  camera.layers.enable(CUBE_LAYER);
  const stand = (dist: number, pitch = PITCH) => { camera.position.set(0, Math.sin(pitch) * dist + LOOK_Y, Math.cos(pitch) * dist); camera.lookAt(0, LOOK_Y, 0); };
  stand(DIST);
  const ambient = new THREE.AmbientLight(0xffffff, 0.55);
  const sun = new THREE.DirectionalLight(0xffffff, 1);
  sun.position.set(5, 10, 5);
  for (const l of [ambient, sun]) l.layers.set(CUBE_LAYER);
  const cube = createPlayerObject();
  const worn = wearCube(cube, {});
  const trail = createMenuTrail(); // the trail worn or tried on, under the cube
  scene.add(ambient, sun, cube, trail.mesh);

  let yaw = 0.6;
  let held: number | null = null; // the pointer's last x while it drags
  stage.addEventListener('pointerdown', (e) => {
    held = e.clientX;
    stage.setPointerCapture(e.pointerId);
  });
  stage.addEventListener('pointermove', (e) => {
    if (held === null) return;
    yaw += (e.clientX - held) * 0.012;
    held = e.clientX;
  });
  const drop = () => (held = null);
  stage.addEventListener('pointerup', drop);
  stage.addEventListener('pointercancel', drop);

  return {
    wear(next) { worn.set(next); trail.wear(next.trail); stand(next.side || next.tail || next.trail ? DIST_WIDE : DIST, next.trail ? PITCH_TRAIL : PITCH); },
    draw(renderer, dt) {
      const box = stage.getBoundingClientRect();
      if (box.width < 8 || box.height < 8) return; // not on screen (time trial hides the locker)
      if (held === null) yaw += SPIN * dt;
      cube.rotation.y = yaw;
      trail.flow(dt);
      const w = box.width;
      const h = box.height;
      const left = box.left;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      // GL's origin is the bottom left; the page's is the top left.
      const bottom = renderer.domElement.clientHeight - box.bottom;
      const auto = renderer.autoClear;
      renderer.autoClear = false;
      renderer.setScissorTest(true);
      renderer.setViewport(left, bottom, w, h);
      renderer.setScissor(left, bottom, w, h);
      renderer.clearDepth(); // over the track, whatever is there
      renderer.render(scene, camera);
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, renderer.domElement.clientWidth, renderer.domElement.clientHeight);
      renderer.autoClear = auto;
    },
  };
}
