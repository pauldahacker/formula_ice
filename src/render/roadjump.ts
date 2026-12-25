// WHERE THE ROAD STOPS AND BEGINS AGAIN at the endless road's jump (sim/jump.ts). The road is a sheet with no thickness:
// cut, its two ends were a paper edge that could not be told from the sky behind it. Each end gets a FACE under it, as
// deep as a rail is tall and then some, and a BAND OF LIGHT across its last metres, so the lip and the landing's first
// edge can be read from the approach at speed. Under the bloom, like everything lit here. PURELY COSMETIC, seen in stills.
// THE BARRIER SAYS WHICH WAY (`rampSigns`): the landing lies off to one side and the ramp hides it until the cube is in
// the air, so without a sign the side was a coin toss. First it was chevrons painted on the ramp (mine, not asked for);
// Paul, 2026-12-21: "i prefer road indications like in the mountain road or like in mario kart: as arrows (perhaps red
// "<") on the road barriers". So: boards standing on the OUTSIDE barrier of the ramp, where a bend's signs stand, turned
// to face the cube coming up, each a red arrow pointing at the landing's side.
// A first-time driver then missed four times in four: twice he "did not see the arrows", once he "misunderstood that the
// arrows said to go straight" (a row of arrows receding along a straight barrier does read as the way on). In the
// mountain and in Mario Kart the arrows stand ON THE OUTSIDE OF THE BEND, DEAD AHEAD of the driver. Here the bend is in
// the air: so A WALL OF TWO BIG BOARDS HANGS IN THE GAP, across the line a cube that goes straight would fly, facing
// the ramp. It is what the eye is already on; the barrier's row runs into it like a corner's barrier.
import * as THREE from 'three';
import type { TrackSample } from '../sim/tracktypes';
import { nearFade } from './nearfade';

const DEEP_M = 2.2, BAND_M = 3, RAIL_M = 0.68;

/** `toward`: 1 where the road ends looking down it (the lip), -1 where it begins (the landing). */
export function roadEnd(s: TrackSample, toward: 1 | -1, face: number): THREE.Group {
  const half = s.width / 2 + RAIL_M, at = new THREE.Vector3(s.x, s.y, s.z), up = new THREE.Vector3().crossVectors(s.right, s.tangent).normalize();
  if (up.y < 0) up.negate();
  const corner = (side: number, back: number, lift: number, down = 0) => at.clone().addScaledVector(s.right, side * half).addScaledVector(s.tangent, -toward * back).addScaledVector(up, lift).add(new THREE.Vector3(0, -down, 0));
  const quad = (p: THREE.Vector3[], mat: THREE.Material) => {
    const g = new THREE.BufferGeometry().setFromPoints(p);
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.computeVertexNormals();
    return new THREE.Mesh(g, mat);
  };
  const group = new THREE.Group();
  group.add(quad([corner(-1, 0, 0), corner(1, 0, 0), corner(1, 0, 0, DEEP_M), corner(-1, 0, 0, DEEP_M)], new THREE.MeshLambertMaterial({ color: face, side: THREE.DoubleSide })));
  group.add(quad([corner(-1, 0, 0.05), corner(1, 0, 0.05), corner(1, BAND_M, 0.05), corner(-1, BAND_M, 0.05)], new THREE.MeshBasicMaterial({ color: 0x9cc6f2, side: THREE.DoubleSide })));
  group.name = 'roadjump';
  return group;
}

const POSTS = [0, 0.5, 1], POST_M = 15, LAMP = 0x46d990, PAD = 0x6fdcae; // the pad's lamp posts: where along it, how tall; the lamps' green and the pad's own tint, both under the bloom

/** THE PAD IS MARKED (mine, shown to Paul in stills 2026-12-21): from the descent it is a sliver 300m off, seen at 8 degrees, and
 * from the ramp it is behind the lip. So its surface is green and a tall lamp post stands at each corner and half way: taller than the
 * lip is high, they show over it. Rounded lamps, like everything in this world. `from`..`to`: the pad's samples. */
export function padPosts(S: TrackSample[], from: number, to: number): THREE.Group {
  const group = new THREE.Group(), pole = new THREE.MeshBasicMaterial({ color: 0x9cc6f2 }), lamp = new THREE.MeshBasicMaterial({ color: LAMP });
  for (const k of POSTS) for (const side of [-1, 1]) {
    const s = S[Math.round(from + (to - from) * k)], x = s.x + s.right.x * side * (s.width / 2 + 1.2), z = s.z + s.right.z * side * (s.width / 2 + 1.2);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, POST_M, 8), pole), ball = new THREE.Mesh(new THREE.SphereGeometry(1.5, 16, 10), lamp);
    post.position.set(x, s.y + POST_M / 2 - 2, z);
    ball.position.set(x, s.y + POST_M - 1.5, z);
    group.add(post, ball);
  }
  group.name = 'roadjump';
  return group;
}
export const PAD_TINT = PAD;

const SIGNS_M = [4, 13, 22, 31, 40, 49, 58, 67], TURNED = (40 * Math.PI) / 180, RED = 0xe3342b, BOARD = 0x9cc6f2;
// The wall: WALL_M past the lip, its boards' middles across the ramp's line (toward the landing is positive), its foot WALL_UP above the lip. HIGH: from the
// ramp's foot the lip hides everything less than 3.3m above it out there (the first wall stood at the lip's height and only its top edge showed).
const WALL_M = 58, WALL = [-16.6, -3.2], WALL_UP = 4.5, WALL_WIDE = 13;

/** Arrow boards for the jump below sample `lip`, pointing to the side the landing is on (`side` 1: left): a row on the ramp's outside barrier, and a wall of two dead ahead in the gap. */
export function rampSigns(S: TrackSample[], lip: number, side: number): THREE.Group {
  const boards: THREE.Vector3[] = [], arrows: THREE.Vector3[] = [], bi: number[] = [], ai: number[] = [];
  const quad = (to: THREE.Vector3[], index: number[], p: THREE.Vector3[]) => { const n = to.length; to.push(...p); index.push(n, n + 1, n + 2, n, n + 2, n + 3); };
  const frame = (s: TrackSample) => ({ flat: new THREE.Vector3(s.tangent.x, 0, s.tangent.z).normalize(), toLanding: new THREE.Vector3(s.right.x, 0, s.right.z).normalize().multiplyScalar(-side) });
  /** One board, `wide` across, standing on `foot`: `along` runs across it toward the landing's side as the cube sees it, `face` out of it toward the cube. */
  const board = (foot: THREE.Vector3, along: THREE.Vector3, face: THREE.Vector3, wide: number) => {
    const k = wide / 4.4, tall = 3 * k, at = (a: number, up: number, out = 0) => foot.clone().addScaledVector(along, a).add(new THREE.Vector3(0, up, 0)).addScaledVector(face, out);
    quad(boards, bi, [at(-wide / 2, 0), at(wide / 2, 0), at(wide / 2, tall), at(-wide / 2, tall)]);
    for (const arm of [-1, 1]) quad(arrows, ai, [at(-1.2 * k, tall / 2 + arm * 1.08 * k, 0.04), at(-0.3 * k, tall / 2 + arm * 1.08 * k, 0.04), at(1.5 * k, tall / 2, 0.04), at(0.6 * k, tall / 2, 0.04)]);
  };
  for (const back of SIGNS_M) {
    const s = S[lip - Math.round(back / 0.5)], { flat, toLanding } = frame(s);
    const along = toLanding.clone().multiplyScalar(Math.cos(TURNED)).addScaledVector(flat, Math.sin(TURNED)), face = flat.clone().multiplyScalar(-Math.cos(TURNED)).addScaledVector(toLanding, Math.sin(TURNED));
    board(new THREE.Vector3(s.x, s.y + 0.7, s.z).addScaledVector(toLanding, -(s.width / 2 + 0.35)), along, face, 4.4);
  }
  const s = S[lip], { flat, toLanding } = frame(s);
  for (const across of WALL) board(new THREE.Vector3(s.x, s.y + WALL_UP, s.z).addScaledVector(flat, WALL_M).addScaledVector(toLanding, across), toLanding, flat.clone().negate(), WALL_WIDE);
  const mesh = (points: THREE.Vector3[], index: number[], color: number, order: number) => { const g = new THREE.BufferGeometry().setFromPoints(points); g.setIndex(index); const m = new THREE.Mesh(g, nearFade(new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }), 8, 26)); m.renderOrder = order; return m; };
  const group = new THREE.Group().add(mesh(boards, bi, BOARD, -2), mesh(arrows, ai, RED, -1)); // the arrows after their boards
  group.name = 'roadjump';
  return group;
}
