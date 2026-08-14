// The chase camera. Follows the cube from behind and above, easing toward its
// heading rather than matching it, and pulling back with speed.
import * as THREE from 'three';
import { MAX_SPEED, CAMERA_SMOOTHING } from '../core/constants';
import { lerp } from '../core/mathutil';

// Chase camera: follows from behind and above, easing toward the cube's
// heading instead of matching it instantly, so drifts don't whip the view.
//
// The offset pulls back and lifts with speed. At the parked distance of 10 and
// MAX_SPEED 80, flat-out gave 0.125s of road ahead of the cube - on a phone in
// landscape that is a few pixels of corner before you are already in it, and
// mobile players cannot see far enough ahead to steer. Scaling with speed keeps
// the standing start framed tight (where the cube is what matters) and buys
// ~0.19s of lookahead at top speed (where the corner is). Camera only: no
// physics, no lap time, so existing ghosts and PBs stay valid.
const CAMERA_OFFSET = new THREE.Vector3(0, 3, 10);
const CAMERA_SPEED_PULLBACK = 0.55; // extra distance at MAX_SPEED: 10 -> 15.5
const CAMERA_SPEED_LIFT = 0.35; // extra height at MAX_SPEED:    3 -> 4.05
// The pullback eases rather than tracking speed directly: a wall impact deletes
// the into-wall velocity in a single step, and an unsmoothed offset would snap
// the camera 5 units forward on contact. Slower than CAMERA_SMOOTHING so the
// distance drifts in behind the heading rather than competing with it.
const CAMERA_ZOOM_SMOOTHING = 2.5;
const cameraQuaternion = new THREE.Quaternion();
const cameraOffsetWorld = new THREE.Vector3();
let cameraSpeedK = 0; // eased 0..1 fraction of MAX_SPEED

// The chase offset for the current eased speed, in the cube's local frame.
function chaseOffset(): THREE.Vector3 {
  return cameraOffsetWorld.set(
    CAMERA_OFFSET.x,
    CAMERA_OFFSET.y * (1 + CAMERA_SPEED_LIFT * cameraSpeedK),
    CAMERA_OFFSET.z * (1 + CAMERA_SPEED_PULLBACK * cameraSpeedK)
  );
}

// Place the camera instantly (no easing) - used on spawn and reset, where the
// cube is stationary, so the parked offset is the right one.
export function snapCamera(camera: THREE.Camera, player: THREE.Object3D, speed = 0) {
  cameraSpeedK = Math.min(Math.abs(speed) / MAX_SPEED, 1);
  cameraQuaternion.copy(player.quaternion);
  chaseOffset().applyQuaternion(cameraQuaternion);
  camera.position.copy(player.position).add(cameraOffsetWorld);
  camera.quaternion.copy(cameraQuaternion);
}

export function updateCamera(
  camera: THREE.Camera,
  player: THREE.Object3D,
  delta: number,
  speed = 0
) {
  const t = 1 - Math.exp(-CAMERA_SMOOTHING * delta);
  cameraQuaternion.slerp(player.quaternion, t);
  const targetK = Math.min(Math.abs(speed) / MAX_SPEED, 1);
  cameraSpeedK = lerp(cameraSpeedK, targetK, 1 - Math.exp(-CAMERA_ZOOM_SMOOTHING * delta));
  chaseOffset().applyQuaternion(cameraQuaternion);
  camera.position.copy(player.position).add(cameraOffsetWorld);
  camera.quaternion.copy(cameraQuaternion);
}
