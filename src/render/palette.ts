// The two worlds share every map, every spline and every mesh - only their
// colours differ. This is the seam that makes a second world cheap: a set of
// numbers applied before anything is built.
//
// TERRAIN_STYLE is mutated rather than passed as an argument because its texture
// is baked once at load from those exact fields, and threading a parameter
// through createTerrain -> bake -> carve would touch four signatures to achieve
// the same thing. Applied before createWorld runs, so nothing sees a half-swap.
import { TERRAIN_STYLE } from './terrainstyle';
import { ICE_CURTAIN } from './aurora';
import type { CurtainColors } from './aurora';

export type Palette = {
  road: number;
  ambient: number;
  ambientIntensity: number;
  sun: number;
  fog: number;
  background: number;
  terrainBase: [number, number, number];
  terrainSun: [number, number, number];
  ridged: boolean;
  /** Shape overrides, so a world can have its own landscape and not just its own colours. */
  terrain?: { maxHeight?: number; octaves?: number; baseScale?: number; seed?: number; drop?: number };
  /** World units below the track that the liquid lava surface sits at. */
  lavaLevel?: number;
  /** The sky dome: its gradient, the aurora colours, and how hard they burn. */
  sky: { horizon: number; zenith: number; curtain: CurtainColors; boost: number };
};

export const ICE: Palette = {
  road: 0x263445,
  ambient: 0xffffff,
  ambientIntensity: 0.5,
  sun: 0xffffff,
  fog: 0x2a0b4d,
  background: 0x08114c,
  terrainBase: [39, 65, 112],
  terrainSun: [150, 160, 160],
  ridged: true,
  // Horizon matches the fog so the terrain's far edge dissolves with no seam.
  sky: { horizon: 0x2a0b4d, zenith: 0x0b0d22, curtain: ICE_CURTAIN, boost: 1 },
};

// Cooled basalt in shadow, sodium glare on the lit slopes - the crust of a lava
// field rather than lava itself, so the ROAD stays the readable thing.
// A lava plain the circuit is cut through. The LAVA is the ground - an animated
// surface at lavaLevel - and the terrain is demoted to dark rock standing in it,
// which is why its colours here are rock and not fire.
export const EMBER: Palette = {
  road: 0x2a1614,
  ambient: 0xff8a5c,
  ambientIntensity: 0.62,
  sun: 0xffd0a0,
  fog: 0x2a0b06,
  background: 0x140705,
  terrainBase: [34, 20, 20],
  terrainSun: [96, 52, 40],
  ridged: false, // rolling, so the low ground is broad lava rather than knife ridges
  // The landscape is SUNK so that most of it lies under the lava surface and
  // only the top of the noise range breaks it. drop is a little under maxHeight,
  // which is what turns "hills everywhere" into "a molten plain with a few
  // massifs in it".
  // MEASURED, not guessed. With drop 26 the landscape bottomed out at y=-10.26
  // while the lava sat at -10.79 - buried under the terrain by half a unit,
  // everywhere, on every map. The road also climbs to +12, so there was barely a
  // window between "under the ground" and "flooding the track".
  // drop 66 puts the free landscape at roughly -50..+12, which leaves a real
  // basin for the lava to fill and drops the peaks to roadside height rather
  // than the 52-unit towers that were filling the screen.
  terrain: { maxHeight: 34, octaves: 2, baseScale: 34, drop: 66 },
  // World units below the LOWEST point of road. Deep enough to clear the road at
  // its dips, shallow enough that the molten plain still reads as the ground the
  // circuit is threaded through.
  lavaLevel: 10,
  // THE SAME SKY, BURNING. The curtains keep their shape, their drift and their
  // three-stop gradient - what changes is only what colour they are, which is
  // what makes the two worlds read as the same place under different weather
  // rather than as two unrelated games.
  //
  // Red low, orange through the middle, deep ember red at the top - fire all
  // the way up. The violet that used to sit at the top was there to echo the
  // time-trial aurora, and it read as a bruise over a fire rather than as
  // either one; the purple that remains is in the zenith and the fog, which is
  // enough of the old sky. Zenith is nearly black and the horizon is the ember
  // fog, so the fire hangs in a dark band and the distance falls away.
  sky: {
    horizon: 0x2a0b06,
    zenith: 0x050108,
    // The top red is DEEPER than the bottom one, not brighter. A vivid red up
    // there fills the whole upper sky and the frame goes flat - the same thing
    // the bright purple did before it. The fire needs somewhere to be bright
    // against, so the gradient burns hottest through the middle and cools into
    // the dark at the top.
    curtain: { low: 0xff1a04, mid: 0xff7000, high: 0x8c1204 },
    // Burning harder than the ice sky: against a near-black dome the same
    // curtain strength reads as a dusty sunset rather than as a sky on fire.
    boost: 1.6,
  },
};

export function applyPalette(p: Palette): void {
  TERRAIN_STYLE.baseColor = p.terrainBase;
  TERRAIN_STYLE.sunColor = p.terrainSun;
  TERRAIN_STYLE.ridged = p.ridged;
  if (p.terrain?.maxHeight !== undefined) TERRAIN_STYLE.maxHeight = p.terrain.maxHeight;
  if (p.terrain?.octaves !== undefined) TERRAIN_STYLE.octaves = p.terrain.octaves;
  if (p.terrain?.baseScale !== undefined) TERRAIN_STYLE.baseScale = p.terrain.baseScale;
  if (p.terrain?.seed !== undefined) TERRAIN_STYLE.seed = p.terrain.seed;
  TERRAIN_STYLE.drop = p.terrain?.drop ?? 0;
}
