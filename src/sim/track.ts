import * as THREE from 'three';

export type TrackPoint = {
  x: number;
  z: number;
  elevation: number;
  width: number;
  banking: number; // degrees, tilt of the cross-section around the direction of travel
  grip: number; // surface grip multiplier, 1 = neutral
};

// One stretch of road, from one junction node to the next. A map with a single
// path is an ordinary track; two paths sharing a `from` are a fork, two sharing
// a `to` are a merge. Node ids are arbitrary strings - only equality matters.
export type TrackPath = {
  id: string;
  points: TrackPoint[];
  from: string;
  to: string;
  closedLoop?: boolean; // only a lone path can close on itself
};

export type TrackSample = {
  x: number;
  y: number;
  z: number;
  tangent: THREE.Vector3; // unit, direction of travel (includes vertical component on slopes)
  right: THREE.Vector3; // unit, perpendicular to tangent, tilted by banking
  width: number;
  grip: number;
  arcLength: number; // cumulative distance from the start of this path
  pathIndex: number; // which entry of BuiltTrack.paths this sample belongs to
  // True where this sample's edge lies ON the road surface (e.g. the inside
  // of a hairpin, where the road overlaps itself) - no wall is drawn there
  // and the physics lets the cube drive through. Walls only exist on real
  // outer boundaries.
  leftWallOpen: boolean;
  rightWallOpen: boolean;
};

// Where one path lives inside the merged sample array. Samples of a path are
// contiguous, so an index alone identifies its path and its neighbors.
export type PathRange = {
  id: string;
  from: string;
  to: string;
  start: number; // first sample index, inclusive
  end: number; // last sample index, inclusive
  closedLoop: boolean;
  length: number;
};

// Every path's samples in one array - so the overlap scan below, the physics
// query and the reattach search all see the whole road at once, whichever
// route a sample belongs to.
export type BuiltTrack = {
  samples: TrackSample[];
  paths: PathRange[];
  totalLength: number; // of the first path (the one carrying the start line)
  closedLoop: boolean; // ditto - true only for a single-path circuit
};

// One path's slice of the merged array. Geometry is built per path: the ribbon
// and its rails are continuous along a path and stop at its nodes.
export type PathView = { samples: TrackSample[]; closedLoop: boolean };

export function pathViews(track: BuiltTrack): PathView[] {
  return track.paths.map((p) => ({
    samples: track.samples.slice(p.start, p.end + 1),
    closedLoop: p.closedLoop,
  }));
}

export function pathOf(track: BuiltTrack, index: number): PathRange {
  return track.paths[track.samples[index].pathIndex];
}

// How far past the spawn point the start/finish gate stands, in world units. The
// cube spawns on sample 0 and the gate used to be drawn there too, so a standing
// start began ON the line rather than looking at it.
const GATE_LEAD = 2;

// The sample the gate belongs to - the net that's drawn (world.ts) AND the plane
// laps are timed against (map.ts) both come through here, so the thing the player
// sees and the thing the clock reads can never drift apart.
// A closed lap is measured plane-to-plane, so where on the loop that plane sits
// costs a flying lap nothing: the same driving covers the same loop either way.
// Only the standing warm-up lap changes, by the moment it takes to cover
// GATE_LEAD on the way past.
export function gateSampleIndex(track: BuiltTrack): number {
  const range = track.paths[0];
  return Math.min(range.start + Math.round(GATE_LEAD / SAMPLE_SPACING), range.end);
}

// Keeps an index inside its own path - wrapping on a closed circuit, clamping
// at the nodes otherwise. Every walk along the road goes through here, so a
// search window can never drift across the array seam into another route.
function clampToPath(range: PathRange, index: number): number {
  const n = range.end - range.start + 1;
  if (range.closedLoop) return range.start + wrapIndex(index - range.start, n);
  return Math.min(Math.max(index, range.start), range.end);
}

// World units between resampled points - the resolution physics/rendering see.
const SAMPLE_SPACING = 0.5;
// Substeps per control-point segment used only to measure arc length accurately
// before resampling - not the final sample resolution.
const SUBSTEPS_PER_SEGMENT = 24;

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

function pointAt(points: TrackPoint[], closedLoop: boolean, index: number): TrackPoint {
  const n = points.length;
  if (closedLoop) return points[((index % n) + n) % n];
  return points[Math.min(Math.max(index, 0), n - 1)];
}

type DensePoint = {
  x: number;
  y: number;
  z: number;
  width: number;
  banking: number;
  grip: number;
};

// Catmull-Rom passes exactly through p1/p2, using p0/p3 (neighbors) to shape
// the curve - so authoring a track is just placing points, no handle-dragging.
function evaluateSegment(points: TrackPoint[], closedLoop: boolean, segIndex: number, t: number): DensePoint {
  const p0 = pointAt(points, closedLoop, segIndex - 1);
  const p1 = pointAt(points, closedLoop, segIndex);
  const p2 = pointAt(points, closedLoop, segIndex + 1);
  const p3 = pointAt(points, closedLoop, segIndex + 2);
  return {
    x: catmullRom(p0.x, p1.x, p2.x, p3.x, t),
    y: catmullRom(p0.elevation, p1.elevation, p2.elevation, p3.elevation, t),
    z: catmullRom(p0.z, p1.z, p2.z, p3.z, t),
    width: catmullRom(p0.width, p1.width, p2.width, p3.width, t),
    banking: catmullRom(p0.banking, p1.banking, p2.banking, p3.banking, t),
    grip: catmullRom(p0.grip, p1.grip, p2.grip, p3.grip, t),
  };
}

// A single-path track - the common case, and what the editor and menu previews
// build. Point-to-point maps end at a `finish` node, circuits close on `start`.
export function buildTrack(points: TrackPoint[], closedLoop: boolean): BuiltTrack {
  return buildTracks([
    { id: 'main', points, from: 'start', to: closedLoop ? 'start' : 'finish', closedLoop },
  ]);
}

// Builds every path into one merged sample array. Each path is resampled and
// fold-repaired on its own (those are walks ALONG a ribbon), then the overlap
// scan runs across the whole set - which is what opens the walls between two
// routes wherever they share ground, exactly as it does on a hairpin.
export function buildTracks(paths: TrackPath[]): BuiltTrack {
  if (paths.length === 0) throw new Error('buildTracks needs at least one path');
  const samples: TrackSample[] = [];
  const ranges: PathRange[] = [];

  paths.forEach((path, pathIndex) => {
    // Only a lone path may close on itself; a circuit made of several paths
    // loops through its nodes instead, and each individual path is open.
    const closedLoop = (path.closedLoop ?? false) && paths.length === 1;
    const built = buildPathSamples(path.points, closedLoop, pathIndex);
    openFoldedEdges(built.samples, closedLoop);
    ranges.push({
      id: path.id,
      from: path.from,
      to: path.to,
      start: samples.length,
      end: samples.length + built.samples.length - 1,
      closedLoop,
      length: built.totalLength,
    });
    for (const s of built.samples) samples.push(s);
  });

  const built: BuiltTrack = {
    samples,
    paths: ranges,
    totalLength: ranges[0].length,
    closedLoop: ranges[0].closedLoop,
  };
  markEdgesOnRoad(samples);
  openSplitterNose(built);
  return built;
}

// Two roads leaving the same node start side by side with their facing edges
// touching, so a rail on each would stand in the very same place - which reads
// as a doubled wall, not a split. Open both edges until the roads have parted
// by more than a rail is wide. The rails then begin exactly where the splitter
// island first has room for them, so the nose comes to a clean point and opens
// into a V, instead of needing a gap of bare ground to keep them apart.
const NOSE_CLEARANCE = 1.4;

function openSplitterNose(track: BuiltTrack) {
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

// Resamples one control-point spline into evenly (arc-length) spaced samples
// with per-sample tangent/right/width/grip - shared by the game, renderer, and
// editor preview so what's authored is exactly what's driven on.
function buildPathSamples(
  points: TrackPoint[],
  closedLoop: boolean,
  pathIndex: number
): { samples: TrackSample[]; totalLength: number } {
  if (points.length < 2) {
    throw new Error('buildTrack needs at least 2 points');
  }
  const segmentCount = closedLoop ? points.length : points.length - 1;

  // Dense pass: evaluate many substeps per segment, tracking cumulative arc
  // length AND the global spline parameter (segment + t), so the resampling
  // pass below can walk by true distance and map it back to a parameter.
  const dense: { x: number; y: number; z: number; arcLength: number; param: number }[] = [];
  let arcLength = 0;
  for (let seg = 0; seg < segmentCount; seg++) {
    const isLastSegment = seg === segmentCount - 1 && !closedLoop;
    const stepsThisSegment = isLastSegment ? SUBSTEPS_PER_SEGMENT + 1 : SUBSTEPS_PER_SEGMENT;
    for (let s = 0; s < stepsThisSegment; s++) {
      const t = s / SUBSTEPS_PER_SEGMENT;
      const p = evaluateSegment(points, closedLoop, seg, t);
      if (dense.length > 0) {
        const prev = dense[dense.length - 1];
        arcLength += Math.hypot(p.x - prev.x, p.y - prev.y, p.z - prev.z);
      }
      dense.push({ x: p.x, y: p.y, z: p.z, arcLength, param: seg + t });
    }
  }
  const totalLength = arcLength;

  // Walk at fixed arc-length spacing; the dense pairs give each target arc a
  // spline parameter, and the sample is evaluated ON the spline at that
  // parameter. (Lerping dense POSITIONS instead - the old way - made the
  // road a polygon with a corner every segmentLength/SUBSTEPS: long curved
  // segments turned in per-sample bursts, which read as zig-zag stairs on
  // wide sharp turns.)
  const sampleCount = Math.max(2, Math.round(totalLength / SAMPLE_SPACING));
  const rawSamples: (DensePoint & { arcLength: number })[] = [];
  let denseIndex = 0;
  for (let i = 0; i <= sampleCount; i++) {
    const targetArc = Math.min((i / sampleCount) * totalLength, totalLength);
    while (denseIndex < dense.length - 2 && dense[denseIndex + 1].arcLength < targetArc) denseIndex++;
    const a = dense[denseIndex];
    const b = dense[Math.min(denseIndex + 1, dense.length - 1)];
    const span = b.arcLength - a.arcLength;
    const localT = span > 0 ? (targetArc - a.arcLength) / span : 0;
    const param = Math.min(Math.max(a.param + (b.param - a.param) * localT, 0), segmentCount);
    let seg = Math.floor(param);
    let t = param - seg;
    if (seg >= segmentCount) {
      seg = segmentCount - 1;
      t = 1;
    }
    rawSamples.push({ ...evaluateSegment(points, closedLoop, seg, t), arcLength: targetArc });
  }

  // Tangent from neighboring resampled points; right is tangent x up, then
  // tilted by banking around the tangent axis for a banked cross-section.
  const up = new THREE.Vector3(0, 1, 0);
  const samples: TrackSample[] = rawSamples.map((p, i) => {
    const prev = rawSamples[Math.max(i - 1, 0)];
    const next = rawSamples[Math.min(i + 1, rawSamples.length - 1)];
    const tangent = new THREE.Vector3(next.x - prev.x, next.y - prev.y, next.z - prev.z);
    if (tangent.lengthSq() < 1e-8) tangent.set(0, 0, -1);
    tangent.normalize();
    const right = new THREE.Vector3().crossVectors(tangent, up);
    if (right.lengthSq() < 1e-8) right.set(1, 0, 0);
    right.normalize();
    right.applyAxisAngle(tangent, (p.banking * Math.PI) / 180);
    return {
      x: p.x,
      y: p.y,
      z: p.z,
      tangent,
      right,
      width: p.width,
      grip: p.grip,
      arcLength: p.arcLength,
      pathIndex,
      leftWallOpen: false,
      rightWallOpen: false,
    };
  });

  return { samples, totalLength };
}

// A fold-repaired edge point sits inside its own corner's road (the edge
// line overshot the tight inside), so it can never be a real boundary -
// open it on that side (no wall, no rail), slightly dilated so the rail
// retreats cleanly to where the edges actually cross.
function openFoldedEdges(samples: TrackSample[], closedLoop: boolean) {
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
// One-time O(n²) scan at load, with a cheap distance prefilter.
function markEdgesOnRoad(samples: TrackSample[]) {
  const n = samples.length;
  // A wall only opens where the road genuinely continues well past the edge:
  // the edge point must sit at least this deep inside the covering
  // cross-section. Grazing folds (a neighboring pass overlapping by less
  // than a cube-width) keep their wall.
  const MARGIN = 2;
  let maxHalfWidth = 0;
  for (const s of samples) maxHalfWidth = Math.max(maxHalfWidth, s.width / 2);
  const reachSq = (maxHalfWidth + SAMPLE_SPACING) ** 2;

  for (let i = 0; i < n; i++) {
    const s = samples[i];
    for (const side of [-1, 1] as const) {
      const px = s.x + side * s.right.x * (s.width / 2);
      const pz = s.z + side * s.right.z * (s.width / 2);
      let covered = false;
      for (let j = 0; j < n && !covered; j++) {
        const o = samples[j];
        const dx = px - o.x;
        const dz = pz - o.z;
        if (dx * dx + dz * dz > reachSq) continue;
        // Ignore sections at a very different height (a bridge crossing
        // over a road below must keep its walls).
        if (Math.abs(o.y - s.y) > 2.5) continue;
        // Strictly inside o's cross-section, and longitudinally beside it?
        // Positions are compared in the xz plane, where banked right vectors
        // and sloped tangents project shorter than unit length - so recover
        // the true cross-section coordinate by dividing by the projected
        // length squared (otherwise banked edges falsely cover themselves).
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

function wrapIndex(i: number, n: number): number {
  return ((i % n) + n) % n;
}

// Searches only a small window around hintIndex rather than the whole track -
// callers should keep the returned index and pass it back in next frame,
// since a player moves mostly forward along the track from frame to frame.
export function findNearestSampleIndex(
  track: BuiltTrack,
  x: number,
  z: number,
  hintIndex: number,
  searchWindow = 15
): number {
  const { samples } = track;
  const range = pathOf(track, hintIndex);
  let best = hintIndex;
  let bestDistSq = Infinity;
  for (let offset = -searchWindow; offset <= searchWindow; offset++) {
    const i = clampToPath(range, hintIndex + offset);
    const s = samples[i];
    const dx = s.x - x;
    const dz = s.z - z;
    const distSq = dx * dx + dz * dz;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      best = i;
    }
  }
  return best;
}

// Full-track search for the pass whose cross-section contains (x, z) at
// roughly this height - the landing spot when crossing an open edge onto a
// fold of road that lies outside the hint window above. O(n), but only runs
// on the frames where the cube steps past an open edge. Returns -1 if no
// pass contains the point (the fold ended, or sits at another height).
export function findContainingSampleIndex(
  track: BuiltTrack,
  x: number,
  z: number,
  y: number,
  maxHeightDiff = 2.5
): number {
  const { samples } = track;
  let best = -1;
  let bestDistSq = Infinity;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (Math.abs(s.y - y) > maxHeightDiff) continue;
    const dx = x - s.x;
    const dz = z - s.z;
    const distSq = dx * dx + dz * dz;
    if (distSq >= bestDistSq) continue;
    const rightXZSq = s.right.x * s.right.x + s.right.z * s.right.z;
    if (rightXZSq < 1e-6) continue;
    const lat = (dx * s.right.x + dz * s.right.z) / rightXZSq;
    if (Math.abs(lat) > s.width / 2) continue;
    bestDistSq = distSq;
    best = i;
  }
  return best;
}

// Signed distance from the centerline along the track's right vector at this
// sample - positive is to the right of the direction of travel. Approximates
// using only right's x/z components, so heavily banked sections slightly
// underestimate true lateral distance (right also points partly vertical).
export function lateralOffset(track: BuiltTrack, index: number, x: number, z: number): number {
  const s = track.samples[index];
  const dx = x - s.x;
  const dz = z - s.z;
  return dx * s.right.x + dz * s.right.z;
}

// Height of one cross-section's surface plane at (x, z) - on a banked
// section the surface tilts across its width, so a point offset from center
// sits higher or lower than the sample's own y.
function crossSectionHeight(s: TrackSample, x: number, z: number): number {
  const lat = (x - s.x) * s.right.x + (z - s.z) * s.right.z;
  return s.y + lat * s.right.y;
}

// Which neighboring cross-section (x, z) is heading toward, and how far
// along toward it (0..1) - measured in the tangent's own xz-parameter space
// (sloped tangents project shorter than unit length). Shared by the blended
// height and normal lookups so they can never disagree.
function neighborBlend(
  track: BuiltTrack,
  index: number,
  x: number,
  z: number
): { neighborIndex: number; t: number } {
  const s = track.samples[index];
  const along = alongTangent(s, x, z);
  if (along === null) return { neighborIndex: index, t: 0 };
  const neighborIndex = clampToPath(pathOf(track, index), index + (along >= 0 ? 1 : -1));
  const t = Math.min(Math.abs(along) / SAMPLE_SPACING, 1);
  return { neighborIndex, t };
}

// How far (x, z) sits in front of (positive) or behind (negative) this
// cross-section, measured in the tangent's own xz-parameter space - sloped
// tangents project shorter than unit length. Null when the road is vertical.
function alongTangent(s: TrackSample, x: number, z: number): number | null {
  const tangentXZSq = s.tangent.x * s.tangent.x + s.tangent.z * s.tangent.z;
  if (tangentXZSq < 1e-6) return null;
  return ((x - s.x) * s.tangent.x + (z - s.z) * s.tangent.z) / tangentXZSq;
}

// A path doesn't end in the void - it ends at a node where one or more other
// paths carry on. Once the cube steps past the last cross-section of its path,
// this moves the query onto whichever continuation actually contains it: at a
// fork that is the branch it aimed at, at a merge the single way out. Returns
// -1 when the query is nowhere near a node, which is nearly every frame.
export function findHandoffIndex(track: BuiltTrack, index: number, x: number, z: number): number {
  const range = pathOf(track, index);
  if (range.closedLoop) return -1;
  const along = alongTangent(track.samples[index], x, z);
  if (along === null) return -1;
  if (index === range.end && along > 0) return enterNode(track, range, range.to, true, x, z);
  if (index === range.start && along < 0) return enterNode(track, range, range.from, false, x, z);
  return -1;
}

// How far past the road edge a hint has to land before it counts as stranded
// rather than merely off-track. Comfortably clear of anything that legitimately
// sits beside the road (the cube's shadow, spray) so the recovery below stays
// a rare event and not a per-frame full-track scan.
const STRAY_DISTANCE = 12;

// The windowed search plus the node handoff - what anything following the road
// frame by frame wants (the physics query, ghosts, shadows). Keep the returned
// index and pass it back next frame as the hint.
export function followTrackIndex(track: BuiltTrack, x: number, z: number, hintIndex: number): number {
  const index = findNearestSampleIndex(track, x, z, hintIndex);
  const handoff = findHandoffIndex(track, index, x, z);
  if (handoff >= 0) return findNearestSampleIndex(track, x, z, handoff);

  // The window search only ever walks the path the hint is already on, and the
  // handoff only fires at a path's ends - so a hint left on the wrong route
  // (after a reattach across an overlap near a junction, say) would stay there
  // for good, reporting the height and normal of a road the cube is nowhere
  // near. When the best sample is implausibly far, re-find it across the whole
  // track. Height is not filtered: the stranded sample's own height is exactly
  // the thing not to be trusted here.
  const s = track.samples[index];
  const stray = s.width / 2 + STRAY_DISTANCE;
  if ((x - s.x) ** 2 + (z - s.z) ** 2 <= stray * stray) return index;
  const found = findContainingSampleIndex(track, x, z, 0, Infinity);
  return found >= 0 ? found : index;
}

// The continuation whose opening cross-section covers (x, z) - so which side of
// a splitter island the cube is on decides which branch it takes. Falls back to
// the nearest one, so a cube riding the very nose of the split still lands on a
// path (its walls then push it clear).
function enterNode(
  track: BuiltTrack,
  from: PathRange,
  node: string,
  forward: boolean,
  x: number,
  z: number
): number {
  let best = -1;
  let bestDistSq = Infinity;
  let bestContains = false;
  for (const range of track.paths) {
    if (range === from) continue;
    if ((forward ? range.from : range.to) !== node) continue;
    const i = forward ? range.start : range.end;
    const s = track.samples[i];
    const dx = x - s.x;
    const dz = z - s.z;
    const distSq = dx * dx + dz * dz;
    const rightXZSq = s.right.x * s.right.x + s.right.z * s.right.z;
    const lat = rightXZSq < 1e-6 ? Infinity : (dx * s.right.x + dz * s.right.z) / rightXZSq;
    const contains = Math.abs(lat) <= s.width / 2;
    if (contains && !bestContains) {
      bestContains = true;
      bestDistSq = Infinity;
    } else if (bestContains && !contains) {
      continue;
    }
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      best = i;
    }
  }
  return best;
}

// Height of the road under (x, z). Blends between the two nearest
// cross-sections along the direction of travel - using only the single
// nearest one made the surface a staircase (one flat step per sample),
// which showed up as vertical jitter driving over crests and dips.
export function sampleGroundHeight(track: BuiltTrack, index: number, x: number, z: number): number {
  const here = crossSectionHeight(track.samples[index], x, z);
  const { neighborIndex, t } = neighborBlend(track, index, x, z);
  if (neighborIndex === index || t === 0) return here;
  const there = crossSectionHeight(track.samples[neighborIndex], x, z);
  return here + (there - here) * t;
}

// World-space normal of the road surface at (x, z) (perpendicular to both
// the direction of travel and the banked cross-section), blended between the
// two nearest cross-sections exactly like the height - a single sample's
// normal made the cube's tilt and the ground decals snap at every sample
// wherever banking or slope changes. Used to orient anything that should
// sit flush on the surface.
export function surfaceNormal(track: BuiltTrack, index: number, x: number, z: number): THREE.Vector3 {
  const s = track.samples[index];
  const here = new THREE.Vector3().crossVectors(s.right, s.tangent).normalize();
  const { neighborIndex, t } = neighborBlend(track, index, x, z);
  if (neighborIndex === index || t === 0) return here;
  const o = track.samples[neighborIndex];
  const there = new THREE.Vector3().crossVectors(o.right, o.tangent).normalize();
  return here.lerp(there, t).normalize();
}

export function sampleGrip(track: BuiltTrack, index: number): number {
  return track.samples[index].grip;
}

// The edge polyline the road ribbon and barriers are built from, one side at
// a time. A plain per-sample offset (center + right * width/2) folds back on
// itself on the inside of any turn tighter than the half-width - the offset
// points travel BACKWARD along the track there, which renders as a zig-zag
// staircase on the road edge and on the wall standing on it. After
// offsetting, folded points are relaxed to the midpoint of their neighbors
// until the whole edge advances forward along the track again (the inside
// edge of a hairpin naturally pinches instead of folding).
function computeEdgeLine(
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

// Extrudes the road surface as a triangle-strip ribbon: two vertices per
// sample (left/right edge, offset by width/2 along right, fold-repaired by
// computeEdgeLine), stitched to the next sample's pair. Shared by world.ts
// rendering and the editor's 3D preview so what's authored is exactly what's
// driven on.
export function buildRoadGeometry(view: PathView): THREE.BufferGeometry {
  const { samples, closedLoop } = view;
  const n = samples.length;
  const positions = new Float32Array(n * 2 * 3);
  const uvs = new Float32Array(n * 2 * 2);
  const leftEdge = computeEdgeLine(view, -1).points;
  const rightEdge = computeEdgeLine(view, 1).points;

  for (let i = 0; i < n; i++) {
    const s = samples[i];
    positions.set([leftEdge[i].x, leftEdge[i].y, leftEdge[i].z], i * 6);
    positions.set([rightEdge[i].x, rightEdge[i].y, rightEdge[i].z], i * 6 + 3);
    uvs.set([0, s.arcLength, 1, s.arcLength], i * 4);
  }

  const segmentCount = closedLoop ? n : n - 1;
  const indices: number[] = [];
  for (let i = 0; i < segmentCount; i++) {
    const a = i * 2;
    const b = (((i + 1) % n) * 2) % (n * 2);
    indices.push(a, a + 1, b);
    indices.push(a + 1, b + 1, b);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

// Continuous half-cylinder wall swept along one edge: a rounded rail with its
// flat base on the (possibly banked) surface, inner lip flush with the road
// edge. Closed everywhere - unlike the old ribbon, it ignores the open-wall
// flags, so there are no gaps on hairpins or overlaps. Visual only: off-track
// driving is a grip penalty (see player.ts), never a collision.
export function buildBarrierGeometry(
  view: PathView,
  side: -1 | 1,
  halfWidth: number,
  height: number
): THREE.BufferGeometry {
  const { samples, closedLoop } = view;
  const n = samples.length;
  const RADIAL = 8; // cross-section steps over the half-circle
  const ring = RADIAL + 1;
  const edge = computeEdgeLine(view, side).points;

  // Baked crystal gradient (like the player cube): deep frozen blue in the
  // hollows at the base, frosted near-white on the crest, speckled by noise for
  // a crystalline rather than a smooth vertical fade. Shows only if the
  // material has vertexColors on (the game's does; the editor's ignores it).
  const hollow = new THREE.Color(0x3c65d1);
  const crystal = new THREE.Color(0x6dacea);
  const vColor = new THREE.Color();

  const up = new THREE.Vector3();
  const right = new THREE.Vector3();
  const center = new THREE.Vector3();
  const p = new THREE.Vector3();
  const positions = new Float32Array(n * ring * 3);
  const colors = new Float32Array(n * ring * 3);
  for (let i = 0; i < n; i++) {
    const s = samples[i];
    up.crossVectors(s.right, s.tangent).normalize();
    right.copy(s.right).normalize();
    // Open edges have no physical wall (more road lies beyond), so pinch the
    // rail to nothing there - a drawn rail must always be a real wall.
    const open = side < 0 ? s.leftWallOpen : s.rightWallOpen;
    const railHalf = open ? 0 : halfWidth;
    const railHeight = open ? 0 : height;
    // Shift outward by halfWidth so the inner base lands on the road edge.
    center.copy(edge[i]).addScaledVector(right, side * railHalf);
    for (let k = 0; k <= RADIAL; k++) {
      const theta = (k / RADIAL) * Math.PI;
      p.copy(center)
        .addScaledVector(right, Math.cos(theta) * railHalf)
        .addScaledVector(up, Math.sin(theta) * railHeight);
      positions.set([p.x, p.y, p.z], (i * ring + k) * 3);

      const crest = Math.sin(theta); // 0 at the base, 1 at the top ridge
      // Hash, not a low-frequency sine: a plain sin(ax+by+cz) is constant on
      // parallel planes and paints stripes down the rail. This decorrelates
      // per point into random crystal mottle centered on the crest gradient.
      const h = Math.sin(p.x * 127.1 + p.y * 311.7 + p.z * 74.7) * 43758.5453;
      const speckle = h - Math.floor(h); // 0..1
      const t = Math.min(Math.max(crest * 0.85 + (speckle - 0.5) * 0.3, 0), 1);
      vColor.copy(hollow).lerp(crystal, t);
      colors.set([vColor.r, vColor.g, vColor.b], (i * ring + k) * 3);
    }
  }

  const segmentCount = closedLoop ? n : n - 1;
  const indices: number[] = [];
  for (let i = 0; i < segmentCount; i++) {
    const a = i * ring;
    const b = ((i + 1) % n) * ring;
    for (let k = 0; k < RADIAL; k++) {
      indices.push(a + k, a + k + 1, b + k);
      indices.push(a + k + 1, b + k + 1, b + k);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}
