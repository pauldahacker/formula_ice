// THE CAT AND THE DRAGON: two sets of the locker (sim/locker.ts), mounted like the rest of render/gear.ts (a piece's
// origin is the middle of its face of the cube, built outward; the race camera sees +z).
import * as THREE from 'three';
import { part, lathe, sweep, plate } from './hatparts';

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
// TWO SETS MORE (Paul, 2026-12-22: "i'd like more skins options, give me 2 more of each category you think i would like,
// maybe part of a set"; the choice is mine): THE CAT (ears, whiskers, a tail that wags, a yarn trail) and THE DRAGON
// (horns and a crest, wings that beat, a spiked tail that swings, a fire trail). He asked the shark's tail to move, so
// what would move on the animal moves here. First drawings, seen in stills.
const GINGER = 0xf2a65a, GINGER_DARK = 0xc9742e, CREAM = 0xfff0d8, DRAGON = 0xd9483b, DRAGON_DARK = 0x8f2a2a, BONE = 0xf1e3c2, JELLY = 0xf27fbe, JELLY_PALE = 0xffc4e4;
const swing = (t: number, hz: number) => Math.sin(t * hz * Math.PI * 2);
const cone = (r: number, h: number) => lathe([[r, 0], [r * 0.62, h * 0.45], [r * 0.2, h * 0.86], [0, h]]);

export function catEars(): THREE.Group {
  const g = new THREE.Group();
  for (const side of [1, -1]) {
    const ear = new THREE.Group();
    ear.add(part(plate([[-0.19, -0.1], [0.19, -0.1], [0.1, 0.2], [0, 0.4], [-0.1, 0.2]], 0.12), GINGER));
    const inner = part(plate([[-0.1, -0.02], [0.1, -0.02], [0.05, 0.14], [0, 0.26], [-0.05, 0.14]], 0.04), 0xff9dbd);
    inner.position.z = -0.06; // the pink is the FRONT of an ear: the race camera sees its back
    ear.add(inner);
    ear.position.set(side * 0.27, 0, 0);
    ear.rotation.z = -side * 0.3;
    g.add(ear);
  }
  return g;
}

export function whiskers(side: 1 | -1): THREE.Group {
  const g = new THREE.Group();
  // Three a side, near the front of the face, fanned: up, level, down.
  for (const rise of [0.22, 0.02, -0.18]) g.add(part(sweep([v(-side * 0.04, -0.06, -0.26), v(side * 0.26, -0.06 + rise * 0.5, -0.24), v(side * 0.54, -0.06 + rise, -0.17)], 0.03, 0.014, 6, 0.04), 0xf7f3ea, 0.6));
  return g;
}

export function catTail(): THREE.Group {
  const g = new THREE.Group(), path = [v(0, -0.2, -0.1), v(0, -0.24, 0.24), v(0.02, -0.1, 0.5), v(0.06, 0.2, 0.58), v(0.16, 0.48, 0.5), v(0.32, 0.6, 0.4)];
  const curve = new THREE.CatmullRomCurve3(path);
  g.add(part(sweep(path, 0.1, 0.08, 26), GINGER));
  for (const t of [0.34, 0.48, 0.62, 0.76]) g.add(part(sweep([0, 0.5, 1].map((k) => curve.getPointAt(t + k * 0.05)), 0.106, 0.1, 3), GINGER_DARK));
  const tip = part(new THREE.SphereGeometry(0.1, 16, 12), CREAM, 0.5);
  tip.position.copy(path[path.length - 1]);
  g.add(tip);
  g.userData.sway = (t: number) => { g.rotation.z = 0.28 * swing(t, 0.8); }; // it wags: the raised tip goes side to side
  return g;
}

/** THE JELLYFISH, for whoever found it (core/endlesssecret.ts): the giant's bell worn as a hat, its tentacles hanging over the cube's sides and swaying. */
export function jellyHat(): THREE.Group {
  const g = new THREE.Group(), legs = new THREE.Group();
  g.add(part(lathe([[0.4, 0.05], [0.5, 0.03], [0.53, 0.1], [0.5, 0.24], [0.4, 0.4], [0.24, 0.5], [0.1, 0.54], [0, 0.55]]), JELLY, 0.35));
  for (const [x, y, z, r] of [[0.2, 0.42, 0.2, 0.06], [-0.27, 0.36, 0.17, 0.045], [0.02, 0.3, 0.45, 0.05], [0.3, 0.3, -0.24, 0.05], [-0.12, 0.44, -0.24, 0.055]]) { const spot = part(new THREE.SphereGeometry(r, 12, 8), JELLY_PALE, 0.4); spot.position.set(x, y, z); g.add(spot); }
  for (let i = 0; i < 8; i++) {
    const a = ((i + 0.5) / 8) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), out = 0.56 / Math.max(Math.abs(c), Math.abs(s)), long = 0.34 + 0.16 * (i % 3); // over the top's edge, then down the side
    legs.add(part(sweep([v(c * 0.42, 0.08, s * 0.42), v(c * out * 0.98, 0.02, s * out * 0.98), v(c * out * 1.06, -long * 0.55, s * out * 1.06), v(c * out * (i % 2 ? 1.16 : 1), -long, s * out * (i % 2 ? 1.16 : 1))], 0.05, 0.028, 12, 0.05), JELLY_PALE, 0.4));
  }
  g.add(legs);
  g.userData.sway = (t: number) => { legs.rotation.y = 0.07 * swing(t, 0.6); g.scale.set(1 + 0.03 * swing(t, 0.9), 1 - 0.05 * swing(t, 0.9), 1 + 0.03 * swing(t, 0.9)); }; // it breathes
  return g;
}

export function horns(): THREE.Group {
  const g = new THREE.Group();
  for (const side of [1, -1]) g.add(part(sweep([v(side * 0.24, -0.08, -0.04), v(side * 0.31, 0.16, 0), v(side * 0.36, 0.4, 0.12), v(side * 0.32, 0.56, 0.27)], 0.1, 0.022, 12, 0.13), BONE));
  // A crest of three plates down the middle, front to back.
  for (const [z, h] of [[-0.24, 0.16], [0, 0.22], [0.24, 0.16]]) {
    const spike = part(cone(0.085, h), DRAGON);
    spike.position.set(0, -0.03, z);
    g.add(spike);
  }
  return g;
}

export function dragonWing(side: 1 | -1): THREE.Group {
  const g = new THREE.Group(), flip = side < 0;
  // The membrane: a bat's wing, three hollows along its trailing edge.
  g.add(part(plate([[0, 0.14], [0.2, 0.48], [0.52, 0.76], [0.94, 0.74], [0.82, 0.5], [0.86, 0.24], [0.64, 0.24], [0.6, 0], [0.38, 0.06], [0.28, -0.18], [0.1, -0.08], [0, -0.14]], 0.05, true, flip), DRAGON));
  // The arm along its leading edge, and a claw at the wrist.
  g.add(part(sweep([v(0, 0.12, 0.03), v(side * 0.2, 0.5, 0.04), v(side * 0.52, 0.78, 0.04), v(side * 0.96, 0.75, 0.03)], 0.06, 0.022, 10, 0.07), DRAGON_DARK));
  const claw = part(cone(0.04, 0.16), BONE);
  claw.position.set(side * 0.52, 0.8, 0.04);
  g.add(claw);
  g.position.set(0, 0.04, 0.08);
  const beat = (t: number) => { g.rotation.y = -side * (0.5 + 0.2 * swing(t, 0.9)); }; // open, swept back toward the race camera, and beating slowly
  g.userData.sway = beat;
  beat(0);
  return g;
}

export function dragonTail(): THREE.Group {
  const g = new THREE.Group(), path = [v(0, -0.14, -0.1), v(0, -0.2, 0.3), v(-0.1, -0.2, 0.66), v(-0.32, -0.1, 0.92), v(-0.56, 0.08, 1)];
  const curve = new THREE.CatmullRomCurve3(path), up = v(0, 1, 0);
  g.add(part(sweep(path, 0.25, 0.06, 22), DRAGON));
  // Spikes along its back, smaller toward the tip.
  for (const [t, h] of [[0.2, 0.2], [0.38, 0.17], [0.55, 0.14], [0.7, 0.11]]) {
    const spike = part(cone(h * 0.45, h), 0xf2c14e), at = curve.getPointAt(t);
    spike.position.set(at.x, at.y + (0.25 + (0.06 - 0.25) * t ** 0.8) * 0.8, at.z);
    g.add(spike);
  }
  // The spade at its end, pointing the way the tail ends.
  const spade = part(lathe([[0, 0], [0.15, 0.1], [0.11, 0.2], [0, 0.4]]), DRAGON_DARK), end = curve.getPointAt(1);
  spade.position.copy(end);
  spade.quaternion.setFromUnitVectors(up, curve.getTangentAt(1));
  spade.scale.set(1, 1, 0.45); // flat, like an arrowhead seen from above
  g.add(spade);
  g.userData.sway = (t: number) => { g.rotation.y = 0.26 * swing(t, 0.7); };
  return g;
}
