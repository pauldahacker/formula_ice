// The two worlds share every map, every spline and every mesh - only their
// colours differ. This is the seam that makes a second world cheap: a set of
// numbers applied before anything is built.
//
// TERRAIN_STYLE is mutated rather than passed as an argument because its texture
// is baked once at load from those exact fields, and threading a parameter
// through createTerrain -> bake -> carve would touch four signatures to achieve
// the same thing. Applied before createWorld runs, so nothing sees a half-swap.
import { TERRAIN_STYLE } from './terrainstyle';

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
