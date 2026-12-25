// The cube's ink line and the hat on its head: the cartoon look (hatparts.ts) applied
// to the cube itself. Strictly cosmetic, like the melt it follows.
//
// THE INK is the cube's own geometry drawn inside out, a little larger. It SHARES the
// geometry and the morph influences, so it melts with the cube vertex for vertex; a
// displaced copy would have kept the shape of a fresh cube round a puddle.
//
// The cube is see-through, more so as it melts, and the ink is behind it: left alone, the
// far side of the hull showed THROUGH the ice and a wet cube went grey. So the cube's own
// back faces are laid into the depth buffer first, colourless: the hull is then cut away
// everywhere inside the silhouette and only the rim is left. Back faces, not front: the
// core and the bubbles sit in front of them and still draw.
//
// THE HAT rides the crown. The melt moves the top of the cube down (two morph targets,
// meltshape.ts) and shrinks it; the hat follows the crown and stays in proportion to the
// cube as DRAWN (melt.ts footprint). Kept near full size, it hid a half-melted cube under
// its own brim from the race camera, and the shrinking cube is how a player reads danger.
// Call wearCube AFTER createMeltVisual: melt.ts squashes whatever the body holds when
// it is built (the core, the bubbles), and neither of these is that.
import * as THREE from 'three';
import { PLAYER_SIZE } from '../core/constants';
import { CUBE_LAYER } from './cube';
import { INK, HAT_SCALE } from './hatparts';
import { createGear, FACE_AT } from './gear';
import type { Face } from './gear';
import type { Worn } from '../sim/locker';
import { roundedVertex, slumpedVertex } from './meltshape';

const R = PLAYER_SIZE / 2;
export const INK_GROW = 1.045; // the hull's size over the cube's: about the hats' ink width at the faces
const SEAT = 0.03; // clear of the ice's bumps; each hat's seat closes the gap

// Where the middle of the top face goes under each morph target.
const top = new THREE.Vector3(0, R, 0);
const rounded = new THREE.Vector3();
const slumped = new THREE.Vector3();
roundedVertex(top, rounded);
slumpedVertex(rounded, slumped);

const BACK_DEPTH = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.BackSide });

/** The ink line on a mesh of the cube's geometry: the cube, and each piece of one that was split (iceslab.ts). Returns the hull, named 'ink'. */
export function inkOn(body: THREE.Mesh): THREE.Mesh {
  const ink = new THREE.Mesh(body.geometry, INK);
  ink.name = 'ink';
  ink.scale.setScalar(INK_GROW);
  const back = new THREE.Mesh(body.geometry, BACK_DEPTH);
  // After the world (order 0), back faces first, then the ink they cut.
  back.renderOrder = 1;
  ink.renderOrder = 2;
  // One array of influences for all three: they melt as the cube does.
  if (body.morphTargetInfluences) ink.morphTargetInfluences = back.morphTargetInfluences = body.morphTargetInfluences;
  body.add(back, ink);
  return ink;
}

/** What the cube wears, face by face (render/gear.ts): `set` changes it (the menu's cube does; a race wears one set and keeps it).
 *  `melt`: the cube's melt visual when it has one, for the width it is drawn at. */
export function wearCube(player: THREE.Object3D, worn: Worn, melt?: { footprint(): number }): { set(worn: Worn): void } {
  const body = player.userData.body as THREE.Mesh;
  const ink = inkOn(body);
  const full = melt?.footprint() ?? 1;
  const calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches; // nothing swishes then
  let mounts: { at: Face; holder: THREE.Group }[] = [];
  // Before every draw of the ink (a Group has no such hook): sit each piece on its face as the cube is drawn this frame.
  const seat = () => {
    if (!mounts.length) return;
    const [round, slump] = body.morphTargetInfluences ?? [0, 0];
    const crown = R + round * (rounded.y - R) + slump * (slumped.y - rounded.y);
    const size = melt ? melt.footprint() / full : 1; // the cube's width as drawn, over its width when whole
    const t = calm ? 0.12 : performance.now() / 1000;
    for (const { at, holder } of mounts) {
      // A hat rides the crown; what is on a side or the back stays half way up what is left of the cube.
      if (at === 'top') holder.position.set(0, crown + SEAT * (1 - slump), 0);
      else holder.position.set(FACE_AT[at][0], (crown - R) / 2, FACE_AT[at][2]);
      holder.children[0].userData.sway?.(t); // a piece that moves (the shark's tail: render/gear.ts)
      holder.scale.set(1 / body.scale.x, 1 / body.scale.y, 1 / body.scale.z).multiplyScalar((at === 'top' ? HAT_SCALE : 1) * size); // the body's own scale is undone, axis by axis (a split cube is narrow for a moment): `size` already has it
    }
  };
  ink.onBeforeRender = seat;
  const set = (next: Worn) => {
    for (const m of mounts) body.remove(m.holder);
    mounts = (['top', 'side', 'tail'] as const).flatMap((slot) => (next[slot] ? createGear(next[slot]!) : [])).map(({ at, obj }) => {
      const holder = new THREE.Group();
      holder.name = 'hat';
      holder.add(obj);
      body.add(holder);
      return { at, holder };
    });
    body.traverse((o) => o.layers.set(CUBE_LAYER));
    seat();
  };
  set(worn);
  player.userData.wear = set; // a hat found in the middle of a run goes on at once (core/endlesssecret.ts)
  return { set };
}
