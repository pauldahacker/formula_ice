import {
  buildTracks,
  findContainingSampleIndex,
  followTrackIndex,
  sampleGroundHeight,
  sampleGrip,
} from './track';
import type { TrackPoint, TrackPath, BuiltTrack } from './track';
import { createLapValidator } from './lap';

// `paths` is the current form: one entry per stretch of road between two
// junction nodes, so a map can offer several routes to the finish. `track` is
// the original single-spline form and still loads - every map authored before
// forks existed uses it.
export type MapData = {
  paths?: TrackPath[];
  track?: TrackPoint[];
  closedLoop: boolean;
  start: { x: number; z: number; rotation: number };
};

const START_NODE = 'start';
const FINISH_NODE = 'finish';

export function mapPaths(map: MapData): TrackPath[] {
  if (map.paths?.length) return map.paths;
  return [
    {
      id: 'main',
      points: map.track ?? [],
      from: START_NODE,
      to: map.closedLoop ? START_NODE : FINISH_NODE,
      closedLoop: map.closedLoop,
    },
  ];
}

export function buildMap(map: MapData): BuiltTrack {
  return buildTracks(mapPaths(map));
}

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
  // Raw forward crossing of the start line, ungated by lap validity - the
  // rolling-restart clock starts on this (see lap.ts gateCross).
  gateCross(px: number, py: number, pz: number, x: number, y: number, z: number): number | null;
  reset(): void;
};

export async function loadMap(url: string): Promise<MapData> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to load map at ${url}: ${response.status}`);
  }
  return (await response.json()) as MapData;
}

// `built`: the track already built from this map, where the caller had to build it first (the endless road: 0.1s not spent twice).
export function createMapSystem(map: MapData, built?: BuiltTrack): MapSystem {
  const paths = mapPaths(map);
  const builtTrack = built ?? buildTracks(paths);
  const lap = createLapValidator(builtTrack, paths, map.closedLoop);

  // Nearest-sample search hint: persists across frames since a player moves
  // mostly forward along the track. The ONLY mutable state left in here, and it
  // is a search optimisation rather than game state - which is why nothing
  // outside this module may call query(), or it moves the window out from under
  // the physics.
  let hintIndex = 0;

  function query(x: number, z: number): TrackQuery {
    // The search stays inside the current path, so stepping past a path's last
    // cross-section would otherwise pin the query to that end sample forever.
    // followTrackIndex carries it onto the continuation - and at a fork, onto
    // the branch the cube actually aimed at.
    const index = followTrackIndex(builtTrack, x, z, hintIndex);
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

  return {
    data: map,
    builtTrack,
    query,
    reattach,
    lapFinish: (q, px, py, pz, x, y, z) => lap.check(q.index, px, py, pz, x, y, z),
    gateCross: (px, py, pz, x, y, z) => lap.gateCross(px, py, pz, x, y, z),
    reset() {
      hintIndex = 0;
      lap.reset();
    },
  };
}
