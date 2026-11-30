// Headless checks for the parts of the game that are silently wrong when broken.
//
// There is no test framework and this deliberately does not add one. Vite is
// already a dependency, and its ssrLoadModule resolves TypeScript, extensionless
// imports and import.meta.env exactly the way the app does - so these run the
// real modules, not a copy of them.
//
// WHAT BELONGS HERE: anything whose failure is invisible. A lap that stops
// counting, a trainer eased to the wrong pace, a medal that no longer matches
// the trainer time, a ghost that decodes to the wrong length. All of it type
// checks, all of it renders, and all of it quietly corrupts the leaderboard.
//
// WHAT DOES NOT: anything you can see. Layout, colour, camera feel, whether the
// joystick is in the right corner. Those need eyes, and a green run here must
// never be mistaken for having looked at the game.
//
// MEASURED COVERAGE. These were checked by deliberately breaking lap.ts and
// confirming the suite noticed, because a suite that cannot fail is worse than
// none - it reads as evidence:
//
//   removing the `armed` gate .................... 10 failures
//   accepting a backwards gate crossing ............ 6 failures
//   halving LAP_SECTORS ............................ 4 failures
//   advancing the sector chain out of order ........ 4 failures
//   shrinking GATE_REACH_MARGIN to 0.01 ....... NOT CAUGHT
//
// And the survival half, checked the same way:
//
//   placing flakes across the road's `right` ....... 3 failures (a real bug)
//   dropping the flake wall margin ................. 4 failures
//   shrinking the flake reach to 1m ................ 1 failure
//
// That last one is a known blind spot: every trainer crossing lands near the
// centre of the line, so the margin that decides how far off-centre still counts
// is never exercised. It matters where a circuit folds back over the gate plane
// far from the line. If you touch that constant, test it in the game.
//
//   npm test
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';

const ROOT = new URL('..', import.meta.url).pathname;
const pub = (p) => JSON.parse(readFileSync(`${ROOT}public/${p}`, 'utf8'));

let passed = 0;
const failures = [];

// Async checks are collected and awaited before the server closes: counting them
// as passed on the spot let their loads race server.close() (a flaky crash) and
// turned a real failure into an unnamed unhandled rejection.
const pending = [];
function check(name, fn) {
  const fail = (err) => failures.push(`${name}\n    ${err.message}`);
  try {
    const r = fn();
    if (r && typeof r.then === 'function') pending.push(r.then(() => passed++, fail));
    else passed++;
  } catch (err) {
    fail(err);
  }
}

function eq(actual, expected, what) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${what}\n    expected ${e}\n    actual   ${a}`);
}

function near(actual, expected, tol, what) {
  if (Math.abs(actual - expected) > tol) {
    throw new Error(`${what}: expected ${expected} +/- ${tol}, got ${actual}`);
  }
}

const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
const load = (p) => server.ssrLoadModule(p);

const { createMapSystem } = await load('/src/sim/map.ts');
const { mandatoryNodes } = await load('/src/sim/lap.ts');
const { findContainingSampleIndex } = await load('/src/sim/trackquery.ts');
const { mapPaths } = await load('/src/sim/map.ts');
const { decodeGhost, encodeGhost } = await load('/src/net/ghostcodec.ts');
const { TRACKS } = await load('/src/data/tracks.ts');
const { buildTracks } = await load('/src/sim/track.ts');
const { createSurvival, buildLapDistance, maxGapS, meltBudgetS, rampCapRung, flakeFrames, flakesPerLapFor } =
  await load('/src/sim/survival.ts');
// MELT_FULL_S is private to the module; the budget arithmetic below only needs
// its value, and a mismatch would surface as this test's own claim failing.
const MELT_FULL_S_FOR_TEST = 20;
const { survivalMedalFor, nextSurvivalTarget } = await load('/src/data/survivalmedals.ts');
const { unlockGate, isUnlocked, unlockedCount, medalsAway, nextToMedal } = await load('/src/data/unlocks.ts');
const { meltScale, meltScaleNow, isDrifting, DRIFT_MELT_MULT, createProgress, raceResult, DEFAULT_RULE } = await load('/src/sim/meltrace.ts');
const { ruleForRank, FIRST_RACES } = await load('/src/sim/meltrank.ts');
const { createPlayerState, stepPlayer } = await load('/src/sim/player.ts');
const { flyingLap, buildRaceRecording, gridStart, roadFollower } = await load('/src/sim/racelap.ts');
const { followTrackIndex, sampleGroundHeight } = await load('/src/sim/trackquery.ts');
const { standingLap, isRolling, openingSpeed } = await load('/src/sim/racelaunch.ts');
const ladderMod = await load('/src/sim/raceladder.ts');
const { packRate, marginBonus, seededLadder, MARGIN_CAPS, EASE_MAX, topTaper } = await load('/src/sim/racepace.ts');
const { LEGACY_TRACK_RACES, mapOpen, legacyOpened, finishedOf } = await load('/src/sim/racetracks.ts');
const gpcheck = await load('/supabase/functions/_shared/gpcheck.ts');
const { createRaceBot } = await load('/src/sim/racebot.ts');
const { stepPackMelt, freshRacer, doomOrder, DOOM_AT } = await load('/src/sim/packmelt.ts');
const { layoutRows, rowFractions, racePaceMs, flakeReach, RACE_REACH_M, createRespawner } = await load('/src/sim/raceflakes.ts');
const { createWrongWay, WRONG_WAY_AFTER_S, WRONG_WAY_CLEAR_S } = await load('/src/sim/wrongway.ts');

// Every shipped map paired with the trainer recorded on it.
const MAPS = [
  ['maps/track2.json', 'tutors/track2_lap1.json'],
  ['maps/forkspike.json', 'tutors/forkspike_lap1.json'],
  ['maps/bumpyride.json', 'tutors/bumpyride_lap1.json'],
  ['maps/firstreal.json', 'tutors/firstreal_lap1.json'],
  ['maps/track3.json', 'tutors/track3_lap1.json'],
  ['maps/track6.json', 'tutors/track6_lap1.json'],
];

// --- Lap detection ---------------------------------------------------------
// Replays each trainer lap frame by frame through query + lapFinish, exactly as
// the physics loop does. The two forked maps are the ones whose recordings run
// past the line, so they are the ones that pin the crossing fraction; the rest
// pin "no spurious finish", which is the failure that would silently multiply
// everyone's lap count.
//
// GOLDEN VALUES. If one of these moves, lap timing changed - do not update the
// number until you know why.
const LAP_GOLDEN = {
  'maps/track2.json': [],
  'maps/forkspike.json': [{ frame: 1896, t: 0.157365 }],
  'maps/bumpyride.json': [],
  'maps/firstreal.json': [],
  'maps/track3.json': [],
  'maps/track6.json': [{ frame: 4044, t: 0.085261 }],
};

for (const [mapFile, tutFile] of MAPS) {
  check(`lap detection: ${mapFile}`, () => {
    const map = pub(mapFile);
    const frames = decodeGhost(String(pub(tutFile).blob)).frames;
    const sys = createMapSystem(map);
    const finishes = [];
    let p = frames[0];
    for (let i = 1; i < frames.length; i++) {
      const f = frames[i];
      const t = sys.lapFinish(sys.query(f.x, f.z), p.x, p.y, p.z, f.x, f.y, f.z);
      if (t !== null) finishes.push({ frame: i, t: Number(t.toFixed(6)) });
      p = f;
    }
    eq(finishes, LAP_GOLDEN[mapFile], 'crossing frames/fractions');
  });
}

// A lap driven BACKWARDS must never count. Feeding the recording in reverse is
// the cheapest way to assert the sector and node ordering still bites.
for (const [mapFile, tutFile] of MAPS) {
  check(`reverse lap rejected: ${mapFile}`, () => {
    const frames = decodeGhost(String(pub(tutFile).blob)).frames.slice().reverse();
    const sys = createMapSystem(pub(mapFile));
    let crossings = 0;
    let p = frames[0];
    for (let i = 1; i < frames.length; i++) {
      const f = frames[i];
      if (sys.lapFinish(sys.query(f.x, f.z), p.x, p.y, p.z, f.x, f.y, f.z) !== null) crossings++;
      p = f;
    }
    eq(crossings, 0, 'a reverse lap completed');
  });
}

// A SHORTCUT lap must not count either: drive part of the way round, then jump
// to the line and cross it forwards. This is what the ordered sectors and the
// junction chain exist to refuse, and it is the case neither of the tests above
// reaches - both of those feed a complete lap, forwards or backwards, so the
// checkpoint machine is satisfied either way. Without this, halving LAP_SECTORS
// passes everything.
for (const [mapFile, tutFile] of MAPS) {
  // Single-spline maps only. The forked maps validate by junction chain, and a
  // teleport of half a lap happens to look like a legitimate head-to-tail node
  // crossing to it - but the cube moves ~0.67 units per physics step, so no
  // real run can produce that input. Asserting against it would be asserting
  // more than the code promises. Forked maps are covered by the reverse-lap and
  // two-lap checks, which use inputs a player can actually generate.
  if (mapPaths(pub(mapFile)).length > 1) continue;
  check(`shortcut lap rejected: ${mapFile}`, () => {
    const all = decodeGhost(String(pub(tutFile).blob)).frames;
    // Drive the first 40%, teleport to the last stretch, cross the seam and
    // carry on into the next lap. The seam crossing is essential: most of these
    // recordings stop AT the line rather than through it, so without the second
    // lap's opening frames the gate is never tested and the shortcut is
    // "rejected" for the wrong reason.
    const frames = [
      ...all.slice(0, Math.floor(all.length * 0.4)),
      ...all.slice(Math.floor(all.length * 0.95)),
      ...all.slice(0, Math.floor(all.length * 0.1)),
    ];
    const sys = createMapSystem(pub(mapFile));
    let crossings = 0;
    let p = frames[0];
    for (let i = 1; i < frames.length; i++) {
      const f = frames[i];
      if (sys.lapFinish(sys.query(f.x, f.z), p.x, p.y, p.z, f.x, f.y, f.z) !== null) crossings++;
      p = f;
    }
    eq(crossings, 0, 'a lap that skipped most of the track completed');
  });
}

// Two laps back to back. The recordings above mostly END at the line without
// crossing it, which means the single-spline maps - the only ones that use
// LAP_SECTORS at all - never actually arm the gate in any test above. Replaying
// the lap twice makes the second pass cross the seam, so the sector chain has to
// be walked in order for the crossing to count. This is the test that fails if
// the sector count is weakened.
const TWO_LAP_GOLDEN = {
  'maps/track2.json': 1,
  'maps/forkspike.json': 2,
  'maps/bumpyride.json': 1,
  'maps/firstreal.json': 1,
  'maps/track3.json': 1,
  'maps/track6.json': 2,
};

for (const [mapFile, tutFile] of MAPS) {
  check(`two laps count exactly once each: ${mapFile}`, () => {
    const one = decodeGhost(String(pub(tutFile).blob)).frames;
    const frames = [...one, ...one];
    const sys = createMapSystem(pub(mapFile));
    let crossings = 0;
    let p = frames[0];
    for (let i = 1; i < frames.length; i++) {
      const f = frames[i];
      if (sys.lapFinish(sys.query(f.x, f.z), p.x, p.y, p.z, f.x, f.y, f.z) !== null) crossings++;
      p = f;
    }
    eq(crossings, TWO_LAP_GOLDEN[mapFile], 'crossings over two consecutive laps');
  });
}

// --- Fork geometry ---------------------------------------------------------
// The two traps that anything measuring distance around a lap has to know about.
check('mandatoryNodes closes the circuit on both forked maps', () => {
  for (const f of ['maps/forkspike.json', 'maps/track6.json']) {
    const paths = mapPaths(pub(f));
    const chain = mandatoryNodes(paths, paths[0].from);
    if (chain.length < 3) throw new Error(`${f}: chain too short (${chain.join(' -> ')})`);
    eq(chain[0], chain[chain.length - 1], `${f}: chain must start and end at the start node`);
  }
});

check('builtTrack.totalLength is the FIRST PATH, not the lap', () => {
  // Documented as a test because it is the single easiest way to be 5x wrong:
  // anything using totalLength as "lap length" breaks on the forked maps.
  const built = buildTracks(mapPaths(pub('maps/track6.json')));
  const summed = built.paths.reduce((n, p) => n + p.length, 0);
  if (!(built.totalLength < summed / 2)) {
    throw new Error(`totalLength ${built.totalLength} is no longer much smaller than the summed ${summed} - re-read the comment in track.ts before trusting either`);
  }
});

// --- Trainer easing --------------------------------------------------------
// Migration 0039 existed because track_targets held the trainer's RAW time while
// the client eased it by 2s, so beat_trainer was scored against a bar nobody was
// shown. These assert the client half of that agreement.
for (const t of TRACKS) {
  const slug = t.url.replace(/^maps\//, '').replace(/\.json$/, '');
  check(`trainer easing: ${t.name}`, () => {
    let asset;
    try {
      asset = pub(`tutors/${slug}_lap1.json`);
    } catch {
      return; // no trainer authored yet - tracks.ts allows it
    }
    const raw = Math.round(Number(asset.timeMs));
    const ease = t.trainerEaseMs ?? 0;
    const eased = raw + ease;
    const rate = raw / eased;
    if (!(rate > 0 && rate <= 1)) throw new Error(`rate ${rate} out of range`);
    // BRONZE IS THE TRAINER TIME, and it must be the EASED one - the time the
    // player is actually asked for and the ghost actually drives.
    if (t.medals) {
      eq(t.medals.bronze, eased, `${t.name}: bronze must equal the eased trainer time`);
    }
    // frameCount is physics steps at 120Hz of the RAW lap.
    near(asset.frameCount, (raw / 1000) * 120, 2, `${t.name}: frameCount vs timeMs`);
  });
}

check('medal ladders descend', () => {
  for (const t of TRACKS) {
    if (!t.medals) continue;
    const { bronze, silver, gold, ice } = t.medals;
    const ladder = [bronze, silver, gold, ...(ice === undefined ? [] : [ice])];
    for (let i = 1; i < ladder.length; i++) {
      if (!(ladder[i] < ladder[i - 1])) {
        throw new Error(`${t.name}: ${ladder.join(' > ')} is not strictly descending`);
      }
    }
  }
});

// The survival ladder is laps, ascending, and its two ends are both invariants
// rather than taste - see tracks.ts. A number wrong here is silent: the medal
// simply never pays out, or pays out on the second run.
check('survival ladders ascend', () => {
  for (const t of TRACKS) {
    if (!t.survivalMedals) continue;
    const { bronze, silver, gold, ice } = t.survivalMedals;
    const ladder = [bronze, silver, gold, ...(ice === undefined ? [] : [ice])];
    for (let i = 1; i < ladder.length; i++) {
      if (!(ladder[i] > ladder[i - 1])) {
        throw new Error(`${t.name}: ${ladder.join(' < ')} is not strictly ascending`);
      }
    }
  }
});

// Each rung must gate on a NEW, harder lap. Equalization (flakeFrames) makes a
// re-dealt lap softer than the jittered spike before it, so a medal placed past
// the spike shares the spike as its gate with every medal above it - measured
// (under the old splitter), gold and ice paid out on the same breakthrough run
// on three tracks, and the ladder emptied in a sitting. The wall for a medal is the worst refill gap (in
// trainer seconds, against that lap's real melt budget) across every lap the
// medal requires; walls must strictly rise up the ladder. Layout arithmetic
// mirrors createSurvival: layouts clamp at the ice rung, budgets do not.
check('survival medal walls rise with the ladder', () => {
  for (const t of TRACKS) {
    if (!t.survivalMedals) continue;
    const slug = t.url.replace(/^maps\//, '').replace(/\.json$/, '');
    const frames = pub(`tutors/${slug}_lap1.json`).frameCount;
    const n = flakesPerLapFor(frames / 120);
    const capRung = rampCapRung(t.survivalMedals.ice ?? null);
    // Worst gap on 0-based lap `lap`, as a fraction of the melt budget the
    // player actually has there (uncapped rung, matching step()).
    const worstAt = (lap) => {
      const idx = flakeFrames(Math.min(lap, capRung), n, frames, capRung);
      const ends = [...idx, frames];
      let worst = ends[0];
      for (let i = 1; i < ends.length; i++) worst = Math.max(worst, ends[i] - ends[i - 1]);
      return worst / 120 / maxGapS(lap, Infinity);
    };
    let prev = { tier: 'start', wall: 0 };
    for (const [tier, disp] of Object.entries(t.survivalMedals).sort((a, b) => a[1] - b[1])) {
      // Displayed medal M is awarded on crossing into displayed lap M, i.e.
      // after surviving 0-based laps 0 .. M-2.
      let wall = 0;
      for (let lap = 0; lap <= disp - 2; lap++) wall = Math.max(wall, worstAt(lap));
      if (wall <= prev.wall) {
        throw new Error(
          `${t.name}: ${tier}@${disp} binds ${(wall * 100).toFixed(0)}%, ` +
            `no harder than ${prev.tier}'s ${(prev.wall * 100).toFixed(0)}% - the rung is free`
        );
      }
      prev = { tier, wall };
    }
  }
});

check('survival ice runs stay drivable at human pace', () => {
  // The regression behind "the last lap before ice is basically impossible"
  // (2026-08-31, Bumpy Slide first): with FLAKE_GAP_SAFETY at 1, three maps'
  // ice runs needed pace FASTER than the trainer's. Model: a player at PACE x
  // his time over each gap, plus a second of detour to the off-line flake, must
  // clear every lap the ice medal requires. The shipped balance achieves
  // 1.12-1.34x on all six maps (Short Circuit's rung five binds tightest);
  // 1.10 is the floor, under it a rung is closing.
  const PACE = 1.1;
  const DETOUR_S = 1.0;
  for (const t of TRACKS) {
    if (!t.survivalMedals?.ice) continue;
    const slug = t.url.replace(/^maps\//, '').replace(/\.json$/, '');
    const frames = pub(`tutors/${slug}_lap1.json`).frameCount;
    const n = flakesPerLapFor(frames / 120);
    const capRung = rampCapRung(t.survivalMedals.ice);
    for (let lap = 0; lap <= t.survivalMedals.ice - 2; lap++) {
      const idx = flakeFrames(Math.min(lap, capRung), n, frames, capRung);
      const ends = [...idx, frames];
      let worst = ends[0];
      for (let i = 1; i < ends.length; i++) worst = Math.max(worst, ends[i] - ends[i - 1]);
      const needS = (worst / 120) * PACE + DETOUR_S;
      if (needS > meltBudgetS(lap)) {
        throw new Error(
          `${t.name}: lap ${lap + 1} worst gap ${(worst / 120).toFixed(1)}s needs ` +
            `${needS.toFixed(1)}s at human pace against a ${meltBudgetS(lap).toFixed(1)}s budget`
        );
      }
    }
  }
});

check('survival never gets easier past ice', () => {
  // Paul's rule (2026-08-31, from playing Bumpy Slide): a run must never get
  // easier, on any map, at any point. The layout freezes at the ice rung while
  // the melt keeps climbing, so past the freeze every lap is strictly harder by
  // construction - the one place a dip can appear is the frozen layout's first
  // drive. Budgeted too softly (it once got the split safety plus a rung-ahead
  // cushion) it handed out MORE flakes than the climb and the laps just past
  // ice were measurably softer than the lap that earned it. The frozen lap must
  // bind at least as hard as every required lap, with no more flakes than the
  // last of them.
  for (const t of TRACKS) {
    if (!t.survivalMedals?.ice) continue;
    const slug = t.url.replace(/^maps\//, '').replace(/\.json$/, '');
    const frames = pub(`tutors/${slug}_lap1.json`).frameCount;
    const n = flakesPerLapFor(frames / 120);
    const capRung = rampCapRung(t.survivalMedals.ice);
    const layoutAt = (lap) => flakeFrames(Math.min(lap, capRung), n, frames, capRung);
    const worstS = (idx) => {
      const ends = [...idx, frames];
      let worst = ends[0];
      for (let i = 1; i < ends.length; i++) worst = Math.max(worst, ends[i] - ends[i - 1]);
      return worst / 120;
    };
    let reqFrac = 0;
    for (let lap = 0; lap < capRung; lap++) {
      reqFrac = Math.max(reqFrac, worstS(layoutAt(lap)) / meltBudgetS(lap));
    }
    const frozen = layoutAt(capRung);
    const frozenFrac = worstS(frozen) / meltBudgetS(capRung);
    if (frozenFrac + 1e-9 < reqFrac) {
      throw new Error(
        `${t.name}: frozen layout binds ${(frozenFrac * 100).toFixed(0)}%, softer than ` +
          `the climb's ${(reqFrac * 100).toFixed(0)}% - the laps past ice got easier`
      );
    }
    if (frozen.length > layoutAt(capRung - 1).length) {
      throw new Error(
        `${t.name}: frozen layout has ${frozen.length} flakes against the last climb ` +
          `lap's ${layoutAt(capRung - 1).length} - past ice reads as a reward`
      );
    }
  }
});

check('survival bronze asks for a lap that was actually driven', () => {
  for (const t of TRACKS) {
    if (!t.survivalMedals) continue;
    // No longer 2 everywhere - see tracks.ts. What has to hold is that the first
    // medal is not free: lap one is flat (MELT_FLAT_LAPS) and MELT_FULL_S carries
    // a player who only follows the road through it, so a bronze at 1 would pay
    // out to everyone who pressed a key.
    if (t.survivalMedals.bronze < 2) {
      throw new Error(`${t.name}: bronze at lap ${t.survivalMedals.bronze} is the lap everyone finishes`);
    }
  }
});

check('survival ladders stop at the melt cap', () => {
  // The rate no longer caps at 4.5 (survival.ts keeps only the 10x sanity
  // bound); what stops at ice is the flake LAYOUT. Past lap 8 the frozen layout
  // is up against a melt that has more than doubled since it was laid, so a
  // target out there sits on ground that gets strictly worse every lap.
  const CAP_LAP = 8;
  for (const t of TRACKS) {
    if (!t.survivalMedals) continue;
    for (const [tier, lap] of Object.entries(t.survivalMedals)) {
      if (lap > CAP_LAP) throw new Error(`${t.name}: ${tier} at lap ${lap} is past the ramp cap (${CAP_LAP})`);
    }
  }
});

check('every ladder has a survival twin', () => {
  // A new map shipping with one mode's ladder and not the other's shows medals in
  // one mode and a blank strip in the other, which reads as a bug in the mode.
  for (const t of TRACKS) {
    if (!!t.medals !== !!t.survivalMedals) {
      throw new Error(`${t.name}: has ${t.medals ? 'medals' : 'survivalMedals'} but not the other`);
    }
  }
});

check('survivalMedalFor boundaries', () => {
  const targets = { bronze: 2, silver: 4, gold: 6, ice: 7 };
  eq(survivalMedalFor(1, targets), null, 'below bronze');
  eq(survivalMedalFor(2, targets), 'bronze', 'exactly bronze');
  eq(survivalMedalFor(3, targets), 'bronze', 'above bronze, below silver');
  eq(survivalMedalFor(6, targets), 'gold', 'exactly gold');
  eq(survivalMedalFor(9, targets), 'ice', 'past the top rung still holds it');
  // A ladder with no author lap simply tops out at gold.
  eq(survivalMedalFor(9, { bronze: 2, silver: 4, gold: 6 }), 'gold', 'no ice tier');
  eq(nextSurvivalTarget(null, targets).tier, 'bronze', 'nothing run yet');
  eq(nextSurvivalTarget(2, targets).tier, 'silver', 'holding bronze');
  eq(nextSurvivalTarget(7, targets), null, 'nothing left to chase');
});

// --- Survival --------------------------------------------------------------
// The mode is a countdown plus three pickups, and every one of its failures is
// silent: a flake placed off the road is simply never collected, a melt rate
// that stops ramping just makes lap nine feel like lap one, and a lap that stops
// being noticed freezes the ladder AND the refill. None of that throws.
const SURVIVAL_MAPS = MAPS.map(([mapFile, tutFile]) => [mapFile, tutFile, trainerOf(mapFile)]);

function trainerOf(mapFile) {
  const slug = mapFile.replace(/^maps\//, '').replace(/\.json$/, '');
  const asset = pub(`tutors/${slug}_lap1.json`);
  const track = TRACKS.find((t) => t.url === mapFile);
  const raw = Math.round(Number(asset.timeMs));
  const eased = raw + (track?.trainerEaseMs ?? 0);
  return {
    name: 'Professor Ice',
    recording: decodeGhost(String(asset.blob)),
    rate: raw / eased,
  };
}

// A PlayerState is plain numbers by contract (sim/ imports no three), which is
// exactly what makes stepping the mode without a game possible.
function fakePlayer(x, z, index) {
  return { x, y: 0, z, prevX: x, prevZ: z, lastTrackQuery: { index } };
}

// Every flake must be somewhere a car can actually be. This is the one that
// catches a placement bug on the forked maps, where the obvious ways to pick a
// spot round a lap (arcLength, sample index) both quietly land off-route.
// Measured through the map system's own query, NOT followTrackIndex from a cold
// hint: that window search only walks the path its hint is already on, so on the
// forked maps it answers with a sample 100m away and reports a flake sitting
// dead centre as being off-road. (It cost an hour to notice the test was the
// thing that was wrong. The mutable-hint warning in map.ts is about this.)
function assertFlakesOnRoad(sys, flakes, where) {
  if (flakes.length < 2) throw new Error(`${where}: a lap with fewer than two flakes is not the mode`);
  for (const f of flakes) {
    const s = sys.builtTrack.samples[sys.query(f.x, f.z).index];
    const lateral = Math.abs((f.x - s.x) * s.right.x + (f.z - s.z) * s.right.z);
    // Not merely ON the road: far enough from the wall to be taken without
    // putting the cube into it. A flake you can only reach by crashing is worse
    // than no flake, because you try. The margin is 3.5m at placement; the
    // sample the query lands on here can be a neighbour of the one used there,
    // so this asserts the intent with a metre of slack.
    if (lateral > s.width / 2 - 2.5) {
      throw new Error(`${where}: flake ${lateral.toFixed(2)}m off centre on a ${s.width.toFixed(1)}m road - too close to the wall`);
    }
  }
}

// A REFILL OUT OF REACH IS NOT DIFFICULTY. Flakes are spaced by time along his
// lap, but the melt budget is MELT_FULL_S / rate - 20s on lap one and 7.45s by
// lap five - so a gap authored at 8 of his seconds stops being drivable partway
// up the ramp and stays that way. Measured on track6, where a ~500m gap on BOTH
// branches is ~10 of his seconds: lap four clears it, lap five cannot be driven
// at all. Silent when it regresses - the route is still there, it just cannot be
// completed.
check('the flake gap shrinks as the melt speeds up', () => {
  const cap = rampCapRung(7);
  const lap1 = maxGapS(0, cap);
  const lap5 = maxGapS(4, cap);
  if (!(lap1 > lap5)) throw new Error(`gap budget did not tighten: ${lap1} -> ${lap5}`);
  // ...and stops tightening where the ramp does, or the cap would be undone here.
  const atIce = maxGapS(6, cap);
  const past = maxGapS(12, cap);
  if (Math.abs(atIce - past) > 1e-9) throw new Error(`gap kept shrinking past ice: ${atIce} -> ${past}`);
});

check('an undrivable draw is equalized, never enlarged', () => {
  // Paul's rule: a lap must NEVER gain a flake - extra refills read as the game
  // getting generous exactly where it claims to get harder. When the jittered
  // draw busts the gap budget, flakeFrames re-deals the SAME count at even
  // spacing instead; the count is invariant across every lap of a run.
  for (const t of TRACKS) {
    if (!t.survivalMedals?.ice) continue;
    const slug = t.url.replace(/^maps\//, '').replace(/\.json$/, '');
    const frames = pub(`tutors/${slug}_lap1.json`).frameCount;
    const n = flakesPerLapFor(frames / 120);
    const capRung = rampCapRung(t.survivalMedals.ice);
    for (let lap = 0; lap <= capRung; lap++) {
      const idx = flakeFrames(Math.min(lap, capRung), n, frames, capRung);
      if (idx.length !== n) {
        throw new Error(`${t.name}: lap ${lap + 1} deals ${idx.length} flakes, base count is ${n}`);
      }
      for (let i = 1; i < idx.length; i++) {
        if (idx[i] <= idx[i - 1]) throw new Error(`${t.name}: lap ${lap + 1} flakes not ascending`);
      }
    }
  }
  // The equalized shape itself: a lap whose every jittered gap is over budget
  // comes back as n+1 equal stretches, not more flakes.
  const eqIdx = flakeFrames(6, 2, 3000, 6); // rung 6: 5.8s budget vs 25s lap
  eq(eqIdx, [1000, 2000], 'two flakes split a busted lap into equal thirds');
});

// PAST ICE, EVERY LAP IS THE ICE LAP. The rate was capped, but the flake layout,
// the offsets off his line and the wall margin all still climbed with the lap
// number, so laps past the top rung kept varying - Try Not To Drift measured 3
// flakes at lap seven and 4 at eight. Endurance means unchanging, not merely
// not-harder.
//
// Driven, not computed: the clamp lives inside placeFlakes, which only runs when
// a lap is actually completed, so the only honest way to see it is to cross the
// line repeatedly and look at what gets laid out.
for (const [mapFile, tutFile, trainer] of SURVIVAL_MAPS) {
  const track = TRACKS.find((t) => t.url === mapFile);
  const ice = track?.survivalMedals?.ice;
  if (!ice) continue;
  check(`${mapFile}: laps past ice are identical`, () => {
    const sys = createMapSystem(pub(mapFile));
    const built = buildTracks(mapPaths(pub(mapFile)));
    const one = decodeGhost(String(pub(tutFile).blob)).frames;
    const sv = createSurvival(built, trainer, ice);
    // The ice lap plus three past it, so the comparison has something to say.
    const laps = ice + 3;
    const seen = new Map();
    let prev = one[0];
    for (let round = 0; round < laps; round++) {
      for (const f of one) {
        const p = { x: f.x, z: f.z, prevX: prev.x, prevZ: prev.z, lastTrackQuery: sys.query(f.x, f.z) };
        sv.state.melt = 0;
        sv.state.over = false;
        sv.step(p, 1 / 120);
        prev = f;
      }
      // Rounded, because a flake is a position and this is about the LAYOUT.
      if (!seen.has(sv.state.lap)) {
        seen.set(sv.state.lap, sv.state.flakes.map((f) => `${f.x.toFixed(1)},${f.z.toFixed(1)}`).join(' '));
      }
    }
    const atIce = seen.get(ice - 1);
    if (!atIce) throw new Error(`never reached the ice lap (got to ${sv.state.lap + 1})`);
    for (const [lap, layout] of seen) {
      if (lap < ice - 1) continue;
      eq(layout, atIce, `lap ${lap + 1} differs from the ice lap`);
    }
  });
}

// THE FROZEN LAYOUT IS THE RUN'S ENDING, AND IT HAS TO WORK AS ONE. Past the
// ice rung the melt keeps ramping while the flake layout is frozen (see
// placeFlakes), so two things must both hold. It must be drivable ONCE - at
// the trainer's pace on its first lap - or the medal's victory lap is dead on
// arrival; the full-budget split in flakeFrames guarantees that, and this
// notices if the guarantee slips. And it must CLOSE within a few laps - the
// melt has to overtake it - or a clean driver rides the hold forever. (This
// test once asserted the opposite: a rung-ahead margin, so the tail stayed
// comfortable. Paul's rule from playing Bumpy Slide reversed it: past ice the
// run must only ever get harder, and the never-gets-easier check above owns
// the transition.)
for (const [mapFile, tutFile] of MAPS) {
  const track = TRACKS.find((t) => t.url === mapFile);
  const ice = track?.survivalMedals?.ice;
  if (!ice) continue;
  check(`${mapFile}: the frozen tail is drivable once, then closes`, () => {
    const asset = pub(tutFile);
    const frameCount = decodeGhost(String(asset.blob)).frames.length;
    const cap = rampCapRung(ice);
    // The base count, as createSurvival computes it - 8 seconds of his pace per
    // gap, clamped to 2..6.
    const n = Math.min(6, Math.max(2, Math.round(frameCount / 120 / 8)));
    const idx = flakeFrames(cap, n, frameCount, cap);
    let from = 0;
    let longest = 0;
    for (const end of [...idx, frameCount]) {
      longest = Math.max(longest, end - from);
      from = end;
    }
    const longestS = longest / 120;
    if (longestS > meltBudgetS(cap)) {
      throw new Error(
        `frozen lap's longest gap is ${longestS.toFixed(2)}s against its own ` +
          `${meltBudgetS(cap).toFixed(2)}s budget - the lap that pays out ice cannot be driven at all`
      );
    }
    if (longestS <= meltBudgetS(cap + 3)) {
      throw new Error(
        `frozen lap's longest gap ${longestS.toFixed(2)}s still fits the budget three laps past ` +
          `ice (${meltBudgetS(cap + 3).toFixed(2)}s) - the endgame does not close`
      );
    }
  });
}

// The ramp is capped at each track's own ice rung (createSurvival), so a run past
// the top medal holds its difficulty instead of climbing forever. Silent if it
// regresses: the mode still plays, it just grinds people down past the point the
// ladder had anything left to ask for.
// PAST ICE THE MELT KEEPS CLIMBING, and it has to. Capping it there was tried and
// reverted: the flake gaps are budgeted against the rate, so a capped rate meant
// refills that kept pace forever and a clean driver never died - every lap past
// the top rung was identical and the run had no ending. What ice caps now is the
// LAYOUT; the rate runs on, so the frozen refills fall behind it within a lap or
// two and the run terminates on its own.
check('melt keeps ramping past the ice rung', () => {
  for (const [mapFile, , trainer] of SURVIVAL_MAPS) {
    const track = TRACKS.find((t) => t.url === mapFile);
    const ice = track?.survivalMedals?.ice;
    if (!ice) continue;
    const built = buildTracks(mapPaths(pub(mapFile)));
    const sv = createSurvival(built, trainer, ice);
    const rateAt = (lap) => {
      sv.state.lap = lap;
      sv.state.melt = 0;
      sv.state.over = false;
      sv.step({ x: 0, z: 0, prevX: 0, prevZ: 0, lastTrackQuery: null }, 1 / 120);
      return sv.state.meltRate;
    };
    // Climbing at EVERY step past ice, not merely higher than ice once. A ceiling
    // satisfies "faster than the ice rung" with a single 4.40 -> 4.50 nudge and
    // then flattens forever, which is the infinite run this exists to rule out.
    // Up to ice + 4 only: the rate has a sanity ceiling far above the ladder
    // (MELT_RATE_HARD_MAX), and a run is long dead before it reaches it - so
    // asserting growth out at ice + 8 would be asserting against the bound rather
    // than against the ramp.
    let prev = rateAt(ice - 1);
    for (const lap of [ice, ice + 1, ice + 2, ice + 4]) {
      const r = rateAt(lap);
      if (!(r > prev)) {
        throw new Error(`${mapFile}: lap ${lap + 1} melts at ${r}, no faster than the lap before it (${prev})`);
      }
      prev = r;
    }
    // ...and the run must actually become unsurvivable, not merely uncomfortable.
    // The layout is frozen at ice, so the gap it holds is fixed while the budget
    // keeps falling - somewhere past ice the budget has to drop under it.
    const gapAtIce = maxGapS(ice - 1, rampCapRung(ice));
    const budgetAt = (lap) => MELT_FULL_S_FOR_TEST / rateAt(lap);
    let dies = 0;
    for (let lap = ice; lap < ice + 12; lap++) if (budgetAt(lap) < gapAtIce) dies = lap + 1;
    if (!dies) throw new Error(`${mapFile}: still survivable twelve laps past ice`);
  }
});

// THE FAR SIDE OF A FORK IS A DRIVABLE, SCORED ROUTE. The trainer only ever
// drove one branch, so every sample on the other one used to answer with the
// value at the fork - which froze the distance while you were on it, jumped it
// when you rejoined, and (the real damage) stopped `reached` growing, so
// LAP_MIN_PROGRESS refused the lap and the refill it pays never arrived.
// Silent in every case: the branch stayed drivable and simply stopped counting.
for (const [mapFile, , trainer] of SURVIVAL_MAPS) {
  const map = pub(mapFile);
  if (!map.paths || map.paths.length < 2) continue;
  check(`${mapFile}: lap distance climbs down every branch`, () => {
    const built = buildTracks(mapPaths(map));
    const table = buildLapDistance(built, trainer);
    for (const path of built.paths) {
      const span = path.end - path.start;
      if (span < 4) continue;
      // Counted rather than compared end to end: the coordinate WRAPS on the path
      // carrying the start line, so first-vs-last is negative there by design.
      // A frozen branch is the opposite shape - every step flat - so the share of
      // steps that advance is what tells the two apart.
      let flat = 0;
      for (let i = path.start + 1; i <= path.end; i++) {
        if (table[i] <= table[i - 1]) flat++;
      }
      // Generous on purpose: the wrap contributes one backward step, and samples
      // are dense enough that a few may tie. A frozen branch scores ~100%.
      if (flat > span * 0.25) {
        throw new Error(`path ${path.start}..${path.end}: ${flat}/${span} samples do not advance`);
      }
    }
  });
}

for (const [mapFile, , trainer] of SURVIVAL_MAPS) {
  check(`survival flakes land on the road: ${mapFile}`, () => {
    const sys = createMapSystem(pub(mapFile));
    assertFlakesOnRoad(sys, createSurvival(sys.builtTrack, trainer).state.flakes, 'lap 1');
  });
}

// The one flake that has to be free. It is the only place the mode explains
// itself: a player who has not yet worked out what a flake is drives through
// this one, sees the bar refill, and NOW knows. If it drifts off his line or
// deeper into the lap, first runs go back to melting having been taught
// nothing - and nothing throws, the mode just quietly stops onboarding.
for (const [mapFile, tutFile, trainer] of SURVIVAL_MAPS) {
  check(`survival teaches the refill on lap one: ${mapFile}`, () => {
    const built = buildTracks(mapPaths(pub(mapFile)));
    const frames = decodeGhost(String(pub(tutFile).blob)).frames;
    const f = createSurvival(built, trainer).state.flakes[0];
    let off = Infinity;
    let at = -1;
    frames.forEach((fr, i) => {
      const d = Math.hypot(fr.x - f.x, fr.z - f.z);
      if (d < off) {
        off = d;
        at = i;
      }
    });
    // On his line, not merely near it - the whole point is that following the
    // road collects it. Measured at 0.01-0.38m across the six maps; the metre
    // here is the wall clamp's room to nudge it, not slack for a jitter.
    if (!(off <= 1)) throw new Error(`first flake is ${off.toFixed(2)}m off his racing line`);
    // And early, so it lands well inside the first melt rather than after it.
    const third = at / frames.length;
    if (!(third < 0.34)) throw new Error(`first flake sits ${(third * 100).toFixed(0)}% into the lap, too late to teach`);
  });
}

check('survival flakes are identical for every player', () => {
  const [mapFile, , trainer] = SURVIVAL_MAPS[0];
  const built = buildTracks(mapPaths(pub(mapFile)));
  const a = createSurvival(built, trainer).state.flakes.map((f) => [f.x, f.z]);
  const b = createSurvival(built, trainer).state.flakes.map((f) => [f.x, f.z]);
  eq(a, b, 'two runs of the same track placed different flakes');
});

check('survival melts, refills on a flake, and ramps per lap', () => {
  const [mapFile, , trainer] = SURVIVAL_MAPS[0];
  const built = buildTracks(mapPaths(pub(mapFile)));
  const sv = createSurvival(built, trainer);
  const dt = 1 / 120;

  // Melting is unconditional: standing still on the line still kills you.
  const parked = fakePlayer(built.samples[0].x, built.samples[0].z, 0);
  for (let i = 0; i < 120; i++) sv.step(parked, dt);
  if (!(sv.state.melt > 0)) throw new Error('a second of standing still did not melt anything');

  // Driving onto a flake refills the cube completely and takes it off the road.
  const f = sv.state.flakes[0];
  const before = sv.state.flakesLeft;
  sv.step(fakePlayer(f.x, f.z, 0), dt);
  eq(sv.state.flakesLeft, before - 1, 'flake was not consumed');
  if (!(sv.state.melt < 0.01)) throw new Error(`melt was ${sv.state.melt} after a pickup, not ~0`);
  if (!sv.takeCollected()) throw new Error('pickup did not report itself to the caller');
  // And it stays taken - one flake, one refill.
  sv.step(fakePlayer(f.x, f.z, 0), dt);
  eq(sv.state.flakesLeft, before - 1, 'the same flake was collected twice');

  // The grab radius, and both halves of it matter. Inside: taken on the frame
  // you get there, no chase and no conditions - a pickup that arrives later than
  // the moment you earned it is the bug this replaced. Outside: you missed it,
  // and missing has to be possible or there is no skill in the mode at all.
  const passAt = (metres) => {
    const s2 = createSurvival(built, trainer);
    const g = s2.state.flakes[1];
    const by = fakePlayer(g.x + metres, g.z, 0);
    by.y = g.y;
    s2.step(by, dt); // ONE step: immediately, or it is broken
    return s2.state.flakes[1].taken;
  };
  if (!passAt(2.5)) throw new Error('a flake passed at 2.5m was not taken on the spot');
  if (passAt(6)) throw new Error('a flake was collected from 6m away - the reach is a vacuum');

  // The ladder, and where it starts biting. Lap one is flat so the mode can
  // teach itself; lap two is already hotter. Asserted rather than left to feel,
  // because where the ramp begins is invisible in the code and decides whether
  // the run has any shape at all - it has been moved once already.
  const rateAt = (lap) => {
    const s = createSurvival(built, trainer);
    s.state.lap = lap;
    s.step(parked, dt);
    return s.state.meltRate;
  };
  const rates = [0, 1, 2, 3, 20].map(rateAt);
  eq(rates[0], 1, 'lap one does not melt at the base rate');
  if (!(rates[1] > rates[0])) {
    throw new Error(`lap two is not harder than lap one: ${rates.join(', ')}`);
  }
  if (!(rates[2] > rates[1] && rates[3] > rates[2])) {
    throw new Error(`melt rate stops ramping after lap two: ${rates.join(', ')}`);
  }
  // Bounded, but well ABOVE the ladder's top rung - the rate has to keep climbing
  // past ice or the run never ends (see the ramp test above), so this is only the
  // sanity ceiling that keeps the number a number.
  // Bounded, but well ABOVE the ladder's top rung: the rate has to keep climbing
  // past ice or the run never ends (see the ramp test above), so this is only the
  // sanity ceiling that keeps the number a number.
  if (!(rates[4] <= 10)) throw new Error(`melt rate is unbounded: lap 20 melts at ${rates[4]}`);
});

for (const [mapFile, tutFile, trainer] of SURVIVAL_MAPS) {
  check(`survival counts a lap: ${mapFile}`, () => {
    const sys = createMapSystem(pub(mapFile));
    const built = buildTracks(mapPaths(pub(mapFile)));
    const one = decodeGhost(String(pub(tutFile).blob)).frames;
    // Twice round, because most recordings stop AT the line rather than through
    // it - the same reason the two-lap check above exists.
    const frames = [...one, ...one];
    const sv = createSurvival(built, trainer);
    let prev = frames[0];
    for (const f of frames) {
      const p = { x: f.x, z: f.z, prevX: prev.x, prevZ: prev.z, lastTrackQuery: sys.query(f.x, f.z) };
      // A run this long melts out; the mode stops stepping then, and lap
      // counting with it. Distance and laps are what is being asserted here, so
      // keep it alive.
      sv.state.melt = 0;
      sv.state.over = false;
      sv.step(p, 1 / 120);
      prev = f;
    }
    if (sv.state.lap < 1) throw new Error('two laps of the recording counted no laps at all');
    if (!(sv.state.metres > 100)) throw new Error(`distance did not accumulate: ${sv.state.metres}`);
    // Placement is re-seeded on every crossing, so this is the check that a
    // lap-two flake is as reachable as a lap-one flake.
    assertFlakesOnRoad(sys, sv.state.flakes, `lap ${sv.state.lap + 1}`);
  });
}

// --- Track unlocks -----------------------------------------------------------
// The chain is TRACKS order and the rule is injectable, so this needs no DOM.
check('track unlocks follow the medal chain and honour held medals', () => {
  const none = () => false;
  eq(isUnlocked(TRACKS[0], none), true, 'the first track is always open');
  eq(unlockedCount(none), 1, 'a fresh player has one track');
  for (let i = 1; i < TRACKS.length; i++) {
    eq(unlockGate(TRACKS[i], none)?.url, TRACKS[i - 1].url, `${TRACKS[i].name}: gated by the track before it`);
  }
  const medalledFirst = (url) => url === TRACKS[0].url;
  eq(isUnlocked(TRACKS[1], medalledFirst), true, 'a medal on the first opens the second');
  eq(isUnlocked(TRACKS[2], medalledFirst), false, 'but not the third');
  eq(unlockedCount(medalledFirst), 2, 'two open after one clear');
  // A record on a later map (a pre-lock deep link) opens that map, and the one
  // after it, without touching the ones before.
  const medalledThird = (url) => url === TRACKS[2].url;
  eq(isUnlocked(TRACKS[2], medalledThird), true, 'a held medal opens its own map');
  eq(isUnlocked(TRACKS[3], medalledThird), true, 'and the one after it');
  eq(isUnlocked(TRACKS[1], medalledThird), false, 'not the one before');
  // The price printed on a locked tile: unmedalled tracks before it in the chain.
  eq(medalsAway(TRACKS[0], none), 0, 'an open map is 0 away');
  eq(medalsAway(TRACKS[1], none), 1, 'the second map is one medal away for a fresh player');
  eq(medalsAway(TRACKS[3], none), 3, 'the fourth is three');
  eq(medalsAway(TRACKS[3], medalledFirst), 2, 'and two once the first is medalled');
  eq(nextToMedal(medalledFirst).url, TRACKS[1].url, 'the next medal comes from the second map');
});

// --- Melt race rule ----------------------------------------------------------
check('melt race: the leader melts fastest, a draft slows it, alone is neutral', () => {
  const rule = { leadScale: 1.6, draftScale: 0.5, draftM: 14 };
  eq(meltScale(100, [], rule).scale, 1, 'no field, no race');
  const lead = meltScale(120, [100, 80], rule);
  eq(lead.rank, 1, 'ahead of both');
  eq(lead.scale, 1.6, 'leading costs melt');
  eq(lead.leadGapM, 0, 'the leader has no gap');
  const draft = meltScale(100, [110, 80], rule);
  eq(draft.rank, 2, 'one ahead');
  eq(draft.drafting, true, '10m behind is a draft');
  eq(draft.scale, 0.5, 'and a draft slows the melt');
  eq(draft.leadGapM, 10, 'gap to the leader');
  const open = meltScale(100, [130, 80], rule);
  eq(open.scale, 1, '30m back is neither leading nor drafting');
  eq(meltScale(100, [110], DEFAULT_RULE).field, 2, 'field counts the player');
  // Progress accumulates from the first reading; the line is a jump back by
  // more than half a lap, and only counts once most of a lap was covered.
  const p = createProgress(300);
  eq(p.update(290), 0, 'the start line is not lap distance zero: first reading is zero progress');
  eq(p.update(295), 5, 'five metres on');
  eq(p.update(2), 0, 'across the line early: progress restarts at the line (as survival does), no lap banked');
  for (let at = 10; at <= 290; at += 10) p.update(at);
  eq(p.update(2), 300, 'a full lap later, the wrap banks lap one');
  p.reset();
  eq(p.update(150), 0, 'reset forgets everything');
  // The finish: the pack's time is its lap times laps; position counts who beat you.
  const pack = [{ name: 'a', timeMs: 17000 }, { name: 'b', timeMs: 18000 }];
  const win = raceResult(50000, pack, 3);
  eq(win.position, 1, '50s beats 51s and 54s');
  eq(win.order[0].you, true, 'and tops the order');
  const mid = raceResult(52000, pack, 3);
  eq(mid.position, 2, '52s is behind a (51s) only');
  eq(mid.field, 3, 'field counts the player');
  const dnf = raceResult(null, pack, 3);
  eq(dnf.dnf, true, 'melted out');
  eq(dnf.position, 3, 'is last');
  eq(dnf.order[2].timeMs, null, 'with no time');
  // Laps two and three are flying laps when a ghost has one.
  const fly = raceResult(45000, [{ name: 'a', timeMs: 17000, flyingMs: 14000 }], 3);
  eq(fly.order[0].timeMs, 45000, '17 + 14 + 14 = 45s ties, and you sort first');
  eq(fly.position, 1, 'a tie is not a beat');
});

check('a flying lap crosses the line at speed and is shorter than the standing one', () => {
  // A straight lap: 2s of steady acceleration to 20 m/s, then 10s flat out.
  const dt = 1 / 120;
  const frames = [];
  let x = 0;
  let v = 0;
  for (let i = 0; i < 12 * 120; i++) {
    v = Math.min(20, v + 10 * dt);
    x += v * dt;
    frames.push({ x, y: 0, z: 0, heading: 0 });
  }
  const fly = flyingLap({ frames }, dt);
  const opening = Math.hypot(fly.frames[12].x - fly.frames[0].x) / (12 * dt);
  near(opening, 20, 1, 'first tenth of a second runs at the crossing speed');
  eq(fly.frames.length < frames.length, true, 'and the lap is shorter');
  // The launch took 2s and covered 20m at an average of 10 m/s; flown at 20 it takes 1s.
  near((frames.length - fly.frames.length) * dt, 1, 0.1, 'by about the second the launch no longer costs');
  near(fly.frames[fly.frames.length - 1].x, x, 0.01, 'and ends where the recording ends');
});

check('a three-lap ghost is one fluid line through every crossing', () => {
  // Real recorded trainer laps: unblended, the gate jump was 6x a normal step on
  // the first track and 30x on Cold Cuts, with the heading snapping 0.19 rad.
  for (const slug of ['track2', 'track3']) {
  const lap = decodeGhost(String(pub(`tutors/${slug}_lap1.json`).blob));
  const race = buildRaceRecording(lap, 3);
  const fly = flyingLap(lap);
  // Three laps raced, then a cool-down lap: a ghost that has finished drives on
  // instead of parking on the line (racelap.ts). The finish is where the RACE ends.
  eq(race.recording.frames.length, lap.frames.length + 3 * fly.frames.length, 'standing lap + two flying laps + the cool-down');
  eq(race.finishStep, lap.frames.length + 2 * fly.frames.length, 'the finish is the end of the third lap, not of the recording');
  near(race.finishMs, race.finishStep * 1000 / 120, 0.01, 'race time is the finish step x the physics step');
  eq(buildRaceRecording(lap, 3, undefined, { lat: 2.4, back: 7 }).finishStep > race.finishStep, true, 'a grid slot further back finishes later, by what those metres cost');
  const f = race.recording.frames;
  const steps = [];
  for (let i = 1; i < f.length; i++) steps.push(Math.hypot(f[i].x - f[i - 1].x, f[i].z - f[i - 1].z));
  const sorted = [...steps].sort((a, b) => a - b);
  const typical = sorted[Math.floor(sorted.length * 0.9)];
  const seams = [lap.frames.length, lap.frames.length + fly.frames.length, lap.frames.length + 2 * fly.frames.length]; // the last is the finish itself
  for (const s of seams) {
    const worst = Math.max(...steps.slice(s - 70, s + 70));
    eq(worst < typical * 1.6, true, `${slug} seam at frame ${s}: worst step ${worst.toFixed(3)}m against a fast step of ${typical.toFixed(3)}m`);
    // Heading: no snap either.
    const dh = Math.abs(Math.atan2(Math.sin(f[s].heading - f[s - 1].heading), Math.cos(f[s].heading - f[s - 1].heading)));
    eq(dh < 0.05, true, `${slug} seam at frame ${s}: heading turns ${dh.toFixed(3)} rad in one step`);
  }
  }
});

check('race ladder: position moves the rating, and the peak rank opens the maps', () => {
  const { ratingDelta, tierOf, applyRace, packPercentile, points, freshLadder } = ladderMod;
  // Field of five, in icicles: a win pays far more than a podium, the back costs less than a win pays.
  eq([1, 2, 3, 4, 5, 6].map((p) => points(ratingDelta(p, 6, false))).join(','), '80,50,25,15,0,-5', 'the six-cube table');
  eq(points(ratingDelta(2, 6, true)), -15, 'melting out costs more than last');
  eq(points(ratingDelta(1, 5, false)), 80, 'a win is a win in a short field');
  eq(points(ratingDelta(5, 5, false)), -5, 'and last is last');
  // BY RANK: the higher you are, the less a place pays and the more it costs.
  const { TIERS } = ladderMod;
  const row = (rating) => [1, 2, 3, 4, 5, 6].map((p) => points(ratingDelta(p, 6, false, rating)));
  // Paul's numbers (2026-09-18), all five rows, pinned: a change here is a change to the game's economy.
  eq(TIERS.map((t) => `${row(t.from).join(' ')} / ${t.melt}`), [
    '80 50 25 15 0 -5 / -15',
    '70 40 20 5 -5 -10 / -30',
    '60 35 15 0 -10 -20 / -50',
    '50 30 10 -5 -20 -35 / -70',
    '40 25 5 -10 -35 -55 / -100',
  ], 'the table, by rank');
  eq(points(ratingDelta(4, 6, false, 0.2)), 15, 'fourth as a Snowflake: +15');
  eq(points(ratingDelta(4, 6, false, 0.75)), -5, 'fourth at Glacier costs');
  eq(points(ratingDelta(1, 6, false, 0.299)) > points(ratingDelta(1, 6, false, 0.3)), true, 'the row is the rank you started the race in');
  const rows = TIERS.map((t) => row(t.from));
  rows.forEach((r, t) => {
    for (let p = 1; p < 6; p++) eq(r[p] < r[p - 1], true, `${TIERS[t].name}: every place down pays less`);
    eq(TIERS[t].melt < r[5], true, `${TIERS[t].name}: melting out costs more than finishing last`);
    eq(points(ratingDelta(3, 6, true, TIERS[t].from)), TIERS[t].melt, `${TIERS[t].name}: and that is what a melt is charged`);
  });
  for (let t = 1; t < rows.length; t++) {
    for (let p = 0; p < 6; p++) eq(rows[t][p] < rows[t - 1][p], true, `${TIERS[t].name} place ${p + 1}: worth less than a rank below`);
    eq(TIERS[t].melt < TIERS[t - 1].melt, true, `${TIERS[t].name}: a melt costs more than a rank below`);
  }
  // What placing at random is worth: less at every rank, a climb at the bottom, a slide at the top.
  const drift = rows.map((r) => r.reduce((a, b) => a + b, 0));
  for (let t = 1; t < drift.length; t++) eq(drift[t] < drift[t - 1], true, `${TIERS[t].name}: racing at random is worth less than a rank below`);
  eq(drift[0] > 100, true, 'a Snowflake climbs just by racing');
  eq(drift[4] < 0, true, 'Blizzard takes better than average to stand still');
  const { finishCall } = ladderMod;
  eq([1, 2, 3, 4, 5].map((p) => finishCall(p, 5)).join(' | '), "Ice cold! | Well done! | Excellent driving! | You'll do better next time! | Ouch!", 'a field of five');
  eq(finishCall(4, 12), 'Great driving!', '4th of 12 is inside the top 40%');
  eq(finishCall(7, 12), 'Good driving!', '7th of 12 is 58%');
  eq(finishCall(1, 5, true), 'Ouch!', 'melting out, wherever the counter stood');
  eq(tierOf(0).name, 'Snowflake', 'bottom tier');
  eq(tierOf(0.3).name, 'Frost', 'boundaries belong to the tier above');
  eq(tierOf(0.5).name, 'Ice', 'the middle tier');
  eq(tierOf(0.99).name, 'Blizzard', 'top tier');
  const fresh = freshLadder();
  eq(tierOf(fresh.rating).name, 'Snowflake', 'everyone starts as a Snowflake');
  near(packPercentile(fresh.rating), 0.8, 1e-9, 'racing laps slower than 80% of the board');
  const order = ['a', 'b', 'c', 'd', 'e', 'f'];
  // (Tracks opened on ranks until 2026-09-18, on races finished until 2026-11-30; on a win now - racetracks.ts, tested below.)
  const promoted = applyRace({ rating: 0.29, medals: {}, races: 0 }, 'a', { position: 1, field: 6, dnf: false }, order);
  eq(promoted.promoted, 'Frost', 'a win from 290 reaches Frost');
  eq(promoted.unlocked, 'b', 'the WIN opens the next track; the rank itself opens none');
  // A rank, once reached, is never lost, and in the climb a melt costs nothing at all.
  const melt = { position: 6, field: 6, dnf: true };
  const melted = applyRace(promoted.ladder, 'a', melt, order);
  eq([melted.to, melted.toTier, melted.retry], [promoted.to, 1, true], 'a melt at Frost: nothing moves, and the same pack is raced again');
  // Medals per track: 3rd bronze, 2nd silver, 1st gold; the best is kept.
  const bronze = applyRace(fresh, 'a', { position: 3, field: 6, dnf: false }, order);
  eq(bronze.medal, 'bronze', 'third wins bronze');
  const gold = applyRace(bronze.ladder, 'a', { position: 1, field: 6, dnf: false }, order);
  eq(gold.medal, 'gold', 'a win upgrades it to gold');
  const worse = applyRace(gold.ladder, 'a', { position: 2, field: 6, dnf: false }, order);
  eq(worse.medal, null, 'silver after gold is not news');
  eq(worse.ladder.medals.a, 'gold', 'and the gold stays');
  eq(applyRace(fresh, 'a', { position: 4, field: 6, dnf: false }, order).medal, null, 'fourth wins nothing');
  eq(applyRace(fresh, 'a', { position: 1, field: 6, dnf: true }, order).medal, null, 'melting wins nothing');
  // Promotion across a boundary, and the floor.
  const promo = applyRace({ rating: 0.25, medals: {}, races: 0 }, 'a', { position: 1, field: 5, dnf: false }, order);
  eq(promo.promoted, 'Frost', 'a win from 250 promotes to Frost');
  eq(applyRace({ rating: 0.01, medals: {}, races: 0 }, 'a', { position: 5, field: 5, dnf: true }, order).to, 0.01, 'a melt in the climb costs nothing');
  eq(applyRace({ rating: 0.4, medals: {}, races: 0 }, 'a', { position: 6, field: 6, dnf: false }, order).to, 0.4, 'nor does last place at Frost');
  eq(applyRace({ rating: 0.75, medals: {}, races: 0 }, 'a', { position: 6, field: 6, dnf: false }, order).to, 0.715, 'stored as whole icicles, no float drift: last at Glacier is -35');
  eq(applyRace({ rating: 0.4, medals: {}, races: 0 }, 'a', { position: 2, field: 5, dnf: false }, order).to, 0.435, 'between table entries (+40 and +20 at Frost, a quarter of the way): +35');
});

check('the cool-down bot steers toward its line, the way the keys do', () => {
  // A line straight down -z, which is forward at heading 0 ((-sin h, -cos h)).
  const straight = Array.from({ length: 400 }, (_, i) => ({ x: 0, y: 0, z: -i * 0.2, heading: 0 }));
  const on = createRaceBot(straight).drive({ x: 0, z: 0, heading: 0 });
  eq(on.forward, 1, 'full throttle');
  near(on.turn, 0, 1e-6, 'on the line: no steering');
  // Cube 3m to the right (+x) of the line: the line is to its left, and left is +turn (keyboard.ts).
  eq(createRaceBot(straight).drive({ x: 3, z: 0, heading: 0 }).turn > 0, true, 'right of the line steers left');
  eq(createRaceBot(straight).drive({ x: -3, z: 0, heading: 0 }).turn < 0, true, 'left of the line steers right');
  // Facing backwards: full lock one way or the other, not a stall.
  const back = createRaceBot(straight).drive({ x: 0, z: -10, heading: Math.PI });
  eq(Math.abs(back.turn), 1, 'turned around: full lock');
  eq(back.forward, 0, 'and off the throttle until it points the right way');
});

check('the pack melts under the player rule, refreezes on flakes and the line, and can melt out', () => {
  const rule = { leadScale: 1.6, draftScale: 0.5, draftM: 14 };
  const dt = 1 / 120;
  const run = (seconds, at, player, flakes = []) => {
    const racers = at.map(() => freshRacer());
    for (let i = 0; i < seconds * 120; i++) stepPackMelt(racers, at, player, flakes, rule, 1000, 20, 1.8 * 1.8, dt);
    return racers;
  };
  // Leading alone out front melts at x1.6: 6s is 0.48 of a bar. But nobody drops
  // out on flake luck (packmelt.ts has the measurement): a survivor stops at 0.9.
  near(run(6, [{ x: 0, z: 0, progress: 500, finished: false }], 100)[0].melt, 0.48, 0.01, 'the leader melts at the lead rate');
  const lead = run(30, [{ x: 0, z: 0, progress: 500, finished: false }], 100);
  eq(lead[0].out, false, 'never out, however long it leads');
  near(lead[0].melt, 0.9, 1e-9, 'nearly gone is as far as a survivor goes');
  // Drafting 10m behind the player: half speed, 40s.
  eq(run(30, [{ x: 0, z: 0, progress: 90, finished: false }], 100)[0].out, false, 'drafting lasts past 30s');
  // The pack is not charged for drifting (packmelt.ts has the measurement): a
  // recording cannot tell a drift from a wall scrape, so nothing about how a
  // ghost is moving may reach its melt - only where it is in the race.
  const grip = run(6, [{ x: 0, z: 0, progress: 500, finished: false }], 100);
  const slide = run(6, [{ x: 0, z: 0, progress: 500, finished: false, sliding: true }], 100);
  eq(slide[0].melt, grip[0].melt, 'a ghost marked as sliding melts exactly as one that is not');
  // A flake within reach refreezes and is marked as a ghost's.
  const flake = { x: 1, y: 0, z: 1, taken: false };
  const r = run(1, [{ x: 0, z: 0, progress: 500, finished: false }], 100, [flake]);
  eq(flake.taken && flake.byGhost, true, 'the ghost took it');
  eq(r[0].melt < 0.1, true, 'and refroze');
  const far = { x: 3, y: 0, z: 0, taken: false };
  run(1, [{ x: 0, z: 0, progress: 500, finished: false }], 100, [far]);
  eq(far.taken, false, '3m away is out of reach');
  // A finished ghost never melts.
  eq(run(60, [{ x: 0, z: 0, progress: 5000, finished: true }], 100)[0].out, false, 'finished ghosts are safe');
  // Melted ghosts rank below every finisher, and among themselves by distance.
  const res = raceResult(60000, [
    { name: 'fast', timeMs: 18000, totalMs: 55000 },
    { name: 'meltedFar', timeMs: 18000, dnf: true, progress: 900 },
    { name: 'meltedNear', timeMs: 17000, dnf: true, progress: 300 },
  ], 3, 3000);
  eq(res.order.map((o) => o.name).join(','), 'fast,you,meltedFar,meltedNear', 'finishers, then the melted by distance');
  eq(res.position, 2, 'beating two melted ghosts is second');
  eq(raceResult(null, [{ name: 'm', timeMs: 18000, dnf: true, progress: 200 }], 3, 800).position, 1, 'melting further than a melted ghost ranks you above it');
});

check('a grid slot is the same launch from further back, never a faster one', () => {
  // Straight down -z, accelerating: a standing start.
  const dt = 1 / 120;
  const frames = [];
  let z = 0;
  let v = 0;
  for (let i = 0; i < 1200; i++) { v = Math.min(20, v + 8 * dt); z -= v * dt; frames.push({ x: 0, y: 0, z, heading: 0 }); }
  const g = gridStart(frames, { lat: 2.4, back: 7 });
  const late = g.length - frames.length;
  near(g[0].x, 2.4, 1e-6, 'right of the spawn (forward is -z, so right is +x)');
  near(g[0].z, frames[0].z + 7, 1e-6, 'and seven metres behind it');
  // It used to sit still at the lights, then be slid forward faster than the lap was driven (Paul saw it).
  eq(Math.abs(g[1].z - g[0].z) > 0, true, 'it leaves at the lights: no waiting on the grid');
  for (let i = 1; i < 360; i++) {
    near(g[i].z, frames[i].z + 7, 1e-6, `through the launch it is its own recording, 7m back (step ${i})`);
  }
  near(g[late + 400].x, frames[400].x, 1e-9, 'offset gone after the blend');
  eq(g[g.length - 1], frames[frames.length - 1], 'the rest of the recording is untouched');
  // What 7m costs at the speed it is doing when the launch ends (20 m/s here), not free distance.
  near(late * dt, 7 / 20, dt * 1.5, 'it finishes late by what those 7m took');
  // The join: one step to the next, never more than the recording's own step plus half of one.
  const step = (i) => Math.abs(g[i].z - g[i - 1].z);
  for (let i = 355; i < 365; i++) eq(step(i) <= (20 * dt) * 1.5 + 1e-9, true, `no lurch where the recording takes over (step ${i})`);
  eq(gridStart(frames, { lat: 0, back: 0 }), frames, 'pole slot changes nothing');
});

// A slot or a seam moves a ghost and used to keep the height it was recorded at:
// 3.4m under the road on track2 from the back slot (measured), a cube being 1m.
for (const [mapFile, tutFile] of MAPS) {
  check(`race ghosts sit on the road from every grid slot: ${mapFile}`, () => {
    const track = createMapSystem(pub(mapFile)).builtTrack;
    const rec = decodeGhost(String(pub(tutFile).blob));
    for (const slot of [{ lat: 2.4, back: 3.5 }, { lat: -2.4, back: 21 }]) {
      const frames = buildRaceRecording(rec, 3, undefined, slot, roadFollower(track)).recording.frames;
      let hint = 0;
      let worst = 0;
      // The parked last frames are the recording's own; the race is what is checked.
      for (let i = 0; i < frames.length - 120; i++) {
        hint = followTrackIndex(track, frames[i].x, frames[i].z, hint);
        worst = Math.max(worst, Math.abs(frames[i].y - 0.5 - sampleGroundHeight(track, hint, frames[i].x, frames[i].z)));
      }
      eq(worst < 0.15, true, `slot ${JSON.stringify(slot)}: never more than 0.15m off the road (worst ${worst.toFixed(2)}m)`);
    }
  });
}

// Real physics, drift never pressed: full lock into the wall and hold it there.
// The old rule read isSliding alone, which a wall scrape sets (Paul saw the melt,
// and then the bar, which main.ts now toggles on the same isDrifting test).
check('grinding a wall is not a drift, and does not melt like one', () => {
  const map = pub('maps/track2.json');
  const sys = createMapSystem(map);
  const st = createPlayerState(map.start);
  let sliding = 0;
  let wall = 0;
  let billed = 0;
  for (let i = 0; i < 120 * 8; i++) {
    stepPlayer(st, sys, { forward: 1, turn: 1, drift: false }, 1 / 120);
    if (st.touchingWall) wall++;
    if (st.isSliding) sliding++;
    if (isDrifting(st)) billed++;
  }
  eq(wall > 60, true, `the cube did reach the wall (${wall} steps in contact)`);
  eq(sliding > 60, true, `and the physics called it sliding, which is what the old rule billed (${sliding} steps)`);
  eq(billed, 0, 'no drift charge, no drift melt');
  // And a real drift still pays: same road, drift held through a turn.
  const d = createPlayerState(map.start);
  let drifted = 0;
  for (let i = 0; i < 120 * 4; i++) {
    stepPlayer(d, sys, { forward: 1, turn: i > 240 ? 1 : 0, drift: i > 240 }, 1 / 120);
    if (isDrifting(d)) drifted++;
  }
  eq(drifted > 30, true, `a held drift is still billed (${drifted} steps)`);
});

check('the melt eases in with the ranks, and the pack melts by the same rule', () => {
  const rules = [0, 1, 2, 3, 4].map((rank) => ruleForRank(rank)); // not .map(ruleForRank): the index would be read as a race count
  for (let i = 1; i < rules.length; i++) {
    eq(rules[i].rate > rules[i - 1].rate && rules[i].leadScale > rules[i - 1].leadScale, true, `rank ${i} melts a little faster, and leading costs a little more, than the rank below`);
    eq(rules[i].draftScale, rules[0].draftScale, 'drafting is the same at every rank: it is the skill');
  }
  near(20 / (rules[0].rate * rules[0].leadScale), 18.8, 0.1, "a Snowflake LEADING has 18.8s of bar, where the first rule gave everyone 12.5");
  // The climb is where newcomers are, and 8 of 86 melted in their first race at 0.7: at
  // 0.85 slow recorded laps still never melt in the pack, and at 1 they start to (meltrank.ts).
  eq([rules[0].rate, rules[0].leadScale, rules[1].rate, rules[1].leadScale], [0.85, 1.25, 0.93, 1.3], 'Snowflake and Frost: a step harder, measured');
  eq(rules[1].rate < 1, true, 'and the whole climb stays under the rate where slow laps melt in the pack');
  // A ladder's first two races keep the rate the climb had before that step; the third does not.
  eq(FIRST_RACES, 2, 'two races');
  eq([ruleForRank(0, 0).rate, ruleForRank(0, 1).rate, ruleForRank(0, 2).rate], [0.7, 0.7, rules[0].rate], 'a newcomer: gentle, gentle, then the rank');
  eq([ruleForRank(1, 0).rate, ruleForRank(1, 2).rate], [0.78, rules[1].rate], 'a veteran seeded at Frost starts on Frost as it was');
  eq(ruleForRank(0, 0).rate < rules[0].rate && ruleForRank(1, 0).rate < rules[1].rate, true, 'and gentle means gentler');
  for (const rank of [2, 3, 4]) eq(ruleForRank(rank, 0), rules[rank], `rank ${rank}: nothing is eased from Ice up`);
  eq({ ...ruleForRank(0, 0), rate: 0 }, { ...rules[0], rate: 0 }, 'only the rate differs: the rows and the lead cost are the rank\'s');
  // From Ice up it has to be felt, and still be driven: a leader crossing ONE gap between
  // refills at a racing pace spends about a third of the bar at the top rank, and the six
  // tracks ask the same of them to within a tenth (Bumpy Slide asked a fifth more, spaced on bronze).
  const spends = [];
  for (const t of TRACKS) {
    const pace = racePaceMs(t.url, t.medals.bronze);
    const gapS = (rank) => pace / 1000 / (rowFractions(pace, rules[rank].rowEveryS).length + 1);
    const spent = (gapS(4) * rules[4].rate * rules[4].leadScale) / 20;
    spends.push(spent);
    eq(spent > 0.3 && spent <= 0.45, true, `${t.name}: a Blizzard leader spends ${(spent * 100).toFixed(0)}% of the bar per gap at racing pace`);
    // A Snowflake can miss a row while leading at a newcomer's pace (1.6x a racing lap) and keep a third.
    const missed = (2 * gapS(0) * 1.6 * rules[0].rate * rules[0].leadScale) / 20;
    eq(missed < 0.67, true, `${t.name}: a slow Snowflake leader who misses a row has spent ${(missed * 100).toFixed(0)}% of the bar, and keeps a third`);
    eq(gapS(0) < gapS(4), true, `${t.name}: the climb meets a refill more often than the ranked zone`);
  }
  eq(Math.max(...spends) / Math.min(...spends) < 1.12, true, `no track asks over a tenth more than another (${spends.map((x) => (x * 100).toFixed(0)).join(' ')}%)`);
  eq(rules[2].rate >= 1 && rules[4].rate >= 1.4, true, 'Ice melts at the old top rate or faster, Blizzard 40% faster');
  eq(ruleForRank(9).rate, rules[4].rate, 'past the top reads the top');
  eq(meltScaleNow(1.25, false, 0.7), 1.25 * 0.7, "the player's melt takes the rate");
  // The pack, at two rates: same position, same time, the bar differs by exactly the rate.
  const melted = (rate) => {
    const r = [freshRacer()];
    for (let i = 0; i < 240; i++) stepPackMelt(r, [{ x: 0, z: 0, progress: 90, finished: false }], 100, [], { ...DEFAULT_RULE, rate }, 1000, 20, 1.8 * 1.8, 1 / 120);
    return r[0].melt;
  };
  near(melted(0.7) / melted(1), 0.7, 1e-6, 'a ghost in a Snowflake race melts at 0.7 too');
});

// The submit-gp function repeats the client's ladder rules (it has to: it runs on
// the server). If the two drift, honest players are rejected and quietly vanish
// from the rank board - invisible from inside the game, so it is pinned here.
check("the server's rank-board check accepts what the game can produce, and little else", () => {
  const { TIERS, DEMOTION_BUFFER, START_RATING, applyRace, freshLadder, rankOf, points } = ladderMod;
  const mapOpenAll = (l) => [0, 1, 2, 3, 4, 5].filter((i) => mapOpen(i, l, ['a', 'b', 'c', 'd', 'e', 'f'])).length;
  const { TIER_FROM, CEILING, START, MAX_PER_RACE, tierAllowed, checkStanding } = gpcheck;
  eq(TIER_FROM, TIERS.map((t) => points(t.from)), "the server's rank lines are the client's");
  eq(gpcheck.DEMOTION_BUFFER, points(DEMOTION_BUFFER), 'and its demotion buffer');
  eq([START, CEILING], [points(START_RATING), points(ladderMod.CEILING)], 'and where a ladder starts and the guard it stops at');
  eq(MAX_PER_RACE, Math.max(...TIERS.map((t) => t.pays[0])) + marginBonus(1, false, 1), 'the most one race can pay: the best win and the margin cap');
  eq(MAX_PER_RACE >= Math.max(...TIERS.map((t) => -t.melt)), true, 'and more than the most a ranked race can cost');
  // Every (icicles, held rank) the client can be in is a pair the server accepts...
  const { heldRank } = ladderMod;
  // A rank is never lost, so the icicles are never under the line of the best rank reached (`prev`).
  for (let i = 0; i <= 2000; i += 5) for (let prev = 0; prev < 5 && i >= points(TIERS[prev].from); prev++) eq(tierAllowed(i, heldRank(i / 1000, prev)), true, `${i} icicles holding what the client says after rank ${prev}`);
  // ...and the pairs it cannot be in are refused.
  eq([tierAllowed(269, 1), tierAllowed(100, 2), tierAllowed(600, 1)], [false, false, false], 'a rank its icicles cannot hold');
  // A real season, replayed: each standing is accepted after the one before it.
  const order = ['a', 'b', 'c'];
  let l = freshLadder();
  let held = null;
  let now = 0;
  for (const r of [{ position: 1, margin: 0.12 }, { position: 1, margin: 0.03 }, { position: 4 }, { position: 6, dnf: true }, { position: 2 }, { position: 1 }]) {
    l = applyRace(l, 'a', { field: 6, dnf: false, ...r }, order).ladder;
    now += 60_000;
    const next = { icicles: points(l.rating), tier: rankOf(l), races: l.races };
    eq(checkStanding(next, held, now), null, `race ${l.races}: ${next.icicles} icicles is accepted`);
    held = { ...next, updatedAtMs: now };
  }
  // The forgeries it exists for.
  eq(checkStanding({ icicles: 980, tier: 4, races: 1 }, null, 0), 'too far for that many races', 'a first submit at the top');
  eq(checkStanding({ icicles: held.icicles + 450, tier: 4, races: held.races + 1 }, held, now + 60_000), 'moved too far', 'a jump no race pays');
  eq(checkStanding({ icicles: 2001, tier: 4, races: 900 }, null, 0), 'implausible icicles', 'and past the guard is past the guard');
  eq(checkStanding({ icicles: held.icicles + 150, tier: rankOf({ rating: (held.icicles + 150) / 1000, medals: {}, races: 0 }), races: held.races + 40 }, held, now + 5_000), 'too many races for the time', 'forty races in five seconds');
  eq(checkStanding({ ...held }, held, now + 1000), 'unchanged', 'the same standing twice is a retry, not an error');
  eq(checkStanding({ icicles: 215, tier: 0, races: 1 }, held, now + 60_000), null, 'a reset ladder starts again from the start');
  eq(checkStanding({ icicles: 215, tier: 1, races: 1 }, null, 0), 'rank does not match icicles', 'Frost on 215 icicles');
  // A VETERAN's pace is seeded; their icicles start at Frost (racepace.ts seededLadder, migration 0048).
  const vet = seededLadder(998);
  eq([vet.rating, vet.peak, vet.races, vet.seed], [0.3, 0.3, 0, 998], 'seeded at 998: starting at the Frost line with everything to win');
  eq([mapOpenAll(vet), rankOf(vet)], [1, 1], 'Frost, and the first track, like anyone: tracks open on wins');
  eq(seededLadder(250).rating, 0.25, 'a seed under Frost starts at the seed');
  eq(seededLadder(90).rating, 0.2, "and never under a newcomer's 200, however slow the seed");
  const startOf = (seed) => Math.min(300, Math.max(200, seed)); // 0048's start_icicles: the same rule, server side
  eq([998, 250, 90].map((x) => [startOf(x), points(seededLadder(x).rating)]), [[300, 300], [250, 250], [200, 200]], 'the server measures from where the client starts');
  const after = applyRace(vet, 'a', { position: 1, field: 6, dnf: false, margin: 0.2 }, order);
  eq([points(after.to) - 300, after.promoted], [70 + MARGIN_CAPS[1], null], "a veteran's first race, won by a street: Frost's win plus Frost's (tapered) extras, and not a rank in one go");
  const claim = { icicles: points(after.to), tier: after.toTier, races: 1 };
  eq(checkStanding(claim, null, 0, startOf(998)), null, 'and the server takes it: it is within what one race can pay, from where they started');
  eq(checkStanding(claim, null, 0, 998), 'too far for that many races', 'measured from the seed itself it would have been refused - why start_icicles follows the client');
  eq(checkStanding({ icicles: 980, tier: 4, races: 1 }, null, 0, 300), 'too far for that many races', 'and a seed is not a licence: 300 to 980 in a race is still refused');
});

check('each track keeps your record on it', () => {
  const { applyRace, freshLadder } = ladderMod;
  const order = ['a', 'b', 'c'];
  let l = freshLadder();
  l = applyRace(l, 'a', { position: 3, field: 6, dnf: false, timeMs: 61234.4 }, order).ladder;
  eq(l.tracks.a, { races: 1, wins: 0, bestPos: 3, bestMs: 61234, icicles: 25 }, 'a third: one race, no win, a time, +25');
  l = applyRace(l, 'a', { position: 1, field: 6, dnf: false, timeMs: 58000 }, order).ladder;
  eq([l.tracks.a.wins, l.tracks.a.bestPos, l.tracks.a.bestMs, l.tracks.a.icicles], [1, 1, 58000, 105], 'a win: best finish and best race both improve, the icicles add up');
  l = applyRace(l, 'a', { position: 2, field: 6, dnf: false, timeMs: 59000 }, order).ladder;
  eq([l.tracks.a.bestPos, l.tracks.a.bestMs], [1, 58000], 'a worse race does not overwrite a better one');
  l = applyRace(l, 'a', { position: 6, field: 6, dnf: true, timeMs: null }, order).ladder;
  eq([l.tracks.a.races, l.tracks.a.bestPos, l.tracks.a.bestMs, l.tracks.a.icicles], [4, 1, 58000, 105 + 40], 'a melt counts as a race, costs nothing in the climb (Frost by now: second was +40), and leaves the bests alone');
  eq(l.tracks.b, undefined, 'a track never raced has no record yet');
  eq(applyRace(freshLadder(), 'b', { position: 6, field: 6, dnf: true }, order).ladder.tracks.b, { races: 1, wins: 0, bestPos: 0, bestMs: 0, icicles: 0 }, 'a first race that melts: no best to show, and nothing lost');
});

// Grand Prix ended at its first race for every new player in every real build (Paul
// hit it on Y8): `?unlock=all` is DEV only, so in a build boot asked TIME TRIAL's
// medal chain whether the race page's track was open, and drew the menu inside
// race.html. The dev server, and these tests, run with DEV on - which is how it hid.
check("on the race page, time trial's medal lock has no say", async () => {
  const { bootTrack } = await load('/src/data/trackselect.ts');
  const second = TRACKS[1];
  const noMedals = () => false;
  eq(bootTrack(second, true, noMedals), second, 'a newcomer with no medals still gets their second Grand Prix track');
  eq(bootTrack(second, false, noMedals), null, "on the menu's page the same link is refused: that is time trial, and it is locked");
  eq(bootTrack(second, false, () => true), second, 'and opens once the medal is won');
  eq([bootTrack(null, true, noMedals), bootTrack(null, false, () => true)], [null, null], 'no track asked for: the menu, on either page');
});

// No ads anywhere but the Y8 build (Paul's rule), and on it never on the retry.
check('Y8 ad breaks are paced by races, and no other build has any', async () => {
  const { y8Due, y8Break, y8NoteRace, MIN_RACES } = await load('/src/net/y8ads.ts');
  eq([MIN_RACES.again, MIN_RACES.track], [3, 2], 'a break on "Next race" after three races since the last ad, on "Next track" after two');
  for (let i = 0; i < 5; i++) y8NoteRace();
  eq([y8Due(0), y8Due(3)], [false, false], 'off the Y8 build a break is never due, however many races go by');
  eq(await y8Break('next', 'retry'), undefined, 'and asking for one resolves at once, showing nothing');
});

// A newcomer's first race ships with the game, so it starts without a leaderboard
// search (net/starterpack.ts). Stale, short or mis-named and the game quietly searches
// again - correct, and 3 seconds slower for every new player - so it is held here.
for (let i = 0; i < 2; i++) {
  check(`the pack that ships for a first race on track ${i + 1} is that track's, whole, and for the player it meets`, async () => {
    const { SHIPPED_TRACKS, PACK_TOLERANCE } = await load('/src/net/starterpack.ts');
    eq(SHIPPED_TRACKS, 2, 'two tracks ship one');
    const track = TRACKS[i];
    const slug = track.url.split('/').pop().replace(/\.json$/, '');
    const pack = pub(`packs/${slug}-newcomer.json`);
    eq([pack.track, pack.version], [track.url, track.version ?? 1], `made for the track, at its current version (else: node scripts/makepack.mjs ${i} ${pack.rate})`);
    eq(pack.entries.length, ladderMod.RACE_FIELD - 1, 'a full grid of five');
    const rivals = pack.entries[0].rivals ?? [];
    eq(rivals.length >= 4, true, `the leader ships its candidate laps (${rivals.length}; else: node scripts/makepack.mjs ${i} ${pack.rate} --rivals ...)`);
    const leaderFlying = pack.entries[0].flying ? decodeGhost(pack.entries[0].flying).frames.length / 120 : null;
    for (const rv of rivals) {
      const rec = decodeGhost(rv.recording);
      near(rec.frames.length / 120, rv.timeMs / 1000, 0.1, `candidate ${rv.name}: the lap it says`);
      eq(isRolling(rec), true, `candidate ${rv.name}: a flying lap`);
    }
    for (let k = 1; k < rivals.length; k++) eq(rivals[k].timeMs > rivals[k - 1].timeMs, true, 'fastest first');
    if (leaderFlying !== null) eq(rivals[0].timeMs / 1000 < leaderFlying && rivals.at(-1).timeMs / 1000 > leaderFlying, true, `candidates on both sides of the leader's own lap (${leaderFlying.toFixed(1)}s): it can keep going or ease off`);
    // The slowest candidate must reach what a 36s first lap asks for (sim/rival.ts: the slow quarter of
    // newcomers), the leader's lap 1 on the race clock being roughly its board time plus the launch.
    const { rivalLapTargetMs } = await load('/src/sim/rival.ts');
    const slowAsk = rivalLapTargetMs(36100, pack.entries[0].timeMs + 1500, 3, track.medals.bronze);
    eq(rivals.at(-1).timeMs >= slowAsk - 1500, true, `the slowest candidate (${(rivals.at(-1).timeMs / 1000).toFixed(1)}s) answers a 36s first lap (asks ${(slowAsk / 1000).toFixed(1)}s): else the slowest newcomers race alone`);
    eq(pack.entries[0].timeMs / 1000 < (i === 0 ? 16 : 15.5), true, `the leader's lap 1 is a fast lap (${(pack.entries[0].timeMs / 1000).toFixed(1)}s): company from the lights for a good player`);
    for (const e of pack.entries) {
      const rec = decodeGhost(e.recording);
      // A converted rolling lap carries its launch, and a fast lap's launch is the longest (1.6s at 13.7s).
      near(rec.frames.length / 120, e.timeMs / 1000, 2.0, `${e.name}: the recording is the lap it says it is`);
      eq(isRolling(rec), false, `${e.name}: from a standing start`);
    }
    // Who it is for: the first track's pack meets a newcomer; the second's a player who has just won race one.
    const arrives = i === 0 ? packRate(ladderMod.freshLadder()) : packRate(ladderMod.applyRace(ladderMod.freshLadder(), 'a', { position: 1, field: 6, dnf: false }, ['a']).ladder);
    eq(Math.abs(pack.rate - arrives) <= PACK_TOLERANCE, true, `drawn at ${pack.rate}, for a player arriving at ${arrives.toFixed(2)}`);
    if (i === 0) {
      eq(readFileSync(`${ROOT}vite.config.ts`, 'utf8').includes(`'packs/${slug}-newcomer.json'`), true, 'and it is the file the first-visit preload asks for');
      // The four drawn cubes are newcomer pace; the leader (entry 0) is the fast rival, tested above.
      const laps = pack.entries.slice(1).map((e) => e.timeMs / 1000).sort((a, b) => a - b);
      eq(laps[0] > 19 && laps.at(-1) < 30, true, `newcomer pace: the drawn laps between 19s and 30s (${laps.map((t) => t.toFixed(1)).join(', ')})`);
    }
  });
}

// THE RACE DIRECTOR (Paul, 2026-11-30; sim/racedirector.ts): laps 2 and 3 dealt so the race changes
// hands. Before it, the lap-1 leader won 15 live packs of 15 and at most one pair in ten swapped.
check('the race director: the lap-1 leader is caught, places change, and the finish stays where it was aimed', async () => {
  const { direct, dealPack, MIN_SWAPS, MAX_SWAPS, MAX_ERR_MS, LEADER_HOLDS } = await load('/src/sim/racedirector.ts');
  const lap1 = [16500, 17200, 17400, 17800, 18300];
  const targets = [49000, 50200, 51400, 52600, 53800];
  const pool = [15600, 15900, 16100, 16300, 16500, 16700, 16900, 17200, 17500, 17800];
  let leaderWon = 0;
  for (let seed = 0; seed < 40; seed++) {
    let x = seed * 7919 + 1; const rng = () => ((x = (x * 16807) % 2147483647) / 2147483647);
    const d = direct(lap1, targets, pool, rng);
    eq(d !== null, true, 'a pool this wide makes a race');
    const fin = d.map((x) => x.finishMs);
    if (fin[0] === Math.min(...fin)) leaderWon++;
    let swaps = 0;
    for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) if ((lap1[i] - lap1[j]) * (fin[i] - fin[j]) < 0) swaps++;
    eq(swaps >= MIN_SWAPS && swaps <= MAX_SWAPS, true, `seed ${seed}: ${swaps} pairs change places`);
    const sorted = [...fin].sort((a, b) => a - b);
    sorted.forEach((f, k) => eq(Math.abs(f - targets[k]) <= MAX_ERR_MS, true, `seed ${seed}: finish ${k + 1} within ${MAX_ERR_MS}ms of its target`));
    d.forEach((x, i) => eq(x.laps[0] !== x.laps[1], true, 'two different laps, not one lap twice'));
  }
  eq(leaderWon > 0 && leaderWon <= 40 * LEADER_HOLDS * 2, true, `the lap-1 leader won ${leaderWon} of 40: sometimes, never as a rule`);
  eq(direct(lap1, targets, [16000], Math.random), null, 'no pool, no deal: the pack races as recorded');
  eq(direct(lap1, targets, [11000, 11100], Math.random), null, 'a pool that cannot reach the targets: no deal');
  // Real laps, built as seating builds them: the dealt race finishes where the director planned it.
  const pack = pub('packs/track2-newcomer.json');
  const es = pack.entries.map((x) => ({ name: x.name, timeMs: x.timeMs, recording: decodeGhost(x.recording), flying: x.flying ? decodeGhost(x.flying) : undefined }));
  const extra = pack.entries[0].rivals.filter((r) => r.timeMs > 19000 && r.timeMs < 27000).map((r) => ({ recording: decodeGhost(r.recording), flying: decodeGhost(r.recording) }));
  const out = es.slice(1);
  dealPack(out, [...out, ...extra], [67000, 68500, 70000, 71500], 3, () => 0.5); // spaced as the search now spaces them (sim/packpick.ts)
  eq(out.every((e) => e.dealt?.length === 2), true, 'every cube of a searched pack is dealt two laps');
  for (const e of out) {
    const built = buildRaceRecording(e.recording, 3, 1 / 120, undefined, undefined, e.dealt, undefined, true);
    const planned = (e.recording.frames.length + e.dealt[0].frames.length + e.dealt[1].frames.length) / 120;
    near(built.finishMs / 1000, planned, 1.0, `${e.name}: the built race is the dealt one (a faster lap entered at the speed it has costs a little)`);
  }
});

// PICKED BY RACE TIME (Paul, 2026-11-30; sim/packpick.ts): a lap time said little about the race a slow
// cube drives, and neighbours finished 4-8s apart. The pack is chosen on the race itself.
check('a searched pack is chosen on race time: evenly spaced, and the estimate is the race the game builds', async () => {
  const { raceMsOf, raceTargets, centreRaceMs, pickByRace } = await load('/src/sim/packpick.ts');
  const t = raceTargets(50000, 5, 0.06, 0.06);
  near(t[0], 50000 * (1 - 0.06 + 0.012), 1e-6, 'the fastest aims inside the window');
  for (let k = 1; k < 5; k++) near(t[k] - t[k - 1], 50000 * 0.024, 1e-6, 'one even step between cubes');
  near(centreRaceMs(16000, [{ timeMs: 15000, raceMs: 45000 }, { timeMs: 20000, raceMs: 62000 }, { timeMs: 17000, raceMs: 50000 }]), 16000 * 3, 1e-6, "the target lap at the median race-over-lap (2.94, 3.0, 3.1)");
  const c = (raceMs) => ({ raceMs });
  eq(pickByRace([c(61.8), c(63.2), c(65.5), c(73.2), c(73.6), c(64.0), c(66.9)], [62, 63.5, 65, 66.5, 68]).map((x) => x.raceMs), [61.8, 63.2, 65.5, 66.9, 64.0], 'nearest each target, each cube once: no 7s hole when a closer lap was found');
  eq(pickByRace([c(50)], [49, 51]).length, 1, 'fewer candidates, fewer cubes: the search fills the rest');
  for (let i = 0; i < 2; i++) {
    const track = TRACKS[i];
    const pack = pub(`packs/${track.url.split('/').pop().replace(/\.json$/, '')}-newcomer.json`);
    for (const x of pack.entries) {
      const e = { recording: decodeGhost(x.recording), flying: x.flying ? decodeGhost(x.flying) : undefined };
      near(raceMsOf(e, 3) / 1000, buildRaceRecording(e.recording, 3, 1 / 120, undefined, undefined, e.flying).finishMs / 1000, 0.3, `${x.name}: the estimate is the race seating builds`);
    }
  }
});

// THE CHASERS (Paul, 2026-11-29; sim/rival.ts): the two fastest cubes left racing answer lap 1 from the
// rival's pool, so a newcomer wins with the pack a few seconds back instead of 15-30s (the fixed laps did).
check('the chasers are the fastest cubes left racing, and on the shipped packs they finish a few seconds behind', async () => {
  const { answerOver, rivalLapTargetMs, predictRaceMs, pickRival, HAIR, CHASE } = await load('/src/sim/rival.ts');
  const { doomOrder } = await load('/src/sim/packmelt.ts');
  const e = (timeMs, o = {}) => ({ timeMs, hasPool: false, whole: false, doomed: false, ...o });
  eq(answerOver([e(13000, { hasPool: true }), e(21000), e(22000), e(24000, { doomed: true }), e(26000, { doomed: true })]), [HAIR, CHASE[0], CHASE[1], undefined, undefined], 'the leader, then the two fastest not set to melt');
  eq(answerOver([e(13000, { hasPool: true }), e(20000, { whole: true }), e(22000), e(21000)]), [HAIR, undefined, CHASE[1], CHASE[0]], 'your own best never chases: it is a race as driven');
  eq(answerOver([e(21000), e(22000)]), [undefined, undefined], 'no pool, no answers: a searched pack races as recorded');
  for (let i = 0; i < 2; i++) {
    const track = TRACKS[i];
    const slug = track.url.split('/').pop().replace(/\.json$/, '');
    const pack = pub(`packs/${slug}-newcomer.json`);
    const pool = pack.entries[0].rivals.map((r) => r.timeMs);
    const doom = doomOrder(pack.entries.map((x) => x.timeMs), 2); // Snowflake's two melt-outs: the most a newcomer pack loses
    const over = answerOver(pack.entries.map((x, k) => ({ timeMs: x.timeMs, hasPool: !!x.rivals, whole: false, doomed: doom[k] !== undefined })));
    eq(over.filter((o) => o !== undefined && o !== HAIR).length, 2, `${slug}: two chasers`);
    for (const lap1 of [15400, 18900, 21400, 26300, 36100]) {
      const predicted = predictRaceMs(lap1, 3, track.medals.bronze);
      pack.entries.forEach((x, k) => {
        if (over[k] === undefined || over[k] === HAIR) return;
        const own = buildRaceRecording(decodeGhost(x.recording), 3, 1 / 120, undefined, undefined, x.flying ? decodeGhost(x.flying) : undefined);
        const lap1Race = (own.secondLap / 120) * 1000;
        const pick = pool[pickRival(pool, rivalLapTargetMs(lap1, lap1Race, 3, track.medals.bronze, over[k]))];
        const behind = (lap1Race + 2 * pick - predicted) / 1000;
        // Two laps double any step in the pool: a gap at the slow end is filled with makepack.mjs --add.
        eq(behind > 0.5 && behind < (over[k] === CHASE[0] ? 6 : 8), true, `${slug}, a ${lap1 / 1000}s lap 1: ${x.name} finishes ${behind.toFixed(1)}s behind the predicted race (${(predicted/1000).toFixed(1)}s; its lap 1 ${(lap1Race/1000).toFixed(1)}s, picked ${(pick/1000).toFixed(1)}s)`);
      });
    }
  }
});

// THE RIVAL (Paul, 2026-10-07; sim/rival.ts): the leader's lap 2 answers the player's lap 1,
// joined at the line by the physics, never by a jump.
check('a rival candidate joins the leader at the speed it has, and the variants agree up to lap 2', async () => {
  const { projectLap1, rivalLapTargetMs, predictRaceMs, predictFlyingMs, pickRival, HAIR } = await load('/src/sim/rival.ts');
  // THE CURVE IS MEASURED (sim/rival.ts header): first sessions on Short Circuit, trainer 17.6s,
  // median flying lap by lap 1. Within a second everywhere, and never faster than measured below 20s.
  const B = 17600;
  for (const [lap1, flying] of [[15400, 14300], [17200, 15800], [18900, 16600], [21400, 17300], [26300, 18200], [36100, 19900]]) {
    const got = predictFlyingMs(lap1, B);
    eq(Math.abs(got - flying) < 1000, true, `a ${lap1 / 1000}s first lap predicts a ${(got / 1000).toFixed(1)}s flying lap (measured ${flying / 1000}s)`);
    if (lap1 > 20000) eq(got >= flying - 200, true, 'a slow starter is predicted no quicker than measured: they still win narrowly');
  }
  near(predictRaceMs(18000, 3, B), 18000 + 2 * predictFlyingMs(18000, B), 1e-9, 'a race is lap 1 and two predicted flying laps');
  eq(predictRaceMs(26300, 3, B) < 26300 * 2.8 - 8000, true, 'a 26s first lap no longer predicts a 74s race (really 64s)');
  near(predictFlyingMs(18000), 18000 * 0.93, 1e-9, 'without a trainer lap, the quick starter\'s share');
  // The rival drove a 14s lap 1: to finish 2% behind the predicted race it needs laps slower than its own, so the newcomer catches it.
  near(rivalLapTargetMs(18000, 14000, 3, B), (predictRaceMs(18000, 3, B) * HAIR - 14000) / 2, 1e-6, 'a newcomer 4s down after lap 1 gets a rival that eases to be caught');
  near(rivalLapTargetMs(13500, 14000, 3, B), (predictRaceMs(13500, 3, B) * HAIR - 14000) / 2, 1e-6, 'a fast player gets one that keeps going');
  eq(rivalLapTargetMs(13500, 14000, 3, B) < rivalLapTargetMs(18000, 14000, 3, B), true, 'the faster the player, the faster the rival');
  eq(rivalLapTargetMs(36100, 13700, 3, B) > 30000, true, `a 36s first lap asks for a ${(rivalLapTargetMs(36100, 13700, 3, B) / 1000).toFixed(1)}s candidate: the packs must carry one`);
  eq(projectLap1(9000, 0.5, null), 18000, 'half a lap in 9s predicts 18s');
  eq(projectLap1(2000, 0.05, null), 10000, 'under a fifth of a lap the estimate reads a fifth: never a 40s prediction from a slow start');
  eq(projectLap1(9000, 0.5, 17500), 17500, 'once the lap is run, that is the number');
  eq(pickRival([15500, 16500, 17500, 18500], 16600), 1, 'nearest');
  eq(pickRival([15500, 16500, 17500, 18500], 17000), 2, 'a tie goes to the slower lap');
  eq(pickRival([], 17000), -1, 'no candidates');
  // A standing lap followed by a faster flying lap: the join accelerates by the law, no faster.
  const dt = 1 / 120;
  // A candidate begins where the lap ends (a flying lap starts at the line), one step on.
  const line = (speed, n, z0 = 0) => Array.from({ length: n }, (_, i) => ({ x: 0, y: 0, z: z0 - i * speed * dt, heading: 0 }));
  const standing = { frames: line(30, 600) };
  const endZ = standing.frames[599].z;
  const fast = { frames: line(45, 400, endZ - 45 * dt) };
  const a = buildRaceRecording(standing, 3, dt, undefined, undefined, fast, undefined, true);
  const b = buildRaceRecording(standing, 3, dt, undefined, undefined, { frames: line(36, 450, endZ - 36 * dt) }, undefined, true);
  eq([a.secondLap, a.rivalStep], [600, 540], 'lap 2 begins where lap 1 ends; the switch is half a second before it');
  for (let i = 0; i < a.rivalStep; i++) eq(a.recording.frames[i].z, b.recording.frames[i].z, `frame ${i}: the same frame whichever candidate follows, up to the switch`);
  // Over six frames, as an eye sees it (the launch test measures the same way): the handover
  // inside the re-timed opening is one frame at most half a step out, which is not a speed.
  const sp6 = (r, i) => Math.abs(r.recording.frames[i].z - r.recording.frames[i - 6].z) * 20;
  let worst = 0;
  for (let i = a.secondLap - 60; i < a.secondLap + 240; i += 6) worst = Math.max(worst, sp6(a, i) - sp6(a, i - 6));
  // 35 * (1 - 30/80) = 22 m/s^2 at 30 m/s: 1.1 m/s over six frames. A jump to the lap's 45 would read as 15.
  eq(worst < 2.5, true, `through the join the speed never rises faster than the physics allows (worst ${worst.toFixed(2)} m/s per six frames)`);
  eq(sp6(a, a.secondLap + 300) > 44, true, 'and it reaches the faster lap\'s speed');
  eq(a.finishStep < b.finishStep, true, `the faster candidate finishes sooner (${a.finishStep} against ${b.finishStep} steps)`);
});

// YOUR OWN BEST RUN IN THE PACK (Paul, 2026-10-12; data/bestrun.ts).
check('your best run is kept when faster, placed in a slot whole, and never set to melt out', async () => {
  const { placeRaceRecording } = await load('/src/sim/racelap.ts');
  const { doomOrder } = await load('/src/sim/packmelt.ts');
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const { loadBestRun, saveBestRun } = await load('/src/data/bestrun.ts');
  const dt = 1 / 120;
  const run = (speed, n) => ({ recording: { frames: Array.from({ length: n }, (_, i) => ({ x: 0, y: 0, z: -i * speed * dt, heading: 0 })) }, finishStep: n - 240, finishMs: ((n - 240) / 120) * 1000, secondLap: n - 240, rivalStep: n - 240 });
  eq(loadBestRun('maps/track2.json'), null, 'nothing stored: nothing seated');
  eq(saveBestRun('maps/track2.json', run(30, 6240)), true, 'a first finished race is kept');
  eq(saveBestRun('maps/track2.json', run(30, 6600)), false, 'a slower one is not');
  eq(saveBestRun('maps/track2.json', run(30, 6000)), true, 'a faster one replaces it');
  const back = loadBestRun('maps/track2.json');
  eq([back.finishStep, back.recording.frames.length], [5760, 6000], 'and comes back whole: the finish, and the cool-down after it');
  near(back.recording.frames[5759].z, -5759 * 30 * dt, 0.3, 'the frames are the drive (the codec keeps every second one and interpolates the rest)');
  const placed = placeRaceRecording(back, { lat: 2.4, back: 7 });
  const hold = placed.recording.frames.length - 6000;
  eq(hold > 0 && placed.finishStep === 5760 + hold, true, `a slot further back starts later and finishes later by the same ${hold} steps`);
  near(placed.recording.frames[0].x, 2.4, 1e-6, 'and sits in its slot');
  eq(doomOrder([-1, 20000, 25000, 22000, 21000], 2), [undefined, undefined, 0.84, 0.93, undefined], 'with its lap time read as -1, your best is never among the slowest set to melt');
  delete globalThis.localStorage;
});

// THE CLIMB AND THE RANKED ZONE (Paul, 2026-09-21; sim/racepace.ts has the argument).
check('the climb: top three advances, anything else is the same pack again, and nothing is lost', () => {
  const { applyRace, freshLadder, points, packPercentile, isClimb, CLIMB_RANKS, PODIUM, TIERS } = ladderMod;
  const order = ['a'];
  eq([CLIMB_RANKS, PODIUM, TIERS.map((_, i) => isClimb(i))], [3, 3, [true, true, true, false, false]], 'Snowflake, Frost and Ice climb; Glacier and Blizzard are ranked');
  const fresh = freshLadder();
  near(packPercentile(packRate(fresh)), 0.85, 1e-9, 'a newcomer: 200 icicles, a first pack slower than 85% of the board (measured newcomer pace)');
  const race = (l, position, extra = {}) => applyRace(l, 'a', { position, field: 6, dnf: false, ...extra }, order);
  eq([1, 2, 3].map((p) => points(race(fresh, p).to) - 200), [80, 50, 25], "the podium pays Paul's table");
  for (const p of [4, 5, 6]) {
    const o = race(fresh, p);
    eq([points(o.to), o.retry, o.eased, o.ladder.fails], [200, true, false, 1], `${p}th: nothing moves, a miss is counted, the same pack again`);
  }
  const melt = applyRace(fresh, 'a', { position: 6, field: 6, dnf: true }, order);
  eq([points(melt.to), melt.retry], [200, true], 'a melt or a quit is a miss too, and free');
  // Nobody is walled: every third miss on the run draws a slower pack, capped; a podium gives a step back.
  let l = { rating: 0.4, medals: {}, races: 9, tier: 1 };
  const seen = [];
  for (let i = 0; i < 18; i++) { const o = race(l, 5); seen.push(o.eased); l = o.ladder; }
  eq(seen.map((e) => (e ? 1 : 0)).join(''), '001001001001001000', 'a slower pack on the 3rd, 6th .. 15th miss, and then no more');
  eq([points(l.rating), l.ease, packRate(l)], [400, EASE_MAX, 0.25], 'eighteen misses: the icicles are untouched, the pack is 150 icicles easier and no easier than that');
  const back = race(l, 3);
  eq([back.retry, back.ladder.fails, back.ladder.ease, points(back.to)], [false, 0, 0.12, 420], 'a podium: paid in full, the count cleared, one step of the ease given back');
  eq(race({ rating: 0.299, medals: {}, races: 3 }, 1).promoted, 'Frost', 'and a promotion is a promotion');
});

check('ranked: Glacier and Blizzard risk icicles, never the rank, and the top is a fade not a wall', () => {
  const { applyRace, points, rankOf, heldRank } = ladderMod;
  const race = (l, position, extra = {}) => applyRace(l, 'a', { position, field: 6, dnf: false, ...extra }, ['a']);
  const g = { rating: 0.76, medals: {}, races: 40, tier: 3 };
  eq([1, 2, 3, 4, 5, 6].map((p) => points(race(g, p).to) - 760), [50, 30, 10, -5, -20, -35], "Glacier: the whole of Paul's row, losses and all");
  eq([race(g, 6).retry, race(g, 6).climb], [false, false], 'and a new pack every race: no retry up here');
  eq(points(applyRace(g, 'a', { position: 6, field: 6, dnf: true }, ['a']).to), 700, 'a melt would be -70: it stops at the line, because a rank is never lost');
  const low = race({ rating: 0.7, medals: {}, races: 40, tier: 3 }, 6);
  eq([points(low.to), low.toTier, rankOf(low.ladder)], [700, 3, 3], 'on the line, last place: still 700, still Glacier');
  eq([heldRank(0.28, 1), heldRank(0.86, 1), heldRank(0.5)], [1, 4, 2], 'the rank is the best reached, or the one the icicles say if that is higher');
  eq(race({ rating: 0.84, medals: {}, races: 40, tier: 3 }, 1).promoted, 'Blizzard', 'Glacier to Blizzard');
  // Past the fastest pack the gains fade; the losses do not.
  eq(points(race({ rating: 0.98, medals: {}, races: 50, tier: 4 }, 1, { margin: 0.2 }).to), 1030, 'a Blizzard win by a street at 980 pays in full');
  eq(points(race({ rating: 1.18, medals: {}, races: 50, tier: 4 }, 1, { margin: 0.2 }).to), 1205, 'at 1180 the same win is worth half');
  eq(points(race({ rating: 1.18, medals: {}, races: 50, tier: 4 }, 6).to), 1125, 'and last place still costs all 55');
  let l = { rating: 0.98, medals: {}, races: 50, tier: 4 };
  for (let i = 0; i < 200; i++) l = race(l, 1, { margin: 0.2 }).ladder;
  eq(points(l.rating) > 1340 && points(l.rating) <= 1380, true, `someone who wins EVERY race closes on 1380 and stops (${points(l.rating)})`);
  eq([topTaper(0.5), topTaper(0.98), Math.round(topTaper(1.38) * 1e6), topTaper(1.9)], [1, 1, 0, 0], 'the fade: none up to the fastest pack, all of it 400 icicles on');
  eq(ladderMod.packPercentile(packRate(l)), ladderMod.packPercentile(0.98), 'and the pack up there is still the fastest there is, not a faster one');
});

check('winning by a margin pays, by rank, and a veteran starts at Frost', () => {
  eq([0, 0.01, 0.05, 0.12, 0.3].map((m) => marginBonus(1, false, m)), [0, 10, 50, 120, 120], 'ten icicles for every 1% clear of second, capped at 120');
  eq([marginBonus(2, false, 0.2), marginBonus(1, true, 0.2)], [0, 0], 'only for a win, and not for a melt');
  eq(MARGIN_CAPS, [120, 40, 25, 15, 10], 'and it tapers with the rank, like the table it sits on');
  const { applyRace, freshLadder, points, TIERS } = ladderMod;
  const win = (margin) => applyRace(freshLadder(), 'a', { position: 1, field: 6, dnf: false, margin }, ['a']);
  eq([points(win(0).to), win(0).bonus, points(win(0.06).to), win(0.06).bonus], [280, 0, 340, 60], 'a win by a nose is the table; six percent clear is +60, and said so');
  eq(TIERS[win(0.12).toTier].name, 'Frost', 'a walkover is a whole rank: 200 + 80 + 120 = 400');
  // Paul drove a seeded veteran from 300 to 980 in three races under the first rules: handed the top, not climbing to it.
  let l = seededLadder(998);
  eq([l.rating, l.peak, l.races, l.seed, l.ease ?? 0], [0.3, 0.3, 0, 998, 0], 'seeded at 998: starts on the Frost line, with no ease - the game knows they are fast');
  eq(seededLadder(120).rating, 0.2, "a seed below a newcomer's 200 starts at 200");
  const gains = [];
  while (points(l.rating) < 850 && gains.length < 40) { const o = applyRace(l, 'a', { position: 1, field: 6, dnf: false, margin: 0.2 }, ['a']); gains.push(points(o.to) - points(o.from)); l = o.ladder; }
  eq(gains.slice(0, 2), [110, 110], 'winning everything by a street: 110 a race through Frost');
  eq(gains.length >= 6 && gains.length <= 9, true, `and Blizzard in ${gains.length} races, not three`);
  for (let i = 1; i < gains.length; i++) eq(gains[i] <= gains[i - 1], true, `each rank up pays less (${gains.join(', ')})`);
});

check('each track opens on a win on the one before it, and an old ladder keeps what it had', () => {
  const { applyRace, freshLadder } = ladderMod;
  const order = ['a', 'b', 'c', 'd', 'e', 'f'];
  const race = (l, track, position, dnf = false) => applyRace(l, track, { position, field: 6, dnf }, order);
  let n = freshLadder();
  eq([0, 1].map((i) => mapOpen(i, n, order)), [true, false], 'a newcomer has the first track');
  let o = race(n, 'a', 2);
  eq([mapOpen(1, o.ladder, order), o.unlocked], [false, null], 'second is not a win');
  o = race(o.ladder, 'a', 1);
  eq([mapOpen(1, o.ladder, order), o.unlocked], [true, 'b'], 'a win opens the next track, and the race that did it says so');
  n = o.ladder;
  for (let i = 0; i < 30; i++) n = race(n, 'a', 1).ladder;
  eq(mapOpen(2, n, order), false, 'winning the same track again opens nothing further');
  eq(mapOpen(2, race(n, 'b', 1).ladder, order), true, 'a win on the second opens the third');
  eq(race(race(n, 'b', 1).ladder, 'b', 4).ladder.medals.b, 'gold', 'a worse race later never takes a track back');
  eq(LEGACY_TRACK_RACES, [0, 0, 3, 8, 15, 25], 'the old rule, kept only to count what old ladders had');
  eq([legacyOpened({ rating: 0.4, medals: {}, races: 9 }), legacyOpened({ rating: 0.4, medals: {}, races: 2, finished: 2 })], [4, 2], 'nine races had opened four tracks; two had opened two');
  eq([0, 1, 2, 3, 4].map((i) => mapOpen(i, { rating: 0.4, medals: {}, races: 9, opened: 4 }, order)), [true, true, true, true, false], 'an old ladder keeps those four, and the fifth asks for a win on the fourth');
  eq(finishedOf({ rating: 0.4, medals: {}, races: 9 }), 9, 'a ladder stored before finishes were counted reads its races');
});

// A rolling lap's recording begins wherever that player crossed the line - measured
// up to 2.6m past the spawn and 9.1m to one side of it - and a slot was counted from
// there, so the front row could sit ahead of the gate (Paul saw it).
for (const slug of ['track2', 'track3', 'track6']) {
  check(`every ghost starts on the grid, never ahead of the player: ${slug}`, () => {
    const map = pub(`maps/${slug}.json`);
    const lap = standingLap(decodeGhost(String(pub(`tutors/${slug}_lap1.json`).blob)));
    for (const slot of [{ lat: -2.4, back: 0 }, { lat: 2.4, back: 3.5 }, { lat: -2.4, back: 14 }]) {
      const f = buildRaceRecording(lap, 3, undefined, slot, undefined, undefined, map.start).recording.frames;
      const d = { x: f[0].x - map.start.x, z: f[0].z - map.start.z };
      // Measured along the lap's own first metres, as the slot is.
      const b = f.find((q) => Math.hypot(q.x - f[0].x, q.z - f[0].z) >= 3);
      const len = Math.hypot(b.x - f[0].x, b.z - f[0].z);
      const along = (d.x * (b.x - f[0].x) + d.z * (b.z - f[0].z)) / len;
      eq(along <= 0.05, true, `slot ${JSON.stringify(slot)}: ${along.toFixed(2)}m ahead of the spawn is not on the grid`);
      // A lap recorded from a metre BEHIND the spawn keeps that metre: it is not an advantage.
      eq(along >= -slot.back - 1.5, true, `...and no further back than its row (${along.toFixed(2)}m)`);
      eq(Math.hypot(d.x, d.z) <= Math.hypot(slot.back, slot.lat) + 3.1, true, `...and beside the player, not across the road (${Math.hypot(d.x, d.z).toFixed(1)}m away)`);
    }
  });
}

// EVERY CUBE ON THE GRID HAS THE SAME ENGINE (Paul, 2026-09-21). A converted lap's
// launch was v = 35t, which the physics cannot do: the ghost was 70m up the road
// after two seconds to the real cube's 57m (measured), and at Blizzard that is the
// whole pack. Drive the real physics flat out from the line and hold the ghost to it.
for (const slug of ['track2', 'track3', 'track6']) {
  check(`a ghost given a launch never out-accelerates the real cube: ${slug}`, () => {
    const map = pub(`maps/${slug}.json`);
    const sys = createMapSystem(map);
    const st = createPlayerState(map.start);
    const from = { x: st.x, z: st.z };
    const ghost = standingLap(decodeGhost(String(pub(`tutors/${slug}_lap1.json`).blob))).frames;
    const gone = (f) => Math.hypot(f.x - ghost[0].x, f.z - ghost[0].z);
    for (let i = 1; i <= 180; i++) {
      stepPlayer(st, sys, { forward: 1, turn: 0, drift: false }, 1 / 120);
      if (i % 60) continue;
      const real = Math.hypot(st.x - from.x, st.z - from.z);
      // 1.5m of grace: the recorded line and a dead-straight one are not the same metres.
      eq(gone(ghost[i]) <= real + 1.5, true, `${i / 120}s in: ghost ${gone(ghost[i]).toFixed(1)}m, real cube ${real.toFixed(1)}m`);
      eq(gone(ghost[i]) >= real - 6, true, `...and not left behind either (${gone(ghost[i]).toFixed(1)}m against ${real.toFixed(1)}m)`);
    }
  });
}

// Fast players' best laps are rolling-start laps, and refusing them left the top
// ranks with packs of 3, 1 and 0 (measured). They are given the launch they skipped.
for (const slug of ['track2', 'track3', 'track6']) {
  check(`a rolling lap is given a standing start, and nothing else about it changes: ${slug}`, () => {
    const rec = decodeGhost(String(pub(`tutors/${slug}_lap1.json`).blob));
    eq(isRolling(rec), true, `the recorded lap is a rolling one (${openingSpeed(rec).toFixed(0)} m/s on its first frames)`);
    const st = standingLap(rec);
    eq(isRolling(st), false, `from rest now (${openingSpeed(st).toFixed(1)} m/s)`);
    const f = st.frames;
    const sp = (i) => Math.hypot(f[i].x - f[i - 1].x, f[i].z - f[i - 1].z) * 120;
    // player.ts: the push fades toward MAX_SPEED, dv = 35 (1 - v/80) dt. It was pinned here at 35t = 17.5, which no cube can do.
    near(sp(60), 80 * (1 - Math.exp(-35 * 0.5 / 80)), 0.6, 'half a second in, it is doing what the physics accelerates to: 15.7 m/s');
    // Over six frames, as an eye sees it: the handover is one frame at most half a step out.
    const sp6 = (i) => Math.hypot(f[i].x - f[i - 6].x, f[i].z - f[i - 6].z) * 20;
    // Half a step at 48 m/s is 0.2m, which reads as 4 m/s in a six-frame window: that much, once, is the join.
    for (let i = 12; i < 200; i++) eq(sp6(i) >= sp6(i - 6) - 5, true, `no lurch in the launch around frame ${i}`);
    const cost = (f.length - rec.frames.length) / 120;
    eq(cost > 0.3 && cost < 1.2, true, `the launch costs what a launch costs: ${cost.toFixed(2)}s`);
    eq(f[0].x === rec.frames[0].x && f[0].z === rec.frames[0].z, true, 'it starts where the lap started');
    eq(f[f.length - 1], rec.frames[rec.frames.length - 1], 'and ends as it was driven');
    // The path is the recorded one: every launch frame lies on the recorded polyline.
    let worst = 0;
    for (let i = 0; i < 150; i++) {
      let best = Infinity;
      for (let j = 0; j < 400; j++) {
        const a = rec.frames[j], b = rec.frames[j + 1];
        const dx = b.x - a.x, dz = b.z - a.z;
        const t = Math.max(0, Math.min(1, ((f[i].x - a.x) * dx + (f[i].z - a.z) * dz) / (dx * dx + dz * dz || 1)));
        best = Math.min(best, Math.hypot(f[i].x - (a.x + dx * t), f[i].z - (a.z + dz * t)));
      }
      worst = Math.max(worst, best);
    }
    eq(worst < 0.01, true, `never off the driven line (${worst.toFixed(4)}m)`);
    // In a race: its own launch for lap one, the lap as driven for the rest.
    const race = buildRaceRecording(st, 3, undefined, undefined, undefined, rec);
    eq(race.finishStep, st.frames.length + 2 * rec.frames.length, 'lap one from rest, laps two and three exactly as recorded');
  });
}

// itch serves uploads from a storage bucket: a URL ending in "/" is an object that
// does not exist there, where a web server would answer with index.html. The home
// button went to the bare folder from Grand Prix's page and was a 404 for every
// itch player. Invisible on the dev server and on CrazyGames, so it is pinned here.
{
  const { menuPath } = await load('/src/data/racemode.ts');
  check('home is index.html by name, never a bare folder', () => {
    const had = globalThis.location;
    const from = (pathname) => {
      globalThis.location = { pathname };
      return menuPath();
    };
    try {
      eq(from('/html/12345/race.html'), '/html/12345/index.html', "from Grand Prix's page on itch");
      eq(from('/html/12345/index.html'), '/html/12345/index.html', 'from the game page');
      eq(from('/race.html'), '/index.html', 'at a site root');
      eq(from('/'), '/index.html', 'from a folder URL, where the host allowed one');
      eq(from('/games/formula-ice/'), '/games/formula-ice/index.html', 'and from a nested one');
      for (const p of ['/html/1/race.html', '/', '/a/b/']) eq(from(p).endsWith('/'), false, `never ends in a slash (${p})`);
    } finally {
      globalThis.location = had;
    }
  });
}

// Who skips the menu on a first visit: everyone (Paul, 2026-09-19 - a desktop-on-CrazyGames
// exception was tried for a day and overruled). One function, so that if a review ever
// turns on the first screen again there is one line to change, and this says which.
{
  const { dropsFirstVisit } = await load('/src/data/trackselect.ts');
  const { racePath } = await load('/src/data/racemode.ts');
  check('a first visit starts in the first Grand Prix race, for everyone', () => {
    eq(dropsFirstVisit(), true, 'every device, every portal');
    const had = globalThis.location;
    globalThis.location = { pathname: '/html/12345/index.html' };
    try {
      eq(racePath('maps/track2.json'), '/html/12345/race.html?track=maps%2Ftrack2.json&mode=survival&unlock=all', "and it goes to Grand Prix's page, by file name, with everything that page asks for");
    } finally {
      globalThis.location = had;
    }
  });
}

check('who melts out of the pack is decided, not rolled', () => {
  const rule = { leadScale: 1.6, draftScale: 0.5, draftM: 14 };
  // The slowest laps go, slowest first; the rest are left alone.
  eq(doomOrder([19000, 21000, 20000, 22000, 18000], 2), [undefined, DOOM_AT[1], undefined, DOOM_AT[0], undefined], 'the two slowest, the slowest soonest');
  eq(doomOrder([19000, 21000, 20000, 22000, 18000], 0), [undefined, undefined, undefined, undefined, undefined], 'none from Ice up');
  eq(doomOrder([19000, 21000, 20000], 2).filter((x) => x !== undefined).length, 1, 'never so many that fewer than two are left racing');
  eq(doomOrder([19000, 21000], 2).filter((x) => x !== undefined).length, 0, 'a pack of two keeps both');
  const { packMeltOuts } = ladderMod;
  eq([0.2, 0.29, 0.3, 0.49, 0.5, 0.9].map((r) => packMeltOuts(r)), [2, 2, 1, 1, 0, 0], 'two at Snowflake, one at Frost, none from Ice');
  // The script, through the step: sitting on a flake the whole race, so the rule
  // alone would never melt it - and it still goes, at its share of the race.
  const at = (frac) => [{ x: 0, z: 0, progress: 90, finished: false, frac }];
  const doomed = [freshRacer(DOOM_AT[0])];
  const step = (frac) => stepPackMelt(doomed, at(frac), 100, [{ x: 0, y: 0, z: 0, taken: false }], rule, 1000, 20, 1.8 * 1.8, 1 / 120);
  step(0.5);
  eq(doomed[0].melt < 0.01, true, 'mid-race it is as frozen as its flakes keep it');
  step(DOOM_AT[0] - 0.11);
  near(doomed[0].melt, 0.5, 0.01, 'half gone halfway through its last stretch, refreeze or not');
  eq(doomed[0].out, false, 'and still racing');
  step(DOOM_AT[0] + 1 / 7000); // one step of a real race past the mark, which is how it is reached
  eq(doomed[0].out, true, 'out at its mark');
  eq(doomed[0].outProgress, 90, 'ranked by how far it got');
  eq(freshRacer(doomed[0].doomAt).doomAt, DOOM_AT[0], 'a restart of the same race sets the same cube to go');
  // Set to go is not free to go early: leading with no flakes for 30s of lap one.
  const early = [freshRacer(DOOM_AT[1])];
  for (let i = 0; i < 30 * 120; i++) stepPackMelt(early, [{ x: 0, z: 0, progress: 500, finished: false, frac: 0.2 }], 100, [], rule, 1000, 20, 1.8 * 1.8, 1 / 120);
  eq(early[0].out, false, 'a cube set to go late cannot melt out early on the rule alone');
});

check('drifting melts you, on top of where you are in the race', () => {
  const rule = { leadScale: 1.6, draftScale: 0.5, draftM: 14 };
  eq(meltScaleNow(1, false), 1, 'in the pack, gripping: the plain rate');
  eq(meltScaleNow(1, true), DRIFT_MELT_MULT, 'in the pack, sliding: twice as fast');
  // The two multiply: leading through a corner is the most expensive place to be.
  eq(meltScaleNow(meltScale(120, [100], rule).scale, true), 1.6 * DRIFT_MELT_MULT, 'leading and sliding');
  eq(meltScaleNow(meltScale(100, [110], rule).scale, true), 0.5 * DRIFT_MELT_MULT, 'drafting halves it again');
  // A full bar is MELT_FULL_S at scale 1, so the worst case still leaves time to reach a flake.
  near(20 / (1.6 * DRIFT_MELT_MULT), 6.25, 0.01, 'leading and sliding melts a full bar in 6.25s');
});

check('race flake rows sit on the road and come back after the delay', () => {
  const sys = createMapSystem(pub('maps/track2.json'));
  const trainer = { name: 't', timeMs: 1, rate: 1, recording: decodeGhost(String(pub('tutors/track2_lap1.json').blob)) };
  const lapDistance = buildLapDistance(sys.builtTrack, trainer);
  const rows = layoutRows(sys.builtTrack, lapDistance, Math.max(...lapDistance));
  eq(rows.length, 12, 'four rows of three');
  // The race's survival variant: no ramp across laps.
  const flat = createSurvival(sys.builtTrack, trainer, null, { flatMelt: true });
  flat.state.lap = 2;
  flat.step({ x: 1e6, z: 1e6, lastTrackQuery: null }, 1 / 120);
  eq(flat.state.meltRate, 1, 'lap three melts at lap one speed');
  for (const f of rows) {
    const i = findContainingSampleIndex(sys.builtTrack, f.x, f.z, f.y, 3);
    eq(i >= 0, true, `flake at ${f.x.toFixed(1)},${f.z.toFixed(1)} is over the road`);
  }
  const re = createRespawner(4);
  rows[0].taken = true;
  re.step(rows, 10);
  eq(rows[0].taken, true, 'still gone a moment later');
  re.step(rows, 13.9);
  eq(rows[0].taken, true, 'and just under the delay');
  re.step(rows, 14);
  eq(rows[0].taken, false, 'back after four seconds');
});

check('a race refill every few seconds on every track, and on every branch of a fork', () => {
  const counts = [];
  const climb = [];
  const CLIMB_EVERY_S = ruleForRank(0).rowEveryS;
  for (const t of TRACKS) {
    const pace = racePaceMs(t.url, t.medals.bronze);
    climb.push(rowFractions(pace, CLIMB_EVERY_S).length);
    const slug = t.url.split('/').pop().replace('.json', '');
    const sys = createMapSystem(pub(t.url.replace(/^\//, '')));
    const trainer = { name: 't', timeMs: 1, rate: 1, recording: decodeGhost(String(pub(`tutors/${slug}_lap1.json`).blob)) };
    const lapDistance = buildLapDistance(sys.builtTrack, trainer);
    const fr = rowFractions(pace);
    counts.push(fr.length);
    // The line is a refill too, so n rows cut the lap into n + 1 equal waits.
    const gapS = pace / 1000 / (fr.length + 1);
    eq(gapS >= 3.4 && gapS <= 3.9, true, `${t.name}: ${gapS.toFixed(2)}s between refills at a racing pace`);
    near(fr.at(-1), 1 - 1 / (fr.length + 1), 1e-9, `${t.name}: the last row is one whole gap before the line`);
    for (const layout of [fr, rowFractions(pace, CLIMB_EVERY_S)]) {
      const rows = layoutRows(sys.builtTrack, lapDistance, Math.max(...lapDistance), layout);
      eq(rows.length % 3, 0, `${t.name}: rows of three`);
      const perPath = sys.builtTrack.paths.map(() => 0);
      for (const f of rows) {
        const i = findContainingSampleIndex(sys.builtTrack, f.x, f.z, f.y, 3);
        eq(i >= 0, true, `${t.name}: flake at ${f.x.toFixed(1)},${f.z.toFixed(1)} is over the road`);
        perPath[sys.builtTrack.samples[i].pathIndex]++;
        eq(f.reach >= RACE_REACH_M, true, `${t.name}: a flake never reaches less than the narrow-road 1.8m`);
      }
      // A ROW IS THE SAME TARGET ON EVERY ROAD: its three flakes are spread over the
      // width they sit on, and together reach across 70-100% of it, wide or narrow.
      for (let r = 0; r < rows.length; r += 3) {
        const span = Math.hypot(rows[r + 2].x - rows[r].x, rows[r + 2].z - rows[r].z);
        const width = rows[r].reach >= RACE_REACH_M + 1e-6 ? rows[r].reach / (0.8 / 6) : null; // the road, read back off the reach
        if (width === null) continue; // narrow road: 1.8m each, and three of them all but fill it
        const covered = Math.min(width, 6 * rows[r].reach);
        eq(covered / width >= 0.7 && span < width, true, `${t.name}: a row reaches across ${((covered / width) * 100).toFixed(0)}% of a ${width.toFixed(0)}m road`);
      }
      // Two paths between the same two junctions are a fork: whichever you take, the same refills.
      sys.builtTrack.paths.forEach((a, i) =>
        sys.builtTrack.paths.forEach((b, j) => {
          if (j > i && a.from === b.from && a.to === b.to) eq(perPath[i], perPath[j], `${t.name}: both sides of the fork ${a.from} to ${a.to} carry the same flakes (${layout.length} rows)`);
        })
      );
      eq(rows.length >= layout.length * 3, true, `${t.name}: every row is laid`);
    }
  }
  eq(counts, [3, 3, 4, 3, 8, 6], 'from Ice: three or four rows on the short tracks, eight and six on the long two');
  eq(climb, [4, 4, 5, 4, 10, 7], 'in the climb: four or five on the short tracks, ten and seven on the long two');
  eq(racePaceMs('maps/unlisted.json', 20000), 16400, 'a track with no measured pace reads 0.82 of its trainer lap');
  eq([flakeReach(10), flakeReach(13.5), flakeReach(30)], [1.8, 1.8, 4], 'a flake reaches 1.8m on a narrow road and 2/15 of a wide one');
  eq(ruleForRank(1).rowEveryS, CLIMB_EVERY_S, 'Frost is in the climb too');
  eq(ruleForRank(2).rowEveryS, ruleForRank(4).rowEveryS, 'and Ice is where the rows thin out');
  eq(rowFractions(undefined).length, 4, 'a track with no trainer lap keeps four rows a lap');
});

check('wrong way: travelling against the road for a moment, not a spin, a slide or a stop', () => {
  const dt = 1 / 120;
  const run = (w, vx, vz, seconds) => {
    let on = false;
    for (let i = 0; i < Math.round(seconds * 120); i++) on = w.step(vx, vz, 0, 1, dt); // the road runs +z
    return on;
  };
  const w = createWrongWay();
  eq(run(w, 0, 30, 5), false, 'with the road: never');
  eq(run(w, 0, -30, WRONG_WAY_AFTER_S - 0.1), false, 'backwards for less than the hold (a spin passing through): not yet');
  eq(run(w, 0, -30, 0.2), true, 'held past it: the sign goes up');
  eq(run(w, 0, 0, 3), true, 'stopped facing it: still up');
  eq(run(w, 30, 0, 1), true, 'a slide across the road does not clear it');
  eq(run(w, 0, 30, WRONG_WAY_CLEAR_S - 0.1), true, 'nor a blink of forward travel');
  eq(run(w, 0, 30, 0.2), false, 'driving on with the road takes it down');
  eq(run(w, 30, -5, 5), false, 'sideways, drifting a little backwards: a slide, not a direction');
  eq(run(w, 0, -3, 5), false, 'creeping back off a wall, under the speed floor: parked');
  // REVERSING is never the wrong way (Paul, 2026-11-30): heading 0 faces -z in player.ts, so +z travel is backwards.
  const rev = (w, vz, heading, seconds) => { let on = false; for (let i = 0; i < Math.round(seconds * 120); i++) on = w.step(0, vz, 0, -1, dt, heading); return on; };
  const r = createWrongWay();
  eq(rev(r, 30, 0, 3), false, 'facing with the road (-z) and reversing against it: no sign');
  eq(rev(r, 30, Math.PI, 3), true, 'facing against the road and driving forward against it: the sign');
  eq(rev(r, 30, 0, 0.1), false, 'and reversing takes it down at once');
  run(w, 0, -30, 2);
  w.reset();
  eq(run(w, 0, 0, 1), false, 'a restart clears it');
  // Interrupted before the hold, twice: the two halves do not add up.
  run(w, 0, -30, WRONG_WAY_AFTER_S * 0.6);
  run(w, 30, 0, 0.1);
  eq(run(w, 0, -30, WRONG_WAY_AFTER_S * 0.6), false, 'two short spells do not add up to one long one');
});

check('wrong way: never on a trainer lap, almost always on the same lap driven backwards, on all six tracks', () => {
  for (const [mapFile, tutFile] of MAPS) {
    const sys = createMapSystem(pub(mapFile));
    const frames = decodeGhost(String(pub(tutFile).blob)).frames;
    const drive = (order) => {
      const w = createWrongWay();
      let hint = 0;
      let on = 0;
      for (let k = 1; k < order.length; k++) {
        const a = frames[order[k - 1]];
        const b = frames[order[k]];
        hint = followTrackIndex(sys.builtTrack, b.x, b.z, hint);
        const t = sys.builtTrack.samples[hint].tangent;
        if (w.step((b.x - a.x) * 120, (b.z - a.z) * 120, t.x, t.z, 1 / 120)) on++;
      }
      return on / (order.length - 1);
    };
    const forward = frames.map((_, i) => i);
    eq(drive(forward), 0, `${mapFile}: the trainer's own lap never reads as the wrong way`);
    const share = drive([...forward].reverse());
    eq(share > 0.9, true, `${mapFile}: the same lap backwards reads as the wrong way ${(share * 100).toFixed(0)}% of the time`);
  }
});

// --- Ghost codec -----------------------------------------------------------
check('ghost codec round-trips to the same frame count', () => {
  for (const [, tutFile] of MAPS) {
    const asset = pub(tutFile);
    const decoded = decodeGhost(String(asset.blob));
    eq(decoded.frames.length, asset.frameCount, `${tutFile}: decoded length`);
    const re = decodeGhost(encodeGhost(decoded).b64);
    eq(re.frames.length, decoded.frames.length, `${tutFile}: re-encode length`);
    // Position must survive the stride/re-expand within a hair.
    const a = decoded.frames[Math.floor(decoded.frames.length / 2)];
    const b = re.frames[Math.floor(re.frames.length / 2)];
    near(a.x, b.x, 0.5, `${tutFile}: midpoint x drifted`);
    near(a.z, b.z, 0.5, `${tutFile}: midpoint z drifted`);
  }
});

await Promise.all(pending);
await server.close();

const total = passed + failures.length;
if (failures.length) {
  console.error(`\n${failures.length}/${total} FAILED\n`);
  for (const f of failures) console.error(`  x ${f}\n`);
  process.exit(1);
}
console.log(`${passed}/${total} passed`);
