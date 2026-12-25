// The finish shot. Crossing the last line cuts to a camera standing beside the
// gate as the cube zooms past it; a beat later it cuts to a camera in front of
// the cube and stays there - ahead of it, facing back at it, travelling at its speed
// - for the cool-down lap while the result is up (the autopilot is driving).
//
// Purely a view: it reads the cube's transform and velocity and never feeds
// anything back. main.ts calls update() after the chase camera, so it overrides
// it only while active, and stop() hands the camera back on a restart.
import * as THREE from 'three';
import { cubeAim, FRONT_AHEAD, FRONT_UP, FOV_FRONT } from './finishaim';

const SHOT_S = 1.2; // the trackside shot, then a cut to the front camera
// Pulled back from 5.5m / 1.2m, where the cube filled the screen behind the result card.
// (FRONT_AHEAD 7.5m, FRONT_UP 1.6m and the 62 degree lens are finishaim.ts's: the page does sums with them.)
// WHERE THE CUBE SITS IN THE FRAME, as a share of its height from the top. 0.838 is the
// camera's own framing: tipped up about 10 degrees, the cube in the bottom of the frame
// under the result card (it aimed 6m behind the cube and 4m up, which is this). The stage
// end screen asks for another place (finishaim.ts): between its standings and its band.
// The cube's transform IS its middle: measured on a still, with 0.35m added it sat 33px low.
const CUBE_AT = 0.838;
const AIM_EASE = 3; // 1/s: the tilt glides to a new place, it does not cut
const SIDE_OUT = 7; // trackside camera: off to the side of the line
const SIDE_AHEAD = 9; // ...and up the road from it, so the cube comes AT it and past
const SIDE_UP = 2.2;

export type FinishCam = {
  start(camera: THREE.PerspectiveCamera, player: THREE.Object3D, vx: number, vz: number): void;
  update(camera: THREE.PerspectiveCamera, player: THREE.Object3D, vx: number, vz: number, dt: number): void;
  stop(camera: THREE.PerspectiveCamera): void;
  active(): boolean;
};


export function createFinishCam(): FinishCam {
  let on = false;
  let t = 0;
  let baseFov = 75;
  let at = CUBE_AT; // where the cube is held now, easing toward what is asked
  let back = 1; // ...and how far back the camera stands, times its own distance (finishaim.ts)
  const sidePos = new THREE.Vector3();
  const dir = new THREE.Vector3(0, 0, -1); // smoothed travel direction
  const frontPos = new THREE.Vector3();
  const look = new THREE.Vector3();
  const qSide = new THREE.Quaternion();
  const qFront = new THREE.Quaternion();
  const m = new THREE.Matrix4();
  const up = new THREE.Vector3(0, 1, 0);

  // Direction of travel from the velocity, falling back to the cube's facing.
  const travel = (player: THREE.Object3D, vx: number, vz: number, out: THREE.Vector3) => {
    const s = Math.hypot(vx, vz);
    if (s > 1) return out.set(vx / s, 0, vz / s);
    const h = player.rotation.y;
    return out.set(-Math.sin(h), 0, -Math.cos(h));
  };

  const lookFrom = (from: THREE.Vector3, at: THREE.Vector3, q: THREE.Quaternion) =>
    q.setFromRotationMatrix(m.lookAt(from, at, up));

  return {
    start(camera, player, vx, vz) {
      on = true;
      t = 0;
      at = CUBE_AT;
      back = 1;
      baseFov = camera.fov;
      travel(player, vx, vz, dir);
      // Right of travel is (-dz, dx) in this world's axes (forward -z, right +x).
      const rx = -dir.z;
      const rz = dir.x;
      sidePos.set(
        player.position.x + dir.x * SIDE_AHEAD + rx * SIDE_OUT,
        player.position.y + SIDE_UP,
        player.position.z + dir.z * SIDE_AHEAD + rz * SIDE_OUT
      );
      frontPos.copy(player.position).addScaledVector(dir, FRONT_AHEAD);
      frontPos.y += FRONT_UP;
    },
    update(camera, player, vx, vz, dt) {
      if (!on) return;
      t += dt;
      look.copy(player.position);
      look.y += 0.35;
      // The front camera always tracks, so the swing lands on a moving target.
      const want = travel(player, vx, vz, new THREE.Vector3());
      dir.lerp(want, 1 - Math.exp(-3 * dt)).normalize();
      // What the page asks for (finishaim.ts), glided to: where the cube sits, and from how far.
      const asked = cubeAim();
      const ease = 1 - Math.exp(-AIM_EASE * dt);
      at += ((asked?.at ?? CUBE_AT) - at) * ease;
      back += ((asked?.back ?? 1) - back) * ease;
      const target = new THREE.Vector3().copy(player.position).addScaledVector(dir, FRONT_AHEAD * back);
      target.y += FRONT_UP * back;
      // Held exactly, not eased: at racing speed an eased camera trails by
      // speed / FOLLOW metres and ended up sitting on the cube. Only the
      // direction is smoothed, so a drift swings it rather than jerking it.
      frontPos.copy(target);
      // The front camera aims ABOVE the cube, so the cube rides low in the frame: at `at`.
      // The cube is `below` under the lens's level; a point `at` down a frame of FOV_FRONT is
      // atan((2 at - 1) tan(fov / 2)) under the view's axis; the tilt is the difference.
      const below = Math.atan2(FRONT_UP, FRONT_AHEAD);
      const tilt = Math.atan((2 * at - 1) * Math.tan((FOV_FRONT * Math.PI) / 360)) - below;
      const lookFront = new THREE.Vector3().copy(frontPos).addScaledVector(dir, -Math.cos(tilt) * 10);
      lookFront.y += Math.sin(tilt) * 10;
      lookFrom(frontPos, lookFront, qFront);

      if (t < SHOT_S) {
        // Trackside: the camera holds still, turning to follow the cube past it.
        camera.position.copy(sidePos);
        lookFrom(sidePos, look, qSide);
        camera.quaternion.copy(qSide);
      } else {
        // A CUT to the front camera. A swing between the two shots flew the camera
        // through the scene and read badly (Paul); an edit reads as a replay.
        camera.position.copy(frontPos);
        camera.quaternion.copy(qFront);
        if (camera.fov !== FOV_FRONT) {
          camera.fov = FOV_FRONT;
          camera.updateProjectionMatrix();
        }
      }
    },
    stop(camera) {
      if (!on) return;
      on = false;
      camera.fov = baseFov;
      camera.updateProjectionMatrix();
    },
    active: () => on,
  };
}
