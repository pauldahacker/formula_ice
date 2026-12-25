// Hat building blocks. THE LOOK is cartoon (Paul, 2026-12-17, chosen from three on the
// real cube, dev/hatshot.ts): round shapes shaded in three flat tones, with an ink
// line, the cube inked to match (cubeink.ts). Faceted hats matched the ice but an
// eight-sided brim read as a stop sign; smooth toys lost their shape at race size.
// Units are the cube's: it is PLAYER_SIZE (1) wide, and a hat's origin is its top face.
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

const RADIAL = 28; // sides round the axis
export const INK_WIDTH = 0.02;
export const HAT_SCALE = 1.14; // a size up: a hat is read from fifteen metres behind

let tones: THREE.DataTexture | null = null;
/** The three flat tones every cartoon surface is shaded in. */
export function toneMap(): THREE.DataTexture {
  if (!tones) {
    tones = new THREE.DataTexture(new Uint8Array([120, 195, 255]), 3, 1, THREE.RedFormat);
    tones.minFilter = tones.magFilter = THREE.NearestFilter;
    tones.needsUpdate = true;
  }
  return tones;
}

/** The ink: any shape drawn inside out in this, a little larger, is that shape's outline. */
export const INK = new THREE.MeshBasicMaterial({ color: 0x161020, side: THREE.BackSide });

/** A mesh in the cartoon paint with its ink line (the same shape pushed out along its normals).
 *  `own`: the share of the colour that is the part's OWN light, not the scene's. White fur
 *  cannot be left to the lights: on the menu (the cube's two lights alone) it came out ash,
 *  184 of 255, and in a race (the world's lights land on the cube as well, about twice as
 *  much) the same white crossed the bloom threshold and the hat shone like a lamp. Self-lit
 *  it is the same pale white in both, held at OWN_MAX, just under that threshold (0.7). */
const OWN_MAX = 0.66;
export function part(geometry: THREE.BufferGeometry, color: number, own = 0): THREE.Group {
  const hull = geometry.clone();
  const p = hull.attributes.position as THREE.BufferAttribute;
  const n = hull.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) + n.getX(i) * INK_WIDTH, p.getY(i) + n.getY(i) * INK_WIDTH, p.getZ(i) + n.getZ(i) * INK_WIDTH);
  const group = new THREE.Group();
  group.add(new THREE.Mesh(geometry, new THREE.MeshToonMaterial({ color: new THREE.Color(color).multiplyScalar(1 - own), emissive: new THREE.Color(color).multiplyScalar(own * OWN_MAX), gradientMap: toneMap() })), new THREE.Mesh(hull, INK));
  return group;
}

/** A shape turned on the vertical axis: `profile` is [radius, height] pairs, bottom to top along the outside. */
export function lathe(profile: [number, number][]): THREE.BufferGeometry {
  const g = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), RADIAL), n = g.attributes.normal as THREE.BufferAttribute, P = profile.length;
  // Where it comes to a point on its axis, three leaves the normals of the side: the ink, pushed out along them, ended in a flat ring.
  for (const [at, next, way] of [[0, 1, -1], [P - 1, P - 2, 1]]) {
    if (profile[at][0] > 0) continue;
    const k = way * tipOut(profile[next][0], profile[next][1] - profile[at][1]);
    for (let j = 0; j <= RADIAL; j++) n.setXYZ(j * P + at, 0, k, 0);
  }
  return g;
}
/** How many ink widths past a tip its outline comes to its own point: the sharper the tip, the further (1 on a dome). `r`, `h`: the last stretch, across and along. */
const tipOut = (r: number, h: number): number => Math.min(3, Math.hypot(r, h) / Math.max(1e-6, r));
export const ring = (radius: number, tube: number): THREE.BufferGeometry => new THREE.TorusGeometry(radius, tube, 14, RADIAL);

/** A round tube along `path` that narrows from r0 to r1: a bent cone, a drooping cap, a tentacle. `tip`: it goes on this much further, to a
 *  point; without it the end is an open ring, which reads as sawn off (Paul, of the dragon's horns) unless something covers it. */
export function sweep(path: THREE.Vector3[], r0: number, r1: number, RINGS = 14, tip = 0): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(path);
  const frames = curve.computeFrenetFrames(RINGS, false);
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= RINGS; i++) {
    const t = i / RINGS;
    const c = curve.getPointAt(t);
    const r = r0 + (r1 - r0) * t ** 0.8;
    const n = frames.normals[i];
    const b = frames.binormals[i];
    // No doubled seam vertex: the normals then run smoothly all the way round.
    for (let j = 0; j < RADIAL; j++) {
      const a = (j / RADIAL) * Math.PI * 2;
      const u = Math.cos(a) * r;
      const v = Math.sin(a) * r;
      pos.push(c.x + u * n.x + v * b.x, c.y + u * n.y + v * b.y, c.z + u * n.z + v * b.z);
    }
  }
  for (let i = 0; i < RINGS; i++) {
    for (let j = 0; j < RADIAL; j++) {
      const a = i * RADIAL + j;
      const b = i * RADIAL + ((j + 1) % RADIAL);
      idx.push(a, b, a + RADIAL, b, b + RADIAL, a + RADIAL);
    }
  }
  const along = curve.getTangentAt(1), pole = pos.length / 3;
  if (tip) {
    const end = curve.getPointAt(1).addScaledVector(along, tip);
    pos.push(end.x, end.y, end.z);
    for (let j = 0; j < RADIAL; j++) idx.push(RINGS * RADIAL + j, RINGS * RADIAL + ((j + 1) % RADIAL), pole);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // Faces must look outward whichever way the curve's frame happened to turn.
  const first = curve.getPointAt(0);
  const nrm = g.attributes.normal as THREE.BufferAttribute;
  const out = (pos[0] - first.x) * nrm.getX(0) + (pos[1] - first.y) * nrm.getY(0) + (pos[2] - first.z) * nrm.getZ(0);
  if (out < 0) {
    for (let k = 0; k < idx.length; k += 3) [idx[k + 1], idx[k + 2]] = [idx[k + 2], idx[k + 1]];
    g.setIndex(idx);
    g.computeVertexNormals();
  }
  if (tip) along.multiplyScalar(tipOut(r1, tip)), nrm0(g).setXYZ(pole, along.x, along.y, along.z);
  return g;
}
const nrm0 = (g: THREE.BufferGeometry) => g.attributes.normal as THREE.BufferAttribute;

/** A flat shape with rounded edges, `thick` through: a fin, a wing, a star. `outline` is [x, y] round the shape, in the XY plane, the
 *  thickness along z about 0; `smooth` runs a curve through the points, otherwise they are corners. `flip` mirrors it in x (the other side of the cube).
 *  Its corners are welded so the normals run round the edge: the ink hull, pushed out along them, has no cracks. */
export function plate(outline: [number, number][], thick: number, smooth = true, flip = false): THREE.BufferGeometry {
  const pts = outline.map(([x, y]) => new THREE.Vector2(flip ? -x : x, y));
  const shape = new THREE.Shape();
  if (smooth) shape.setFromPoints(new THREE.SplineCurve([...pts, pts[0]]).getPoints(pts.length * 8));
  else shape.setFromPoints(pts);
  const round = thick * 0.45;
  const g = new THREE.ExtrudeGeometry(shape, { depth: thick - round * 2, bevelEnabled: true, bevelThickness: round, bevelSize: round, bevelOffset: -round, bevelSegments: 3, curveSegments: 4 });
  g.translate(0, 0, -(thick - round * 2) / 2);
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  const welded = mergeVertices(g, 1e-4);
  welded.computeVertexNormals();
  return welded;
}

