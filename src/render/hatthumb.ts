// Small pictures of what the locker sells, for its squares (ui/locker.ts): each item drawn once into a throwaway
// canvas, in the cube's own light, standing where it would on a cube that is not drawn, and kept as an image. A context
// of its own, dropped as soon as the pictures are taken: the menu's renderer is busy with the background. A trail has
// no picture here: its square is a swatch of its colours.
import * as THREE from 'three';
import { ITEMS } from '../sim/locker';
import type { ItemId } from '../sim/locker';
import { createGear, FACE_AT } from './gear';

export function gearThumbs(size = 144): Partial<Record<ItemId, string>> {
  const out: Partial<Record<ItemId, string>> = {};
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  } catch {
    return out; // no second context to be had: the squares say the names instead
  }
  renderer.setSize(size, size, false);
  const scene = new THREE.Scene();
  const sun = new THREE.DirectionalLight(0xffffff, 1);
  sun.position.set(5, 10, 5);
  scene.add(new THREE.AmbientLight(0xffffff, 0.5), sun); // render/cube.ts lightCube
  const camera = new THREE.PerspectiveCamera(26, 1, 0.1, 50);
  const box = new THREE.Box3();
  const centre = new THREE.Vector3();
  const pitch = 0.3;
  for (const item of ITEMS) {
    const mounts = createGear(item.id).filter((m) => m.at !== 'left'); // one of a pair: both, the picture was two halves with a cube's width of nothing between
    if (!mounts.length) continue;
    const all = new THREE.Group();
    for (const m of mounts) { const h = new THREE.Group(); h.position.set(...FACE_AT[m.at]); h.add(m.obj); all.add(h); }
    scene.add(all);
    const yaw = item.slot === 'side' ? 0.35 : 0.56; // a side piece is looked at more from behind: its pair is seen
    box.setFromObject(all).getCenter(centre);
    const dist = (box.getSize(new THREE.Vector3()).length() / 2 / Math.sin((camera.fov * Math.PI) / 360)) * 0.66; // the bounding sphere is loose: a piece is wide OR tall
    camera.position.set(centre.x + Math.sin(yaw) * Math.cos(pitch) * dist, centre.y + Math.sin(pitch) * dist, centre.z + Math.cos(yaw) * Math.cos(pitch) * dist);
    camera.lookAt(centre);
    renderer.render(scene, camera);
    out[item.id] = renderer.domElement.toDataURL();
    scene.remove(all);
  }
  renderer.dispose();
  renderer.forceContextLoss();
  return out;
}
