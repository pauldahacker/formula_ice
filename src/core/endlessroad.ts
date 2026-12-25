// The endless road, handed to the page in place of a map file and its trainer lap
// (sim/endlessroad.ts draws the road; sim/roadline.ts the line down the middle of one
// sequence of it, which is what survival measures distance by; render/roadsky.ts its sky).
// index.html?track=maps/track2.json&mode=survival&endless=road (&seed=N for another road).
import { buildRoad, SEED } from '../sim/endlessroad';
import type { Road } from '../sim/endlessroad';
import { buildMap } from '../sim/map';
import type { MapData } from '../sim/map';
import { lineTrainer } from '../sim/roadline';
import type { Trainer } from '../data/trainer';
import { seams } from './roadloop';
import { ROAD_SKY } from '../render/roadsky';
import { createRoadWorld } from '../render/roadworld';
import { VIEW_M } from '../sim/endlessroad';
import type * as THREE from 'three';
import type { BuiltTrack } from '../sim/tracktypes';
import type { Palette } from '../render/palette';

export function makeEndlessRoad(seed = Number(new URLSearchParams(location.search).get('seed')) || SEED) {
  const road = buildRoad(seed);
  const built = buildMap(road.map);
  const { from, to } = seams(built, road);
  // The line runs a few metres past the far seam: the cube is put back just after it, and survival sees the distance fall and counts.
  const trainer: Trainer = lineTrainer(built, 30, from, to + 8);
  const map: MapData = road.map;
  return { road: road as Road, map, built, from, to, trainer, palette: ROAD_SKY, view: VIEW_M, world: (scene: THREE.Scene, track: BuiltTrack, palette: Palette) => createRoadWorld(scene, track, palette, road, from, to) };
}
