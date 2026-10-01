// The Grand Prix lobby's camera: a slow ride round the empty track while the
// player reads the controls and the pack is searched for (dev/race.ts). The menu's
// flythrough framing (render/menubg.ts), driving the game's own camera over the
// game's own scene. It rides the trainer's recorded lap, not the road samples:
// two of six maps fork, and the samples of a forked map are not one loop.
import * as THREE from 'three';
import type { GhostFrame } from './ghost';

const FRAMES_PER_SEC = 45; // recording frames per second: ~0.4x racing speed
const LOOK_AHEAD = 110; // frames ahead the camera aims at
const CAM_BACK = 11; // world units behind its point on the lap
const CAM_HEIGHT = 22; // world units above it
const LOOK_UP = 0.4; // aim height, as a share of CAM_HEIGHT above the lap ahead

export type LobbyCam = { update(camera: THREE.Camera, dt: number): void };

export function createLobbyCam(lap: GhostFrame[]): LobbyCam {
  const here = new THREE.Vector3();
  const ahead = new THREE.Vector3();
  const dir = new THREE.Vector3();
  let head = 0;
  const at = (f: number, out: THREE.Vector3) => {
    const n = lap.length;
    const g = ((f % n) + n) % n;
    const i = Math.floor(g);
    const t = g - i;
    const a = lap[i];
    const b = lap[(i + 1) % n];
    return out.set(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t);
  };
  return {
    update(camera, dt) {
      if (lap.length < 2) return;
      head += FRAMES_PER_SEC * dt;
      at(head, here);
      at(head + LOOK_AHEAD, ahead);
      dir.copy(ahead).sub(here).setY(0);
      if (dir.lengthSq() > 1e-6) dir.normalize();
      camera.position.copy(here).addScaledVector(dir, -CAM_BACK);
      camera.position.y += CAM_HEIGHT;
      camera.lookAt(ahead.x, ahead.y + CAM_HEIGHT * LOOK_UP, ahead.z);
    },
  };
}
