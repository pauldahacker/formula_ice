// What melting LOOKS like, on the cube itself.
//
// The first version was a scale: narrower and shorter as melt rose. A cube that
// is simply smaller reads as "far away", not as "melting" - the silhouette is
// still a cube with sharp corners right up to the moment it dies. Ice does the
// opposite: corners go first, because they have the most surface for their
// volume, and what is left slumps and spreads.
//
// So the shape is MORPH TARGETS, not a scale (see below for the two of them).
// Corners travel the furthest, face centres barely move, and the cube rounds
// off the way a real one does. Flat shading takes its normals from screen-space
// derivatives, so the facets re-light themselves as it changes.
//
// REGROWING is its own animation, not the melt run backwards. A refill snaps the
// number to zero in one physics step, and a cube that pops back to full size
// between two frames is a state change nobody sees happen. So the shape eases
// back over REGROW_S into a wireframe mould (mould.ts) standing at full size.
//
// PURELY COSMETIC. Melt never touches the physics: a cube that also handled
// worse would spiral, and those melting can least afford it.
import * as THREE from 'three';
import { PLAYER_SIZE } from '../core/constants';
import { createDrips } from './drips';
import { createMould } from './mould';

const R = PLAYER_SIZE / 2;
const REGROW_S = 0.45;
// A drop of at least this much in one call is a refill; less is the number moving.
const REGROW_TRIGGER = 0.04;

export type MeltVisual = {
  /** melt 0..1. Shape, wetness and the fading core. Called from the sim step. */
  apply(melt: number): void;
  /** Drips and the regrow animation, from the render loop. (x, y, z) is the cube's underside. */
  update(melt: number, x: number, y: number, z: number, dt: number): void;
  reset(): void;
};

// TWO targets, driven at different rates, because melting is two things
// happening at different speeds. ROUNDED comes on early: the corners go and the
// silhouette softens while the cube is still recognisably a cube. SLUMPED comes
// on late: what is left collapses and spreads into a puddle. One target doing
// both made a half-melted cube a flat slab, which reads as squashed, not melted.
// Deterministic lumpiness from a direction, layered sines like the frost jitter
// in cube.ts: coincident vertices get identical offsets, so the mesh stays
// watertight, and every run melts into the same lopsided shape.
function lump(x: number, y: number, z: number): number {
  return (Math.sin(x * 4.1 + y * 2.7 + 1.3) + Math.sin(z * 3.3 - y * 1.9) * 0.6) / 1.6;
}

function roundedVertex(v: THREE.Vector3, out: THREE.Vector3) {
  const len = v.length() || 1;
  out.copy(v).multiplyScalar(1 / len); // the direction alone
  // Radius varies with direction, so the cube does not resolve into a billiard
  // ball: a perfect sphere reads as a different object that swapped in, where a
  // lopsided blob reads as the same cube, gone soft. Ice melts unevenly, and
  // this is the whole reason the shape stops being recognisable at all.
  out.multiplyScalar(R * (0.9 + 0.22 * lump(out.x, out.y, out.z)));
  out.y -= R * 0.06; // sagging under its own weight before it even slumps
}

// Applied ON TOP of the rounded shape (the deltas below are chained), so the
// two influences compose instead of fighting over the same vertex.
function slumpedVertex(rounded: THREE.Vector3, out: THREE.Vector3) {
  const h = (rounded.y + R) / (2 * R); // 0 at the bottom, 1 at the top
  // Wider low down: melt runs downhill and pools around the base.
  const spread = 1.2 + (1 - h) * 0.55;
  out.set(rounded.x * spread, -R * 0.96 + h * R * 0.55, rounded.z * spread);
}

export function createMeltVisual(scene: THREE.Scene, player: THREE.Object3D): MeltVisual {
  const body = player.userData.body as THREE.Mesh;
  const material = body.material as THREE.MeshStandardMaterial;
  const baseRoughness = material.roughness;
  const baseOpacity = material.opacity;

  // --- the shape ----------------------------------------------------------
  const positions = body.geometry.attributes.position as THREE.BufferAttribute;
  const roundDelta = new Float32Array(positions.count * 3);
  const slumpDelta = new Float32Array(positions.count * 3);
  const v = new THREE.Vector3();
  const rounded = new THREE.Vector3();
  const slumped = new THREE.Vector3();
  for (let i = 0; i < positions.count; i++) {
    v.fromBufferAttribute(positions, i);
    roundedVertex(v, rounded);
    slumpedVertex(rounded, slumped);
    // Both are offsets FROM THE BASE vertex, and the second is what the slump
    // adds on top of the first - three.js sums the influences.
    rounded.sub(v).toArray(roundDelta, i * 3); // rounded is the delta from here on
    slumped.sub(v).sub(rounded).toArray(slumpDelta, i * 3);
  }
  body.geometry.morphAttributes.position = [
    new THREE.BufferAttribute(roundDelta, 3),
    new THREE.BufferAttribute(slumpDelta, 3),
  ];
  body.geometry.morphTargetsRelative = true;
  body.updateMorphTargets();

  // The cloudy core and its bubbles are children of the shell, so they have to
  // slump with it or they poke straight through the rounded silhouette. The
  // twenty bubbles share one material, so collect by identity - fading it twenty
  // times over would compound into nothing on the first frame.
  const inners = body.children.map((child) => ({ child, scale: child.scale.clone() }));
  const seen = new Set<THREE.Material & { opacity: number }>();
  for (const { child } of inners) {
    child.traverse((o) => {
      const mat = (o as THREE.Mesh).material as (THREE.Material & { opacity: number }) | undefined;
      if (mat && 'opacity' in mat) seen.add(mat);
    });
  }
  const innerFades = [...seen].map((material) => ({ material, opacity: material.opacity }));

  const drips = createDrips(scene); // water leaves the cube as well as reshaping it
  const mould = createMould(player); // the wireframe the ice grows back into

  // What the cube is DRAWN at, which lags the real melt while it regrows.
  let shown = 0;
  let target = 0;
  let regrow = -1;

  function apply(melt: number) {
    const m = Math.min(1, Math.max(0, melt));
    // Melting is continuous and follows the number exactly. A refill is a jump,
    // and jumps get animated instead - see update().
    if (m < target - REGROW_TRIGGER) regrow = 0;
    target = m;
    // While a regrow is running, update() owns `shown`. Assigning it here as
    // well is the obvious version and it is wrong: the melt starts climbing
    // again from zero on the very next physics step, so the cube snapped to
    // full-size-minus-nothing a frame after the flake and the animation only
    // ever played when the game happened to be idle.
    if (regrow >= 0) return;
    shown = m;
    draw(shown);
  }

  function draw(melt: number) {
    const m = Math.min(1, Math.max(0, melt));
    // Rounding runs ahead of the melt fraction so trouble is visible while
    // there is still time to fix it; the collapse lags behind it, so the last
    // stretch of a run is where the cube actually goes.
    body.morphTargetInfluences![0] = Math.pow(m, 0.4);
    body.morphTargetInfluences![1] = Math.pow(m, 1.9);
    // A little volume goes with the water, on top of the shape change.
    body.scale.setScalar(1 - m * 0.22);
    // ...which would lift the base off the road, so put it back down.
    body.position.y = -m * 0.22 * R;
    // Wet ice is GLOSSY and more see-through - the frost finish goes first.
    material.roughness = baseRoughness - m * 0.62;
    material.opacity = baseOpacity - m * 0.25;
    if (material.emissive) {
      // A WARM SHEEN, not a coal. This was 0xff5a1f at 0.85 and the cube went
      // orange enough to look lit from inside - a hot object in a lava world
      // rather than a cold one losing to it. The point of the mode is that the
      // ice stays ice until it is gone, so the heat stays in the world (fog and
      // sky, below) and only grazes the cube.
      material.emissive.setHex(0xffb083);
      material.emissiveIntensity = m * 0.1;
    }
    for (const { child, scale } of inners) {
      child.scale.set(scale.x * (1 - m * 0.35), scale.y * (1 - m * 0.8), scale.z * (1 - m * 0.35));
      child.position.y = -m * R * 0.3;
    }
    // The core and the bubbles are the last of the frozen interior; they go
    // before the shell does, or they end up floating in a puddle.
    for (const fade of innerFades) {
      fade.material.opacity = fade.opacity * Math.max(0, 1 - m * 1.3);
    }
  }

  return {
    apply,

    update(melt, x, y, z, dt) {
      drips.update(melt, x, y, z, dt);
      if (regrow < 0) return;
      regrow += dt;
      const k = Math.min(1, regrow / REGROW_S);
      // Eased out, so the ice rushes in and settles rather than sliding home at
      // a constant rate - the same curve a thing snapping back into shape has.
      if (k >= 1) regrow = -1;
      shown = k >= 1 ? target : shown + (target - shown) * (1 - Math.pow(1 - k, 3));
      draw(shown);
      mould.set(k);
    },

    reset() {
      // No animation on a restart: nothing regrew, the run simply started again.
      regrow = -1;
      shown = 0;
      target = 0;
      mould.hide();
      draw(0);
      drips.reset();
    },
  };
}
