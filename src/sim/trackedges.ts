// Deciding where a road edge is a WALL and where it is open air you can drive
// through. Forks need their splitter nose opened so both branches are enterable;
// a hairpin that folds back over itself needs the overlapping edges opened so the
// cube can cross onto the other pass instead of hitting an invisible wall.
//
// Every edge left closed behaves as a wall, so a failure here is a wall in the
// middle of the road - or worse, a hole into the void.
import * as THREE from 'three';
import type { TrackSample, PathRange, BuiltTrack, PathView } from './tracktypes';
import { SAMPLE_SPACING, wrapIndex } from './tracktypes';

// Two roads leaving the same node start side by side with their facing edges
// touching, so a rail on each would stand in the very same place - which reads
// as a doubled wall, not a split. Open both edges until the roads have parted
// by more than a rail is wide. The rails then begin exactly where the splitter
// island first has room for them, so the nose comes to a clean point and opens
// into a V, instead of needing a gap of bare ground to keep them apart.
const NOSE_CLEARANCE = 1.4;

export function openSplitterNose(track: BuiltTrack) {
  for (const range of track.paths) {
    for (const other of track.paths) {
      if (other === range) continue;
      // Siblings: both leave the same node, or both arrive at the same one.
      if (other.from === range.from) partEdges(track, range, other, true);
      if (other.to === range.to) partEdges(track, range, other, false);
    }
  }
}

// Once two roads are this far apart they have committed to their own way and
// the scan can stop - anywhere they meet again is a different junction.
const NOSE_COMMITTED = 8;

// Walks two sibling routes away from the node they share, opening the pair of
// edges that face each other for as long as they are too close together to
// carry a rail apiece. It opens up to the LAST sample they are still close at,
// not the first one they clear: two roads leaving a node can bulge back toward
// each other before they finally part (uneven control-point spacing makes the
// spline overshoot), and stopping at the first gap leaves a stub of rail
// standing in the middle of the road where they cross back.
function partEdges(track: BuiltTrack, a: PathRange, b: PathRange, fromStart: boolean) {
  const step = fromStart ? 1 : -1;
  const aEnd = fromStart ? a.start : a.end;
  const bEnd = fromStart ? b.start : b.end;
  const sa = track.samples[aEnd];
  const sb = track.samples[bEnd];
  // Which side of a does b sit on? Their headings match at the node, so one
  // side vector settles it for both.
  const side = (sb.x - sa.x) * sa.right.x + (sb.z - sa.z) * sa.right.z >= 0 ? 1 : -1;
  const other = -side as -1 | 1;

  let lastClose = -1;
  for (let k = 0; ; k++) {
    const i = aEnd + step * k;
    const j = bEnd + step * k;
    if (i < a.start || i > a.end || j < b.start || j > b.end) break;
    const ea = edgePoint(track.samples[i], side);
    const eb = edgePoint(track.samples[j], other);
    const apart = Math.hypot(ea[0] - eb[0], ea[1] - eb[1]);
    if (apart < NOSE_CLEARANCE) lastClose = k;
    if (apart > NOSE_COMMITTED) break;
  }

  for (let k = 0; k <= lastClose; k++) {
    openEdge(track.samples[aEnd + step * k], side);
    openEdge(track.samples[bEnd + step * k], other);
  }
}

function edgePoint(s: TrackSample, side: -1 | 1): [number, number] {
  return [s.x + side * s.right.x * (s.width / 2), s.z + side * s.right.z * (s.width / 2)];
}

function openEdge(s: TrackSample, side: -1 | 1) {
  if (side < 0) s.leftWallOpen = true;
  else s.rightWallOpen = true;
}

// A fold-repaired edge point sits inside its own corner's road (the edge
// line overshot the tight inside), so it can never be a real boundary -
// open it on that side (no wall, no rail), slightly dilated so the rail
// retreats cleanly to where the edges actually cross.
export function openFoldedEdges(samples: TrackSample[], closedLoop: boolean) {
  const n = samples.length;
  for (const side of [-1, 1] as const) {
    const { folded } = computeEdgeLine({ samples, closedLoop }, side);
    for (let i = 0; i < n; i++) {
      if (!folded[i]) continue;
      for (let o = -2; o <= 2; o++) {
        const j = closedLoop ? wrapIndex(i + o, n) : Math.min(Math.max(i + o, 0), n - 1);
        if (side < 0) samples[j].leftWallOpen = true;
        else samples[j].rightWallOpen = true;
      }
    }
  }
}

// Marks every edge point that lies ON the road surface - inside some other
// cross-section of the track, as happens on the inside of a hairpin or
// wherever the road overlaps itself. Walls are skipped there (visually and
// physically): a wall should only ever stand on a real outer boundary.
// One scan at load. It asked every sample about every other (a distance prefilter, but n² of them): 22,000 samples of
// endless road were a billion tests and 3.6s of a 5s load (Paul 2026-12-22: "the loading time for endless seems a bit
// long"). Samples are now dealt into squares one reach wide and an edge point asks the nine round it: the same tests on
// the same samples, so the same walls, and a test holds that on every track.
export function markEdgesOnRoad(samples: TrackSample[]) {
  const n = samples.length;
  // A wall only opens where the road genuinely continues well past the edge: the edge point must sit at least this deep
  // inside the covering cross-section. Grazing folds (a neighboring pass overlapping by less than a cube-width) keep their wall.
  const MARGIN = 2;
  let maxHalfWidth = 0;
  for (const s of samples) maxHalfWidth = Math.max(maxHalfWidth, s.width / 2);
  const reachSq = (maxHalfWidth + SAMPLE_SPACING) ** 2;

  const cell = Math.sqrt(reachSq);
  const key = (cx: number, cz: number) => cx * 73856093 + cz * 19349663;
  const grid = new Map<number, TrackSample[]>();
  for (const o of samples) {
    const k = key(Math.floor(o.x / cell), Math.floor(o.z / cell));
    grid.set(k, (grid.get(k) ?? []).concat(o));
  }
  const near: TrackSample[] = [];
  for (let i = 0; i < n; i++) {
    const s = samples[i];
    for (const side of [-1, 1] as const) {
      const px = s.x + side * s.right.x * (s.width / 2);
      const pz = s.z + side * s.right.z * (s.width / 2);
      const cx = Math.floor(px / cell), cz = Math.floor(pz / cell);
      near.length = 0;
      for (let ax = -1; ax <= 1; ax++) for (let az = -1; az <= 1; az++) for (const o of grid.get(key(cx + ax, cz + az)) ?? []) near.push(o);
      let covered = false;
      for (let j = 0; j < near.length && !covered; j++) {
        const o = near[j];
        const dx = px - o.x;
        const dz = pz - o.z;
        if (dx * dx + dz * dz > reachSq) continue;
        // Ignore sections at a very different height (a bridge crossing over a road below must keep its walls).
        if (Math.abs(o.y - s.y) > 2.5) continue;
        // Strictly inside o's cross-section, and longitudinally beside it? Positions are compared in the xz plane, where
        // banked right vectors and sloped tangents project shorter than unit length - so recover the true cross-section
        // coordinate by dividing by the projected length squared (otherwise banked edges falsely cover themselves).
        const rightXZSq = o.right.x * o.right.x + o.right.z * o.right.z;
        const tangentXZSq = o.tangent.x * o.tangent.x + o.tangent.z * o.tangent.z;
        if (rightXZSq < 1e-6 || tangentXZSq < 1e-6) continue;
        const lat = (dx * o.right.x + dz * o.right.z) / rightXZSq;
        if (Math.abs(lat) >= o.width / 2 - MARGIN) continue;
        const along = (dx * o.tangent.x + dz * o.tangent.z) / tangentXZSq;
        if (Math.abs(along) > SAMPLE_SPACING * 0.75) continue;
        covered = true;
      }
      if (side < 0) s.leftWallOpen = s.leftWallOpen || covered;
      else s.rightWallOpen = s.rightWallOpen || covered;
    }
  }
}

// The edge polyline the road ribbon and barriers are built from, one side at
// a time. A plain per-sample offset (center + right * width/2) folds back on
// itself on the inside of any turn tighter than the half-width - the offset
// points travel BACKWARD along the track there, which renders as a zig-zag
// staircase on the road edge and on the wall standing on it. After
// offsetting, folded points are relaxed to the midpoint of their neighbors
// until the whole edge advances forward along the track again (the inside
// edge of a hairpin naturally pinches instead of folding).
export function computeEdgeLine(
  view: PathView,
  side: -1 | 1
): { points: THREE.Vector3[]; folded: boolean[] } {
  const { samples, closedLoop } = view;
  const n = samples.length;
  const edges: THREE.Vector3[] = new Array(n);
  const folded: boolean[] = new Array(n).fill(false);
  for (let i = 0; i < n; i++) {
    const s = samples[i];
    edges[i] = new THREE.Vector3(s.x, s.y, s.z).addScaledVector(s.right, side * (s.width / 2));
  }

  const MAX_PASSES = 24;
  const seg = new THREE.Vector3();
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    let foundFold = false;
    for (let i = 0; i < n; i++) {
      if (!closedLoop && (i === 0 || i === n - 1)) continue;
      const prev = edges[wrapIndex(i - 1, n)];
      const next = edges[wrapIndex(i + 1, n)];
      // Folded when the edge line does not advance along the direction of
      // travel through this point.
      seg.subVectors(next, prev);
      if (seg.dot(samples[i].tangent) <= 1e-6) {
        edges[i].copy(prev).add(next).multiplyScalar(0.5);
        folded[i] = true;
        foundFold = true;
      }
    }
    if (!foundFold) break;
  }
  return { points: edges, folded };
}
