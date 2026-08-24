// lint-exempt:size two worlds' colours, and two thirds of it is the measured rationale behind the numbers - which is the half that stops them being re-guessed.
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
  /** Multiplies the landscape texture the road is painted with - a tint, not a colour. */
  road: number;
  ambient: number;
  ambientIntensity: number;
  sun: number;
  fog: number;
  background: number;
  terrainBase: [number, number, number];
  terrainSun: [number, number, number];
  ridged: boolean;
  /** Shape overrides, so a world can have its own landscape and not just its own
   *  colours - plus how the light is spread over it: brightnessFloor is how dark
   *  the low ground may get (0-1), heightContrast how much brighter high ground is. */
  terrain?: {
    maxHeight?: number; octaves?: number; baseScale?: number; seed?: number; drop?: number;
    brightnessFloor?: number; heightContrast?: number;
    /** Where the bake stops climbing - see TERRAIN_STYLE, and raise both for a
     *  saturated world whose luminance stays well under the bloom threshold. */
    knee?: number; ceiling?: number;
  };
  /** World units below the track that the liquid lava surface sits at. */
  lavaLevel?: number;
  /** The sky dome: its gradient, the aurora colours, and how hard they burn. */
  sky: { horizon: number; zenith: number; curtain: CurtainColors; boost: number };
  /** The rail either side of the road: its shaded base and its lit crest. */
  rail: { hollow: number; crest: number };
};

export const ICE: Palette = {
  // A TINT over the landscape texture the road is painted with (world.ts), not a
  // colour: near-neutral so the frozen blue comes through, dark enough to land
  // near the old flat 0x263445 once lit. Brighter reads as hillside, white as
  // the ground exactly.
  road: 0x8f95a0,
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
  // Deep frozen blue in the hollows, frosted crest.
  rail: { hollow: 0x3c65d1, crest: 0x6dacea },
};

// DUNES OF BURNT CRUST, with lava in the hollows between them. The SHAPE is a
// desert - smooth rolling backs standing as tall as the ice world's hills - and
// the COLOUR is the cooled lava field it always was.
//
// The shape half overturns the earlier reading of this world as a lava plain
// with a few massifs in it. That version sank the whole landscape below the lava
// line (69% of it under the surface), which left the horizon flat and the
// circuit running along the top of a causeway.
//
// The COLOUR is now sand as well - see terrainBase. An early set of sand passes
// was rejected in favour of cooled slag, and that call has since been overturned;
// the argument it rested on is still true and is recorded where the colours are.
export const EMBER: Palette = {
  // As ICE.road, brighter: the tint multiplies the landscape texture, and 0x9a8c86
  // - right for a near-black crust - left the tarmac at (93,55,29), reading as mud
  // once the ground around it turned to sand. Near (113,76,41) now: the dunes'
  // sand, packed and shaded, still clearly darker than the ground it crosses.
  road: 0xbdb2a6,
  ambient: 0xff8a5c,
  ambientIntensity: 0.62,
  sun: 0xffd0a0,
  fog: 0x2a0b06,
  background: 0x140705,
  // THE SAHARA, GOLD RATHER THAN ORANGE. Erg sand under a high sun: golden ochre
  // on a lit dune back, warm brown in the hollows, and never the burnt red of the
  // slag world it replaced.
  //
  // THIS OVERTURNS THE EARLIER CALL, on Paul's say-so. Sand was tried and rejected
  // long ago because a near-black base under a hot rim is what makes a slope look
  // like it is GLOWING, and sand trades that away for a surface merely lit. True
  // about the mechanism, wrong about the world: a desert the colour of cooled slag
  // reads as a lava field with dunes in it rather than as a place. It then took
  // three passes to land, each rejected against a photograph: BEACH (137,93,52
  // mid) too pale and cool, then ERG ORANGE (177,72,25) too red. What decides it
  // is the RATIO, not the brightness - gold wants green at about two thirds of
  // red, orange sits nearer four tenths - because the soft ceiling scales all
  // three channels together and so preserves whatever ratio it is given.
  //
  // THE SAND IS THE SKY'S OWN COLOUR. The ember curtains overhead are mixed from
  // #ff1a04 and #ff7000 - h5 and h26, both fully saturated - and the dunes are cut
  // from the orange end of that same gradient, so the clouds and the ground they
  // hang over are one palette rather than two sharing a room.
  //
  // (base + light * sun) * brightness, at the floor and contrast below:
  //
  //                    slag      erg orange  beige gold  ochre     ember
  //   hollow, shadow   #1a0d0a   #6e2a10     #784c22     #6a3d15   #6c2d0e  h20 s77 l24
  //   mid slope        #712c18   #b14819     #c2853c     #a56621   #bd5c1c  h24 s74 l43
  //   lit crest        #c74b25   #c8531c     #e8a34a     #d78a2c   #e87823  h26 s81 l52
  //
  // The crest lands within a hair of the curtain's mid stop - h26 against h26,
  // s81 against s100 - which is the point: sand is lit, not emissive, so it wants
  // the hue exactly and the saturation just under.
  //
  // READ THE SATURATION, NOT THE TRIPLES. Every pass before this was judged by eye
  // and adjusted in the wrong direction, because the two failures look like
  // opposites and are not: "too red" and "too beige" are both a BLUE problem. Blue
  // at 0.29 of red desaturates sand to 53% and it reads as beach; at 0.13 it is
  // 77% and reads as ember. The hue hardly moves across any of them.
  //
  // THE CREST NEEDED THE BAKE'S CEILING RAISED for this world alone (knee/ceiling
  // below). The old 210 held it a full stop darker, for a reason that does not
  // apply here: the ceiling watches the brightest CHANNEL, the bloom pass it
  // protects watches LUMINANCE. On the ice world's neutral blue-greys those are
  // the same number; on sand they are not, so a crest can carry a red channel of
  // 232 at a luminance of 0.33 and never reach the 0.7 that would make it glow.
  //
  // The ROAD inherits all of it: same baked texture (world.ts), only tinted.
  terrainBase: [114, 47, 15],
  terrainSun: [63, 45, 12],
  ridged: false, // rolling, so the dunes are smooth backs rather than knife ridges
  // MEASURED, not guessed - the height field is noise summed over `octaves` with
  // the amplitude DOUBLING each layer, so the range these four numbers produce is
  // nothing like maxHeight and has to be sampled rather than reasoned about.
  // Across the 256x256 field, against the ice world for scale:
  //
  //            min    p10    median   p90    max    under a lava line at -10
  //   ice      0      9.9    20.1     35.6   65.7   -
  //   was      -35.2  -25.6  -13.8    -3.8   11.8   69%
  //   now      -33.2  -10.2  18.3     42.5   80.2   13%
  //
  // So the dunes now stand where the ice world's hills do, and the lava is left
  // holding the deepest ground - pools between the dunes instead of a sea with
  // the circuit on a causeway through it. Doubling maxHeight is what buys the
  // height; drop is then whatever re-centres the field on the road.
  //
  // How much lava is left varies by MAP, because lavaLevel is measured down from
  // each circuit's lowest point: the surface lands at +5.8 on firstreal, which
  // floods a good deal, and at -12.3 on track2, whose road dips to -8 and which
  // therefore keeps the least. That spread is the design working, not a fault -
  // the lava fills whatever low ground a map has.
  //
  // The amplitude went 34 -> 68 -> 82 across two passes. The second one is about
  // the LAVA, not the dunes: `drop` moves with `maxHeight` to pin the median at
  // 18.3, so the typical dune keeps the height it had, the crests gain about a
  // tenth, and what actually changes is the low tail - p10 drops from -5.3 to
  // -10.2. Deeper hollows are what the lava has to fill, and widening them is the
  // only way to get more of it without lifting the surface into the road.
  //
  // The slope stays gentle at this amplitude: mean cell-to-cell rise is 0.79
  // against the ice world's 0.78, which is what keeps them reading as dune backs
  // rather than as crags. Two octaves, so there is no fine detail riding on top.
  //
  // ...and the LIGHT SPREAD, the other half of reading as a desert. The ice floor
  // of 0.7 with contrast 0.9 is for a night landscape whose low ground falls into
  // the dark; run sand through it and the hollows - where the road is carved, so
  // most of what a driver sees - come back at 70% and read as mud under glowing
  // dunes. A desert at noon is bright all the way down.
  terrain: {
    maxHeight: 82, octaves: 2, baseScale: 34, drop: 107,
    brightnessFloor: 0.95, heightContrast: 0.6, knee: 190, ceiling: 245,
  },
  // World units below the LOWEST point of road. Deep enough to clear the road at
  // its dips, shallow enough that it still catches the hollows between the dunes
  // rather than sitting somewhere under all of them.
  //
  // 4, not 10. Raising the dunes took the lava with it - at 10 the surface sat
  // under nearly all the new low ground and the pools had gone from the horizon.
  // Measured against the height field, as the share of the free landscape left
  // under the surface:
  //
  //              lava 10   lava 4
  //   firstreal   16.1%     29.2%
  //   bumpyride    7.6%     18.2%
  //   forkspike    5.9%     15.9%
  //   track3       5.9%     15.9%
  //   track6       3.3%     11.9%
  //   track2       1.7%      8.7%
  //
  // Two to three times as much, together with the deeper hollows above. It stays a per-map number because it is measured
  // down from each circuit's own lowest point, and those differ by 18 units
  // across the six - track2's road dips to -8 and so keeps the least lava, which
  // is the map having little low ground rather than the setting being wrong.
  // 4 still clears the road everywhere by definition: the surface can only ever
  // be 4 under the lowest piece of tarmac on the map.
  lavaLevel: 4,
  // THE SAME SKY, BURNING. The curtains keep their shape, their drift and their
  // three-stop gradient - what changes is only what colour they are, which is
  // what makes the two worlds read as the same place under different weather
  // rather than as two unrelated games.
  //
  // Red low, orange through the middle, PURPLE up top. The fire belongs at the
  // horizon where the land is burning; the violet high in the sky is the note
  // held over from the time-trial aurora, and it is what keeps this reading as
  // the same world under different weather rather than as a wall of flame.
  // Zenith is nearly black and the horizon is the ember fog, so the fire hangs
  // in a dark band and the distance falls away.
  sky: {
    horizon: 0x2a0b06,
    zenith: 0x050108,
    // The top stop is DEEP, whatever colour it is. At 0x6a2a8c the purple
    // covered the whole upper sky and the result was pastel mauve; the ember red
    // that replaced it went flat for the same reason - a bright top leaves the
    // fire nothing to be bright against. This violet is dark enough to sit
    // behind the flames rather than compete with them.
    //
    // THE MID STOP IS WHAT DECIDES THE HUE, and it went 0xff7000 -> 0xff4208:
    // h26 to h15, half the distance to the red core below it. At h26 the body of
    // every cloud was orange and only its base was red, which reads as a sunset;
    // the fire wants red through the middle and orange only where it thins.
    curtain: { low: 0xff1a04, mid: 0xff4208, high: 0x46156b },
    // Burning harder than the ice sky: against a near-black dome the same
    // curtain strength reads as a dusty sunset rather than as a sky on fire.
    // 2.1, not 1.6 - and brightness has to come from HERE rather than from the
    // colours, because both hot stops already sit at 255 red and have nowhere
    // left to climb. This is the one multiplier in front of them.
    boost: 2.1,
  },
  // COOLING SLAG, not ice. The crest is the hot edge and the hollow is where it
  // has already gone dark, so the rail reads as something that was molten and is
  // setting - the same crystalline speckle, a different substance. Keeping the
  // ice blue here left the only cold thing in the world running down both sides
  // of the road, which is where the eye spends the whole lap.
  //
  // Darker and redder than the first pass. At 0x4a0f08 over 0xd4441a the crest
  // carried enough orange to read as lit sandstone, and the pair together were
  // bright enough to draw the eye off the road they are meant to edge. Slag that
  // has been setting for a while is nearly black with red still in the cracks.
  rail: { hollow: 0x2a0603, crest: 0x9e1c0a },
};

// Captured at load, before any palette can overwrite them: the overrides need a
// fallback, and reading it off TERRAIN_STYLE stops that becoming a second copy.
const DEFAULT_FLOOR = TERRAIN_STYLE.brightnessFloor;
const DEFAULT_CONTRAST = TERRAIN_STYLE.heightContrast;
const DEFAULT_KNEE = TERRAIN_STYLE.knee;
const DEFAULT_CEILING = TERRAIN_STYLE.ceiling;

export function applyPalette(p: Palette): void {
  TERRAIN_STYLE.baseColor = p.terrainBase;
  TERRAIN_STYLE.sunColor = p.terrainSun;
  TERRAIN_STYLE.brightnessFloor = p.terrain?.brightnessFloor ?? DEFAULT_FLOOR;
  TERRAIN_STYLE.heightContrast = p.terrain?.heightContrast ?? DEFAULT_CONTRAST;
  TERRAIN_STYLE.knee = p.terrain?.knee ?? DEFAULT_KNEE;
  TERRAIN_STYLE.ceiling = p.terrain?.ceiling ?? DEFAULT_CEILING;
  TERRAIN_STYLE.ridged = p.ridged;
  if (p.terrain?.maxHeight !== undefined) TERRAIN_STYLE.maxHeight = p.terrain.maxHeight;
  if (p.terrain?.octaves !== undefined) TERRAIN_STYLE.octaves = p.terrain.octaves;
  if (p.terrain?.baseScale !== undefined) TERRAIN_STYLE.baseScale = p.terrain.baseScale;
  if (p.terrain?.seed !== undefined) TERRAIN_STYLE.seed = p.terrain.seed;
  TERRAIN_STYLE.drop = p.terrain?.drop ?? 0;
}
