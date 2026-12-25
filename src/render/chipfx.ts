// What a hit looks like on the player's side (the endless prototype; Paul, 2026-12-19: a hit
// must read as ice being chipped off, with a movement to it). The cut itself is
// render/cubecut.ts; here the part that was lost leaves as ONE SLAB that tips over onto its
// side (iceslab.ts, 2026-12-21; it was four to six thrown chunks) with a few shards off the
// cut, the camera takes a short jolt, and the last hit breaks the whole cube (icechunks.ts).
// The jolt is put on the camera for the draw and taken off after it (pose/unpose), so the
// chase camera never smooths its own shake. Nobody has seen this move: first guesses.
import * as THREE from 'three';
import { PLAYER_SIZE } from '../core/constants';
import { createCubeCut, UNDER_BLOOM } from './cubecut';
import { createChunks } from './icechunks';
import type { Chunks } from './icechunks';
import { createSlabs } from './iceslab';
import { createHeal, type Heal } from './healfx';

const HALF = PLAYER_SIZE / 2;
const BURST = 8; // m/s onward for the pieces of the last hit
const JOLT_S = 0.3, JOLT_FADE = 0.09, JOLT = 0.1, JOLT_PER = 0.5; // metres at the camera, and per share lost

export type ChipFx = {
  chunks: Chunks;
  /** Ice coming back (healfx.ts): `heal.go()`. */
  heal: Heal;
  /** Everything loose is taken away: the endless road has just put the cube back a sequence. */
  clearLoose(): void;
  /** The cube lost `lost` of its width on `side`, moving at (vx, vz) after the hit. */
  hit(player: THREE.Object3D, lost: number, side: number, vx: number, vz: number): void;
  /** It came down from a jump, `k` 0 to 1 how hard: the camera takes the knock and ice sprays from under both sides. */
  thump(player: THREE.Object3D, k: number, vx: number, vz: number): void;
  /** The hit that ended the run: the whole cube goes. */
  shatter(player: THREE.Object3D, vx: number, vz: number): void;
  /** After the cube is placed. `still`: the run is held for a hit's beat. Returns the size it is drawn at. */
  frame(player: THREE.Object3D, edge: number, dt: number, still: boolean): number;
  pose(player: THREE.Object3D, camera: THREE.Camera): void;
  unpose(camera: THREE.Camera): void;
  reset(): void;
};

export function createChipFx(scene: THREE.Scene): ChipFx {
  const chunks = createChunks(scene), slabs = createSlabs(scene), heal = createHeal(scene);
  const cut = createCubeCut();
  const ice = new THREE.MeshLambertMaterial({ color: 0x8fc4e6, emissive: 0x4d93c4, emissiveIntensity: 0.3 }); // no highlight: a lit facet crossed the bloom and shone like a lamp
  const frost = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xd8f3ff).multiplyScalar(UNDER_BLOOM) });
  const [at, size, v, right, up, off] = [0, 0, 0, 0, 0, 0].map(() => new THREE.Vector3());
  const turn = new THREE.Quaternion();
  const calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  let jolt = Infinity, joltBy = 0, joltSide = 1, drawn = 1, wasX = 0, wasZ = 0;
  const r = (lo: number, hi: number) => lo + (hi - lo) * chunks.rand();

  // The slab from x0 to x1 across the cube (its own metres), cut ny by nz, each piece thrown.
  const breakOff = (player: THREE.Object3D, x0: number, x1: number, ny: number, nz: number, side: number, vx: number, vz: number, keep: number) => {
    const body = player.userData.body as THREE.Object3D;
    player.updateMatrixWorld(true);
    body.getWorldQuaternion(turn);
    right.set(1, 0, 0).applyQuaternion(turn);
    up.set(0, 1, 0).applyQuaternion(turn);
    const floor = player.position.y - HALF * drawn;
    const w = Math.abs(x1 - x0);
    for (let j = 0; j < ny; j++) for (let k = 0; k < nz; k++) {
      at.set((x0 + x1) / 2, ((j + 0.5) / ny - 0.5) * PLAYER_SIZE, ((k + 0.5) / nz - 0.5) * PLAYER_SIZE);
      body.localToWorld(at);
      size.set(w, PLAYER_SIZE / ny, PLAYER_SIZE / nz).multiplyScalar(drawn * r(0.75, 0.95));
      // Most of the cube's own speed, so the pieces stay in the picture; out to the side that was hit, and up.
      v.set(vx, 0, vz).multiplyScalar(r(keep - 0.1, keep + 0.08)).addScaledVector(right, side * r(2.5, 5.5)).addScaledVector(up, r(2.5, 5.5));
      chunks.toss(at, turn, size, v, ice, r(0.7, 1.1), floor, true);
    }
    return floor;
  };
  const shards = (player: THREE.Object3D, x: number, n: number, side: number, vx: number, vz: number, floor: number) => {
    const body = player.userData.body as THREE.Object3D;
    for (let i = 0; i < n; i++) {
      at.set(x, r(-HALF, HALF), r(-HALF, -HALF * 0.2)); // the front of the cube is -z: where it met the thing
      body.localToWorld(at);
      size.setScalar(r(0.05, 0.13) * drawn);
      v.set(vx, 0, vz).multiplyScalar(r(0.6, 1)).addScaledVector(right, side * r(-1, 7)).addScaledVector(up, r(1, 8));
      chunks.toss(at, turn, size, v, frost, r(0.35, 0.7), floor, true, false);
    }
  };

  return {
    chunks, heal,
    hit(player, lost, side, vx, vz) {
      const x = side * (HALF - lost * PLAYER_SIZE);
      const body = player.userData.body as THREE.Mesh;
      player.updateMatrixWorld(true);
      body.getWorldQuaternion(turn);
      right.set(1, 0, 0).applyQuaternion(turn);
      up.set(0, 1, 0).applyQuaternion(turn);
      body.localToWorld(at.set((x + side * HALF) / 2, 0, 0)); // the slab's middle
      slabs.cast(body, at, turn, lost, drawn, side, vx, vz);
      shards(player, x, 9, side, vx, vz, player.position.y - HALF * drawn);
      cut.hit(lost, side);
      [wasX, wasZ] = [vx, vz];
      jolt = 0;
      joltBy = JOLT + JOLT_PER * lost;
      joltSide = side;
    },
    thump(player, k, vx, vz) {
      for (const side of [-1, 1]) shards(player, side * HALF * 0.6, Math.round(4 + 6 * k), side, vx, vz, player.position.y - HALF * drawn);
      [wasX, wasZ] = [vx, vz];
      jolt = 0;
      joltBy = JOLT * (0.5 + k);
    },
    shatter(player, vx, vz) {
      // The run ENDS here, so the camera stands still: pieces that kept the cube's speed (70 m/s at a speed of 100) were out of the picture
      // in one frame and the cube just vanished (seen in Paul's own recording, 2026-12-25). They burst where it broke, rolling on a little.
      const on = Math.min(1, BURST / Math.max(1e-6, Math.hypot(vx, vz)));
      vx *= on, vz *= on;
      for (const side of [-1, 1]) {
        const floor = breakOff(player, 0, side * HALF, 2, 2, side, vx, vz, 0.7);
        shards(player, side * HALF * 0.5, 10, side, vx, vz, floor);
      }
      cut.hide();
      [wasX, wasZ] = [vx, vz];
      jolt = 0;
      joltBy = JOLT + JOLT_PER * 0.6;
    },
    frame(player, edge, dt, still) {
      jolt += dt;
      chunks.update(dt, still, wasX, wasZ);
      slabs.update(dt, still, wasX, wasZ);
      drawn = cut.size(player, edge, dt);
      heal.frame(player, drawn, dt);
      return drawn;
    },
    pose(player, camera) {
      cut.pose(player);
      off.set(0, 0, 0);
      if (calm || jolt > JOLT_S) return;
      const k = joltBy * Math.exp(-jolt / JOLT_FADE);
      right.set(1, 0, 0).applyQuaternion(camera.quaternion);
      off.addScaledVector(right, joltSide * k * Math.cos(jolt * 52)).y += 0.6 * k * Math.sin(jolt * 71);
      camera.position.add(off);
    },
    unpose(camera) {
      camera.position.sub(off);
    },
    clearLoose() {
      chunks.clear();
      slabs.clear();
    },
    reset() {
      heal.reset();
      cut.reset();
      chunks.clear();
      slabs.clear();
      jolt = Infinity;
    },
  };
}
