// WHAT THE CUBE WEARS, section by section (sim/locker.ts; Paul, 2026-12-21: "sides (butterfly wings, shark side fins,
// magic wand), tops (current hats + fairy hat + shark fin), and tails (shark tail, lizard tail, piggy tail)"). Built in
// code from hatparts.ts, in the hats' cartoon look: three flat tones and an ink line.
// A piece is MOUNTED on a face of the cube: `top` (the hats' place), `left` and `right` (-x and +x), `back` (+z: the face
// the race camera looks at, so a tail is seen in every race). Its origin is the middle of that face and it is built
// OUTWARD from there, in the cube's units (the cube is 1 wide). cubeink.ts keeps each on its face as the cube melts or
// is cut. Shapes are first drawings, seen in stills on the menu's cube and from the race camera; nobody has raced in them.
import * as THREE from 'three';
import type { ItemId } from '../sim/locker';
import { part, lathe, sweep, plate } from './hatparts';
import { createHat, isHat } from './hats';
import { catEars, whiskers, catTail, horns, jellyHat, dragonWing, dragonTail } from './gearsets';

export type Face = 'top' | 'left' | 'right' | 'back';
export type Mount = { at: Face; obj: THREE.Object3D };

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const SHARK = 0x5f7f9e;
/** A plate turned so its outline's x runs back (+z) and its y up: a fin seen from the side. */
const upright = (g: THREE.BufferGeometry) => g.rotateY(-Math.PI / 2);
/** A plate laid flat: its outline's x runs out (+x), its y back (+z). */
const flat = (g: THREE.BufferGeometry) => g.rotateX(Math.PI / 2);

function fairy(): THREE.Group {
  const PETAL = 0xff8fc7, LEAF = 0x58b96b;
  const g = new THREE.Group();
  // A flower worn upside down: a bell whose rim is five petals.
  const bell = lathe([[0.3, -0.12], [0.31, 0], [0.5, 0.01], [0.62, 0.05], [0.56, 0.13], [0.42, 0.25], [0.31, 0.37], [0.17, 0.46], [0, 0.49]]);
  const p = bell.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const r = Math.hypot(p.getX(i), p.getZ(i)), out = Math.max(0, (r - 0.36) / 0.26), wave = Math.cos(Math.atan2(p.getZ(i), p.getX(i)) * 5);
    if (out > 0) p.setXYZ(i, p.getX(i) * (1 + 0.13 * wave * out), p.getY(i) + (0.05 * wave - 0.03) * out, p.getZ(i) * (1 + 0.13 * wave * out));
  }
  bell.computeVertexNormals();
  g.add(part(bell, PETAL));
  g.add(part(lathe([[0.2, 0.43], [0.17, 0.49], [0.09, 0.54], [0, 0.55]]), LEAF));
  g.add(part(sweep([v(0, 0.52, 0), v(0.02, 0.7, 0), v(0.13, 0.82, 0), v(0.24, 0.77, 0), v(0.22, 0.68, 0)], 0.04, 0.022), LEAF));
  g.rotation.z = -0.07;
  return g;
}

function sharkFin(): THREE.Group {
  const g = new THREE.Group();
  // The dorsal fin: its leading edge rakes back to a rounded tip, the trailing edge is hollow. It goes down into the ice like a hat's seat.
  g.add(part(upright(plate([[-0.34, -0.12], [-0.3, 0.02], [-0.14, 0.3], [0.08, 0.56], [0.28, 0.68], [0.25, 0.44], [0.2, 0.24], [0.26, 0.04], [0.3, -0.12]], 0.1)), SHARK));
  return g;
}

function wing(side: 1 | -1): THREE.Group {
  const g = new THREE.Group(), flip = side < 0;
  const upper = part(plate([[0, 0.04], [0.16, 0.36], [0.46, 0.64], [0.76, 0.66], [0.84, 0.44], [0.66, 0.2], [0.34, 0.04], [0, -0.04]], 0.045, true, flip), 0xff7ab8);
  const lower = part(plate([[0, 0.02], [0.32, -0.02], [0.58, -0.16], [0.6, -0.4], [0.4, -0.5], [0.18, -0.36], [0.02, -0.12]], 0.045, true, flip), 0xffc857);
  lower.position.z = 0.02;
  g.add(upper, lower);
  // Two pale spots on the upper wing, both faces.
  for (const [x, y, r] of [[0.56, 0.47, 0.085], [0.36, 0.3, 0.055]]) {
    const spot = part(new THREE.SphereGeometry(r, 16, 10).scale(1, 1, 0.5), 0xfff3fa, 0.9);
    spot.position.set(side * x, y, 0);
    g.add(spot);
  }
  g.position.set(0, 0.02, 0.1);
  g.rotation.y = -side * 0.55; // open, swept back toward the race camera
  return g;
}

function sideFin(side: 1 | -1): THREE.Group {
  const fin = part(flat(plate([[-0.08, -0.24], [0.2, -0.16], [0.46, 0.1], [0.62, 0.44], [0.4, 0.34], [0.2, 0.26], [-0.08, 0.2]], 0.08, true, side < 0)), SHARK);
  fin.position.y = -0.14;
  fin.rotation.z = -side * 0.4; // the tips hang
  return fin;
}

function wand(): THREE.Group {
  const g = new THREE.Group(), tip = v(0.36, 0.56, 0.02);
  g.add(part(sweep([v(0.03, -0.3, 0.1), v(0.2, 0.14, 0.06), tip], 0.035, 0.028), 0x5a3d8a));
  const star: [number, number][] = Array.from({ length: 10 }, (_, i) => { const a = (i / 10) * Math.PI * 2 + Math.PI / 2, r = i % 2 ? 0.1 : 0.22; return [Math.cos(a) * r, Math.sin(a) * r]; });
  const head = part(plate(star, 0.09, false), 0xffd84a, 0.6);
  head.position.copy(tip).add(v(0.03, 0.12, 0));
  head.rotation.z = -0.3;
  g.add(head);
  return g;
}

// IT SWISHES (Paul, 2026-12-21: "make the shark tail move side to side in preview and in game, right now its slanted and looks
// bad": it was held hard over to one side so the race camera saw the fin, which dead straight is a line). Two joints: the stalk
// swings at the cube and the fin follows a beat behind, as a fish's does. `userData.sway(seconds)` poses it; cubeink.ts calls it
// before every draw, on the menu's cube and in a race. Built a little over, for the one still picture (hatthumb.ts).
const SWISH_HZ = 1.25, STALK_RAD = 0.42, FIN_RAD = 0.6, LAG = 1.1;
function sharkTail(): THREE.Group {
  const g = new THREE.Group(), tip = new THREE.Group();
  g.add(part(sweep([v(0, -0.02, -0.1), v(0, 0, 0.24), v(0, 0.04, 0.52)], 0.24, 0.08), SHARK));
  // The tail fin: a crescent, the upper lobe the longer, as a shark's is.
  const fin = part(upright(plate([[0, 0.02], [0.1, 0.34], [0.36, 0.72], [0.28, 0.34], [0.18, 0.02], [0.22, -0.24], [0.34, -0.46], [0.1, -0.26]], 0.09)), SHARK);
  fin.position.z = -0.04;
  tip.position.set(0, 0.04, 0.5);
  tip.add(fin);
  g.add(tip);
  const sway = (t: number) => { const a = t * SWISH_HZ * Math.PI * 2; g.rotation.y = STALK_RAD * Math.sin(a); tip.rotation.y = FIN_RAD * Math.sin(a - LAG); };
  g.userData.sway = sway;
  sway(0.12);
  return g;
}

function lizardTail(): THREE.Group {
  const GREEN = 0x5cbf6a, DARK = 0x2f8a52;
  const g = new THREE.Group(), path = [v(0, -0.12, -0.1), v(0.02, -0.2, 0.3), v(0.2, -0.24, 0.66), v(0.48, -0.14, 0.9), v(0.66, 0.06, 0.94)];
  g.add(part(sweep(path, 0.22, 0.02, 22, 0.1), GREEN));
  // Darker bands round it, narrower toward the tip (a row of round scales read as a tentacle's suckers).
  const curve = new THREE.CatmullRomCurve3(path), thick = (t: number) => 0.22 + (0.02 - 0.22) * t ** 0.8;
  for (const t of [0.2, 0.36, 0.52, 0.67, 0.8]) g.add(part(sweep([0, 0.5, 1].map((k) => curve.getPointAt(t + k * 0.06)), thick(t) + 0.012, thick(t + 0.06) + 0.012, 3), DARK));
  return g;
}

function pigTail(): THREE.Group {
  // A corkscrew: two turns and a bit, opening out from the middle of the face.
  const path = Array.from({ length: 15 }, (_, i) => { const t = i / 14, a = t * Math.PI * 2 * 2.2, r = 0.14 * Math.min(1, t * 4); return v(Math.sin(a) * r, 0.02 + Math.cos(a) * r, -0.06 + 0.52 * t); });
  const g = new THREE.Group();
  g.add(part(sweep(path, 0.075, 0.04, 56, 0.05), 0xff9dbd));
  return g;
}

const both = (make: (side: 1 | -1) => THREE.Object3D): Mount[] => [{ at: 'right', obj: make(1) }, { at: 'left', obj: make(-1) }];
const BUILD: Partial<Record<ItemId, () => Mount[]>> = {
  fairy: () => [{ at: 'top', obj: fairy() }], sharkfin: () => [{ at: 'top', obj: sharkFin() }],
  wings: () => both(wing), sharkfins: () => both(sideFin), wand: () => [{ at: 'right', obj: wand() }],
  sharktail: () => [{ at: 'back', obj: sharkTail() }], lizardtail: () => [{ at: 'back', obj: lizardTail() }], pigtail: () => [{ at: 'back', obj: pigTail() }],
  catears: () => [{ at: 'top', obj: catEars() }], whiskers: () => both(whiskers), cattail: () => [{ at: 'back', obj: catTail() }],
  jelly: () => [{ at: 'top', obj: jellyHat() }], horns: () => [{ at: 'top', obj: horns() }], dragonwings: () => both(dragonWing), dragontail: () => [{ at: 'back', obj: dragonTail() }],
};

/** The pieces of an item, each for its face. Nothing for a trail (render/trailskins.ts) or an id that is not gear. */
export function createGear(id: ItemId): Mount[] {
  if (isHat(id)) return [{ at: 'top', obj: createHat(id).children[0] }]; // the hat itself: its size is given where it is worn
  return BUILD[id]?.() ?? [];
}
/** Where a face's middle is on a cube 1 wide, and for the thumbnails. */
export const FACE_AT: Record<Face, [number, number, number]> = { top: [0, 0.5, 0], left: [-0.5, 0, 0], right: [0.5, 0, 0], back: [0, 0, 0.5] };
