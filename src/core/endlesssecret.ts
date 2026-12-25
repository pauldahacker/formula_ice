// THE SECRET BEHIND THE START LINE (sim/jellyleap.ts has Paul's words and the timing): a cube driven off the edge of the
// road there, on the first sequence, is carried through a cut-scene and set down on the start line at top speed, its run
// going on. The run stands still meanwhile (core/endlessrun.ts `holding`), so all of it is drawn from `frame` and `pose`, and a
// pause freezes it. THE FIRST TIME IT GIVES THE JELLYFISH HAT, which is on the cube before it lands, and cannot be
// skipped: whoever gets there is holding keys down. After that any new key or click skips to the landing.
import * as THREE from 'three';
import type { BuiltTrack } from '../sim/tracktypes';
import type { PlayerState } from '../sim/player';
import type { RoadLoop } from './roadloop';
import type { EndlessCues } from '../audio/endlesscues';
import { leapAt, AXIS, EDGE_M, HIT_AT, SNAP_AT, HOME_AT, LEAP_END, JELLY_R, LAND_M } from '../sim/jellyleap';
import { createTrampoline } from '../render/trampoline';
import { setRoadEdge } from '../render/roadedge';
import { snapCamera } from '../render/chasecamera';
import { findItem, loadLocker, wornNow } from '../data/locker';
import { reportSecret } from '../net/endlessevents';
import { MAX_SPEED, DRIFT_BOOST_MAX_S } from './constants';
import { standAt } from './endlessback';

const UP = new THREE.Vector3(0, 1, 0), X = new THREE.Vector3(1, 0, 0), Z = new THREE.Vector3(0, 0, 1);
const smooth = (k: number): number => THREE.MathUtils.smoothstep(k, 0, 1);

export type Secret = {
  /** After a physics step: true on the one that takes the cube off the edge, and until it is back. */
  step(p: PlayerState): boolean;
  on(): boolean;
  /** How fast the air goes by, for the streaks (render/rush.ts). */
  rush(): number;
  frame(player: THREE.Object3D, dt: number): void;
  pose(camera: THREE.Camera): void;
  stop(): void;
  /** The treadmill put the cube back a sequence (core/roadloop.ts): there is road behind it from now on, and no edge. */
  wrapped(): void;
  /** DEV: holds the scene at this many seconds, for a still. */
  hold: number | null;
};

/** `home`: it is back on the start line. `found`: for the first time. */
export function createSecret(scene: THREE.Scene, track: BuiltTrack, loop: RoadLoop, cues: EndlessCues, home: (found: boolean) => void): Secret {
  const S = track.samples, edge = S[loop.from - EDGE_M * 2], land = loop.from + LAND_M * 2;
  const away = new THREE.Vector3(-edge.tangent.x, 0, -edge.tangent.z).normalize(), side = new THREE.Vector3().crossVectors(UP, away);
  const lip = new THREE.Vector3(edge.x, edge.y + 0.5, edge.z), down = new THREE.Vector3(S[land].x, S[land].y + 0.5, S[land].z).sub(lip);
  const back = { back: -down.dot(away), up: down.y }, across = down.dot(side), facing = Math.atan2(-away.x, -away.z);
  const jelly = createTrampoline(), axis = new THREE.Vector3().addScaledVector(away, AXIS.away).addScaledVector(UP, AXIS.up);
  const hit = leapAt(HIT_AT, back, MAX_SPEED), crown = lip.clone().addScaledVector(away, hit.away).addScaledVector(UP, hit.up);
  jelly.group.quaternion.setFromUnitVectors(UP, axis);
  const foot = crown.clone().addScaledVector(axis, -0.8 * JELLY_R - 0.5); // the bell's rim, with its crown under the cube
  scene.add(jelly.group);

  let t = -1, state: PlayerState | null = null, first = false, cue = 0, edged = true;
  const cube = new THREE.Vector3(), off = new THREE.Vector3(), seat = new THREE.Object3D(), q = new THREE.Quaternion();
  const from = { set: false, at: new THREE.Vector3(), turn: new THREE.Quaternion() }, eye = new THREE.PerspectiveCamera(), look = new THREE.Vector3(), stand = new THREE.Vector3();
  const api: Secret = {
    hold: null,
    step(p) {
      const i = p.lastTrackQuery?.index ?? Infinity;
      if (t >= 0) return true;
      if (!edged) return false;
      if (i > loop.from - EDGE_M * 2 || p.air) return false;
      t = cue = 0;
      state = p;
      first = !loadLocker().owned.includes('jelly');
      off.set(p.x, p.y, p.z).sub(lip);
      from.set = false;
      document.body.classList.add('en-secret');
      cues.leave();
      return true;
    },
    on: () => t >= 0,
    rush: () => (t >= HOME_AT ? 128 : 0),
    frame(player, dt) {
      if (t < 0 || !state) return;
      t = api.hold ?? t + Math.min(dt, 0.05);
      if (cue === 0 && t >= HIT_AT && t < LEAP_END) (cue = 1), cues.sink(); // skipped to the end: none of these, or all three sounded at once
      if (cue === 2 && t >= HOME_AT && t < LEAP_END) (cue = 3), cues.fling(); // as it leaves the bell
      if (cue === 1 && t >= SNAP_AT && t < LEAP_END) {
        cue = 2;
        if (first) findItem('jelly'), (player.userData.wear as ((w: ReturnType<typeof wornNow>) => void) | undefined)?.(wornNow()); // it comes out wearing it
      }
      if (t >= LEAP_END) {
        const p = state;
        api.stop();
        standAt(p, track, land, MAX_SPEED);
        loop.seat(p);
        loop.cleared();
        p.boost = DRIFT_BOOST_MAX_S; // and its whoosh with it, on landing (Paul: "the boost sound should stay for the boost on landing")
        player.position.set(p.x, p.y, p.z);
        player.rotation.set(0, p.heading, 0);
        cues.home();
        reportSecret(first);
        return home(first);
      }
      // The physics is stopped, but the shadow, the trail and the cube's tilt are still drawn from its state: falling, it has none of them.
      Object.assign(state, { vx: 0, vz: 0, boost: 0, isSliding: false, air: { vy: 0, g: 0, from: 0, to: 0, end: 0, at: 0, t: 0, lost: true } });
      const l = leapAt(t, back, MAX_SPEED), homing = t >= HOME_AT ? smooth((t - HOME_AT) / (LEAP_END - HOME_AT)) : 0;
      cube.copy(lip).addScaledVector(away, l.away).addScaledVector(UP, l.up).addScaledVector(side, across * homing).addScaledVector(off, 1 - smooth(t / 0.8));
      const turned = facing + Math.PI * smooth((t - HIT_AT) / (SNAP_AT - HIT_AT)); // it turns round while it is in there
      player.position.copy(cube).addScaledVector(axis, (l.big - 1) * 0.5);
      player.quaternion.setFromAxisAngle(UP, turned).multiply(q.setFromAxisAngle(X, -l.tumble)).multiply(q.setFromAxisAngle(Z, l.roll));
      player.scale.multiply(stand.set(1 + 0.3 * l.flat - 0.25 * l.streak, 1 - 0.42 * l.flat - 0.25 * l.streak, 1 + 0.3 * l.flat + 1.3 * l.streak)).multiplyScalar(l.big);
      seat.position.copy(cube);
      seat.rotation.set(0, facing + Math.PI, 0);
      jelly.group.visible = true;
      jelly.group.position.copy(foot).addScaledVector(UP, -75 * (1 - l.risen));
      jelly.bend(l);
    },
    pose(camera) {
      if (t < 0) return;
      if (!from.set) { from.set = true; from.at.copy(camera.position).sub(cube); from.turn.copy(camera.quaternion); }
      // THREE SHOTS, each run into the next: the chase camera it left the road with, going on with the cube; from the side,
      // the leap, the bell and the cube in it; and the chase camera again, behind it, on the way home (which IS the game's, so nothing jumps at the end).
      const sideways = smooth((t - 0.1) / 1.2), close = smooth((t - HIT_AT + 0.3) / 0.9), homeward = smooth((t - HOME_AT + 0.06) / 0.55);
      eye.position.copy(crown).addScaledVector(side, 46 - 23 * close).addScaledVector(away, -16 + 4 * close).addScaledVector(UP, 5 + 4 * close);
      look.copy(crown).addScaledVector(axis, -12 + 5 * close).lerp(cube, 0.3 + 0.2 * close);
      if (t > SNAP_AT) look.lerp(crown, smooth((t - SNAP_AT) / 0.2)); // it does not whip after the cube
      eye.lookAt(look);
      const chase = q.copy(from.turn);
      camera.position.copy(from.at).add(cube).lerp(eye.position, sideways);
      camera.quaternion.copy(chase.slerp(eye.quaternion, sideways));
      if (homeward <= 0) return;
      stand.copy(camera.position);
      chase.copy(camera.quaternion);
      snapCamera(camera, seat, MAX_SPEED);
      camera.position.lerpVectors(stand, camera.position.clone(), homeward);
      camera.quaternion.copy(chase.slerp(camera.quaternion, homeward));
    },
    wrapped: () => setRoadEdge((edged = false)),
    stop() {
      t = -1;
      setRoadEdge((edged = true)); // a run starts on the first sequence
      if (state) state.air = undefined;
      state = null;
      jelly.group.visible = false;
      document.body.classList.remove('en-secret');
    },
  };
  api.stop();
  const skip = (e: Event) => {
    const k = e as KeyboardEvent;
    if (t > 0.6 && t < HOME_AT && !first && !k.repeat && !['p', 'P', 'Escape', 'm', 'M'].includes(k.key)) t = LEAP_END;
  };
  for (const type of ['keydown', 'pointerdown']) addEventListener(type, skip);
  const film = document.createElement('div');
  film.className = 'en-film'; // the black bars of a film, over and under
  document.body.appendChild(film);
  return api;
}
