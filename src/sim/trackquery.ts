// lint-exempt:size one job - where-on-the-road lookups - and the hot path; splitting adds call depth to per-frame code.
// Answering "where on the road is this point" - the lookups the physics, the
// ghosts and the terrain all run every frame.
//
// followTrackIndex is the important one: it walks forward from a hint rather than
// searching the whole track, and it is what carries the search onto a
// continuation path at a junction, and onto the branch the cube actually aimed
// at. Callers must own their own hint; the physics' hint lives in map.ts and
// nothing else may disturb it.
import * as THREE from 'three';
import type { TrackSample, PathRange, BuiltTrack } from './tracktypes';
import { pathOf, clampToPath, SAMPLE_SPACING } from './tracktypes';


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

