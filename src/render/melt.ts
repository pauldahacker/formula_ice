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
import { roundedVertex, slumpedVertex, MELT_SHRINK } from './meltshape';
import { createDrips } from './drips';
import { createMould } from './mould';

const R = PLAYER_SIZE / 2;
const REGROW_S = 0.45;
// A drop of at least this much in one call is a refill; less is the number moving.
const REGROW_TRIGGER = 0.04;

export type MeltVisual = {
  /** melt 0..1. Shape, wetness and the fading core. Called from the sim step. */
  apply(melt: number): void;
  /** Half the cube's width as currently DRAWN, in world units - what anything
   *  cast by the cube (its shadow, its trail) has to match. */
  footprint(): number;
  /** Drips and the regrow animation, from the render loop. (x, y, z) is the cube's underside. */
  update(melt: number, x: number, y: number, z: number, dt: number): void;
  reset(): void;
};

export function createMeltVisual(scene: THREE.Scene, player: THREE.Object3D): MeltVisual {
  const body = player.userData.body as THREE.Mesh;
  const material = body.material as THREE.MeshToonMaterial; // cubepaint.ts
  const baseOpacity = material.opacity;
  const baseEmissive = material.emissive?.clone(), glint = material.userData.glint as { value: number } | undefined, baseGlint = glint?.value ?? 0; // half the cube's colour is its own glow, and its glint is painted in (cubepaint.ts)

  // --- the shape ----------------------------------------------------------
  const positions = body.geometry.attributes.position as THREE.BufferAttribute;
  const roundDelta = new Float32Array(positions.count * 3);
  const slumpDelta = new Float32Array(positions.count * 3);
  const v = new THREE.Vector3();
  const rounded = new THREE.Vector3();
  const slumped = new THREE.Vector3();
  // THE SILHOUETTE OF EACH SHAPE, measured rather than guessed (footprint()
  // below says why). Half-extent across local x/z: the shadow quad turns with
  // the heading and the trail is laid across it, so both want that number.
  let halfBase = 0;
  let halfRound = 0;
  let halfSlump = 0;
  for (let i = 0; i < positions.count; i++) {
    v.fromBufferAttribute(positions, i);
    roundedVertex(v, rounded);
    slumpedVertex(rounded, slumped);
    // Measured BEFORE the two become deltas, three lines down.
    halfBase = Math.max(halfBase, Math.abs(v.x), Math.abs(v.z));
    halfRound = Math.max(halfRound, Math.abs(rounded.x), Math.abs(rounded.z));
    halfSlump = Math.max(halfSlump, Math.abs(slumped.x), Math.abs(slumped.z));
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
  // ...and how wide it came out. Written by draw(), so it describes the frame on
  // SCREEN rather than the melt the sim is at - they differ during a regrow.
  let drawnHalf = halfBase;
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
    // Volume goes with the water, on top of the shape change - and it is the
    // bigger half of the effect now, not a garnish on it. At 0.22 the cube was
    // losing its height to the slump and keeping its footprint, which is what
    // made the last seconds read as a cube pressed flat rather than one running
    // out. Ending at 0.55 of full size is what puts "shrinking" back in front.
    const shrink = MELT_SHRINK;
    body.scale.setScalar(1 - m * shrink);
    // The silhouette this frame: the measured widths blended by the very
    // influences three.js is blending the vertices with, at the same scale.
    drawnHalf =
      (1 - m * shrink) *
      (halfBase +
        body.morphTargetInfluences![0] * (halfRound - halfBase) +
        body.morphTargetInfluences![1] * (halfSlump - halfRound));
    // ...which would lift the base off the road, so put it back down. Same
    // coefficient by necessity: the two cancel exactly, which is what keeps the
    // underside planted whatever the scale is doing.
    body.position.y = -m * shrink * R;
    // Wet ice is more see-through. (It went glossy too, until the cartoon paint: no roughness to lower.)
    material.opacity = baseOpacity - m * 0.25;
    if (material.emissive) {
      // A WARM SHEEN, not a coal. This was 0xff5a1f at 0.85 and the cube went
      // orange enough to look lit from inside - a hot object in a lava world
      // rather than a cold one losing to it. The point of the mode is that the
      // ice stays ice until it is gone, so the heat stays in the world (fog and
      // sky, below) and only grazes the cube.
      // ADDED TO the paint's own glow: setting the hex turned the cube slate at step one.
      material.emissive.setHex(0xffb083).multiplyScalar(m * 0.1).add(baseEmissive!);
    }
    if (glint) glint.value = baseGlint * Math.max(0, 1 - m * 1.3); // it goes with the core, below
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

    footprint: () => drawnHalf,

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
