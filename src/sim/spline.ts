// Turning authored control points into the dense, evenly-spaced TrackSamples
// everything else measures against: Catmull-Rom interpolation, arc-length
// resampling, and the per-path assembly.
import * as THREE from 'three';
import type { TrackPoint, TrackPath, TrackSample, PathRange, BuiltTrack } from './tracktypes';
import { SAMPLE_SPACING } from './tracktypes';
import { openSplitterNose, openFoldedEdges, markEdgesOnRoad } from './trackedges';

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

