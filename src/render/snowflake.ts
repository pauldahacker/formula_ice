// The pickups: chunky pixel-art snowflakes, built out of voxels and spinning in
// 3D like a collectible in a game from 1998.
//
// PIXELS, NOT A CURVE. A smooth star reads as UI - a marker drawn over the world
// rather than an object in it. Cubes catch the light on their faces, so the
// thing turns and glints as it spins, and the same low-res language is already
// what the cube, the terrain and the gate are speaking.
//
// TWO FLAKES CROSSED at ninety degrees. One flat flake spinning about its own
// axis spends a quarter of every turn edge-on and effectively invisible, which
// on a pickup you are trying to line up at speed is unforgivable. Crossed, there
// is always one facing you.
//
// PURELY COSMETIC. sim/survival.ts owns where the flakes are, whether one has
// been collected, and whether it is flying at the player; nothing here is read
// back.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Flake } from '../sim/survival';
import { RACE_REACH_M } from '../sim/raceflakes';

// Pixel art, one character per voxel, read as a grid. Six-fold symmetry does not
// exist on a square grid, so this is the four-arms-plus-diagonals flake that
// pixel art has always used instead - it reads as a snowflake at 12 pixels wide,
// which is roughly what it is on screen at distance.
const PATTERN = [
  '....#....',
  '#...#...#',
  '.#..#..#.',
  '..#.#.#..',
  '####.####',
  '..#.#.#..',
  '.#..#..#.',
  '#...#...#',
  '....#....',
];
// 9 voxels across, so the flake is a little wider than the cube itself - big
// enough to read as a target from up the road without becoming a gate.
const VOXEL = 0.18;
// How long a flake takes to be EATEN. Short, and it shrinks into the cube rather
// than bursting out of it: a pickup that flares outward reads as an item being
// collected - inventory, points, a thing you now own. This is not that. The
// cube is not picking the flake up, it is absorbing it, and the shape of the
// animation is the only place that difference can live.
const ABSORB_S = 0.16;

export type Snowflakes = {
  /** Redraw against this lap's flakes. `at` is the cube, which eats them. */
  update(flakes: Flake[], at: { x: number; y: number; z: number }, dt: number): void;
  reset(): void;
};

// One merged geometry for the whole flake: every filled cell is a cube, and the
// outer cells are tinted so the arms read as ice against a white core.
function flakeGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const mid = (PATTERN.length - 1) / 2;
  const core = new THREE.Color(0xffffff);
  const tip = new THREE.Color(0x7fd4ff);
  for (let row = 0; row < PATTERN.length; row++) {
    for (let col = 0; col < PATTERN[row].length; col++) {
      if (PATTERN[row][col] !== '#') continue;
      const box = new THREE.BoxGeometry(VOXEL, VOXEL, VOXEL);
      box.translate((col - mid) * VOXEL, (mid - row) * VOXEL, 0);
      const c = core.clone().lerp(tip, Math.min(1, Math.hypot(col - mid, row - mid) / mid));
      const colors = new Float32Array(box.attributes.position.count * 3);
      for (let i = 0; i < colors.length; i += 3) {
        colors[i] = c.r;
        colors[i + 1] = c.g;
        colors[i + 2] = c.b;
      }
      box.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      parts.push(box);
    }
  }
  const flat = mergeGeometries(parts)!;
  const crossed = flat.clone();
  crossed.rotateY(Math.PI / 2);
  return mergeGeometries([flat, crossed])!;
}

export function createSnowflakes(scene: THREE.Scene): Snowflakes {
  const group = new THREE.Group();
  scene.add(group);

  const geometry = flakeGeometry();
  // Emissive rather than glowing on its own: it clears the bloom threshold, so a
  // flake is findable from far enough up the road to plan a line to it, while
  // still taking real light and shading like part of the world.
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.55,
    emissive: 0x7fd4ff,
    emissiveIntensity: 0.9,
    transparent: true,
  });

  type Piece = {
    mesh: THREE.Mesh;
    mat: THREE.MeshStandardMaterial;
    absorb: number;
    // Where the flake was RELATIVE TO THE CUBE when it was taken. The absorb
    // plays out in the cube's frame, not the world's - see update().
    off: THREE.Vector3;
  };
  const pieces: Piece[] = [];

  // Each flake owns its material: one being eaten fades alone.
  function piece(): Piece {
    const mat = material.clone();
    const mesh = new THREE.Mesh(geometry, mat);
    // Tilted off vertical so the spin shows the faces rather than a flat edge.
    mesh.rotation.x = 0.34;
    group.add(mesh);
    return { mesh, mat, absorb: -1, off: new THREE.Vector3() };
  }

  let t = 0;

  return {
    update(flakes, at, dt) {
      t += dt;
      while (pieces.length < flakes.length) pieces.push(piece());

      for (let i = 0; i < pieces.length; i++) {
        const p = pieces[i];
        const f = flakes[i];
        if (!f) {
          p.mesh.visible = false;
          continue;
        }
        // A taken flake is eaten, and then stays gone until the lap line puts a
        // fresh set out. The offset is captured once, at the moment it is taken.
        // Taken by a race ghost: gone where it stood. The absorb below flies
        // the flake into the PLAYER's cube, which would credit the wrong racer.
        if (f.taken && f.byGhost) {
          p.mesh.visible = false;
          p.absorb = -1;
          continue;
        }
        if (f.taken && p.absorb < 0) {
          p.absorb = 0;
          p.off.set(f.x - at.x, f.y - at.y, f.z - at.z);
        }
        if (!f.taken) p.absorb = -1;
        if (p.absorb >= 0) {
          p.absorb += dt;
          if (p.absorb >= ABSORB_S) {
            p.mesh.visible = false;
            continue;
          }
        }
        p.mesh.visible = true;
        p.mesh.rotation.y += dt * 2.2;
        if (p.absorb >= 0) {
          const k = p.absorb / ABSORB_S;
          // IN THE CUBE'S FRAME: the flake rides along with the cube and its
          // offset closes to nothing. Lerping from the fixed world point where
          // it was taken toward the cube was the obvious version and it looked
          // broken - the cube pulls away at 30m/s while the lerp is still slow,
          // so the flake visibly stopped, fell behind, and then came rushing
          // back in. Nothing that has been absorbed should ever be behind you.
          const close = Math.pow(1 - k, 1.6);
          p.mesh.position.set(
            at.x + p.off.x * close,
            at.y + p.off.y * close,
            at.z + p.off.z * close
          );
          p.mesh.scale.setScalar((f.reach ? f.reach / RACE_REACH_M : 1) * Math.max(0.001, 1 - k * k));
          // Brightening as it goes: the last frame of a flake is a flash inside
          // the cube, which is where the ice comes back from.
          p.mesh.rotation.y += dt * 14;
          p.mat.emissiveIntensity = 0.9 + k * 3;
          p.mat.opacity = 1;
        } else {
          p.mesh.position.set(f.x, f.y + Math.sin(t * 2 + i * 1.7) * 0.12, f.z);
          // Breathing, so a flake in the distance is not mistaken for scenery. As big
          // as its reach: a race flake on a wide road takes from further off, and has to look it.
          p.mesh.scale.setScalar((f.reach ? f.reach / RACE_REACH_M : 1) * (1 + Math.sin(t * 3 + i) * 0.08));
          p.mat.opacity = 1;
          p.mat.emissiveIntensity = 0.9;
        }
      }
    },

    reset() {
      for (const p of pieces) {
        p.absorb = -1;
        p.mesh.visible = false;
        p.mesh.scale.setScalar(1);
        p.mat.opacity = 1;
        p.mat.emissiveIntensity = 0.9;
      }
    },
  };
}
