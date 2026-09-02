// The igloo: the trial world's landmark dwelling, approved by Paul 2026-09-01
// after seven rounds. SOLID ice bricks laid FLAT (horizontal tops and bottoms,
// vertical joints), each outer face shaved flush to a squat ellipsoid dome,
// hairline joints (never voids), per-brick relief so the masonry reads solid,
// courses converging into a gently rounded brick crown - no lid, no hat.
// Fully matte in dune-register tones: the dunes are baked-matte and a building
// that sparkles reads as plastic. Placed by render/scatter.ts on terrain pads
// grown for it (createTerrain).
import * as THREE from 'three';

const hash01 = (seed: number): number => {
  const x = Math.sin(seed * 127.1) * 43758.5453;
  return x - Math.floor(x);
};

export function buildIgloo(): THREE.Group {
  const R = 2.3;
  const H = 1.9;
  const ROW_H = 0.38;
  const GAP_A = 0.008; // hairline joint, radians - bricks TOUCH, no voids
  const GAP_Y = 0.008; // hairline joint height
  // Toward the dune's own register: dimmer, bluer, so the igloo sits INTO
  // the landscape instead of popping off it (Paul: does not fit the decor).
  const lowC = new THREE.Color(0x47749e);
  const highC = new THREE.Color(0xb9d2e2);
  const pos: number[] = [];
  const nrm: number[] = [];
  const col: number[] = [];
  const va = new THREE.Vector3();
  const vb = new THREE.Vector3();
  const vn = new THREE.Vector3();
  // One quad, outward-oriented against the block centre, in the given colour.
  const quad = (v: number[][], center: number[], c: THREE.Color) => {
    va.set(v[1][0] - v[0][0], v[1][1] - v[0][1], v[1][2] - v[0][2]);
    vb.set(v[3][0] - v[0][0], v[3][1] - v[0][1], v[3][2] - v[0][2]);
    vn.crossVectors(va, vb).normalize();
    const fc = [0, 1, 2].map((k) => (v[0][k] + v[1][k] + v[2][k] + v[3][k]) / 4 - center[k]);
    let order = [0, 1, 2, 0, 2, 3];
    if (vn.x * fc[0] + vn.y * fc[1] + vn.z * fc[2] < 0) {
      vn.negate();
      order = [0, 2, 1, 0, 3, 2];
    }
    for (const k of order) {
      pos.push(...v[k]);
      nrm.push(vn.x, vn.y, vn.z);
      col.push(c.r, c.g, c.b);
    }
  };
  const rAt = (y: number) => R * Math.sqrt(Math.max(0, 1 - (y / H) ** 2));
  const pt = (a: number, y: number, r: number) => [Math.sin(a) * r, y, Math.cos(a) * r];
  const cOuter = new THREE.Color();
  const cSide = new THREE.Color();
  let y0 = 0;
  let row = 0;
  while (y0 < H - 0.12) {
    // Crown courses are shorter: full-height rows converged to a point up
    // there; half-height rings round the top off gently (Paul: slightly
    // rounded, same brick texture).
    const rh = rAt(y0) < 0.9 ? ROW_H * 0.55 : ROW_H;
    const y1 = Math.min(y0 + rh, H - 0.02);
    const r0 = Math.max(rAt(Math.max(y0, 0.001)), 0.14);
    // The crown rows converge instead of stopping: the top closes in brick,
    // gently rounded, no lid (Paul's spec, after two hats were vetoed).
    const r1 = Math.max(rAt(Math.min(y1, H)), 0.14);
    const count = Math.max(6, Math.round((2 * Math.PI * r0) / 0.55));
    const da = (2 * Math.PI) / count;
    for (let i = 0; i < count; i++) {
      const mid = (i + (row % 2) * 0.5) * da;
      if (y0 < 0.6 && Math.abs(Math.atan2(Math.sin(mid + da / 2), Math.cos(mid + da / 2))) < 0.25) continue;
      const a0 = mid + GAP_A;
      const a1 = mid + da - GAP_A;
      // LAID FLAT (Paul's spec, take three): horizontal top and bottom faces,
      // vertical side joints - a course is a flat ring of bricks. Only the
      // OUTER face slopes, following the dome: the shave. Inner radius fixed
      // per course so every brick in a ring has the same flat footprint.
      const rIn = Math.max(0.03, r1 - 0.4);
      // Per-brick relief: each brick sits a hair proud or shy of the shave,
      // so edges catch light like real masonry - "solid", not tiled.
      const relief = 1 + (hash01(row * 91 + i * 7) - 0.5) * 0.035;
      const yb = y0 + GAP_Y;
      const yt = y1 - GAP_Y;
      const ob0 = pt(a0, yb, r0 * relief), ob1 = pt(a1, yb, r0 * relief);
      const ot0 = pt(a0, yt, r1 * relief), ot1 = pt(a1, yt, r1 * relief);
      const ib0 = pt(a0, yb, rIn), ib1 = pt(a1, yb, rIn);
      const it0 = pt(a0, yt, rIn), it1 = pt(a1, yt, rIn);
      const am2 = mid + da / 2;
      const center = [Math.sin(am2) * (rIn + r0) / 2, (yb + yt) / 2, Math.cos(am2) * (rIn + r0) / 2];
      const j = hash01(row * 57 + i);
      cOuter.copy(lowC).lerp(highC, Math.max(0, Math.min(0.78, 0.1 + y0 / H + (j - 0.5) * 0.22)));
      cSide.copy(cOuter).multiplyScalar(0.72); // joint walls read as shadowed depth
      quad([ob0, ob1, ot1, ot0], center, cOuter); // the shaved outer face
      quad([ot0, ot1, it1, it0], center, cOuter); // flat top
      quad([ob0, ob1, ib1, ib0], center, cSide); // flat bottom
      quad([ob0, ot0, it0, ib0], center, cSide); // side joint
      quad([ob1, ot1, it1, ib1], center, cSide); // side joint
    }
    y0 = y1;
    row++;
    if (y1 >= H - 0.03) break;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const group = new THREE.Group();
  // Matte frost, like the cube's shell - not the barriers' gloss. At 0.4
  // roughness the env map threw sharp glints off the big flat facets at
  // certain sun angles, and a building that sparkles reads as plastic in a
  // world of matte snow (Paul: too shiny sometimes).
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 1, // zero sparkle: the dunes are baked-matte, so is the igloo
    metalness: 0,
    envMapIntensity: 0,
  });
  group.add(new THREE.Mesh(geo, mat));
  // Shadowed interior behind the doorway.
  const liner = new THREE.Mesh(
    new THREE.SphereGeometry(1, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x24425e })
  );
  liner.scale.set(R * 0.8, H * 0.8, R * 0.8);
  group.add(liner);
  return group;
}
