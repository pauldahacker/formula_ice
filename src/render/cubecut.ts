// THE SPLIT, as it is drawn on the player's cube. sim/endless.ts decides what a hit took; this shows what is KEPT
// (what left is render/iceslab.ts).
// TWO PIECES OF ONE CUBE, THEN A SMALLER CUBE, WITH NOTHING GROWING BACK (Paul, 2026-12-21: "it does not look like a cube
// getting split, rather more like its removed from the cube in a straight line, then the cube magically regenerates to
// a cubic form, i want the whole thing to be credible, and smooth... the black border should always be around the cube
// even when split"). The first version CLIPPED the cube along a plane and laid a flat pale face on the cut, with no
// ink round it; then the clip slid back out while the cube shrank, which is the cut part growing back.
// Now nothing is clipped. For HOLD_S the kept piece is the cube itself, as narrow as what it kept and standing where
// that part stood, ink line and all. Then for FORM_S it SETTLES: it gets lower and shorter as it gets wider, the same
// ice the whole way (the cube it ends as holds exactly what the piece held), and slides back under the cube's middle.
// A tremor turns the nose a hair toward what was hit. All of it is drawing: the physics has had the smaller cube
// since the step of the hit. The hat keeps its shape (cubeink.ts undoes the body's scale axis by axis).
import type * as THREE from 'three';
import { PLAYER_SIZE } from '../core/constants';
import { INK_GROW } from './cubeink';

const HOLD_S = 0.07, FORM_S = 0.5, FIT_RATE = 10;
const OVER = 1.1; // the settle goes a hair past and comes back: 0 is a plain ease
const WOBBLE_S = 0.36, WOBBLE_FADE = 0.18, WOBBLE = 0.05, WOBBLE_PER = 0.1; // radians, and per share lost: a tremor (it was half a radian of nose swing, part of what "derouted")
const GONE = 1e-4;
/** A self-lit pale ice at full strength shines like a lamp: the bloom starts at 0.7 (hatparts.ts OWN_MAX has the story). */
export const UNDER_BLOOM = 0.66;

export type CubeCut = {
  /** The cube has just lost `share` of its width on `side` (1 its right, -1 its left). */
  hit(share: number, side: number): void;
  /** The cube is in pieces: nothing is drawn until `reset`. */
  hide(): void;
  /** Right after the cube is placed: the size it is drawn at (`edge` is what its ice makes). */
  size(player: THREE.Object3D, edge: number, dt: number): number;
  /** Just before the draw, after the camera has read the cube: the piece's width and place, the tremor. */
  pose(player: THREE.Object3D): void;
  reset(): void;
};

export function createCubeCut(): CubeCut {
  let hidden = false;
  let scale = 1, from = 1, side = 1, share = 0, t = Infinity, wobble = Infinity, swing = 0;
  let wide = 1, aside = 0; // this frame: the piece's width over its height, and how far it stands from the cube's middle, metres
  const calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  /** 0 while the piece holds, to 1 when it is a cube again. */
  const settled = () => {
    const p = Math.min(1, Math.max(0, (t - HOLD_S) / FORM_S)) - 1;
    return 1 + (OVER + 1) * p * p * p + OVER * p * p;
  };

  return {
    hit(lost, s) {
      from = scale;
      side = s || 1;
      share = Math.min(0.95, lost);
      t = 0;
      wobble = 0;
      swing = -side * (WOBBLE + WOBBLE_PER * lost);
    },
    hide() {
      hidden = true;
      t = Infinity;
    },
    size(player, edge, dt) {
      t += dt;
      wobble += dt;
      let width = scale;
      if (t < HOLD_S + FORM_S) {
        const k = settled();
        scale = from + (edge - from) * k; // its height, and its length
        width = from * (1 - share) + (edge - from * (1 - share)) * k;
        aside = -side * ((from * share * PLAYER_SIZE) / 2) * (1 - k);
      } else {
        scale += (edge - scale) * Math.min(1, FIT_RATE * dt); // ice won back: it grows smoothly
        width = scale;
        aside = 0;
      }
      wide = width / scale;
      player.scale.setScalar(hidden ? GONE : scale);
      player.position.y -= ((1 - scale) * PLAYER_SIZE) / 2; // its middle is its transform: stand it on the road
      return scale;
    },
    pose(player) {
      const body = player.userData.body as THREE.Mesh;
      if (!calm && wobble < WOBBLE_S * 2) player.rotation.y += swing * Math.exp(-wobble / WOBBLE_FADE) * Math.sin((wobble / WOBBLE_S) * 2 * Math.PI);
      body.scale.set(wide, 1, 1);
      body.getObjectByName('ink')?.scale.set(1 + (INK_GROW - 1) / wide, INK_GROW, INK_GROW); // the line as thick across the narrow way
      if (aside !== 0 && !hidden) {
        const h = player.rotation.y;
        player.position.x += Math.cos(h) * aside;
        player.position.z -= Math.sin(h) * aside;
      }
    },
    reset() {
      hidden = false;
      scale = from = wide = 1;
      aside = 0;
      t = wobble = Infinity;
    },
  };
}
