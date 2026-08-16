// Droplets shed from a melting cube: the other half of "actual melting", and
// the only part of it that happens off the mesh.
//
// A pool of spheres reused round-robin, one shared material, no bloom and no
// sorting - they are a texture on the motion at speed, not a particle showpiece.
// The one thing they must get right is INHERITING THE CUBE'S MOTION: a drop is
// let go of, not thrown, so it carries the velocity it had and drag takes it
// from there. Anything else reads as spray fired out of the back of the cube,
// and stops making sense the moment the cube is sideways.
//
// PURELY COSMETIC, like everything else driven from the melt fraction.
import * as THREE from 'three';
import { PLAYER_SIZE } from '../core/constants';

const COUNT = 20;
const LIFE = 0.55;
const GRAVITY = 12;
// Per second, on the horizontal velocity a drop inherited from the cube. Low
// enough that a drop stays near the cube for the moment it is in the air and
// only visibly falls behind once it is down.
const DRAG = 1.6;

export type Drips = {
  /** rate 0..1 (the melt fraction). (x, y, z) is the cube's underside. */
  update(rate: number, x: number, y: number, z: number, dt: number): void;
  reset(): void;
};

export function createDrips(scene: THREE.Scene): Drips {
  const group = new THREE.Group();
  scene.add(group);
  const geometry = new THREE.SphereGeometry(0.06, 6, 5);
  const material = new THREE.MeshBasicMaterial({
    color: 0xbfe4ff,
    transparent: true,
    opacity: 0.8,
    depthWrite: false,
  });
  const drips = Array.from({ length: COUNT }, () => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.visible = false;
    group.add(mesh);
    return { mesh, vx: 0, vy: 0, vz: 0, age: LIFE, floor: 0 };
  });

  let next = 0;
  let since = 0;
  let lastX = 0;
  let lastZ = 0;
  let hadLast = false; // no velocity to inherit on the first frame

  function spawn(x: number, y: number, z: number, vx: number, vz: number) {
    const d = drips[next];
    next = (next + 1) % COUNT;
    const half = PLAYER_SIZE / 2;
    // Off the lower flank rather than the underside: a drop born level with the
    // road is under it before anyone sees it fall.
    d.mesh.position.set(x + (Math.random() - 0.5) * half, y + half * 0.7, z + (Math.random() - 0.5) * half);
    // A drop leaves the cube WITH the cube's velocity - it is not thrown, it is
    // let go of. Keeping only a quarter of it (the first version) fired every
    // droplet backwards at three quarters of racing speed, which read as a jet
    // of spray rather than as water falling off something. It keeps nearly all
    // of it and bleeds the rest off to DRAG below, so it drifts back gently and
    // settles where it was shed, whichever way the cube happens to be pointing.
    d.vx = vx * 0.94 + (Math.random() - 0.5) * 0.5;
    d.vz = vz * 0.94 + (Math.random() - 0.5) * 0.5;
    d.vy = 0.1; // a small pop, so it arcs instead of dropping like a stone
    d.age = 0;
    // The road at the moment it left, which is close enough for half a second.
    d.floor = y + 0.03;
    d.mesh.visible = true;
    d.mesh.scale.setScalar(1);
  }

  return {
    update(rate, x, y, z, dt) {
      const m = Math.min(1, Math.max(0, rate));
      const vx = hadLast && dt > 0 ? (x - lastX) / dt : 0;
      const vz = hadLast && dt > 0 ? (z - lastZ) / dt : 0;
      lastX = x;
      lastZ = z;
      hadLast = true;

      if (m > 0.04 && dt > 0) {
        since += dt;
        // Faster as the cube goes, so the shedding itself reports the melt.
        if (since >= 0.3 - m * 0.24) {
          since = 0;
          spawn(x, y, z, vx, vz);
        }
      }

      for (const d of drips) {
        if (d.age >= LIFE) continue;
        d.age += dt;
        if (d.age >= LIFE) {
          d.mesh.visible = false;
          continue;
        }
        d.vy -= GRAVITY * dt;
        // Air drag, applied every frame rather than once at birth: that is what
        // makes a drop fall behind smoothly instead of leaping backwards, and it
        // is direction-free, so it stays right through a spin or a drift.
        const drag = Math.max(0, 1 - DRAG * dt);
        d.vx *= drag;
        d.vz *= drag;
        d.mesh.position.x += d.vx * dt;
        d.mesh.position.y += d.vy * dt;
        d.mesh.position.z += d.vz * dt;
        // Landed: it stays on the road and slides out the rest of its life,
        // rather than falling through into the terrain where nobody sees it.
        if (d.mesh.position.y <= d.floor) {
          d.mesh.position.y = d.floor;
          d.vy = 0;
          d.vx *= 0.86;
          d.vz *= 0.86;
        }
        // One shared material, so a drop thins out by shrinking rather than by
        // fading - twenty materials to fade twenty droplets is not worth it.
        d.mesh.scale.setScalar(1 - d.age / LIFE);
      }
    },

    reset() {
      for (const d of drips) {
        d.age = LIFE;
        d.mesh.visible = false;
      }
      since = 0;
      hadLast = false;
    },
  };
}
