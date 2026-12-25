// WHAT FLOATS ALONG THE ENDLESS ROAD (render/roadworld.ts has the road itself, roadtunnel.ts
// its tunnels). Paul, 2026-12-19, twice. First: "there are no changes in scenery... i want
// everything going on at the same time", and no part of the road introduced; so nothing here
// belongs to a stretch: every kind of thing has its own slow tide along the road, each at its
// own rhythm, and the mix is never the same twice and never switches. Then, of the first
// world (crystal spires, islands with trees, balloons, pillars): "I dont really like the
// spikey objects in the decor... the rounded and liquid looking shapes are what im after...
// another planet or dimension with shapes and things that could never exist in the real
// world". So NOTHING HERE HAS A POINT OR A FLAT FACE: a sea of clouds, clusters of liquid
// that swell and settle with drops falling off them into nothing, drops that rise out of the
// sea, bubbles, tubes that arc out of the clouds, knots, chains of rings threaded through
// each other, and hoops of light round the road. Nothing holds the road up. The stranger
// kinds (worlds in glass, coils, schools, jellyfish, giants in the haze) are roadwonders.ts.
// IT REPEATS WITH THE ROAD: everything is placed from one sequence and stood again one shift
// either way, where that is within sight of somewhere the cube can be. NOTHING MAY STAND IN
// THE ROAD OR ITS TUNNELS, on any level: `clear` asks the built road (the first world's
// leaning spires crossed it, and he drove through them).
// Instanced meshes, a few hundred each, of which render/sight.ts draws what is in view. PURELY COSMETIC. Seen in stills only.
import * as THREE from 'three';
import type { BuiltTrack, TrackSample } from '../sim/tracktypes';
import { SAMPLE_SPACING } from '../sim/tracktypes';
import type { Road } from '../sim/endlessroad';
import { VIEW_M } from '../sim/endlessroad';
import { liquid } from './liquid';
import { seaMounds } from './roadsea';
import { createVeils } from './roadveil';
import { createOddities } from './roadoddities';
import { TUBE } from './roadtunnel';
import { sightOf } from './sight';
import { leapRoom } from './leaproom';
import type { Span } from './roadtunnel';
import { createWonders, rand } from './roadwonders';
import type { Batch, Stage } from './roadwonders';

const OVER_M = 16; // nothing hangs lower than this over any road: a tunnel is 9m of it, a jump and its camera more
const CELL_M = 90; // a world stands things in two squares of three this size, a different two thirds each (render/liquid.ts)
const HUES = [0x3fd0ff, 0x9a6bff, 0xff62c0, 0xffb23d, 0x45f0b4, 0xff7a5c]; // what the liquids and hoops are, drifting along the road

// `dim`: what a tint is multiplied by. A lit colour comes out up to 1.5 times itself in full sun, and past 0.7 the bloom
// makes a lamp of it: the first stills were white from edge to edge.
export function buildRoadScenery(scene: THREE.Scene, track: BuiltTrack, road: Road, from: number, to: number, floorY: number, tunnels: Span[], bare: [number, number][] = []): Batch[] {
  const S = track.samples, period = (to - from) * SAMPLE_SPACING;
  // The built road on a grid, to ask "is there road here".
  const cell = 40, grid = new Map<string, number[]>();
  for (let i = 0; i < S.length; i += 4) { const k = `${Math.floor(S[i].x / cell)},${Math.floor(S[i].z / cell)}`; (grid.get(k) ?? grid.set(k, []).get(k)!).push(i); }
  /** No road within `r` of (x, z) between heights y0 and y1, here or a shift either way. `self`: the sample it stands beside, 80m either way of
      which it may come as close as the rails. That stretch was not asked about at all, and schools, bubbles and weed that spread out from a
      place beside the road lay across it (Paul, 2026-12-25: "objects that belong to the background overflow on the track"). `round`: it goes round it. */
  const clear = (x: number, y0: number, y1: number, z: number, r: number, self = -1e9, round = false): boolean => {
    for (const k of [-1, 0, 1]) {
      const px = x + k * road.shift.x, pz = z + k * road.shift.z, reach = Math.ceil((r + 20) / cell);
      for (let dx = -reach; dx <= reach; dx++) for (let dz = -reach; dz <= reach; dz++) for (const i of grid.get(`${Math.floor(px / cell) + dx},${Math.floor(pz / cell) + dz}`) ?? []) {
        const own = Math.abs(i - self - k * (to - from)) < 160;
        if (own && round) continue;
        if (S[i].y > y0 - OVER_M && S[i].y < y1 + 5 && Math.hypot(S[i].x - px, S[i].z - pz) < r + S[i].width / 2 + (own ? 1.5 : TUBE.side + 2)) return false; // the road, and a tunnel round it
      }
    }
    return true;
  };
  // Where the cube can be, coarsely: a copy is stood only within sight of it.
  const reach: TrackSample[] = [];
  for (let i = from; i <= to; i += 80) reach.push(S[i]);
  const seen = (x: number, z: number) => reach.some((s) => Math.hypot(s.x - x, s.z - z) < VIEW_M + 140);

  const inLeap = leapRoom(S, from);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3(), sc = new THREE.Vector3();
  /** Stands one thing, and its copies a shift either way. `aim`: where its own up points. */
  const stand = (b: Batch, x: number, y: number, z: number, sx: number, sy: number, sz: number, tint: number, aim?: THREE.Vector3, from = UP) => {
    if (b !== clouds && [-1, 0, 1].some((k) => inLeap(x + k * road.shift.x, y, z + k * road.shift.z, Math.max(sx, sy, sz)))) return; // the sea stays
    q.setFromUnitVectors(from, aim ?? UP);
    const draw = rand(Math.floor(x / CELL_M) + 7, Math.floor(z / CELL_M) + 3); // the same for all three copies: the seam shows no change
    for (const k of [-1, 0, 1]) {
      const px = x + k * road.shift.x, pz = z + k * road.shift.z;
      if (!seen(px, pz)) continue;
      b.at.push(m4.compose(v.set(px, y, pz), q, sc.set(sx, sy, sz)).clone());
      b.tint.push(tint);
      b.cell.push(draw);
    }
  };
  const solid: Batch[] = [], sheer: Batch[] = []; // the see-through ones are drawn last
  const batch = (geo: THREE.BufferGeometry, mat: THREE.Material, dim = 1, last = false, low?: THREE.BufferGeometry): Batch => { const b: Batch = { geo, low, mat, dim, at: [], tint: [], cell: [] }; (last ? sheer : solid).push(b); return b; };
  const ball = new THREE.SphereGeometry(1, 24, 16), ring = new THREE.TorusGeometry(1, 0.16, 12, 48);
  const rough = new THREE.SphereGeometry(1, 16, 10), drop = new THREE.SphereGeometry(1, 12, 8); // the many: two thousand mounds and drops at the full ball's 720 triangles were a third of the frame
  const ballLow = new THREE.SphereGeometry(1, 14, 9), roughLow = new THREE.SphereGeometry(1, 11, 7), dropLow = new THREE.SphereGeometry(1, 8, 5);
  const clouds = batch(rough, seaMounds(), 1, false, roughLow); // mounds of the sea itself (render/roadsea.ts): they were balls of grey cloud
  const blobs = batch(ball, liquid({ wobble: 0.045 }), 0.5, false, ballLow);
  const falls = batch(drop, liquid({ rise: [-70, 10] }), 0.5, false, dropLow); // off a cluster, into nothing
  const risers = batch(drop, liquid({ rise: [110, 5], wobble: 0.03 }), 0.5, false, dropLow); // out of the sea, slowly, upward
  const bubbles = batch(ball, liquid({ glass: true, wobble: 0.03, rim: 0.5 }), 0.7, true, ballLow);
  const arcs = batch(new THREE.TorusGeometry(1, 0.11, 14, 64), liquid({ bands: 7 }), 0.5, false, new THREE.TorusGeometry(1, 0.11, 7, 36));
  const knots = batch(new THREE.TorusKnotGeometry(1, 0.2, 160, 14, 2, 3), liquid({ spin: 0.2, bands: 12 }), 0.5, false, new THREE.TorusKnotGeometry(1, 0.2, 80, 7, 2, 3));
  const links = batch(ring, liquid(), 0.5, false, new THREE.TorusGeometry(1, 0.16, 6, 24));
  const hoops = batch(new THREE.TorusGeometry(1, 0.07, 10, 64), new THREE.MeshBasicMaterial());
  const hue = (u: number) => { const k = (u % 1) * HUES.length; return new THREE.Color(HUES[Math.floor(k) % HUES.length]).lerp(new THREE.Color(HUES[(Math.floor(k) + 1) % HUES.length]), k % 1).getHex(); };
  // Each kind's tide along the road, 0..1: its own number of swells a sequence, its own start.
  const tide = (u: number, swells: number, phase: number) => 0.5 + 0.5 * Math.sin(2 * Math.PI * (u * swells + phase));
  const Z = new THREE.Vector3(0, 0, 1);
  const flat = (a: number) => new THREE.Vector3(Math.cos(a), 0, Math.sin(a)); // a level direction: what a ring standing upright faces
  const anyWay = (n: number, k: number) => new THREE.Vector3(rand(n, k) - 0.5, rand(k, n + 1) - 0.5, rand(n + 2, k) - 0.5).normalize();
  const inTunnel = (i: number) => tunnels.some((t) => i > t.from - 30 && i < t.to + 30) || bare.some(([a, b]) => i > a - 60 && i < b); // nor on a jump: a hoop at the lip read as its gate, and one in the gap hung where there is no road
  const stage: Stage = { floorY, batch, stand, clear, hue, tide };
  const wonders = createWonders(stage), veils = createVeils(stage), oddities = createOddities(stage);

  for (let d = 0, n = 0; d < period; d += 11, n++) {
    const i = from + Math.round(d / SAMPLE_SPACING), s = S[i], u = d / period, half = s.width / 2;
    const across = (lat: number) => v.set(s.x + s.right.x * lat, 0, s.z + s.right.z * lat).clone();
    const side = (k: number) => (rand(n, k) < 0.5 ? -1 : 1);
    const wet = tide(u, 3, 0.1), froth = tide(u, 5, 0.35), loops = tide(u, 2, 0.6), tied = tide(u, 4, 0.8);
    wonders.at({ n, i, s, u, half, across, side });
    veils.at({ n, i, s, u, half, across, side });
    oddities.at({ n, i, s, u, half, across, side });
    // CLUSTERS OF LIQUID: a few balls run together, swelling and settling, some shedding drops into nothing.
    if (n % 4 === 0 && rand(n, 3) < 0.2 + wet * 0.7) {
      const R = 9 + rand(n, 4) * 22, p = across(side(9) * (half + 30 + R + rand(n, 5) * 230)), y = s.y - 40 + rand(n, 6) * 85, tint = hue(u * 2 + rand(n, 8) * 0.2);
      if (clear(p.x, y - 1.3 * R, y + 1.3 * R, p.z, 1.5 * R, i)) {
        for (let k = 0; k < 4; k++) {
          const a = rand(n, k + 20) * 6.283, out = k ? R * 0.75 : 0, r = k ? R * (0.45 + rand(k, n) * 0.35) : R;
          stand(blobs, p.x + Math.cos(a) * out, y + (k ? (rand(n, k + 40) - 0.5) * R * 0.9 : 0), p.z + Math.sin(a) * out, r, r * (0.85 + rand(n, k + 60) * 0.3), r, tint);
        }
        if (rand(n, 7) < 0.6) for (let k = 0; k < 7; k++) stand(falls, p.x + (rand(n, k + 70) - 0.5) * R * 0.5, y - R * 0.6, p.z + (rand(k + 80, n) - 0.5) * R * 0.5, R * 0.16, R * 0.24, R * 0.16, tint);
      }
    }
    // DROPS THAT RISE out of the sea, in loose columns.
    if (n % 3 === 0 && rand(n, 11) < wet * 0.8) {
      const p = across(side(12) * (half + 16 + rand(n, 13) ** 2 * 190)), r = 1.6 + rand(n, 14) * 3.2, tint = hue(u * 2 + 0.3);
      if (clear(p.x, floorY, floorY + 125, p.z, r + 4, i)) for (let k = 0; k < 4; k++) stand(risers, p.x + (rand(n, k + 90) - 0.5) * 7, floorY - 6, p.z + (rand(k + 95, n) - 0.5) * 7, r, r * 1.25, r, tint);
    }
    // BUBBLES, in bunches, close by.
    if (n % 3 === 1 && rand(n, 15) < froth * 0.85) {
      const p = across(side(16) * (half + 9 + rand(n, 17) * 60)), y = s.y + 3 + rand(n, 18) * 26;
      for (let k = 0; k < 6; k++) {
        const r = 1.2 + rand(n, k + 100) ** 2 * 5.5, x = p.x + (rand(n, k + 110) - 0.5) * 22, z = p.z + (rand(k + 120, n) - 0.5) * 22, by = y + (rand(n, k + 130) - 0.5) * 16;
        if (clear(x, by - r, by + r, z, r, i)) stand(bubbles, x, by, z, r, r, r, hue(u * 3 + k * 0.07));
      }
    }
    // TUBES THAT ARC out of the clouds and back: a ring standing in the sea, most of it showing.
    if (n % 3 === 2 && rand(n, 21) < 0.15 + loops * 0.7) {
      const R = 16 + rand(n, 22) ** 2 * 60, p = across(side(23) * (half + 12 + R * 0.6 + rand(n, 24) * 170)), y = floorY - R * (0.1 + rand(n, 25) * 0.45);
      if (clear(p.x, floorY, y + R * 1.12, p.z, R * 1.1, i)) stand(arcs, p.x, y, p.z, R, R, R, hue(u * 2 + 0.55), flat(rand(n, 26) * 6.283), Z);
    }
    // KNOTS, and CHAINS OF RINGS threaded through each other, hanging in the sky.
    if (n % 7 === 3 && rand(n, 27) < 0.25 + tied * 0.6) {
      const R = 8 + rand(n, 28) * 16, p = across(side(29) * (half + 45 + R + rand(n, 30) * 220)), y = s.y - 20 + rand(n, 31) * 75;
      if (clear(p.x, y - 1.5 * R, y + 1.5 * R, p.z, 1.5 * R, i)) stand(knots, p.x, y, p.z, R, R, R, hue(u * 2 + 0.8), anyWay(n, 32), Z);
    }
    if (n % 7 === 5 && rand(n, 33) < 0.2 + tied * 0.6) {
      const R = 5 + rand(n, 34) * 9, count = 3 + Math.floor(rand(n, 35) * 4), p = across(side(36) * (half + 40 + rand(n, 37) * 200)), y = s.y + rand(n, 38) * 60 - 10;
      const along = anyWay(n, 39), n1 = new THREE.Vector3().crossVectors(along, UP).normalize(), n2 = new THREE.Vector3().crossVectors(along, n1);
      if (clear(p.x, y - count * R * 1.4, y + count * R * 1.4, p.z, count * R * 1.4, i)) for (let k = 0; k < count; k++) {
        const at = (k - (count - 1) / 2) * R * 1.35;
        stand(links, p.x + along.x * at, y + along.y * at, p.z + along.z * at, R, R, R, hue(u * 2 + 0.15 + k * 0.04), k % 2 ? n1 : n2, Z);
      }
    }
    // Loose clouds at road height.
    if (n % 9 === 0 && rand(n, 16) < 0.75) {
      const w = 26 + rand(n, 18) * 40, p = across(side(17) * (half + 45 + w + rand(n, 19) * 230)), y = s.y - 28 + rand(n, 21) * 85;
      if (clear(p.x, y - 12, y + 12, p.z, w, i)) for (let k = 0; k < 3; k++) stand(clouds, p.x + (k - 1) * w * 0.55, y + (k === 1 ? 3 : 0), p.z + (rand(n, k + 25) - 0.5) * w * 0.5, w * (k === 1 ? 0.75 : 0.5), (9 + rand(n, 22) * 8) * (k === 1 ? 1 : 0.7), w * (k === 1 ? 0.6 : 0.42), 0xffffff); // three puffs, not a lens
    }
    // A hoop of light round the road, now and then: never where a tunnel is.
    if (n % 14 === 7 && rand(n, 24) < 0.35 + froth * 0.4 && !inTunnel(i) && clear(s.x, s.y - half - 6, s.y + half + 6, s.z, 2, i, true)) stand(hoops, s.x, s.y + 2, s.z, half + 6, half + 6, half + 6, new THREE.Color(hue(u + 0.25)).multiplyScalar(0.8).getHex(), s.tangent.clone().normalize(), Z);
    // The sea of clouds: wide, flat-topped, everywhere under the road.
    if (n % 5 === 0) for (let k = 0; k < 5; k++) {
      const p = across((rand(n, k + 30) * 2 - 1) * 430), w = 50 + rand(n, k + 31) * 75, h = 15 + rand(n, k + 32) * 18;
      stand(clouds, p.x, floorY - h - rand(n, k + 33) * 10, p.z, w, h, w * (0.7 + rand(k, n + 34) * 0.5), 0xffffff);
    }
  }
  const sight = sightOf(scene);
  for (const b of [...solid, ...sheer]) sight.crowd(b);
  return [...solid, ...sheer];
}
