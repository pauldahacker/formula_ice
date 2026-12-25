// THE SENSE OF SPEED in the endless mode, without touching the physics (Paul, 2026-12-19:
// "right now i dont have enough sensations when racing"). At 80 m/s on a road 18 to 30m wide
// with open sky beside it, nothing was rushing past, and the chase camera pulls BACK with
// speed, which hides it. Three things, all cosmetic, all off with `&rush=0`:
//  - THE VIEW WIDENS with speed (the lens, not the camera's place): the road ahead stretches.
//  - STREAKS in the air: short white lines standing still in the world, a ring of them round
//    the line of sight, longer and clearer the faster they are passed. Under 35 m/s, none.
//  - (render/roadworld.ts) a bead of light on each wall every 12m: seven a second a side.
// No wind sound: no clip of one ships, and a synth is not what this game uses for sound.
// First guesses, seen in stills only: a still cannot show any of this working.
import * as THREE from 'three';

export const rushOn = (): boolean => new URLSearchParams(location.search).get('rush') !== '0';

const FOV_MORE = 22, FOV_FROM = 20, FOV_FULL = 125; // degrees added at FOV_FULL m/s, none under FOV_FROM
const AIR_FOV = 12; // and in the air over a jump: the lens opens at the lip, fast, and closes on the way down (the jump had no "pop")
const STREAKS = 90, NEAR = 3.5, FAR = 14; // how many, and how far from the line of sight they stand
const AHEAD = [70, 210]; // where a new one is stood, metres in front

export type Rush = {
  /** Before the draw: `speed` in m/s, `dt` the frame, `air` while the cube is over a jump. */
  frame(camera: THREE.PerspectiveCamera, speed: number, dt: number, air?: boolean): void;
};

export function createRush(scene: THREE.Scene): Rush {
  const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, fog: false });
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.035, 0.035, 1), mat, STREAKS);
  mesh.frustumCulled = false;
  mesh.name = 'rush';
  scene.add(mesh);
  const at = Array.from({ length: STREAKS }, () => new THREE.Vector3(0, -1e6, 0));
  const fwd = new THREE.Vector3(), right = new THREE.Vector3(), up = new THREE.Vector3(), rel = new THREE.Vector3(), last = new THREE.Vector3();
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), size = new THREE.Vector3(1, 1, 1), Z = new THREE.Vector3(0, 0, 1);
  let baseFov = 0, more = 0;
  return {
    frame(camera, speed, dt, air = false) {
      if (!baseFov) baseFov = camera.fov;
      const want = THREE.MathUtils.smoothstep(speed, FOV_FROM, FOV_FULL) * FOV_MORE + (air ? AIR_FOV : 0);
      more += (want - more) * (1 - Math.exp(-(air ? 9 : 3) * dt));
      camera.fov = baseFov + more;
      camera.updateProjectionMatrix();

      mat.opacity = air ? 0.6 : Math.min(0.5, Math.max(0, (speed - 35) / 90));
      mesh.visible = mat.opacity > 0.01;
      if (!mesh.visible) return;
      camera.getWorldDirection(fwd);
      right.crossVectors(fwd, camera.up).normalize();
      up.crossVectors(right, fwd);
      // The cube was put back a sequence (core/roadloop.ts): the air comes with it.
      if (last.distanceToSquared(camera.position) > 60 * 60) { rel.subVectors(camera.position, last); for (const p of at) p.add(rel); }
      last.copy(camera.position);
      q.setFromUnitVectors(Z, fwd);
      size.z = Math.min(9, Math.max(0.6, speed * 0.07));
      at.forEach((p, i) => {
        rel.subVectors(p, camera.position);
        const ahead = rel.dot(fwd);
        if (ahead < -3 || ahead > AHEAD[1] + 30 || rel.lengthSq() - ahead * ahead > 30 * 30) {
          const a = Math.random() * Math.PI * 2, r = NEAR + Math.random() * (FAR - NEAR);
          p.copy(camera.position).addScaledVector(fwd, AHEAD[0] + Math.random() * (AHEAD[1] - AHEAD[0])).addScaledVector(right, Math.cos(a) * r).addScaledVector(up, Math.sin(a) * r * 0.7 + 1);
        }
        mesh.setMatrixAt(i, m4.compose(p, q, size));
      });
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}
