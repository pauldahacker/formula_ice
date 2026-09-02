// Every knob the surrounding landscape is generated from - shape, baked
// sunlight, and how the land meets the road.
//
// Its own module rather than a const in terrain.ts because the baker and the
// carver both read it, and importing it back out of terrain.ts would be the
// first cycle in this codebase. It is also the natural seam for a second theme:
// swap these values and the whole world changes with no new geometry.

// Everything about the landscape's look in one place - change and reload.
// The style follows the classic three.js terrain example: sunlight and
// shadows are PAINTED INTO a generated texture (per pixel, from the height
// field), and the mesh uses an unlit material. That's what gives it the
// hand-shaded canyon look instead of a plasticky live-lit one.
export const TERRAIN_STYLE = {
  // --- Shape ---
  worldSize: 600, // minimum world units per side; grows to fit the track
  margin: 80, // landscape kept past the farthest road edge
  gridSize: 256, // vertices per side (also the base texture resolution)
  // Tallest hills, world units. 18 -> 10 -> 7, both cuts Paul's: the first so
  // an igloo stops reading as a pebble against a mountain, the second across
  // both worlds for a gentler horizon all round.
  maxHeight: 7,
  seed: 42, // same seed = same hills every run
  octaves: 3, // noise layers; more = more detail per hill
  baseScale: 16, // first layer's feature size (bigger = broader hills)
  ridged: true, // true = sharp ridges (canyon), false = soft rolling dunes
  // Lowers the FREE landscape without touching the road junction: the carve sets
  // heights near the track explicitly, so dropping this sinks the hills away from
  // the circuit and leaves the shoulder where it was. 0 in the ice world.
  // A lava world needs it, because the height field is noise * maxHeight and so
  // sits entirely ABOVE y=0 - with no ground below the road, a lava plane has
  // nothing to fill and hides under the landscape completely.
  drop: 0,

  // --- Baked sunlight ---
  sunDirection: [1, 1, 1], // where the light comes from (x, y, z)
  reliefStrength: 5, // how strongly slopes light up / fall into shadow
  baseColor: [39, 65, 112], // shadow-side color (0-255 rgb): deep blue snow shadow
  sunColor: [150, 160, 160], // added on lit slopes: pale icy blue-white crests
  brightnessFloor: 0.7, // how dark valleys are allowed to get (0-1)
  heightContrast: 0.9, // how much brighter high ground is than low ground
  grain: 10, // per-pixel speckle strength (0 = perfectly clean)
  textureUpscale: 4, // final texture = gridSize x this, softened + grained
  // Where the bake stops climbing: everything up to `knee` passes through, above
  // it the value eases onto `ceiling` instead of clipping (terrainbake.ts).
  //
  // 210 keeps a NEUTRAL landscape under the bloom pass's threshold. It is a
  // per-world number because the two measure different things: the ceiling looks
  // at the brightest CHANNEL, bloom at LUMINANCE, and on a saturated palette those
  // are far apart - sand at (232,163,74) has a red channel that would blow past
  // 210 while its luminance is 0.44 against a threshold of 0.7. A blue-grey ice
  // hill has r, g and b within a few values of each other, so for it the two
  // agree and 210 is right.
  knee: 150,
  ceiling: 210,

  // --- How the land meets the road ---
  shoulder: 3, // flat strip beside the road, world units
  falloff: 20, // distance over which the land eases back to free hills
  lip: 0.3, // shoulder sits this far below the road surface
};
