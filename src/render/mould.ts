// The mould: twelve wireframe edges of a whole cube, standing where the ice is
// about to come back to.
//
// A refill snaps the melt to zero in a single physics step. Without something
// marking the destination, the cube just IS bigger the next time you look at it -
// the most important event in the mode passes without an image. The wireframe
// gives the regrow somewhere to happen: an empty cube-shaped space that ice
// rushes in to fill, which is what refreezing looks like.
//
// Hung on the PLAYER object, not on the body: the body is the thing that shrinks
// and morphs, and the whole point of this is to stay the size the ice is
// returning to.
//
// PURELY COSMETIC, and driven entirely by render/melt.ts.
import * as THREE from 'three';
import { PLAYER_SIZE } from '../core/constants';

export type Mould = {
  /** Progress 0..1 through the regrow. 1 puts it away. */
  set(k: number): void;
  hide(): void;
};

export function createMould(player: THREE.Object3D): Mould {
  const lines = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(PLAYER_SIZE, PLAYER_SIZE, PLAYER_SIZE)),
    new THREE.LineBasicMaterial({
      color: 0xbfeaff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  lines.visible = false;
  player.add(lines);
  const material = lines.material as THREE.LineBasicMaterial;

  return {
    set(k) {
      if (k >= 1) {
        lines.visible = false;
        return;
      }
      lines.visible = true;
      // Brightest at the start, when there is the most empty space inside it to
      // explain, and gone by the time the ice has filled it.
      material.opacity = 0.85 * Math.pow(1 - k, 1.6);
      // Slightly proud of the cube at first and closing onto it: a mould being
      // filled, rather than an outline stuck to the surface.
      lines.scale.setScalar(1 + 0.16 * (1 - k));
    },
    hide() {
      lines.visible = false;
      material.opacity = 0;
    },
  };
}
