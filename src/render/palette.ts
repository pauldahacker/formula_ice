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
import type { CurtainColors, SkyJourney, SkyKeyframe } from './aurora';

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
    /** Where the baked sun sits - lower it for longer shadows down the dune backs. */
    sunDirection?: [number, number, number];
  };
  /** World units below the track that the liquid lava surface sits at. */
  lavaLevel?: number;
  /** The sky dome: its gradient, the aurora colours, and how hard they burn.
   *  `journey` makes the sky a function of survival heat - day through sunset to
   *  scorched (aurora.ts sampleJourney); without it the sky never changes. */
  sky: { horizon: number; zenith: number; curtain: CurtainColors; boost: number; journey?: SkyJourney };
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

// THE SUN SETS AS YOU MELT. Survival's sky is a journey over the run's heat
// (sim/survival.ts), not a fixed backdrop: a bright desert day at the start,
// through a violet-and-gold sunset as the melt ramps, into a scorched ember
// horizon at the top of the ladder. The keyframes below are the three stations;
// aurora.ts lerps every uniform, the fog, the background and the scene lights
// between them, so the whole atmosphere moves as one thing.
//
// DAY is reference-photo work: golden erg under a blue sky. The beauty of that
// photograph is CONTRAST - warm gold sand against cool blue air - and it is
// exactly what the old orange-on-dark sky never had: everything warm, nothing
// for the warmth to stand against.
const EMBER_DAY: SkyKeyframe = {
  // DRY heat, not sea air. The first pass put a grey-blue at the horizon
  // (0xa8c4d8) and the whole morning read as coastal mist; desert haze is DUST,
  // so the horizon band is warm sand-cream and the blue above it is more
  // saturated - clear air is saturated air. Also the fog, so the terrain edge
  // dissolves into that same dust line.
  horizon: 0xd4c4a0,
  // The mid stop has to be STRONG to matter: cream fading into azure passes
  // through grey, and at 0.45 the whole low sky sat in that grey and read as
  // overcast. 0.65 of a saturated azure snaps the blue in just above the dust.
  mid: 0x4a86cc, midStrength: 0.65,
  zenith: 0x2456a8,
  // Cream cirrus, not icy white: sun-warmed wisps (the fbm curtains stretched
  // flat via uWispy). SPARSE - at 0.35 the wisps merged into one grey ceiling;
  // a dry sky is mostly sky.
  curtain: { low: 0xf5ead8, mid: 0xead9c4, high: 0xc2d0e4 },
  boost: 0.2,
  sunColor: 0xfff2d0, sunElevation: 0.35, sunStrength: 0.8,
  fog: 0xd4c4a0, background: 0x5a92cc,
  ambient: 0xffe2c0, ambientIntensity: 0.58, sun: 0xfff2d8,
  ground: 0xffffff, // the bake IS the day - the multiplier only exists to leave it
};
// SUNSET is the second reference photo: violet zenith through a magenta belt
// (the new mid stop - a 2-stop gradient cannot stratify) to a gold horizon,
// with the sun glow sitting on the line itself.
const EMBER_SUNSET: SkyKeyframe = {
  horizon: 0xe89440,
  mid: 0xc25577, midStrength: 1,
  zenith: 0x2e1a52,
  curtain: { low: 0xffb36b, mid: 0xe87a9a, high: 0x6b3f96 }, // underlit cirrus
  boost: 0.9,
  sunColor: 0xffd9a0, sunElevation: 0.03, sunStrength: 1,
  fog: 0xe89440, background: 0x7a3448,
  ambient: 0xff9a5c, ambientIntensity: 0.62, sun: 0xffb070,
  ground: 0xffcea8, // low light gilds the sand and starts taking its brightness
};
// SCORCHED keeps two lessons from the shader's old in-GLSL heat path, which it
// replaces. DARK, not bright: heat must close the sky in, and a hot state near
// full brightness read as the weather clearing just as the run got desperate.
// And the VIOLET stays in the high sky - it is the note held over from the time
// trial, and it is what keeps this reading as the same world under worse
// weather rather than a different game.
const EMBER_SCORCHED: SkyKeyframe = {
  horizon: 0x52180a,
  mid: 0x6b1f3a, midStrength: 0.5, // the sunset's magenta belt, dying
  zenith: 0x140820,
  curtain: { low: 0xc23a10, mid: 0x8a2418, high: 0x3a1454 },
  boost: 1.4,
  sunColor: 0xffd9a0, sunElevation: 0, sunStrength: 0, // the sun has set
  fog: 0x52180a, background: 0x1a0705,
  ambient: 0xc04a28, ambientIntensity: 0.5, sun: 0x8a2a14,
  // Without this the baked noon sand stayed bright under the dark dome and the
  // two halves of the frame stopped belonging to each other.
  ground: 0x8d5f4d,
};

// GOLDEN DUNES UNDER A LIVING SKY. The SHAPE is a desert - smooth rolling backs
// standing as tall as the ice world's hills - and the colour is Sahara sand.
//
// The shape half overturns the earlier reading of this world as a lava plain
// with a few massifs in it. That version sank the whole landscape below the lava
// line (69% of it under the surface), which left the horizon flat and the
// circuit running along the top of a causeway.
//
// The COLOUR is sand - see terrainBase. An early set of sand passes was
// rejected in favour of cooled slag, and that call has since been overturned;
// the argument it rested on is still true and is recorded where the colours are.
export const EMBER: Palette = {
  // As ICE.road, brighter: the tint multiplies the landscape texture, and 0x9a8c86
  // - right for a near-black crust - left the tarmac at (93,55,29), reading as mud
  // once the ground around it turned to sand. Near (113,76,41) now: the dunes'
  // sand, packed and shaded, still clearly darker than the ground it crosses.
  road: 0xbdb2a6,
  // Boot state is the DAY keyframe - the menu flythrough, the once-only env-map
  // bake and the first frame of a run all start the journey at heat 0, so these
  // base fields must be the same numbers or the world would pop on lap 1.
  ambient: EMBER_DAY.ambient,
  ambientIntensity: EMBER_DAY.ambientIntensity,
  sun: EMBER_DAY.sun,
  fog: EMBER_DAY.fog,
  background: EMBER_DAY.background,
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
  // THE SAND STANDS AGAINST THE SKY now, not inside it. Under the old ember
  // dome the dunes were cut from the same red-orange gradient as the clouds -
  // one palette, and also the reason nothing contrasted. The day sky above is
  // cool blue precisely so the gold has something to be gold AGAINST, and at
  // sunset the sand keeps its colour while the light on it warms - which is
  // what real dunes do, and what a baked-once terrain can do for free.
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
  //
  // Retuned for the day sky (the triples table above describes the previous,
  // ember-dome pass): a touch more green in both base and sun lifts the crest's
  // g/r to ~0.60 - the two-thirds gold ratio the rule above asks for - because
  // sand that read as gold against near-black needed the extra green to stay
  // gold against blue air.
  terrainBase: [110, 56, 20],
  terrainSun: [72, 54, 16],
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
  // Floor down and contrast up from the noon tune (0.95/0.6): the reference
  // photo's dunes are MODELLED - lit backs, shadowed hollows - and at 0.95 the
  // bake flattened them to one value. 0.88 keeps the hollows clearly sand, not
  // the mud the 0.7 ice floor made of them. The lower sun (y 0.65, from [1,1,1])
  // is the other half of the same read: longer shadows down the dune backs.
  // Re-pinned to the CURRENT trial world's scale (Paul: both worlds the same
  // height, mountains topping out equal). The table above was measured at
  // 82/107 against the old 18-unit ice hills; the ice world has since been
  // flattened to 7, so the desert follows: median ~8, natural crests ~26,
  // matching trial - and the sparse mountains (terrain.ts) add the same
  // 34-56 on top of comparable ground in both worlds. Hollows bottom out
  // near -7, so lavaLevel 3 keeps pools without flooding the roads.
  terrain: {
    maxHeight: 24, octaves: 2, baseScale: 34, drop: 29,
    brightnessFloor: 0.88, heightContrast: 0.72, knee: 190, ceiling: 245,
    sunDirection: [1, 0.65, 0.7],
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
  lavaLevel: 3,
  // THE SKY IS THE JOURNEY - base fields are the day station, and the journey
  // hands aurora.ts the whole day -> sunset -> scorched sweep. The scorched
  // keyframe above keeps the two lessons the old fixed ember dome learned the
  // hard way (dark not bright; the violet stays).
  sky: {
    horizon: EMBER_DAY.horizon,
    zenith: EMBER_DAY.zenith,
    curtain: EMBER_DAY.curtain,
    boost: EMBER_DAY.boost,
    journey: { day: EMBER_DAY, sunset: EMBER_SUNSET, scorched: EMBER_SCORCHED },
  },
  // LIT SANDSTONE, not slag. Slag belonged to the lava-plain reading this sky
  // retires: under a blue day the near-black rail with red in its cracks read as
  // debris on a beach. Terracotta base with a sun-gilded crest keeps the rail a
  // warm, built thing - and because it is a MeshStandardMaterial, the scene
  // lights carry it through the sunset for free while the baked sand cannot
  // move. (The earlier note that 0xd4441a drew the eye off the road still
  // holds - the crest here is bright but desaturated toward the sand, so it
  // edges the road rather than competing with it.)
  rail: { hollow: 0x7a3418, crest: 0xe0a95c },
};

// Captured at load, before any palette can overwrite them: the overrides need a
// fallback, and reading it off TERRAIN_STYLE stops that becoming a second copy.
const DEFAULT_FLOOR = TERRAIN_STYLE.brightnessFloor;
const DEFAULT_CONTRAST = TERRAIN_STYLE.heightContrast;
const DEFAULT_KNEE = TERRAIN_STYLE.knee;
const DEFAULT_CEILING = TERRAIN_STYLE.ceiling;
const DEFAULT_SUN_DIRECTION = TERRAIN_STYLE.sunDirection;

export function applyPalette(p: Palette): void {
  TERRAIN_STYLE.baseColor = p.terrainBase;
  TERRAIN_STYLE.sunColor = p.terrainSun;
  TERRAIN_STYLE.brightnessFloor = p.terrain?.brightnessFloor ?? DEFAULT_FLOOR;
  TERRAIN_STYLE.heightContrast = p.terrain?.heightContrast ?? DEFAULT_CONTRAST;
  TERRAIN_STYLE.knee = p.terrain?.knee ?? DEFAULT_KNEE;
  TERRAIN_STYLE.ceiling = p.terrain?.ceiling ?? DEFAULT_CEILING;
  TERRAIN_STYLE.sunDirection = p.terrain?.sunDirection ?? DEFAULT_SUN_DIRECTION;
  TERRAIN_STYLE.ridged = p.ridged;
  if (p.terrain?.maxHeight !== undefined) TERRAIN_STYLE.maxHeight = p.terrain.maxHeight;
  if (p.terrain?.octaves !== undefined) TERRAIN_STYLE.octaves = p.terrain.octaves;
  if (p.terrain?.baseScale !== undefined) TERRAIN_STYLE.baseScale = p.terrain.baseScale;
  if (p.terrain?.seed !== undefined) TERRAIN_STYLE.seed = p.terrain.seed;
  TERRAIN_STYLE.drop = p.terrain?.drop ?? 0;
}
