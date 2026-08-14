export function wrapIndex(i: number, n: number): number {
  return ((i % n) + n) % n;
}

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
export function clampToPath(range: PathRange, index: number): number {
  const n = range.end - range.start + 1;
  if (range.closedLoop) return range.start + wrapIndex(index - range.start, n);
  return Math.min(Math.max(index, range.start), range.end);
}

// World units between resampled points - the resolution physics/rendering see.
export const SAMPLE_SPACING = 0.5;
