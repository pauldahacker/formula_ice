// WHAT IT PAID ("+3") AND A COIN, OVER THE CUBE, at each coin it takes off the road (Paul, 2026-12-22: "i also want a +1 <coin> or +5
// <coin> to appear on top of the cube whenever we successfully grab a coin"; the worths are sim/endlesscoins.ts's). ONE tag, started again at each coin: at top
// speed they come a ninth of a second apart, and five tags would be written over each other. It is placed from the camera
// the frame is drawn with, after its jolts and lifts (core/endlessrun.ts `pose`), or it would tremble against the cube.
import * as THREE from 'three';
import { COIN } from './stagetext';

const OVER_M = 1.5; // over the cube's middle

export type CoinTag = { /** `big`: the purple one. */ show(paid: number, big: boolean): void; place(cube: THREE.Object3D, camera: THREE.Camera): void; hide(): void };

export function createCoinTag(): CoinTag {
  const el = document.createElement('div'), at = new THREE.Vector3();
  el.className = 'en-grab';
  el.innerHTML = '<b></b>';
  (document.querySelector('.en') ?? document.body).appendChild(el);
  const tag = el.firstChild as HTMLElement;
  return {
    show(paid, big) {
      tag.innerHTML = `+${paid}${COIN}`;
      tag.className = '';
      void tag.offsetWidth; // restart the animation
      tag.className = big ? 'on big' : 'on';
    },
    place(cube, camera) {
      if (!tag.className) return;
      camera.updateMatrixWorld();
      at.copy(cube.position).setY(cube.position.y + OVER_M).project(camera);
      el.style.transform = `translate(${(((at.x + 1) / 2) * innerWidth).toFixed(1)}px, ${(((1 - at.y) / 2) * innerHeight).toFixed(1)}px)`;
    },
    hide() { tag.className = ''; },
  };
}
