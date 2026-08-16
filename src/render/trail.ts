// The drift ribbon's shape, colour and shaders - the wet streak the cube leaves
// while sliding. Data and GLSL only; effects.ts owns the mesh and drives it,
// because the ribbon shares the shadow's track queries and its update loop.
//
// PURELY COSMETIC. Nothing here is read by the physics: the trail is drawn from
// state.isSliding after the fact and never feeds back into grip or speed.
import * as THREE from 'three';
import { PLAYER_SIZE } from '../core/constants';

export const TRAIL_WIDTH = PLAYER_SIZE;
export const TRAIL_POINT_SPACING = 0.5; // world units of travel between ribbon points
export const TRAIL_MAX_POINTS = 96;
export const MIN_TRAIL_SPEED = 2; // no trail when dawdling

// Shared by both styles: points are only ever removed from the tail, so a
// shorter-lived point dropped mid-ribbon would hit alpha 0 while its older
// neighbors linger - a transparent hole where a drift ended. One life keeps
// the ribbon a continuous head-to-tail fade.
export const TRAIL_LIFE = 2.0;
// The icy melt streak, only while a slide is in progress.
export const DRIFT_TRAIL = { color: new THREE.Color(0x3E84BD), opacity: 0.45, life: TRAIL_LIFE };
// Damp ground behind normal driving: a faint gray sheen.
export const HUMID_TRAIL = { color: new THREE.Color(0x9BACC4), opacity: 0.4, life: TRAIL_LIFE };

export const TRAIL_VERTEX_SHADER = `
  attribute float alpha;
  attribute vec3 tint;
  varying float vAlpha;
  varying vec3 vTint;
  void main() {
    vAlpha = alpha;
    vTint = tint;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const TRAIL_FRAGMENT_SHADER = `
  varying float vAlpha;
  varying vec3 vTint;
  void main() {
    gl_FragColor = vec4(vTint, vAlpha);
  }
`;

// Just the bits of a moving object the effects need, so the ghost can drive
// the same trail with a velocity synthesized from its recorded frames.

export type TrailPoint = {
  x: number;
  y: number;
  z: number;
  // Half-width offset direction at this point (in the surface plane,
  // perpendicular to travel) - the ribbon's two edges are p +/- r*halfWidth.
  rx: number;
  ry: number;
  rz: number;
  age: number;
  // Style captured when the point was dropped (drift streak or damp sheen).
  r: number;
  g: number;
  b: number;
  opacity: number;
  life: number;
  // Half-width multiplier captured at drop time, so a melting cube's ribbon
  // narrows FROM THE HEAD as it goes: points laid down when the cube was whole
  // stay wide, which is what makes the taper read as the cube losing size
  // rather than as the whole ribbon being resized under you.
  w: number;
};
