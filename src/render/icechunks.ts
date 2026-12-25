// Loose pieces: boxes that are thrown, spin, fall, bounce once and shrink away. The
// endless prototype's chips of ice and broken obstacles (render/chipfx.ts, obstacles.ts).
// A pool: when it is full the oldest piece is taken. Cosmetic, like all of it.
import * as THREE from 'three';
import { INK } from './hatparts';
import { hullOf } from './inkhull';

const MAX = 90, GRAVITY = 18, BOUNCE = 0.35, FADE_FROM = 0.65;

export type Chunks = {
  /** A box of `size` at `at`, turned by `turn`, thrown at `v` (m/s). `floor`: the road's height under it. `ours`: a piece of the player's cube. */
  toss(at: THREE.Vector3, turn: THREE.Quaternion, size: THREE.Vector3, v: THREE.Vector3, material: THREE.Material, life: number, floor: number, ours: boolean, ink?: boolean): void;
  /** `held`: the run stands still for a hit's beat. The world's pieces wait with it; the cube's own part from it at their speed
   *  RELATIVE to the cube's (`heldX/Z`), so the chip opens during the beat and nothing flies on ahead of a cube that is not moving. */
  update(dt: number, held?: boolean, heldX?: number, heldZ?: number): void;
  clear(): void;
  /** 0 to 1, the same sequence every page load. */
  rand(): number;
};

export function createChunks(scene: THREE.Scene): Chunks {
  const unit = new THREE.BoxGeometry(1, 1, 1);
  const hull = hullOf(unit, 0.06);
  type Piece = { ours: boolean; mesh: THREE.Mesh; ink: THREE.Mesh; v: THREE.Vector3; axis: THREE.Vector3; spin: number; size: THREE.Vector3; t: number; life: number; floor: number; bounced: boolean };
  const pieces: Piece[] = [];
  let next = 0, seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const take = (): Piece => {
    if (pieces.length < MAX) {
      const mesh = new THREE.Mesh(unit);
      const ink = new THREE.Mesh(hull, INK);
      mesh.add(ink);
      mesh.visible = false;
      scene.add(mesh);
      pieces.push({ ours: false, mesh, ink, v: new THREE.Vector3(), axis: new THREE.Vector3(), spin: 0, size: new THREE.Vector3(), t: 0, life: 0, floor: 0, bounced: false });
      return pieces[pieces.length - 1];
    }
    return pieces[next++ % MAX];
  };
  return {
    rand,
    toss(at, turn, size, v, material, life, floor, ours, ink = true) {
      const p = take();
      p.mesh.material = material;
      p.mesh.position.copy(at);
      p.mesh.quaternion.copy(turn);
      p.mesh.scale.copy(size);
      p.ink.visible = ink;
      p.size.copy(size);
      p.v.copy(v);
      p.axis.set(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize();
      p.spin = 4 + rand() * 9;
      Object.assign(p, { t: 0, life, floor, ours, bounced: false });
      p.mesh.visible = true;
    },
    update(dt, held = false, heldX = 0, heldZ = 0) {
      for (const p of pieces) {
        if (!p.mesh.visible || (held && !p.ours)) continue;
        if ((p.t += dt) >= p.life) { p.mesh.visible = false; continue; }
        p.v.y -= GRAVITY * dt;
        p.mesh.position.addScaledVector(p.v, dt);
        if (held) (p.mesh.position.x -= heldX * dt), (p.mesh.position.z -= heldZ * dt);
        p.mesh.rotateOnAxis(p.axis, p.spin * dt);
        const low = p.floor + Math.min(p.size.x, p.size.y, p.size.z) / 2;
        if (p.mesh.position.y < low && p.v.y < 0) {
          p.mesh.position.y = low;
          p.v.y *= p.bounced ? 0 : -BOUNCE;
          p.v.x *= 0.6;
          p.v.z *= 0.6;
          p.spin *= 0.5;
          p.bounced = true;
        }
        const k = p.t / p.life;
        p.mesh.scale.copy(p.size).multiplyScalar(k < FADE_FROM ? 1 : 1 - (k - FADE_FROM) / (1 - FADE_FROM));
      }
    },
    clear() {
      for (const p of pieces) p.mesh.visible = false;
    },
  };
}
