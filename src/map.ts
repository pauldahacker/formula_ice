import { buildTrack, findNearestSampleIndex, findContainingSampleIndex, sampleGroundHeight, sampleGrip } from './track';
import type { TrackPoint, BuiltTrack } from './track';

export type MapData = {
  track: TrackPoint[];
  closedLoop: boolean;
  start: { x: number; z: number; rotation: number };
};

// What the physics learns about the road at a position: which track sample
// is nearest, how high the surface is there, and how grippy it is.
export type TrackQuery = {
  index: number;
  groundHeight: number;
  grip: number;
};

export type MapSystem = {
  data: MapData;
  builtTrack: BuiltTrack;
  query(x: number, z: number): TrackQuery;
  reattach(x: number, z: number, y: number): TrackQuery | null;
  // How far through this physics step the cube passed the finish gate (0..1),
  // or null if it didn't. Taking the step's end instead would round every lap
  // time up to a multiple of the timestep, which is coarse enough that players
  // seconds apart in skill land on the same millisecond.
  lapFinish(
    q: TrackQuery,
    px: number,
    py: number,
    pz: number,
    x: number,
    y: number,
    z: number
  ): number | null;
  reset(): void;
};

// Samples counted as "near an end" for point-to-point finish detection.
const NEAR_END_WINDOW = 5;
// Closed loops are split into this many ordered sectors for lap validation:
// the player must enter each in forward order, so reverse/partial laps don't
// count. More sectors = stricter.
const LAP_SECTORS = 4;

export async function loadMap(url: string): Promise<MapData> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to load map at ${url}: ${response.status}`);
  }
  return (await response.json()) as MapData;
}

export function createMapSystem(map: MapData): MapSystem {
  const builtTrack = buildTrack(map.track, map.closedLoop);
  const lastIndex = builtTrack.samples.length - 1;

  // Nearest-sample search hint, and closed-loop lap state - both persist
  // across frames since a player moves mostly forward along the track.
  let hintIndex = 0;
  // Ordered-checkpoint lap state: the next sector the player must enter, and
  // the sector they were in last frame (to check the finish crossing is
  // forward). Both reset per lap.
  let nextCheckpoint = 1;
  let prevSector = 0;
  // Set once a valid lap has reached the seam; the lap then ends on the next
  // forward pass through the gate plane below, a few centimetres further on.
  let armed = !map.closedLoop;

  // The gate itself, as a plane: the glowing net stands at sample 0 on a loop
  // (world.ts), and NEAR_END_WINDOW samples short of the end on a point-to-
  // point track. Lap times are measured against this plane, so both ends of a
  // flying lap are the same line and moving it can't lengthen or shorten a lap.
  const finishSample = builtTrack.samples[map.closedLoop ? 0 : Math.max(0, lastIndex - NEAR_END_WINDOW)];
  const gateNormal = finishSample.tangent;

  // Distance in front of (positive) or behind (negative) the gate.
  function gateDistance(x: number, y: number, z: number): number {
    return (
      (x - finishSample.x) * gateNormal.x +
      (y - finishSample.y) * gateNormal.y +
      (z - finishSample.z) * gateNormal.z
    );
  }

  function query(x: number, z: number): TrackQuery {
    const index = findNearestSampleIndex(builtTrack, x, z, hintIndex);
    hintIndex = index;
    return {
      index,
      groundHeight: sampleGroundHeight(builtTrack, index, x, z),
      grip: sampleGrip(builtTrack, index),
    };
  }

  // Crossing an open edge can land on a fold of road far outside the hint
  // window (e.g. the far side of a hairpin). Search the whole track for the
  // pass that contains the point and move the hint there; null if none does.
  function reattach(x: number, z: number, y: number): TrackQuery | null {
    const index = findContainingSampleIndex(builtTrack, x, z, y);
    if (index < 0) return null;
    hintIndex = index;
    return {
      index,
      groundHeight: sampleGroundHeight(builtTrack, index, x, z),
      grip: sampleGrip(builtTrack, index),
    };
  }

  function lapFinish(
    q: TrackQuery,
    px: number,
    py: number,
    pz: number,
    x: number,
    y: number,
    z: number
  ): number | null {
    // Closed loop: split into ordered sectors. Advance a checkpoint only when
    // the player enters exactly the next sector (forward order), and arm the
    // gate only when every sector was passed AND the start/finish seam is
    // crossed forward (from the last sector into sector 0). A reverse lap hits
    // the sectors out of order and crosses the seam backward, so it never arms.
    if (map.closedLoop) {
      const sector = Math.floor((q.index / builtTrack.samples.length) * LAP_SECTORS);
      if (sector === nextCheckpoint) nextCheckpoint++;
      if (nextCheckpoint >= LAP_SECTORS && prevSector === LAP_SECTORS - 1 && sector === 0) {
        armed = true;
        nextCheckpoint = 1; // start the sector chain over for the next lap
      }
      prevSector = sector;
      if (!armed) return null;
    }
    // Where the step's straight line from prev to current crosses the plane.
    // Backwards through the gate, or not there yet, is not a finish.
    const before = gateDistance(px, py, pz);
    const after = gateDistance(x, y, z);
    if (before >= 0 || after < 0) return null;
    armed = !map.closedLoop;
    return -before / (after - before);
  }

  function reset() {
    hintIndex = 0;
    nextCheckpoint = 1;
    prevSector = 0;
    armed = !map.closedLoop;
  }

  return { data: map, builtTrack, query, reattach, lapFinish, reset };
}
