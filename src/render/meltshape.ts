// The SHAPE of a melting cube: two morph targets, as pure geometry.
//
// Separate from melt.ts because that file is the runtime - what influence to
// drive at what melt, the regrow animation, the wetness of the material. This
// is only where a vertex goes, it is deterministic, and it is the part worth
// reading on its own when the cube looks wrong.
import * as THREE from 'three';
import { PLAYER_SIZE } from '../core/constants';

const R = PLAYER_SIZE / 2;

// TWO targets, driven at different rates, because melting is two things
// happening at different speeds. ROUNDED comes on early: the corners go and the
// silhouette softens while the cube is still recognisably a cube. SLUMPED comes
// on late: what is left collapses and spreads into a puddle. One target doing
// both made a half-melted cube a flat slab, which reads as squashed, not melted.
// Deterministic lumpiness from a direction, layered sines like the frost jitter
// in cube.ts: coincident vertices get identical offsets, so the mesh stays
// watertight, and every run melts into the same lopsided shape.
// How much of its size a fully melted cube has lost. Shared by the player's cube
// (melt.ts) and the race's opponents (ghost.ts), so a rival at half melt is the
// size you are at half melt.
export const MELT_SHRINK = 0.45;

export function lump(x: number, y: number, z: number): number {
  return (Math.sin(x * 4.1 + y * 2.7 + 1.3) + Math.sin(z * 3.3 - y * 1.9) * 0.6) / 1.6;
}

export function roundedVertex(v: THREE.Vector3, out: THREE.Vector3) {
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
//
// A FOOT, NOT A SQUASH. This used to widen the whole body by 1.2 and the crown
// with it, while compressing the height to a quarter - which is a box scaled
// down one axis, and a box scaled down one axis reads as SQUISHED however round
// its corners are. Melting is not uniform: the crown narrows as it sags, and the
// spreading happens in the last inch above the road, where the water actually
// goes. So the widening is a sharp function of height, the top is pulled IN
// rather than out, and the foot leans to one side - a puddle with a direction
// looks poured, an axially symmetric one looks pressed.
//
// SMALLER, NOT WIDER. The foot used to add 1.55 to the spread and the crown fell
// to 0.6R of height, which measured out as a shape 2.1R tall and up to 3.25R
// wide at full melt - against a cube that started 2R on every side. It was
// WIDER at the end than it began, and a silhouette that grows sideways while it
// loses height reads as pressed flat, whatever the corners are doing. The whole
// point of the mode is that the cube is disappearing.
// The end state is now about 2.1R across and 1.35R tall before the uniform
// shrink in melt.ts takes it down again - so it slumps (still half again as wide
// as it is tall, still lopsided, still a foot) while ending up smaller than the
// cube in every direction.
export function slumpedVertex(rounded: THREE.Vector3, out: THREE.Vector3) {
  const h = (rounded.y + R) / (2 * R); // 0 at the bottom, 1 at the top
  const foot = Math.pow(1 - h, 2.2); // ~1 at the base, near 0 by mid-height
  const spread = 0.72 + foot * 0.4;
  // Lopsided, and only down in the foot: the same deterministic lumpiness the
  // rounding uses, so the two agree about which side of this cube is heavier.
  const lean = 1 + 0.3 * foot * lump(rounded.x / R, 0, rounded.z / R);
  out.set(
    rounded.x * spread * lean,
    // The crown falls furthest. Linear height mapping kept the top a flat lid;
    // the power drops it toward the mass below so the silhouette domes over.
    -R * 0.98 + Math.pow(h, 1.45) * R * 1.35,
    rounded.z * spread * lean
  );
}
