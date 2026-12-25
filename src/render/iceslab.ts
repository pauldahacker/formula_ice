// THE SLAB (Paul, 2026-12-21: "maybe it would make more sense if the split was done cleanly... cutting the cube in a
// slab, which then flips on the side"). What a blade takes off the cube leaves in ONE piece: it stands for an instant
// beside what is kept, tips OUTWARD over its lower edge until it lies flat on the road, slides on behind and shrinks
// away. IT IS A PIECE OF THE CUBE: the cube's own geometry, paint and ink line, narrowed ("the black border should
// always be around the cube even when split": the first slab was a plain box). The pieces a hit used to throw (four
// to six chunks, icechunks.ts) are for the cube's last hit now.
// Scripted, not simulated: a box turning about the edge it stands on.
import * as THREE from 'three';
import { PLAYER_SIZE } from '../core/constants';
import { CUBE_LAYER } from './cube';
import { inkOn, INK_GROW } from './cubeink';

const TIP_S = 0.42, LIE_S = 1.0, GONE_S = 1.5; // tipping over, lying, shrunk away
const DRAG = 0.5; // what the road takes of its speed a second: it leaves at the cube's own, and stays beside it while it tips
const APART = 1.6; // m/s away from the cube, so the split opens

export type Slabs = {
  /** A slab off `body` (the cube's mesh): `share` of its width, the cube drawn at `size`; its middle at `at`, turned as the cube is; `side`: 1 off the cube's right. */
  cast(body: THREE.Mesh, at: THREE.Vector3, turn: THREE.Quaternion, share: number, size: number, side: number, vx: number, vz: number): void;
  /** `held`: the run stands still for a hit's beat, and the slab moves as the cube sees it (`heldX/Z`: the cube's speed). */
  update(dt: number, held: boolean, heldX: number, heldZ: number): void;
  clear(): void;
};

export function createSlabs(scene: THREE.Scene): Slabs {
  type One = { mesh: THREE.Mesh; ink: THREE.Mesh; pivot: THREE.Vector3; v: THREE.Vector3; right: THREE.Vector3; up: THREE.Vector3; turn: THREE.Quaternion; share: number; size: number; side: number; t: number };
  const slabs: One[] = []; // two at most: hits can be a second apart
  const roll = new THREE.Quaternion(), Z = new THREE.Vector3(0, 0, 1);
  let next = 0;
  const make = (body: THREE.Mesh): One => {
    const mesh = new THREE.Mesh(body.geometry, body.material);
    const ink = inkOn(mesh);
    mesh.traverse((o) => o.layers.set(CUBE_LAYER)); // lit as the cube is
    scene.add(mesh);
    return { mesh, ink, pivot: new THREE.Vector3(), v: new THREE.Vector3(), right: new THREE.Vector3(), up: new THREE.Vector3(), turn: new THREE.Quaternion(), share: 1, size: 1, side: 1, t: 0 };
  };
  const place = (s: One) => {
    const k = Math.min(1, s.t / TIP_S), a = (Math.PI / 2) * k * k; // it falls: slow, then fast
    const w = s.share * s.size * PLAYER_SIZE, h = s.size * PLAYER_SIZE;
    // Its middle, from the edge it turns on: half its width inboard and half its height up, turned by `a`.
    s.mesh.position.copy(s.pivot).addScaledVector(s.right, s.side * ((-w / 2) * Math.cos(a) + (h / 2) * Math.sin(a))).addScaledVector(s.up, (w / 2) * Math.sin(a) + (h / 2) * Math.cos(a));
    s.mesh.quaternion.copy(s.turn).multiply(roll.setFromAxisAngle(Z, -s.side * a));
    const left = s.t < LIE_S ? 1 : Math.max(0, 1 - (s.t - LIE_S) / (GONE_S - LIE_S));
    s.mesh.scale.set(s.share * s.size * left, s.size * left, s.size * left);
    s.ink.scale.set(1 + (INK_GROW - 1) / s.share, INK_GROW, INK_GROW); // the line as thick across the narrow way as on the cube
  };
  return {
    cast(body, at, turn, share, size, side, vx, vz) {
      if (slabs.length < 2) slabs.push(make(body));
      const s = slabs[next++ % slabs.length];
      Object.assign(s, { share, size, side, t: 0 });
      s.turn.copy(turn);
      s.right.set(1, 0, 0).applyQuaternion(turn);
      s.up.set(0, 1, 0).applyQuaternion(turn);
      s.pivot.copy(at).addScaledVector(s.right, (side * share * size * PLAYER_SIZE) / 2).addScaledVector(s.up, (-size * PLAYER_SIZE) / 2); // its outer lower edge
      s.v.set(vx, 0, vz).addScaledVector(s.right, side * APART);
      s.mesh.visible = true;
      place(s);
    },
    update(dt, held, heldX, heldZ) {
      for (const s of slabs) {
        if (!s.mesh.visible) continue;
        if ((s.t += dt) >= GONE_S) { s.mesh.visible = false; continue; }
        s.pivot.addScaledVector(s.v, dt);
        if (held) (s.pivot.x -= heldX * dt), (s.pivot.z -= heldZ * dt);
        s.v.multiplyScalar(Math.max(0, 1 - DRAG * dt));
        place(s);
      }
    },
    clear() {
      for (const s of slabs) s.mesh.visible = false;
    },
  };
}
