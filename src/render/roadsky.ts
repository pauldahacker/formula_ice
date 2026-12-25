// The endless road's own sky (Paul, 2026-12-19: "the visuals are just the same as grand prix
// formula ice... i told you i wanted it to be immersive"). The road hangs ABOVE THE CLOUDS, so
// this is a high, clean sky, not survival's desert one. It began as a blue morning, a coral dusk
// and an aurora night the run swung through and back; those three are now the first of SEVEN
// WORLDS (render/roadworlds.ts), and the run crosses a new one every 2.4km. The dome reads a
// journey of three keyframes by survival's heat (render/aurora.ts): this mode holds the heat at
// 0 and REWRITES THE DAY KEYFRAME every step with the blend of the two worlds it is between
// (`ROAD_DAY`, core/endlessrun.ts), so the dome, the fog and the lights all follow.
// The ground numbers are EMBER's and are never used: this world has no ground.
import { EMBER } from './palette';
import type { Palette } from './palette';

import { ROAD_WORLDS, setWorld } from './roadworlds';
import type { SkyKeyframe } from './aurora';

/** The keyframe the game reads, rewritten every step (render/roadworlds.ts `setWorld`). It starts as the first world. */
export const ROAD_DAY: SkyKeyframe = { ...ROAD_WORLDS[0], curtain: { ...ROAD_WORLDS[0].curtain } };
setWorld(ROAD_DAY, 0, 1, 0); // and the shaders' colours with it: before the first step the sea was white

export const ROAD_SKY: Palette = {
  ...EMBER,
  road: 0x7fa4d8,
  ambient: ROAD_DAY.ambient, ambientIntensity: ROAD_DAY.ambientIntensity, sun: ROAD_DAY.sun,
  fog: ROAD_DAY.fog, background: ROAD_DAY.background,
  lavaLevel: undefined,
  sky: { horizon: ROAD_DAY.horizon, zenith: ROAD_DAY.zenith, curtain: ROAD_DAY.curtain, boost: ROAD_DAY.boost, journey: { day: ROAD_DAY, sunset: ROAD_DAY, scorched: ROAD_DAY } },
  rail: { hollow: 0x21407a, crest: 0x79a2d6 }, // under the bloom: a pale crest made the road's edges two lamps
};
