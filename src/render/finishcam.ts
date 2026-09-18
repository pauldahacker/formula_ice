// The finish shot. Crossing the last line cuts to a camera standing beside the
// gate as the cube zooms past it; a beat later it cuts to a camera in front of
// the cube and stays there - ahead of it, facing back at it, travelling at its speed
// - for the cool-down lap while the result is up (the autopilot is driving).
//
// Purely a view: it reads the cube's transform and velocity and never feeds
// anything back. main.ts calls update() after the chase camera, so it overrides
// it only while active, and stop() hands the camera back on a restart.
import * as THREE from 'three';

const SHOT_S = 1.2; // the trackside shot, then a cut to the front camera
// Pulled back from 5.5m / 1.2m, where the cube filled the screen behind the result card.
const FRONT_AHEAD = 7.5; // metres in front of the cube
const FRONT_UP = 1.6;
// It aims 6m BEHIND the cube and this high, which tips the view up by about 10
// degrees and puts the cube in the bottom of the frame, under the result card.
const FRONT_LOOK_UP = 4;
const SIDE_OUT = 7; // trackside camera: off to the side of the line
const SIDE_AHEAD = 9; // ...and up the road from it, so the cube comes AT it and past
const SIDE_UP = 2.2;
const FOV_FRONT = 62;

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
      // The front camera aims ABOVE the cube, so the cube rides in the bottom of
      // the frame, under the result card that fills the middle.
      const lookFront = new THREE.Vector3().copy(player.position).addScaledVector(dir, -6);
      lookFront.y += FRONT_LOOK_UP;
      // The front camera always tracks, so the swing lands on a moving target.
      const want = travel(player, vx, vz, new THREE.Vector3());
      dir.lerp(want, 1 - Math.exp(-3 * dt)).normalize();
      const target = new THREE.Vector3().copy(player.position).addScaledVector(dir, FRONT_AHEAD);
      target.y += FRONT_UP;
      // Held exactly, not eased: at racing speed an eased camera trails by
      // speed / FOLLOW metres and ended up sitting on the cube. Only the
      // direction is smoothed, so a drift swings it rather than jerking it.
      frontPos.copy(target);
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
