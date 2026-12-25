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
import { readFileSync, existsSync } from 'node:fs';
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
const { LEGACY_TRACK_RACES, TRACK_RANK, mapOpen, legacyOpened, legacyKept, finishedOf } = await load('/src/sim/racetracks.ts');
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
  eq([1, 2, 3, 4, 5, 6].map((p) => points(ratingDelta(p, 6, false))).join(','), '100,50,25,15,0,-5', 'the six-cube table');
  eq(points(ratingDelta(2, 6, true)), -15, 'melting out costs more than last');
  eq(points(ratingDelta(1, 5, false)), 100, 'a win is a win in a short field');
  eq(points(ratingDelta(5, 5, false)), -5, 'and last is last');
  // BY RANK: the higher you are, the less a place pays and the more it costs.
  const { TIERS } = ladderMod;
  const row = (rating) => [1, 2, 3, 4, 5, 6].map((p) => points(ratingDelta(p, 6, false, rating)));
  // Paul's numbers (2026-09-18), all five rows, pinned: a change here is a change to the game's economy.
  eq(TIERS.map((t) => `${row(t.from).join(' ')} / ${t.melt}`), [
    '100 50 25 15 0 -5 / -15',
    '100 40 20 5 -5 -10 / -30',
    '60 35 15 0 -10 -20 / -50',
    '50 30 10 -5 -20 -35 / -70',
    '40 25 5 -10 -35 -55 / -100',
  ], 'the table, by rank');
  eq(points(ratingDelta(4, 6, false, 0.2)), 15, 'fourth as a Snowflake: +15');
  eq(points(ratingDelta(4, 6, false, 0.75)), -5, 'fourth at Glacier costs');
  eq(points(ratingDelta(2, 6, false, 0.299)) > points(ratingDelta(2, 6, false, 0.3)), true, 'the row is the rank you started the race in');
  const rows = TIERS.map((t) => row(t.from));
  rows.forEach((r, t) => {
    for (let p = 1; p < 6; p++) eq(r[p] < r[p - 1], true, `${TIERS[t].name}: every place down pays less`);
    eq(TIERS[t].melt < r[5], true, `${TIERS[t].name}: melting out costs more than finishing last`);
    eq(points(ratingDelta(3, 6, true, TIERS[t].from)), TIERS[t].melt, `${TIERS[t].name}: and that is what a melt is charged`);
  });
  for (let t = 1; t < rows.length; t++) {
    // A win is 100 in Snowflake AND in Frost (Paul, 2026-12-04: one win is Frost, two more are Ice): the one place two ranks pay alike.
    for (let p = 0; p < 6; p++) eq(t === 1 && p === 0 ? rows[t][p] === rows[t - 1][p] : rows[t][p] < rows[t - 1][p], true, `${TIERS[t].name} place ${p + 1}: worth less than a rank below`);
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
  // (Tracks open on ranks again since 2026-12-04 - racetracks.ts, tested below.)
  const promoted = applyRace({ rating: 0.29, medals: {}, races: 0 }, 'a', { position: 1, field: 6, dnf: false }, order);
  eq(promoted.promoted, 'Frost', 'a win from 290 reaches Frost');
  eq(promoted.unlocked, ['b', 'c'], 'and Frost opens the next two tracks');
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
  const mapOpenAll = (l) => [0, 1, 2, 3, 4, 5].filter((i) => mapOpen(i, rankOf(l), l.kept)).length;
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
  eq([mapOpenAll(vet), rankOf(vet)], [3, 1], 'Frost, and the three tracks Frost opens');
  eq(seededLadder(250).rating, 0.25, 'a seed under Frost starts at the seed');
  eq(seededLadder(90).rating, 0.2, "and never under a newcomer's 200, however slow the seed");
  const startOf = (seed) => Math.min(300, Math.max(200, seed)); // 0048's start_icicles: the same rule, server side
  eq([998, 250, 90].map((x) => [startOf(x), points(seededLadder(x).rating)]), [[300, 300], [250, 250], [200, 200]], 'the server measures from where the client starts');
  const after = applyRace(vet, 'a', { position: 1, field: 6, dnf: false, margin: 0.2 }, order);
  eq([points(after.to) - 300, after.promoted], [TIERS[1].pays[0] + MARGIN_CAPS[1], null], "a veteran's first race, won by a street: Frost's win plus Frost's (tapered) extras, and not a rank in one go");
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
  eq([l.tracks.a.wins, l.tracks.a.bestPos, l.tracks.a.bestMs, l.tracks.a.icicles], [1, 1, 58000, 125], 'a win: best finish and best race both improve, the icicles add up');
  l = applyRace(l, 'a', { position: 2, field: 6, dnf: false, timeMs: 59000 }, order).ladder;
  eq([l.tracks.a.bestPos, l.tracks.a.bestMs], [1, 58000], 'a worse race does not overwrite a better one');
  l = applyRace(l, 'a', { position: 6, field: 6, dnf: true, timeMs: null }, order).ladder;
  eq([l.tracks.a.races, l.tracks.a.bestPos, l.tracks.a.bestMs, l.tracks.a.icicles], [4, 1, 58000, 125 + 40], 'a melt counts as a race, costs nothing in the climb (Frost by now: second was +40), and leaves the bests alone');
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
      eq(readFileSync(`${ROOT}vite.config.ts`, 'utf8').includes(`'packs/stage-1.json'`), true, 'the first-visit preload asks for stage one, where the drop lands now (the newcomer pack is the ranked race\'s)');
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
  eq([1, 2, 3].map((p) => points(race(fresh, p).to) - 200), [100, 50, 25], "the podium pays Paul's table");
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
  eq([0, 0.01, 0.05, 0.12, 0.3].map((m) => marginBonus(1, false, m)), [0, 10, 50, 100, 100], 'ten icicles for every 1% clear of second, capped at 100');
  eq([marginBonus(2, false, 0.2), marginBonus(1, true, 0.2)], [0, 0], 'only for a win, and not for a melt');
  eq(MARGIN_CAPS, [100, 40, 25, 15, 10], 'and it tapers with the rank, like the table it sits on');
  const { applyRace, freshLadder, points, TIERS } = ladderMod;
  const win = (margin) => applyRace(freshLadder(), 'a', { position: 1, field: 6, dnf: false, margin }, ['a']);
  eq([points(win(0).to), win(0).bonus, points(win(0.06).to), win(0.06).bonus], [300, 0, 360, 60], 'a win by a nose is the table; six percent clear is +60, and said so');
  eq([TIERS[win(0).toTier].name, points(win(0.12).to)], ['Frost', 400], 'any first win is Frost; a walkover is 200 + 100 + 100 = 400, the most a race pays');
  // Paul drove a seeded veteran from 300 to 980 in three races under the first rules: handed the top, not climbing to it.
  let l = seededLadder(998);
  eq([l.rating, l.peak, l.races, l.seed, l.ease ?? 0], [0.3, 0.3, 0, 998, 0], 'seeded at 998: starts on the Frost line, with no ease - the game knows they are fast');
  eq(seededLadder(120).rating, 0.2, "a seed below a newcomer's 200 starts at 200");
  const gains = [];
  while (points(l.rating) < 850 && gains.length < 40) { const o = applyRace(l, 'a', { position: 1, field: 6, dnf: false, margin: 0.2 }, ['a']); gains.push(points(o.to) - points(o.from)); l = o.ladder; }
  eq(gains.slice(0, 2), [140, 140], 'winning everything by a street: 140 a race through Frost (110 until a Frost win became 100)');
  eq(gains.length >= 6 && gains.length <= 9, true, `and Blizzard in ${gains.length} races, not three`);
  for (let i = 1; i < gains.length; i++) eq(gains[i] <= gains[i - 1], true, `each rank up pays less (${gains.join(', ')})`);
});

check('tracks open on ranks - Frost two, Ice two more, Glacier the last - and an old ladder keeps what it had', () => {
  const { applyRace, freshLadder, rankOf, points, TIERS } = ladderMod;
  const order = ['a', 'b', 'c', 'd', 'e', 'f'];
  const open = (l) => order.filter((_, i) => mapOpen(i, rankOf(l), l.kept)).join('');
  const race = (l, track, position, dnf = false) => applyRace(l, track, { position, field: 6, dnf }, order);
  eq(TRACK_RANK, [0, 1, 1, 2, 2, 3], 'the rank that opens each track');
  eq([0, 1, 2, 3, 4].map((rank) => order.filter((_, i) => mapOpen(i, rank)).join('')), ['a', 'abc', 'abcde', 'abcdef', 'abcdef'], 'by rank: one, three, five, six, six');
  eq([mapOpen(-1, 0), mapOpen(6, 2), mapOpen(6, 3)], [true, false, true], 'a track not in the list is open; a seventh would open with the last');
  // Paul, 2026-12-04: "win first race -> go to frost ... win next 2 races -> enough for Ice".
  let n = freshLadder();
  eq(open(n), 'a', 'a newcomer has the first track');
  let o = race(n, 'a', 4);
  eq([open(o.ladder), o.unlocked], ['a', []], 'off the podium opens nothing');
  o = race(n, 'a', 1);
  eq([TIERS[o.toTier].name, open(o.ladder), o.unlocked], ['Frost', 'abc', ['b', 'c']], 'the first race, won: Frost, and its two tracks, and the race that did it says so');
  o = race(o.ladder, 'b', 1);
  eq([TIERS[o.toTier].name, o.unlocked], ['Frost', []], 'one more win is not Ice yet');
  o = race(o.ladder, 'c', 1);
  eq([points(o.to), TIERS[o.toTier].name, open(o.ladder), o.unlocked], [500, 'Ice', 'abcde', ['d', 'e']], 'the second is: 300 + 100 + 100, and two more tracks');
  n = o.ladder;
  let wins = 0;
  while (rankOf(n) < 3 && wins < 20) { o = race(n, 'd', 1); n = o.ladder; wins++; }
  eq([wins, open(n), o.unlocked], [4, 'abcdef', ['f']], 'Glacier, four Ice wins on, opens the last');
  // Second places get there too, more slowly: the gate is the rank, not the win.
  n = freshLadder();
  for (let i = 0; i < 2; i++) n = race(n, 'a', 2).ladder;
  eq([points(n.rating), open(n)], [300, 'abc'], 'two seconds are Frost as well');
  // A rank is never lost, so neither is a track.
  const glacier = { rating: 0.7, medals: {}, races: 30, tier: 3 };
  eq(open(race(glacier, 'f', 6, true).ladder), 'abcdef', 'a melt at the Glacier line takes nothing back');
  // What the older rules had opened is kept, counted once on load (data/racemode.ts).
  eq(LEGACY_TRACK_RACES, [0, 0, 3, 8, 15, 25], 'the races-finished rule, kept only to count what old ladders had');
  eq([legacyOpened({ rating: 0.4, medals: {}, races: 9 }), legacyOpened({ rating: 0.4, medals: {}, races: 2, finished: 2 })], [4, 2], 'nine races had opened four tracks; two had opened two');
  eq(finishedOf({ rating: 0.4, medals: {}, races: 9 }), 9, 'a ladder stored before finishes were counted reads its races');
  eq(legacyKept({ rating: 0.25, medals: {}, races: 9 }, undefined, order), 4, 'never loaded since races opened tracks: the four they had opened');
  eq(legacyKept({ rating: 0.25, medals: { a: 'gold', b: 'gold', c: 'silver' }, races: 4 }, 0, order), 3, 'two wins under the win rule: three tracks');
  eq(legacyKept({ rating: 0.25, medals: { d: 'gold' }, races: 9 }, 4, order), 5, 'four from races finished and a win on the fourth: five');
  eq(legacyKept({ rating: 0.25, medals: { c: 'gold' }, races: 1 }, 0, order), 1, 'a gold further along opens nothing without the ones before it');
  const old = { rating: 0.25, medals: {}, races: 9, kept: 4 };
  eq([rankOf(old), open(old)], [0, 'abcd'], 'a Snowflake who had four tracks still has four');
  eq(open(race(old, 'a', 1).ladder), 'abcd', 'Frost gives them nothing new: they already hold its tracks');
  eq(race(old, 'a', 1).ladder.kept, 4, 'and what was kept rides along with the ladder');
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

// THE MENU'S THREE MODES (data/mode.ts, Paul 2026-12-22: "add a third toggle before 'Grand Prix', endless should be the
// first mode newcomers visit"). Endless is survival underneath: the game's mode must never come out as anything else.
{
  const M = await load('/src/data/mode.ts');
  check('menu modes: endless first and the default where it is open; underneath it is survival; a stored choice and a link still win', () => {
    const store = new Map();
    const had = [globalThis.localStorage, globalThis.location, globalThis.history];
    globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
    let address = null;
    globalThis.history = { replaceState: (_s, _t, url) => (address = String(url)) };
    const at = (search) => (globalThis.location = { search, href: 'http://localhost/index.html' + search, pathname: '/html/1/index.html' });
    try {
      eq(M.ENDLESS_OPEN, true, 'open, in every build since 2026-12-22');
      eq(readFileSync(`${ROOT}vite.config.ts`, 'utf8').includes(`const DROP_TO_ENDLESS = ${M.ENDLESS_OPEN};`), true, 'and the build file, which cannot import it, says the same: no Grand Prix pack is preloaded for a visitor dropped into endless');
      eq(M.menuModes(true, true).join(), 'endless,survival,trial', 'endless stands first on the switch');
      eq(M.MENU_MODES.join(), M.menuModes(true, M.GRAND_PRIX_OPEN).join(), 'and the switch has Grand Prix only where it is open (off on the dev server, GP=1 opens it)');
      eq(M.menuModes(true, false).join(), 'endless,trial', "itch's build: no Grand Prix on it");
      at('');
      eq(M.menuMode(), 'endless', 'someone who has never chosen sees endless');
      eq(M.currentMode(), 'survival', 'and the game underneath is survival, its default');
      store.set('webcube.mode', 'trial');
      eq(M.menuMode(), 'trial', 'a stored choice wins');
      M.setMode('endless');
      eq(store.get('webcube.mode'), 'endless', 'the switch stores endless');
      eq([M.menuMode(), M.currentMode()].join(), 'endless,survival', 'which the menu reads as endless and the game as survival');
      at('?mode=trial');
      eq([M.menuMode(), M.currentMode()].join(), 'trial,trial', 'a link outranks storage');
      M.setMode('endless');
      eq(address, 'http://localhost/index.html?mode=endless', 'and the switch rewrites the link, so it is not a no-op there');
      at('?mode=endless');
      store.set('webcube.mode', 'trial');
      eq([M.menuMode(), M.currentMode()].join(), 'endless,survival', 'back from an endless run: its own section, whatever was stored');
      eq(M.endlessPath(), '/html/1/index.html?track=maps/track2.json&mode=survival&endless=road', 'a run is a FILE beside this page, in survival, on the endless road');
      eq(M.firstRunPath('/html/1/race.html?x'), M.endlessPath(), 'and where the mode is open, a FIRST VISIT is dropped into one, not into the Grand Prix race it was handed');
    } finally {
      [globalThis.localStorage, globalThis.location, globalThis.history] = had;
    }
  });
}

// THE NOTCH IS COUNTED ONCE (2026-12-25): on itch a phone's 50px a side came off twice. The three variables are what
// ui/safearea.ts can correct; a rule that asks the browser itself is one it cannot.
check('css: the notch is read through --safe-*, never env() in a rule', () => {
  const css = readFileSync(`${ROOT}src/style.css`, 'utf8').replace(/\/\*[^]*?\*\//g, '') + readFileSync(`${ROOT}src/input/touchui.ts`, 'utf8');
  const rules = css.split('\n').filter((l) => l.includes('env(safe-area') && !l.trim().startsWith(':root {'));
  eq(rules.join(' | '), '', 'use var(--safe-l), var(--safe-r), var(--safe-b)');
});

// THE BUILD'S CSS IS NOT THE DEV SERVER'S (2026-12-25): the minifier wraps a list of selectors that holds a `:has()` in one
// `:is()`, which makes every selector in it as strong as the strongest, so `.a, .b:has(.c)` in one rule beat the later rule
// that undid it, in the build alone. The skins' grid sat 50px low on a phone and localhost never showed it.
check('css: a selector with :has() stands alone, never in a list', () => {
  const css = readFileSync(`${ROOT}src/style.css`, 'utf8').replace(/\/\*[^]*?\*\//g, '');
  const lists = [...css.matchAll(/([^{};]*:has\([^{};]*)\{/g)].map((m) => m[1].trim()).filter((sel) => {
    let depth = 0;
    return [...sel].some((c) => { if (c === '(') depth++; if (c === ')') depth--; return c === ',' && depth === 0; });
  });
  eq(lists.join(' | '), '', 'split these');
});

// DEV's `?ladder=reset` is a NEWCOMER (Paul, 2026-12-18: he reset and got the menu): it used
// to clear the rank ladder alone, which left the mark the first-visit drop reads.
{
  const { devNewcomer, firstVisitTrack } = await load('/src/data/trackselect.ts');
  check('dev reset: ?ladder=reset forgets every Grand Prix save, so the first-visit drop fires', () => {
    const store = new Map([['webcube.lastTrack', 'maps/track2.json'], ['webcube.stages', '{"cash":5}'], ['race.ladder.v1', '{}'], ['webcube.playerName', 'Paul']]);
    const had = [globalThis.localStorage, globalThis.location, globalThis.history];
    globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
    let address = null;
    globalThis.history = { replaceState: (_s, _t, url) => (address = String(url)) };
    try {
      globalThis.location = { href: 'http://localhost/index.html?mode=survival' };
      devNewcomer();
      eq(store.size, 4, 'no flag in the address: nothing is touched');
      eq(firstVisitTrack(), null, 'and a returning player gets the menu');
      globalThis.location = { href: 'http://localhost/index.html?ladder=reset&mode=survival' };
      devNewcomer();
      eq([...store.keys()].join(), 'webcube.playerName', 'the saves are gone; the name stays');
      eq(address, 'http://localhost/index.html?mode=survival', 'the flag leaves the address: a reload must not wipe again');
      eq(firstVisitTrack()?.url, 'maps/track2.json', 'so the drop sends them to the first track');
    } finally {
      [globalThis.localStorage, globalThis.location, globalThis.history] = had;
    }
  });
}

// THE FINISH CAMERA HOLDS THE CUBE WHERE IT IS ASKED, FROM AS FAR AS IT IS ASKED
// (render/finishcam.ts, finishaim.ts): the stage end screen wants the cube, hat and all, in
// the middle of the span between its standings and its band, and when that span is short the
// camera backs off until they fit. Sums, held here: Paul was sent a still where the result
// sat on top of the cube (2026-12-18). With nothing asked it is the old framing.
{
  const THREE = await import('three');
  const { createFinishCam } = await load('/src/render/finishcam.ts');
  const { aimCubeAt, cubePlace, pxPerMetre, BACK_MAX } = await load('/src/render/finishaim.ts');
  const shot = (ask) => {
    const cam = new THREE.PerspectiveCamera(75, 16 / 9, 0.1, 1000);
    const cube = new THREE.Object3D();
    cube.position.set(10, 2, -30);
    const fc = createFinishCam();
    fc.start(cam, cube, 0, -20);
    ask();
    for (let i = 0; i < 600; i++) fc.update(cam, cube, 0, -20, 1 / 60);
    cam.updateMatrixWorld();
    const y = (dy) => (1 - new THREE.Vector3(10, 2 + dy, -30).project(cam).y) / 2;
    return { at: y(0), metre: y(-0.5) - y(0.5) }; // where the cube's middle is, and the share of the window one metre of it covers
  };
  check('finish camera: the cube sits at the share of the screen that was asked for', () => {
    near(shot(() => aimCubeAt(null)).at, 0.838, 0.005, 'its own framing');
    near(shot(() => aimCubeAt(0.68)).at, 0.68, 0.005, 'between the standings and the band');
    near(shot(() => aimCubeAt(0.2)).at, 0.4, 0.005, 'never high in the window: the result is there');
    const near1 = shot(() => aimCubeAt(0.7, 1));
    const far = shot(() => aimCubeAt(0.7, 2));
    near(far.at, 0.7, 0.005, 'backed off, the cube is still where it was asked');
    near(far.metre / near1.metre, 0.5, 0.03, 'and from twice as far it is half the size');
    near(near1.metre, pxPerMetre(1), 0.012, "the page's sum for a metre on screen is the camera's");
    aimCubeAt(null);
  });
  check('finish camera: the cube and its hat fit the span they are given, on any window', () => {
    for (const h of [320, 546, 633, 720, 1080, 1440]) {
      for (const hat of [false, true]) {
        const wide = cubePlace(0.45 * h, 0.85 * h, h, hat); // a roomy span: 40% of the window
        eq(wide.back, 1, `${h}px, hat ${hat}: room enough, the camera stays put`);
        near(wide.top - 0.45 * h, 0.85 * h - wide.bottom, 0.5, 'as much air over the hat as under the cube');
        const tight = cubePlace(0.6 * h, 0.75 * h, h, hat); // 15% of it
        if (tight.back <= 1 && hat) throw new Error(`${h}px: a hat in 15% of the window must move the camera back`);
        if (tight.back > BACK_MAX) throw new Error('the camera backs off no further than BACK_MAX');
        if (tight.room < 0 || tight.top < 0.6 * h || tight.bottom > 0.75 * h) throw new Error(`${h}px, hat ${hat}: the cube must stay inside its span (room ${tight.room})`);
      }
    }
    if (cubePlace(100, 110, 600, true).room >= 0) throw new Error('a span of 10px cannot be fitted, and must say so');
  });
}

// ENDLESS, THE PROTOTYPE (sim/endless.ts, Paul 2026-12-19): ice is health and a hit takes what
// it touched. The chip rule, the rows (always a way through, on every track and every
// branch), close calls and the multiplier. The numbers are first guesses; the RULES are held.
{
  const { touching, squareOf, wedgeOf, SIZES, createEndless, HITS, CLOSE_ICE, DRIFT_ICE_PER_S, CLOSE_POINTS, DRIFT_POINTS } = await load('/src/sim/endless.ts');
  const { layoutObstacles, rowSpacing, level, blockedAt, outsideWall } = await load('/src/sim/endlessrows.ts');
  const { buildLapDistance } = await load('/src/sim/survival.ts');
  check('endless: the arrowheads are big, and still a point', () => {
    // Paul, 2026-12-19: "i also want the objects to be bigger now that we have arrowheads". Bigger, and still a point.
    for (const [hw, hl] of Object.values(SIZES)) if (hw * 2 < 0.8 || hw * 2 > 2.4 || hl <= hw) throw new Error(`an arrowhead ${hw * 2}m wide and ${hl * 2}m long: not a big sharp point`);
  });
  check('endless: a cube and an arrowhead touch only when no line runs between them', () => {
    const head = { x: 0, z: -5, tx: 0, tz: -1, hw: 0.4, hl: 0.6 }; // the road goes -z: the tip is at z = -4.4
    eq(JSON.stringify(wedgeOf(head)[0]), '[0,-4.4]', 'the tip faces whoever comes down the road');
    eq(touching(squareOf(0, -3.8, 0, -1, 0.5), wedgeOf(head)), false, 'a hand short of the tip');
    eq(touching(squareOf(0, -4, 0, -1, 0.5), wedgeOf(head)), true, 'on the tip');
    eq(touching(squareOf(0.7, -4.1, 0, -1, 0.5), wedgeOf(head)), false, 'beside the tip, the flank has not widened to it yet');
    eq(touching(squareOf(0.7, -5.2, 0, -1, 0.5), wedgeOf(head)), true, 'further in, the same line meets the flank');
    eq(touching(squareOf(1.0, -5.2, 0, -1, 0.5), wedgeOf(head)), false, 'and a metre out clears the base');
  });
  for (const [mapFile, , trainer] of SURVIVAL_MAPS) {
    const track = buildTracks(mapPaths(pub(mapFile)));
    check(`endless rows on ${mapFile}: always a way through, denser with the distance, clear of the flakes`, () => {
      const lapDistance = buildLapDistance(track, trainer);
      const lapMetres = Math.max(...lapDistance);
      let before = 0;
      const bendRows = [[], []]; // rows in a bend, lap 0 and far into a run: 1 where a blade stands against the outside wall
      for (const lap of [0, 6000, 15000, 45000].map((m) => Math.ceil(m / lapMetres))) { // it hardens by the metre: laps this far into a run
        const obs = layoutObstacles(track, lapDistance, lapMetres, lap);
        eq(JSON.stringify(layoutObstacles(track, lapDistance, lapMetres, lap)), JSON.stringify(obs), `lap ${lap}: the same road every run`);
        if (obs.length <= before && lap > 0) throw new Error(`lap ${lap}: ${obs.length} obstacles, not more than lap before (${before})`);
        before = obs.length;
        const sides = obs.filter((o) => o.wall).map((o) => o.wall);
        if (!sides.includes(1) || !sides.includes(-1)) throw new Error(`lap ${lap}: one wall is never shut`);
        const rows = new Map();
        for (const o of obs) rows.set(o.row, [...(rows.get(o.row) ?? []), o]);
        for (const [at, row] of rows) {
          const s = track.samples[at];
          const c2 = s.right.x ** 2 + s.right.z ** 2, across = (o) => ((o.x - s.x) * s.right.x + (o.z - s.z) * s.right.z) / c2; // metres along `right`, which is how they are laid
          const spans = row.map((o) => [across(o) - o.hw, across(o) + o.hw]).sort((p, q) => p[0] - q[0]);
          let edge = -s.width / 2, widest = 0;
          for (const [a, b] of spans) { widest = Math.max(widest, a - edge); edge = Math.max(edge, b); }
          widest = Math.max(widest, s.width / 2 - edge);
          if (widest < 3) throw new Error(`lap ${lap}, sample ${at}: the widest gap is ${widest.toFixed(2)}m on a ${s.width}m road`);
          // THERE IS NO CORRIDOR ALONG A WALL: every row has a blade standing against one, the cube is put on its road side,
          // and none stands past the edge.
          const flush = row.filter((o) => o.wall && Math.abs(Math.abs(across(o)) + o.hw - s.width / 2) < 1e-6);
          // ...except the OUTSIDE WALL OF A BEND early in a run: a cube that never lifts runs wide onto it (Paul, 2026-12-21, watching newcomers).
          const outer = outsideWall(track, at);
          if (flush.length === 0 && !outer) throw new Error(`lap ${lap}, sample ${at}: no blade stands against a wall on a straight: the corridor is open`);
          if (outer && (lap + 1) * lapMetres <= 3000 && flush.some((o) => o.wall === outer)) throw new Error(`lap ${lap}, sample ${at}: a blade against the outside wall of a bend in the first 3km`);
          if (outer) bendRows[lap > 0 ? 1 : 0].push(flush.some((o) => o.wall === outer) ? 1 : 0);
          for (const o of flush) if (o.wall * Math.sign(across(o)) * ((-o.tz) * s.right.x + o.tx * s.right.z) <= 0) throw new Error('a wall blade thinks the wall is on its other side');
          if (spans[0][0] < -s.width / 2 - 1e-6 || spans[spans.length - 1][1] > s.width / 2 + 1e-6) throw new Error(`lap ${lap}, sample ${at}: an obstacle stands in the wall`);
        }
      }
      if (bendRows[1].length && !bendRows[1].includes(1)) throw new Error('far into a run no blade ever stands against the outside wall of a bend: the corridor is open for good');
      const first = layoutObstacles(track, lapDistance, lapMetres, 1);
      const cleared = layoutObstacles(track, lapDistance, lapMetres, 1, [{ x: first[0].x, z: first[0].z }]);
      eq(cleared.length, first.filter((o) => Math.hypot(o.x - first[0].x, o.z - first[0].z) >= 3.5).length, 'nothing stands on a snowflake');
    });
  }
  check('endless: it hardens by the metre, gradually, and the first 3km are as they were', () => {
    // Paul, 2026-12-21: a blade more on EVERY row from the second pass of the road was a wall at 6km. No step anywhere now.
    eq(level(0), 0, 'level 0 at the start'); eq(level(3000), 0, 'and for 3km');
    eq(level(10000), 1, 'what lap one was at 5km, at 10km');
    for (const lanes of [5, 6, 7, 8]) for (const h of [0, 0.5, 0.99]) eq(blockedAt(lanes, 0, h), Math.round(lanes * 0.3), `${lanes} lanes at level 0: the count the first lap always had`);
    let last = blockedAt(7, 0, 0.5);
    for (let m = 0; m <= 60000; m += 250) {
      const lv = level(m), mean = [0.05, 0.15, 0.25, 0.35, 0.45, 0.55, 0.65, 0.75, 0.85, 0.95].reduce((sum, h) => sum + blockedAt(7, lv, h), 0) / 10;
      if (mean < last - 1e-9) throw new Error(`${m}m: fewer blades than 250m before`);
      if (mean - last > 0.11) throw new Error(`${m}m: ${(mean - last).toFixed(2)} blades a row more than 250m before: a step`);
      if (rowSpacing(lv) > rowSpacing(level(Math.max(0, m - 250))) + 1e-9) throw new Error(`${m}m: rows further apart than before`);
      for (const h of [0, 0.99]) if (blockedAt(7, lv, h) > 6) throw new Error('a row with no lane left');
      last = mean;
    }
    if (rowSpacing(level(60000)) >= rowSpacing(0) || last <= 2.1) throw new Error('a long run must end up closer and fuller than it began');
  });
  // THE ICE BAR IS THE ONE UPGRADE; other bonuses are effects of what is worn (sim/endlessperks.ts). With nothing bought
  // and nothing worn the run is exactly the run.
  const perks = await load('/src/sim/endlessperks.ts');
  eq([[0, 0, 150], [0, 0, 149], [1, 0, 5000], [0, 1, 5000]].map((x) => perks.shopNews(...x)).join(), 'true,false,false,false', 'the pointer to the shop: a newcomer with the coins for a first upgrade, and nobody else');
  check('endless: health is the one upgrade, 300 points and 30 more a level, capped at 450; effects of worn cosmetics add up; the road pays by the metre and the rest by its points; with nothing bought the run is the same', () => {
    const { HP, hpOf, BAR_LEVELS, BAR_PRICES, COIN_POINTS, boostsOf, NO_BOOSTS, barPrice, buyBar, coinsFor, cleanLevel } = perks;
    eq(JSON.stringify(boostsOf(0)), JSON.stringify(NO_BOOSTS), 'level 0 and nothing worn is exactly no boost');
    for (const k of Object.keys(NO_BOOSTS)) eq(NO_BOOSTS[k], 1, k + ' is exactly 1');
    eq([0, 1, 2, 3, 4, 5, 99].map((l) => hpOf(boostsOf(l).bar)).join(), '300,330,360,390,420,450,450', 'Paul: 300 to start, 30 more an upgrade; whatever a save says it stops at the last level');
    eq(hpOf(1 / HITS), 100, 'a hit is 100 points');
    eq([0, 1, 2, 3, 4, 5].map((l) => Math.ceil(boostsOf(l).bar * HITS - 1e-9)).join(), '3,4,4,4,5,5', 'the hits a full bar takes: the first upgrade buys a fourth, the fourth a fifth');
    eq([hpOf(CLOSE_ICE), HP], [12, 300], 'a close call gives 12 back');
    const FULL = boostsOf(BAR_LEVELS).bar;
    eq(boostsOf(BAR_LEVELS).closeIce, 1, 'and the bar is all a level buys');
    const worn = boostsOf(2, [{ closeCash: 0.05 }, { closeCash: 0.05, combo: 0.05 }, { driftIce: 0.1 }]);
    near(worn.closeCash, 1.1, 1e-9, 'two things worn with the same effect add up');
    near(worn.combo, 1.05, 1e-9, 'each effect on its own number');
    near(worn.driftIce, 1.1, 1e-9, 'ice back included');
    near(worn.bar, boostsOf(2).bar, 1e-9, 'and none of them is the bar');
    // A pass beside a blade, with and without.
    const pass = (boosts, spent = 0) => {
      const run = createEndless();
      run.reset(boosts);
      run.state.ice -= spent / HITS;
      const [hw, hl] = SIZES[1];
      run.obstacles.push({ x: 1.4, y: 0, z: -20, tx: 0, tz: -1, hw, hl, kind: 1, row: 0, alive: true, passed: false, lon: NaN });
      const p = { x: 0, z: 0, heading: 0, vx: 0, vz: -60, boost: 0 };
      for (let i = 0; i < 80; i++) { p.z += p.vz / 120; run.step(p, -p.z, 1 / 120); }
      return run;
    };
    const plain = pass(undefined, 1), none = pass(boostsOf(0), 1);
    eq(none.state.ice, plain.state.ice, 'nothing bought: the same ice, to the last digit');
    eq(none.state.score, plain.state.score, 'and the same score');
    const top = boostsOf(BAR_LEVELS, [{ closeIce: 0.5, combo: 0.25 }]);
    const big = pass(top);
    near(big.state.ice, FULL, 1e-9, 'a full bar of five levels holds 450 points');
    near(big.edge(), 1, 1e-9, 'and a full bar is a full-size cube, never a bigger one: the cube drives as it did');
    near(pass(top, 1).state.ice, FULL - 1 / HITS + CLOSE_ICE * 1.5, 1e-9, 'a hit still costs a third of ONE cube; an effect of +50% ice gives half as much again');
    if (pass(top, 1).state.mult <= plain.state.mult) throw new Error('a combo effect builds the multiplier faster');
    eq(plain.state.closeWon, CLOSE_POINTS * 60 / 80, 'what close calls won is counted, for a cash effect');
    // COINS FROM THE FINAL SCORE, as before, but the road driven UNDER high speed pays a fifth (sim/highspeed.ts).
    const run = { score: 20000, fastWon: 12000, slowWon: 0, closeWon: 5000, driftWon: 3000, picked: 0 };
    eq(coinsFor(run, NO_BOOSTS), 20000 / COIN_POINTS, 'a run at high speed: a coin per COIN_POINTS points, exactly what it paid before');
    eq(coinsFor({ ...run, fastWon: 0, slowWon: 12000 }, NO_BOOSTS), (8000 + 12000 * 0.2) / COIN_POINTS, 'the same score with its road under high speed: the road pays a fifth');
    eq(coinsFor({ ...run, score: 20900 }, NO_BOOSTS), Math.floor(20900 / COIN_POINTS), 'what else scored (a landing) pays in full');
    eq(coinsFor(run, boostsOf(0, [{ closeCash: 0.1 }])), Math.floor((20000 + 500) / COIN_POINTS), 'a cash effect pays on what close calls scored');
    eq(coinsFor(run, boostsOf(0, [{ driftCash: 0.2 }])), Math.floor((20000 + 600) / COIN_POINTS), 'or on what drifts scored');
    eq(coinsFor({ score: 0, fastWon: 0, slowWon: 0, closeWon: 0, driftWon: 0, picked: 0 }, top), 0, 'nothing for nothing');
    eq(coinsFor({ ...run, picked: 27 }, NO_BOOSTS), 100 + 27, '27 off the road are 27 on top, whatever the score');
    // BUYING THE BAR.
    eq(BAR_PRICES.length, BAR_LEVELS, 'a price per level');
    for (let i = 1; i < BAR_PRICES.length; i++) if (BAR_PRICES[i] <= BAR_PRICES[i - 1]) throw new Error('each level costs more than the last');
    eq(buyBar(0, BAR_PRICES[0] - 1), null, 'short of cash: refused');
    eq(JSON.stringify(buyBar(0, 1000)), JSON.stringify({ level: 1, cash: 1000 - BAR_PRICES[0] }), 'one level, for its price');
    eq(barPrice(BAR_LEVELS), null, 'no price past the cap');
    eq(buyBar(BAR_LEVELS, 1e9), null, 'and no sale');
    eq([cleanLevel(99), cleanLevel(-3), cleanLevel('x'), cleanLevel(2.9)].join(), [BAR_LEVELS, 0, 0, 2].join(), 'a save is read back as a whole level within the cap');
  });
  // THE RANKS (sim/endlessranks.ts): read off the best score alone.
  const ranks = await load('/src/sim/endlessranks.ts');
  check('endless ranks: the six settled lines, reached ON the line, never past the top, and a broken save is a newcomer', () => {
    const { RANKS, standingOf } = ranks, at = (n) => standingOf(n).rank.name;
    eq(RANKS.map((r) => `${r.name} ${r.from}`).join(), 'Snowflake 0,Frost 5000,Ice 15000,Glacier 40000,Avalanche 80000,Blizzard 120000', 'the lines Paul settled');
    eq([0, 4999, 5000, 14999, 15000, 40000, 79999, 80000, 119999, 120000, 5e6].map(at).join(), 'Snowflake,Snowflake,Frost,Frost,Ice,Glacier,Glacier,Avalanche,Avalanche,Blizzard,Blizzard', 'a rank begins on its line');
    const s = standingOf(8600);
    eq([s.next.name, s.next.from].join(), 'Ice,15000', 'what the next one asks is said whole');
    near(s.share, 8600 / 15000, 1e-9, 'and the bar is the score out of that');
    eq([standingOf(130000).next, standingOf(130000).share].join(), ',1', 'the top is full and asks for nothing');
    eq([NaN, -5, undefined].map(at).join(), 'Snowflake,Snowflake,Snowflake', 'no score is the first rank');
    for (const r of RANKS) if (!existsSync(`${ROOT}src/assets/ranks/${r.id}.svg`)) throw new Error(`no badge for ${r.id}: node scripts/makeranks.mjs`);
  });
  // THE END SCREEN'S NUMBERS (sim/endlessstats.ts): a bar per thing that scored, against the best ever done of it.
  const stats = await load('/src/sim/endlessstats.ts');
  check('endless end: each bar is measured against its own best, a beaten best fills it and marks the old one; the rows\' coins add up to the run\'s', () => {
    const { barOf, split, rowsOf, bestsAfter, noBests } = stats;
    near(barOf(50, 200).fill, 0.25, 1e-9, 'a quarter of the best is a quarter of the bar');
    eq(barOf(50, 200).isBest, false, 'and no best');
    eq(barOf(50, 200).mark, null, 'nor a mark');
    const beat = barOf(300, 200);
    eq(beat.fill, 1, 'a beaten best fills the bar');
    near(beat.mark, 2 / 3, 1e-9, 'with the old one marked where it now stands');
    eq(barOf(10, 0).isBest, true, 'a first run is a best');
    eq(barOf(10, 0).mark, null, 'with no old one to mark');
    eq(barOf(0, 0).fill, 0, 'nothing done is an empty bar');
    eq(barOf(0, 0).isBest, false, 'and not a best');
    eq(barOf(200, 200).isBest, false, 'equalling it is not beating it');
    eq(split(10, [1, 1, 1]).reduce((a, b) => a + b, 0), 10, 'a split adds up');
    eq(split(7, [0, 0, 0]).join(), '0,0,0', 'nothing to share by: nothing shared');
    const run = { score: 18450, metres: 3120.4, closeCalls: 23, drifts: 9, closeWon: 4100, driftWon: 2350, fastS: 31.6, fastMetres: 2600, fastWon: 10000, slowWon: 2000, picked: 65, grabbed: 33 };
    const old = { score: 24000, metres: 3900, closeCalls: 19, drifts: 14, fastS: 50, grabbed: 40 };
    const parts = perks.coinParts(run, perks.NO_BOOSTS), coins = perks.coinsFor(run, perks.NO_BOOSTS);
    const rows = rowsOf(run, old, coins, parts);
    eq(rows.map((r) => r.id).join(), 'metres,fastS,closeCalls,drifts,grabbed', 'road, high speed, close calls, drifts, coins');
    eq([rows[4].value, rows[4].coins, rows[4].detail].join(), '33,65,', 'how many coins, against the best; what they were worth beside it; no points');
    eq(coins, Math.floor((18450 - 2000 * 0.8) / 200) + 65, 'the run pays its score, less four fifths of what its slow road scored, and what the coins off the road are worth');
    eq(rows.reduce((a, r) => a + r.coins, 0), coins, 'the rows\' coins are the run\'s coins');
    eq(rows[0].coins, 12, 'the road at the slow rate: 12,000 points, a fifth, 12 coins');
    eq(rows[1].coins, 40, 'and high speed ADDED 40: the other four fifths of the 10,000 it covered');
    eq(rows.reduce((a, r) => a + r.points, 0), 18450, 'and their points its score');
    eq(rows[0].points, 12000, 'the road scored what the others did not');
    eq(rows[1].detail, '2,600 m', 'high speed says the road covered at it, not points');
    eq(stats.shown('fastS', 31.6), '0:32', 'its time in minutes and seconds');
    eq(stats.shown('fastS', 125), '2:05', 'past a minute too');
    eq(stats.shown('metres', 3120.4), '3,120 m', 'a distance in metres');
    eq(rows[2].isBest, true, '23 close calls beat 19');
    eq(rows[0].isBest, false, '3,120m did not beat 3,900m');
    eq(rows[1].isBest, false, 'nor 32s at high speed 50s');
    const after = bestsAfter(run, old);
    eq([after.score, after.metres, after.closeCalls, after.drifts, after.fastS, after.grabbed].join(), '24000,3900,23,14,50,40', 'each best is kept on its own');
    eq(bestsAfter(run, noBests()).metres, 3120, 'a first run sets them all');
    eq(bestsAfter(run, noBests()).fastS, 32, 'the time at high speed too');
  });
  check('endless: A HIT PAYS NO CLOSE CALL, on the blade that cut or on its neighbours in the row', () => {
    // Paul, 2026-12-21: "sometimes i got close calls even if i hit the object, shouldnt happen". A blade is a wedge, half as wide
    // at its middle as at its base, and the close call was judged at the middle: a cube beside the tip was paid, then met the base.
    const pass = (heads, x = 0) => {
      const run = createEndless();
      run.obstacles.push(...heads.map(([hx, z, kind, row]) => ({ x: hx, y: 0, z, tx: 0, tz: -1, hw: SIZES[kind][0], hl: SIZES[kind][1], kind, row, alive: true, passed: false, lon: NaN })));
      const p = { x, z: 0, heading: 0, vx: 0, vz: -60, boost: 0 }, seen = [];
      for (let i = 0; i < 100 && !run.state.over; i++) { p.z += p.vz / 120; seen.push(...run.step(p, -p.z, 1 / 120).map((e) => e.kind)); }
      return seen.join();
    };
    // 1.3m to the side of the biggest blade: clear of it at its middle (0.55m of blade and 0.5m of cube), into its base (1.1m and 0.5m).
    eq(pass([[1.3, -20, 2, 0]]), 'hit', 'beside the tip and then into the base: a hit, and no close call first');
    eq(pass([[1.7, -20, 2, 0]]), 'close', 'a tenth of a metre clear of the base all the way: a close call');
    // Two blades in one row, the cube into the first and 1.05m of air from the second.
    eq(pass([[0.4, -20, 0, 0], [2.0, -20, 0, 0]]), 'hit', 'the neighbour of a blade that cut pays nothing');
    eq(pass([[2.0, -20, 0, 0], [-2.0, -20, 2, 0]]), 'close,close', 'between two blades of a row, clear of both: both pay');
    eq(pass([[0.4, -20, 0, 0], [2.0, -30, 0, 7]]), 'hit,close', 'and the next row pays as ever');
    // A small blade and a long one in a row: the long one's base is 0.7m further on, and a hit there must still void the small one's.
    eq(pass([[1.9, -20, 0, 0], [-1.3, -20, 2, 0]]), 'hit', 'clear of the short blade, then into the long one\'s base: no close call from the short one');
  });
  check('endless: a hit takes a slab, slows and resets the multiplier, and the cube keeps its line; near passes and drifts build it and give ice back; with no ice left the run ends', () => {
    const drive = (lateral, speed = 30, spent = 0, kind = 1, y) => { // `spent`: hits' worth of ice already gone, a fraction allowed
      const run = createEndless();
      run.state.ice = 1 - spent / HITS;
      const [hw, hl] = SIZES[kind];
      const head = { x: lateral, y: 0, z: -20, tx: 0, tz: -1, hw, hl, kind, row: 0, alive: true, passed: false, lon: NaN };
      run.obstacles.push(head);
      const p = { x: 0, y, z: 0, heading: 0, vx: 0, vz: -speed, boost: 0 };
      const seen = [];
      for (let i = 0; i < 160 && !run.state.over; i++) { p.z += p.vz / 120; seen.push(...run.step(p, -p.z, 1 / 120).map((e) => ({ ...e }))); }
      return { run, p, seen, head };
    };
    // THE SCORE IS TRAFFIC RACER'S: road gained pays, and more the faster it is covered.
    const miss = drive(6);
    eq(miss.seen.length, 0, 'six metres clear: nothing happens');
    near(miss.run.state.score, 40, 0.5, '40 metres at 30 m/s are 40 points');
    near(drive(6, 60).run.state.score, 160, 1, 'and at twice the speed a metre is worth twice (and twice as many are covered)');
    const close = drive(1.4, 60); // a hand of air between the cube and the arrowhead's base
    eq(close.seen.map((e) => e.kind).join(), 'close', 'a pass with half a metre of air is a close call');
    eq(close.run.state.mult, 1.5, 'which builds the multiplier');
    eq(close.seen[0].points, CLOSE_POINTS * 60 / 80, 'and pays its points by its speed, at the multiplier it found');
    eq([80, 120].map((v) => drive(1.4, v).seen[0].points).join(), `${CLOSE_POINTS},${CLOSE_POINTS}`, 'in full from the game\'s top speed up');
    if (close.run.state.score <= drive(6, 60).run.state.score + CLOSE_POINTS * 60 / 80) throw new Error('and the metres after it are worth more');
    eq(drive(1.4, 39).seen.length, 0, 'going past slower than 40 is not one');
    // "A tiny bit easier" (Paul, 2026-12-21): 1.2m of air counts, where it took less than 1.0. Not 1.5.
    eq(drive(0.75 + 0.5 + 1.1, 60).seen.length, 1, '1.1m of air is a close call now');
    eq(drive(0.75 + 0.5 + 1.3, 60).seen.length, 0, 'and 1.3m is still a plain pass');
    eq(close.seen[0].ice, 0, 'on a whole cube it gives no ice, and says so (the bar is not lit for nothing)');
    near(drive(1.4, 60, 1).seen[0].ice, CLOSE_ICE, 1e-9, 'on a chipped one it says what it gave');
    // ONLY A CLOSE CALL GIVES ICE BACK, a little, and never past a whole cube.
    eq(close.run.state.ice, 1, 'a whole cube stays whole');
    near(drive(1.4, 60, 1).run.state.ice, 2 / 3 + CLOSE_ICE, 1e-9, 'a chipped one gets a little back');
    if (Math.round(1 / HITS / CLOSE_ICE) < 8) throw new Error('a hit is bought back too cheaply: "slightly"');
    // THREE HITS, ONE PRICE: tip or flank, anywhere on the face, a hit costs a third. THE BLADE GOES THROUGH AND TAKES A
    // SLAB off the side it was on: the cube is slowed and keeps its line (it used to be shoved aside and moved off the flank).
    const skim = drive(0.4); // the tip a tenth of a metre inside the cube's right edge
    eq(skim.seen.length, 1, 'one hit, not one on every step of the way through');
    near(skim.seen[0].lost, 1 / 3, 1e-9, 'a tip a tenth from the edge costs a third, like any hit');
    near(skim.seen[0].cut, 1 / 3, 1e-9, 'and the slab that leaves is a third of the cube: what it cost');
    eq(skim.seen[0].side, 1, 'off the cube\'s right');
    eq(skim.seen[0].flank, false, 'by the tip');
    near(skim.run.state.ice, 2 / 3, 1e-9, 'off the ice');
    eq(skim.run.state.mult, 1, 'and the multiplier is gone');
    eq(skim.head.alive, true, 'the arrowhead stands');
    near(-skim.p.vz, 30 * (1 - 0.7 / 3), 0.1, 'the cube is slowed by about a quarter');
    eq(skim.p.vx, 0, 'and NOT shoved aside');
    eq(skim.p.x, 0, 'nor moved off the flank: it keeps its line');
    eq(drive(-0.4).seen[0].side, -1, 'a tip on the left takes the left');
    near(drive(0).run.state.ice, 2 / 3, 1e-9, 'dead centre costs the same third');
    const flank = drive(0.75); // the tip is clear of the face; the flank widens into the cube's corner
    eq(flank.seen[0].flank, true, 'a flank touched with the tip clear is a hit too');
    near(flank.run.state.ice, 2 / 3, 1e-9, 'at the same price');
    eq(flank.seen.length, 1, 'once, though the cube goes on through it');
    eq(flank.p.x, 0, 'on its line');
    const second = drive(0.3, 30, 1);
    eq(second.run.state.over, false, 'the second hit is survived');
    near(second.run.state.ice, 1 / 3, 1e-9, 'with a third of the cube left');
    near(second.seen[0].cut, 0.5, 1e-9, 'a cube already cut once is split in HALF: the same ice is half of what it has');
    const third = drive(0.3, 30, 2);
    eq(third.run.state.over, true, 'the third ends the run');
    eq(third.run.state.ice, 0, 'with nothing left on the bar');
    near(third.seen[0].cut, 1, 1e-9, 'the whole of what was left');
    const patched = drive(0.3, 30, 1.8); // 40% left: a third, and some won back
    eq(patched.run.state.over, false, 'ice won back counts: 40% takes a hit');
    near(patched.run.state.ice, 0.4 - 1 / 3, 1e-9, 'and leaves what is over');
    eq(drive(0.3, 30, 2.1).run.state.over, true, 'under a third, the next hit ends it');
    eq(drive(0, 30, 0, 1, 12.5).seen.length, 0, 'an arrowhead on the level below a bridge is not hit from the bridge');
    eq(drive(0, 30, 0, 1, 0.5).seen.length, 1, 'and on the same level it is');
    // A DRIFT THAT PAID gives ice back too, by how much boost it bought, and pays its points the same way.
    const run = createEndless();
    if ('refreeze' in run) throw new Error('snowflakes are back: only close calls and drifts give ice');
    const dr = { x: 0, z: 0, heading: 0, vx: 0, vz: -30, boost: 0 };
    for (let i = 0; i < 120; i++) run.step(dr, 0, 1 / 120);
    eq(run.state.score, 0, 'a second with no road gained scores nothing, whatever the speed');
    // It pays WHEN IT IS LET GO, by THE NEW ROAD IT SLID OVER AND HOW FAST, and whether or not an earlier boost is still running.
    let gone = 0;
    const drift = (seconds, speed, forward = 1) => { // slides the whole time, `forward` of it down the road
      Object.assign(dr, { vz: -speed, wasDrifting: true, driftHeld: 0, driftWork: 0 });
      for (let i = 0; i < Math.round(seconds * 120); i++) { dr.driftHeld += 1 / 120; dr.driftWork += 1 / 120; gone += (speed * forward) / 120; run.step(dr, gone, 1 / 120); }
      dr.wasDrifting = false;
      return run.step(dr, gone, 1 / 120).map((e) => ({ ...e }));
    };
    run.state.ice = 0.5;
    near(drift(1.3, 80)[0].points, DRIFT_POINTS, 1, 'the slide that buys the longest boost, at top speed, pays in full, and no more for sliding on');
    near(run.state.ice, 0.5 + DRIFT_ICE_PER_S * 0.8, 1e-9, 'and gives a little ice back, by the boost it bought');
    if (DRIFT_ICE_PER_S * 0.8 > 2 * CLOSE_ICE || DRIFT_ICE_PER_S * 0.8 < CLOSE_ICE / 2) throw new Error('the longest drift should give about what a close call gives');
    if (DRIFT_POINTS >= CLOSE_POINTS) throw new Error('and pays less than one: there are many more of them');
    run.state.ice = 1;
    eq(run.step(dr, gone, 1 / 120).length, 0, 'once, not on every step of its boost');
    dr.boost = 0.6; // the first boost is still running
    near(drift(0.5, 80)[0].points, DRIFT_POINTS * (0.5 / (0.8 / 0.65)) * 1.25, 1.5, 'a second drift let go while the first boost runs still pays, at the multiplier the first built');
    eq(run.state.drifts, 2, 'and is counted');
    eq(drift(0.2, 80).length, 0, 'a tap that bought no boost pays nothing');
    // "long drifts can bring way too much points. perhaps cap it to the max drift boost" (Paul, 2026-12-22).
    const at = run.state.mult;
    near(drift(3, 80)[0].points, DRIFT_POINTS * at, 1, 'a 3s slide pays what the slide that fills the boost pays');
    // SLOW DRIFTS WERE A BREAK (Paul, 2026-12-24: 162 of them at a crawl, a 5x combo, tons of points, circles on the spot).
    const farm = (speed, forward) => { const g = createEndless(), p = { x: 0, z: 0, heading: 0, vx: 0, vz: -speed, boost: 0 }; g.state.ice = 1 / 3; let m = 0; for (let i = 0; i < 60 * 120; i++) { const t = (i / 120) % 1.6; if (t < 1 / 240) p.driftHeld = p.driftWork = 0; p.wasDrifting = t < 1.3; if (p.wasDrifting) { p.driftHeld += 1 / 120; p.driftWork += 1 / 120; } m += (speed * forward) / 120; g.step(p, m, 1 / 120); } return g.state; };
    const spin = farm(35, 0), slow = farm(25, 1), fast = farm(75, 1);
    eq([spin.score, spin.drifts, spin.mult].join(), '0,0,1', 'a minute of drifting in circles, or backwards, is worth nothing at all');
    near(spin.ice, 1 / 3, 1e-9, 'and gives no health');
    if (slow.score > fast.score / 12) throw new Error(`a minute of drifts at 25 (${Math.round(slow.score)}) is worth too much beside one at 75 (${Math.round(fast.score)})`);
    if (slow.mult > 1.5) throw new Error(`and holds a combo of ${slow.mult}`);
    eq(fast.mult, 5, 'where at speed the combo builds as it did');
    eq(run.state.ice, 1, 'and a whole cube stays whole');
    near(run.edge(), 1, 1e-9, 'a whole cube is full size');
    run.state.ice = 1 / 3;
    near(run.edge(), 0.69, 0.005, 'after two hits the cube is still 69% as wide');
  });
}

// THE ENDLESS ROAD (sim/endlessroad.ts, Paul 2026-12-19): not a circuit, a sequence drawn by
// chance that repeats by a plain shift, with the game putting the cube back one sequence at
// the far seam (core/roadloop.ts). What a drawing cannot show is held here: it leaves and
// comes back to its heading and height, it never tangles, BOTH SIDES OF THE SEAM ARE THE
// SAME ROAD as far as the eye reaches, what stands on it agrees across the seam, and THE REAL
// PHYSICS, steered by the game's own bot, goes round twice and is put back twice.
{
  const { buildRoad, draw, walk, tangle, SEED, VIEW_M } = await load('/src/sim/endlessroad.ts');
  const { lineTrainer } = await load('/src/sim/roadline.ts');
  const { createRoadLoop, seams } = await load('/src/core/roadloop.ts');
  const { takeCoins } = await load('/src/sim/endlesscoins.ts');
  const road = buildRoad();
  const sys = createMapSystem(road.map);
  const built = sys.builtTrack;
  const S = built.samples, n = S.length;
  const { from, to } = seams(built, road);
  // Every vertex of everything that floats along the road, with all its shader may push it by, against the space over the road: rails and
  // a metre, up to 14m. 39 of 6,294 reached into it: `clear` did not ask about the stretch a thing was stood beside (render/roadscenery.ts).
  {
    const THREE = await import('three'), { jumpSpans } = await load('/src/sim/jump.ts'), { tunnelSpans } = await load('/src/render/roadtunnel.ts'), { buildRoadScenery } = await load('/src/render/roadscenery.ts');
    check('nothing of the endless world lies on its road, or hangs over it', () => {
      const skip = jumpSpans(built, road).map((j) => [j.open, j.end]), low = S.slice(from, to + 1).reduce((a, s) => Math.min(a, s.y), Infinity);
      const all = buildRoadScenery(new THREE.Scene(), built, road, from, to, low - 16, tunnelSpans(from, to, skip), skip).filter((b) => b.mat.type !== 'MeshBasicMaterial'); // the hoops go round it
      const C = 20, grid = new Map(), key = (x, z) => Math.floor(x / C) * 100003 + Math.floor(z / C), v = new THREE.Vector3(), c = new THREE.Vector3();
      for (let i = 0; i < n; i += 2) for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) { const k = key(S[i].x + dx * C, S[i].z + dz * C); (grid.get(k) ?? grid.set(k, []).get(k)).push(S[i]); }
      let things = 0;
      const bad = [];
      for (const [kind, b] of all.entries()) {
        const g = b.low ?? b.geo, look = b.mat.userData, P = g.getAttribute('position');
        g.computeBoundingSphere();
        for (const m of b.at) {
          const scale = m.getMaxScaleOnAxis(), far = g.boundingSphere.radius * scale * 1.2 + 37;
          things++;
          c.copy(g.boundingSphere.center).applyMatrix4(m);
          if (!S.some((s, i) => i % 40 === 0 && Math.hypot(s.x - c.x, s.z - c.z) < far)) continue;
          const on = () => {
            for (let k = 0; k < P.count; k++) for (let a = 0; a < (look.spin ? 8 : 1); a++) {
              const cos = Math.cos(a * 0.7854), sin = Math.sin(a * 0.7854), y = P.getY(k), push = scale * (2 * (look.wobble ?? 0) + (look.swim ?? 0) + (look.sway ?? 0) * y * y);
              v.set(P.getX(k) * cos - P.getZ(k) * sin, y, P.getX(k) * sin + P.getZ(k) * cos).applyMatrix4(m);
              for (const s of grid.get(key(v.x, v.z)) ?? []) {
                const dx = v.x - s.x, dz = v.z - s.z, dy = v.y - s.y;
                if (Math.abs(dx * s.tangent.x + dz * s.tangent.z) <= 1 && dy < 14 && dy + (look.climb ?? 0) > -1 && Math.abs(dx * s.right.x + dz * s.right.z) < s.width / 2 + 1 + push) return true;
              }
            }
            return false;
          };
          if (on()) bad.push(kind);
        }
      }
      if (things < 5500) throw new Error(`only ${things} things stand along it: the world has been emptied`);
      eq(bad.join(), '', 'the kinds that do');
    });
  }
  check('the endless road is a sequence that repeats: drawn by chance, it leaves, and ends as it began', () => {
    eq(road.seed, SEED, 'the shipped seed draws a road that needs no second try');
    eq(JSON.stringify(draw(SEED)), JSON.stringify(road.pieces), 'and draws the same road every time');
    const end = walk(road.pieces, 5).pop(), before = walk(road.pieces, 5).slice(-3)[0];
    if (Math.hypot(road.shift.x, road.shift.z) < 1400) throw new Error('its end is not far from its start: copies would meet');
    near(end.y, 0, 1e-6, 'it ends at the height it began');
    near(Math.atan2(-(end.x - before.x), -(end.z - before.z)), 0, 1e-6, 'pointing the way it began');
    near(end.w, 24, 1e-6, 'as wide as it began');
    eq(tangle(road.pieces), null, 'and never meets itself or its copies except a level apart');
    // Funky, and in no order (his words): several helixes, switchbacks, waves, twists, dives, more than one width.
    const P = road.pieces;
    if (P.filter((p) => Math.abs(p.turn ?? 0) >= 360).length < 4) throw new Error('fewer than four helixes');
    if (!P.some((p) => Math.abs(p.turn ?? 0) >= 720)) throw new Error('no helix of two turns or more');
    if (P.filter((p) => p.roll).length < 3 || P.filter((p) => p.twist).length < 2) throw new Error('not enough waves and twists');
    if (!P.some((p) => Math.abs(p.turn ?? 0) > 140 && Math.abs(p.turn) < 200)) throw new Error('no switchback');
    if (new Set(P.map((p) => p.width)).size < 3) throw new Error('one width all the way');
    if (Math.min(...P.map((p) => p.width)) < 18 || Math.max(...P.map((p) => p.width)) < 28) throw new Error('the road was asked to be wider');
    let usable = 0;
    for (let seed = 1; seed <= 40; seed++) if (!tangle(draw(seed))) usable++;
    if (usable < 20) throw new Error(`only ${usable} seeds of 40 draw a road that does not tangle: the moves have changed`);
  });
  check('the endless road: both sides of each seam are the same road, as far as the eye reaches', () => {
    const period = to - from;
    for (const k of [-900, -400, -100, -3, 0, 5, 200, 700]) {
      const a = S[from + k], b = S[to + k];
      if (!a || !b) throw new Error(`the road is not built ${k / 2}m from its seams`);
      near(b.x - a.x, road.shift.x, 0.3, `${k / 2}m from the seam: one shift apart`);
      near(b.z - a.z, road.shift.z, 0.3, `${k / 2}m from the seam: one shift apart`);
      near(b.y, a.y, 0.1, 'at one height');
      near(b.width, a.width, 0.1, 'one width');
      near(b.right.y, a.right.y, 0.02, 'one bank');
    }
    // Anything of the copy ahead or behind that is within sight of somewhere the cube can be must be built.
    const cell = 60, grid = new Map();
    S.forEach((s, i) => { if (i % 4) return; const k = `${Math.floor(s.x / cell)},${Math.floor(s.z / cell)}`; grid.set(k, [...(grid.get(k) ?? []), s]); });
    const builtAt = (x, z) => { for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) for (const s of grid.get(`${Math.floor(x / cell) + dx},${Math.floor(z / cell) + dz}`) ?? []) if (Math.hypot(s.x - x, s.z - z) < 3) return true; return false; };
    const here = [];
    for (let i = from; i <= to; i += 40) here.push(S[i]);
    for (const dir of [-1, 1]) for (let i = from; i <= to; i += 20) {
      const x = S[i].x + dir * road.shift.x, z = S[i].z + dir * road.shift.z;
      if (here.some((s) => Math.hypot(s.x - x, s.z - z) < VIEW_M) && !builtAt(x, z)) throw new Error(`${((i - from) / 2).toFixed(0)}m into the copy ${dir > 0 ? 'ahead' : 'behind'} is within ${VIEW_M}m of the road and is not there`);
    }
    if (period * 0.5 < 4000) throw new Error('a sequence is shorter than was asked');
  });
  check('the endless road, built: never near itself except a level apart, never too steep, walls whole', () => {
    const cell = 32, grid = new Map();
    S.forEach((s, i) => { if (i % 2) return; const k = `${Math.floor(s.x / cell)},${Math.floor(s.z / cell)}`; grid.set(k, [...(grid.get(k) ?? []), i]); });
    let stacked = 0, steepest = 0;
    for (let i = 0; i < n; i += 2) {
      const s = S[i], gx = Math.floor(s.x / cell), gz = Math.floor(s.z / cell);
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) for (const j of grid.get(`${gx + dx},${gz + dz}`) ?? []) {
        if (Math.abs(i - j) * 0.5 < 110) continue;
        if (Math.hypot(S[j].x - s.x, S[j].z - s.z) >= (s.width + S[j].width) / 2 + 4) continue;
        const apart = Math.abs(S[j].y - s.y);
        if (apart < 9) throw new Error(`at ${(i * 0.5).toFixed(0)}m the road is ${apart.toFixed(1)}m above or below itself at ${(j * 0.5).toFixed(0)}m`);
        stacked++;
      }
      if (i + 2 < n) steepest = Math.max(steepest, Math.abs(S[i + 2].y - s.y) / Math.hypot(S[i + 2].x - s.x, S[i + 2].z - s.z));
    }
    eq(stacked > 500, true, 'it does pass over itself: the helixes');
    if (steepest > 0.4) throw new Error(`a grade of ${(steepest * 100).toFixed(0)}%`);
    eq(S.filter((s) => s.leftWallOpen || s.rightWallOpen).length, 0, 'no wall is missing: the spline did not fold');
  });
  // THE JUMPS (sim/jump.ts, Paul 2026-12-21): a ramp, a gap, a wide landing OFF TO ONE SIDE; a thrown stone in the air; a
  // landing that is nailed, slightly missed, or missed altogether. Held here with the real physics on the real road.
  // The first jump had its landing dead ahead behind a long straight and he found it "way too easy... practically
  // impossible to fail": what is held now is that leaving STRAIGHT is a fall, and that a turn of the wheel on the ramp lands.
  const { createJumpRun } = await load('/src/core/endlessjump.ts');
  const { jumpSpans, GRAVITY, PERFECT_DEG } = await load('/src/sim/jump.ts');
  const { LIP_GRADE, GAP_M, BEND, PAD_M } = await load('/src/sim/endlessroad.ts');
  const spans = jumpSpans(built, road), span = spans[0];
  const bearing = (i) => Math.atan2(-S[i].tangent.x, -S[i].tangent.z) * 180 / Math.PI, turned = (a, b) => ((b - a + 540) % 360) - 180;
  check('the jumps: several a sequence, unevenly apart, each a ramp, a gap and A PAD turned off to one side, left and right in turn, WITH A TURN STRAIGHT AFTER IT', () => {
    if (spans.length < 2) throw new Error(`${spans.length} jump in the sequence: one in the middle was "predictable"`);
    const lips = spans.map((j) => (j.lip - from) * 0.5), gaps = [...lips.slice(1).map((m, k) => m - lips[k]), road.period - lips[lips.length - 1] + lips[0]];
    if (Math.max(...gaps) - Math.min(...gaps) < 300) throw new Error(`the jumps are evenly apart (${gaps.map((g) => g.toFixed(0)).join(', ')}m)`);
    spans.forEach((j, k) => {
      const lip = S[j.lip], land = S[j.land], grade = lip.tangent.y / Math.hypot(lip.tangent.x, lip.tangent.z);
      near(grade, LIP_GRADE, 0.015, 'the lip leaves at the grade it was built to');
      near(Math.hypot(land.x - lip.x, land.z - lip.z), GAP_M, 2, 'the gap is as long as it says');
      near(land.y, S[j.clear].y, 0.3, 'the landing is level with the foot of the ramp');
      if (lip.y - land.y < 5) throw new Error(`the lip is ${(lip.y - land.y).toFixed(1)}m above the landing: no drop`);
      // "too much space given to make/land the jump... right now it looks like a plane landing strip" (it was 200m long, 40 to 56m wide)
      if (land.width > 38) throw new Error(`the landing is ${land.width.toFixed(0)}m wide: a pad, not a strip (it was 28m until a first-time driver missed it four times in four)`);
      const back = -j.side * turned(bearing(j.land), bearing(j.land + 2 * (PAD_M + 70)));
      if (back < 40) throw new Error(`70m past the pad the road has turned ${back.toFixed(0)} degrees: "the jump, then almost directly a turn"`);
      eq(j.side, k % 2 ? -1 : 1, 'left, then right');
      for (let i = j.clear + 10; i <= j.lip; i += 10) near(turned(bearing(j.lip), bearing(i)), 0, 0.6, `the ramp is straight (${((j.lip - i) * 0.5).toFixed(0)}m before the lip)`);
      for (let i = j.land; i < j.land + 2 * PAD_M - 30; i += 20) near(turned(bearing(j.lip), bearing(i)), j.side * BEND, 0.8, `the pad lies ${BEND} degrees to one side of the ramp (${((i - j.land) * 0.5).toFixed(0)}m in)`);
      near(turned(bearing(j.lip), bearing(j.lip + 12)), 0, 1, 'and the line does not turn until it is past the lip: the ramp gives no help');
    });
    const loop = createRoadLoop(built, road, sys.reattach, () => {});
    for (const lap of [0, 3]) for (const o of loop.lay(lap)) for (const j of spans) if (o.row >= j.clear && o.row <= j.end) throw new Error(`lap ${lap}: an arrowhead stands on a jump, ${((o.row - j.lip) * 0.5).toFixed(0)}m from the lip`);
  });
  // A cube set down `back` metres before the lip at `speed`, its line `aim` degrees TOWARD THE LANDING'S SIDE of the ramp's and its nose `nose` degrees off its line.
  const straight = () => ({ forward: 1, turn: 0, drift: false });
  const fly = (speed, aim = 0, nose = 0, input = straight, back = 4, pace = undefined, j = span) => {
    const s0 = S[j.lip - back * 2], flat = Math.hypot(s0.tangent.x, s0.tangent.z), road0 = Math.atan2(-s0.tangent.x / flat, -s0.tangent.z / flat);
    const st = createPlayerState(road.map.start), line = road0 + j.side * aim * Math.PI / 180;
    Object.assign(st, { x: s0.x, y: s0.y + 0.5, z: s0.z, heading: line + nose * Math.PI / 180, vx: -Math.sin(line) * speed, vz: -Math.cos(line) * speed, glide: true, pace, lastTrackQuery: sys.reattach(s0.x, s0.z, s0.y) });
    const jumps = createJumpRun(built, [j], { award: () => 0, call() {}, knock() {}, chime() {} });
    const out = { st, air: 0, down: null, fell: false, path: [], settle: 0, left: null };
    for (let k = 0; k < 120 * 8 && !out.fell; k++) {
      stepPlayer(st, sys, input(st, j), 1 / 120);
      out.fell = jumps.step(st);
      if (st.air && !out.left) out.left = { v: Math.hypot(st.vx, st.vz), vy: st.air.vy, off: turned(bearing(j.lip), Math.atan2(-st.vx, -st.vz) * 180 / Math.PI) * j.side };
      if (st.air) { out.air++; out.path.push(st.x, st.y, st.z); }
      if (out.left && !st.air && !out.down) out.down = { ...jumps.last, index: st.lastTrackQuery.index, v: Math.hypot(st.vx, st.vz), settle: st.landing };
      if (out.down && st.landing) out.settle++;
      if (out.down && !st.landing) break;
    }
    return out;
  };
  check('a jump: at top speed, a second and a half in the air, a thrown stone, and a perfect landing for the cube that left on the landing\'s line', () => {
    const j = fly(80, BEND);
    if (!j.down || j.fell) throw new Error('a cube sent off the lip along the landing\'s line at top speed did not land');
    const secs = j.air / 120;
    if (secs < 1.3 || secs > 1.65) throw new Error(`${secs.toFixed(2)}s in the air: he asked for about 1.5`);
    eq(j.down.grade, 'perfect', `on the landing's line (${j.down.skew.toFixed(1)} degrees off it)`);
    if (j.down.index < span.land) throw new Error('it came down before the road begins');
    near(j.down.settle, 0.15, 0.01, 'and it has its steering back at once');
    near(j.down.v, j.left.v, 0.5, 'with the speed it left with');
    // a parabola: the second difference of its height is gravity, every step
    for (let k = 2; k < j.air - 1; k++) near((j.path[k * 3 + 1] - 2 * j.path[k * 3 - 2] + j.path[k * 3 - 5]) * 14400, -GRAVITY * (j.left.v / 80) ** 2, 1e-6, 'it falls as a stone does, under the gravity its launch speed set');
    // THE POP: the lip kicks. It leaves steeper than the ramp is (11 degrees), tops out more than 6m over the lip, and comes down harder than a stone off the ramp alone would (22 m/s).
    const top = Math.max(...Array.from({ length: j.air }, (_, k) => j.path[k * 3 + 1])) - S[span.lip].y;
    if (top < 6) throw new Error(`the flight tops out ${top.toFixed(1)}m over the lip: the lip has no kick ("missing a pop")`);
    if (j.down.hard < 26) throw new Error(`it comes down at ${j.down.hard.toFixed(0)} m/s: a landing with no weight`);
    console.log(`     (a jump at 80 m/s: ${secs.toFixed(2)}s in the air, ${((j.down.index - span.lip) * 0.5).toFixed(0)}m, down at ${j.down.hard.toFixed(0)} m/s; the same arc at 1.6 times in ${(fly(128, BEND, 0, straight, 4, 1.6).air / 120).toFixed(2)}s)`);
  });
  check('a jump: nothing the player does in the air changes the flight', () => {
    const still = fly(80, BEND), busy = fly(80, BEND, 0, (st) => (st.air ? { forward: -1, turn: 1, drift: true } : straight()));
    eq(busy.air, still.air, 'the same time in the air');
    for (let k = 0; k < still.path.length; k++) near(busy.path[k], still.path[k], 1e-9, 'the same path, steering, braking and drifting all the way');
    near(busy.down.skew, still.down.skew, 1e-9, 'and the same landing');
  });
  check('a jump missed costs a hit, not the run: the cube is stood back on the pad it missed, on the road, slower than any landing', () => {
    for (const j of spans) for (const [v, pace] of [[80, undefined], [128, 1.6]]) {
      const out = fly(v, 0, 0, straight, 4, pace, j), st = out.st;
      if (!out.fell) throw new Error('it did not fall');
      createJumpRun(built, [j], { award: () => 0, call() {}, knock() {}, chime() {} }).back(st);
      st.lastTrackQuery = sys.reattach(st.x, st.z, st.y - 0.5) ?? st.lastTrackQuery; // core/roadloop.ts `seat`
      if (st.air || st.landing) throw new Error('it is still in the air');
      const at = st.lastTrackQuery.index, top = 80 * (pace ?? 1), sp = Math.hypot(st.vx, st.vz);
      if (at < j.land + 2 || at > j.land + 12) throw new Error(`put back ${((at - j.land) * 0.5).toFixed(0)}m into the pad: he asked for its edge`);
      near(sp, top * 0.7, 0.5, 'at seven tenths of what it can do there');
      // And it DRIVES from there: a second of the real physics, straight on, and it is on the road, further on, not in the air.
      for (let k = 0; k < 120; k++) { stepPlayer(st, sys, straight(), 1 / 120); if (st.air) throw new Error('it left the road again'); }
      const s1 = S[st.lastTrackQuery.index], c = Math.hypot(s1.right.x, s1.right.z), across = ((st.x - s1.x) * s1.right.x + (st.z - s1.z) * s1.right.z) / c;
      if (st.lastTrackQuery.index < at + 60) throw new Error('a second later it has not moved on');
      if (Math.abs(across) > s1.width / 2 + 1.6) throw new Error(`a second later it is ${across.toFixed(1)}m across a road ${s1.width.toFixed(0)}m wide`);
      if (Math.abs(st.y - 0.5 - s1.y) > 3) throw new Error('a second later it is not on the road\'s level');
    }
  });
  check('a jump: LEAVING STRAIGHT IS A FALL, at any speed and from either wall at speed; so is turning too far, or the wrong way', () => {
    for (const j of spans) for (const [v, pace] of [[72, undefined], [80, undefined], [102, 1.28], [128, 1.6]]) {
      const dead = fly(v, 0, 0, straight, 4, pace, j);
      if (!dead.fell || dead.down) throw new Error(`a cube that left the lip straight at ${v} m/s landed: the landing must be turned for`);
    }
    const gone = fly(80, 0);
    if (gone.st.y > S[span.land].y - 9) throw new Error('the fall was called before the cube was well under the landing');
    if (Math.abs(gone.st.lastTrackQuery.index - span.land) > 400) throw new Error(`falling, the cube was counted at sample ${gone.st.lastTrackQuery.index - span.lip} from the lip: distance it never drove`);
    eq(fly(80, 2 * BEND).fell, true, 'twice the turn: past the far side of the landing');
    eq(fly(80, -10).fell, true, 'ten degrees the wrong way');
    eq(fly(128, 0, 0, straight, 4, 1.6).down, null, 'and no other stretch of the road under the flight counts as a landing');
  });
  check('a jump: the ramp is a launcher, and EVERY SPEED COMES DOWN ON THE SAME SPOT, half way along the pad', () => {
    const slow = fly(25, BEND - 4, 0, straight, 8); // the pad's middle is a little inside the landing's line
    if (!slow.down) throw new Error('a cube that reached the lip at 25 m/s fell short: the gap is missed by aim, never by speed');
    near(slow.left.v, 72, 0.5, 'it left at nine tenths of top speed');
    const base = fly(80, BEND), mid = fly(102, BEND, 0, straight, 4, 1.28), fast = fly(128, BEND, 0, straight, 4, 1.6);
    for (const [name, f] of [['slow', slow], ['at 102 m/s', mid], ['at 128 m/s', fast]]) {
      if (!f.down) throw new Error(`${name}: it did not land`);
      // The pad is a pad because of this: with one gravity for all, the cube at 128 m/s flew 250m and the landing was a 200m straight.
      if (Math.abs(f.down.index - base.down.index) > 8) throw new Error(`${name}: down ${((f.down.index - base.down.index) * 0.5).toFixed(0)}m from where the cube at top speed comes down`);
    }
    const into = (base.down.index - span.land) * 0.5;
    if (into < 15 || into > PAD_M - 20) throw new Error(`the cube comes down ${into.toFixed(0)}m into a pad of ${PAD_M}m: not in its middle`);
    if (fast.air >= base.air * 0.7) throw new Error('the faster cube was no quicker over the same arc');
  });
  check('a jump: a few degrees off the landing\'s line is a slide before the steering comes back', () => {
    const off = fly(80, BEND - 9);
    if (!off.down) throw new Error('nine degrees off the landing\'s line missed a landing 40m wide');
    eq(off.down.grade, 'good', `${off.down.skew.toFixed(1)} degrees off the road is a landing slightly missed`);
    if (off.down.settle <= 0.16) throw new Error('a landing off the line cost no time without steering');
    const sideways = fly(80, BEND, 22, straight, 1); // from the last metre of the ramp: a nose held off for longer drags the line with it
    eq(sideways.down.grade, 'rough', 'nose 22 degrees off its line: it comes down sliding');
    if (sideways.down.v > sideways.left.v * 0.95) throw new Error('a rough landing cost no speed');
    if (sideways.down.settle < 0.4) throw new Error(`a rough landing had its steering back in ${sideways.down.settle.toFixed(2)}s`);
    const st = sideways.st, slip = Math.abs(Math.atan2(st.vx * Math.cos(st.heading) - st.vz * Math.sin(st.heading), -st.vx * Math.sin(st.heading) - st.vz * Math.cos(st.heading))) * 180 / Math.PI;
    if (slip > 8) throw new Error(`after the slide the nose is still ${slip.toFixed(0)} degrees off the line of travel`);
    const fought = fly(80, BEND, 22, (s2) => ({ forward: 1, turn: s2.landing ? 1 : 0, drift: !!s2.landing }), 1);
    near(fought.st.heading, st.heading, 1e-9, 'steering and drifting during the slide change nothing');
    eq(PERFECT_DEG > 3, true, 'a perfect landing has room for a hand on the wheel');
  });
  // COINS (sim/endlesscoins.ts).
  check('coins: THE RAMP\'S LINE IS THE JUMP: a cube that only steers at its next coin lands, at every speed a run has', () => {
    const loop = createRoadLoop(built, road, sys.reattach, () => {});
    loop.lay(0);
    const all = loop.coins(0), said = [];
    for (const j of spans) for (const [v, pace] of [[80, undefined], [93, 1.165], [110, 1.37], [128, 1.6]]) {
      const line = all.filter((c) => c.row > j.clear && c.row <= j.lip).map((c) => ({ ...c, taken: false }));
      eq(line.length, 5, 'five coins on each ramp');
      const chase = (st) => {
        takeCoins(line, st);
        const next = line.find((c) => !c.taken && (c.row - (st.lastTrackQuery?.index ?? 0)) * 0.5 > 3); // as a hand does: the next one ahead, and once they are behind, straight on
        if (!next || st.air) return { forward: 1, turn: 0, drift: false };
        const want = Math.atan2(-(next.x - st.x), -(next.z - st.z)), err = Math.atan2(Math.sin(want - st.heading), Math.cos(want - st.heading));
        return { forward: 1, turn: Math.max(-1, Math.min(1, err * 6)), drift: false };
      };
      const f = fly(v, 0, 0, chase, 68, pace, j), got = line.filter((c) => c.taken).length;
      said.push(`${v}: ${got}/5, off ${f.left?.off.toFixed(0)} deg, ${f.down?.grade ?? 'FELL'}`);
      if (!f.down) throw new Error(`at ${v} m/s it followed the coins into the abyss (${got} of 5 taken, left ${f.left?.off.toFixed(1)} degrees toward the landing)`);
      if (got < 4) throw new Error(`at ${v} m/s it took only ${got} of the 5`);
    }
    console.log(`     (following the ramp's coins: ${said.join(' | ')})`);
  });
  check('coins: a line of five about every 400m, never in a blade, never in a wall\'s lane, and the same on both sides of the seam', () => {
    const loop = createRoadLoop(built, road, sys.reattach, () => {}), { to } = seams(built, road), tally = [];
    let seen = 0;
    for (let lap = 0; lap < 6; lap++) {
      const rows = loop.lay(lap), coins = loop.coins(lap), here = coins.filter((c) => c.row < to);
      eq(coins.length % 5, 0, 'whole lines');
      for (let k = 0; k < coins.length; k += 5) eq(coins.slice(k, k + 5).map((c) => c.worth).join(), '3,3,3,3,10', 'four at three, and the last at ten');
      tally.push(here.length / 5);
      if (here.length / 5 < road.period / 400 * 0.7 || here.length / 5 > road.period / 400 * 1.2) throw new Error(`lap ${lap}: ${here.length / 5} lines in ${road.period.toFixed(0)}m`);
      for (const c of coins) {
        const w = built.samples[c.row].width / 2, ramp = spans.some((j) => c.row > j.clear && c.row <= j.lip);
        if (!ramp && w - Math.abs(c.lat) < 3) throw new Error(`lap ${lap}: a coin ${(w - Math.abs(c.lat)).toFixed(1)}m from a wall`);
        if (spans.some((j) => c.row > j.lip && c.row <= j.end)) throw new Error(`lap ${lap}: a coin over a gap or on a landing`);
        for (const o of rows) if (Math.abs(o.y - c.y) < 3 && Math.hypot(o.x - c.x, o.z - c.z) < o.hw + 0.9) throw new Error(`lap ${lap}: a coin inside a blade`);
      }
      const ahead = coins.filter((c) => c.row >= to);
      loop.lay(lap + 1);
      const then = loop.coins(lap + 1);
      for (const a of ahead) if (!then.some((c) => Math.hypot(c.x + road.shift.x - a.x, c.z + road.shift.z - a.z) < 0.05 && Math.abs(c.y - a.y) < 0.05)) throw new Error(`lap ${lap}: a coin on the copy ahead is not there once the cube is put back`);
      seen += ahead.length; // a line past the first 400m is in the fog there, and not on every lap
    }
    if (!seen) throw new Error('nothing on the copy ahead, on any lap: the seam was not tested');
    loop.lay(0);
    const first = loop.coins(0)[0];
    near(Math.hypot(first.lat), 0, 1e-9, 'the first coin of a run is straight ahead of the cube');
    if (loop.coins(0)[0].row - seams(built, road).from > 120) throw new Error('and in the first 60m');
    const c = [{ ...first, taken: false }];
    eq(takeCoins(c, { x: first.x + 1.5, y: first.y + 0.5, z: first.z }).length, 1, 'a cube beside it takes it');
    eq(takeCoins(c, { x: first.x, y: first.y + 0.5, z: first.z }).length, 0, 'once');
    eq(takeCoins([{ ...first, taken: false }], { x: first.x, y: first.y + 9, z: first.z }).length, 0, 'and not from the level above');
    console.log(`     (lines a sequence, by lap: ${tally.join(', ')})`);
  });
  // The wheel turned toward the landing for the last `last` metres of the ramp, from its foot, in the middle of the road.
  const turnIn = (last) => (st, j) => ({ forward: 1, turn: !st.air && !st.landing && (j.lip - st.lastTrackQuery.index) * 0.5 < last ? j.side : 0, drift: false });
  check('a jump: IT CAN BE MADE WITH THE WHEEL, by a turn toward the landing in the last metres of the ramp; holding it over all the way up is at best a rough landing', () => {
    // The speeds a run has there: the game's own, then what the ramp of the run has made of it by each jump, then its ceiling.
    const tried = [];
    for (const j of spans) for (const [v, pace] of [[80, undefined], [93, 1.165], [110, 1.37], [128, 1.6]]) {
      const made = [10, 15, 20, 25, 30, 35, 40, 45].filter((m) => fly(v, 0, 0, turnIn(m), 70, pace, j).down);
      tried.push(`${v}: ${made[0] ?? '-'}..${made[made.length - 1] ?? '-'}m`);
      if (made.length < 3) throw new Error(`at ${v} m/s only ${made.length} of eight turn-ins landed (${made.join(', ')}m): the jump asks for a timing nobody has (two of eight was "maybe too difficult")`);
      if (made.length > 6) throw new Error(`at ${v} m/s ${made.length} of eight turn-ins landed: "too much space given to make/land the jump"`);
      // Held over the whole ramp the cube meets the wall on the landing's side, is turned along it and leaves straight, 12m nearer
      // the landing: on the wider pad that reaches its edge, 16 degrees askew. It may land ROUGH (a second without steering, into the turn), never better.
      const lazy = fly(v, 0, 0, turnIn(70), 70, pace, j).down;
      if (lazy && lazy.grade !== 'rough') throw new Error(`at ${v} m/s the wheel held over for the whole ramp was a ${lazy.grade} landing: the wall on the landing's side is a way round the jump`);
    }
    const best = fly(80, 0, 0, turnIn(25), 70);
    eq(best.down?.grade, 'perfect', `a quarter of a second of wheel at the lip is a perfect landing (it left ${best.left.off.toFixed(0)} degrees toward the landing)`);
    console.log(`     (turn-ins that land, in metres of full wheel before the lip: ${tried.join(' | ')})`);
  });
  const trainer = lineTrainer(built, 30, from, to + 8);
  const { worldAt, WORLD_M, FADE_M, WORLDS } = await load('/src/sim/endlessworlds.ts');
  check('endless worlds: a new one every 2.65km, turned into gradually, and a pass of the road never starts where the last did', () => {
    // Paul, 2026-12-21: "when the track sequence repeats itself, the world does not change that much".
    eq(JSON.stringify(worldAt(0)), JSON.stringify({ a: 0, b: 1, mix: 0 }), 'a run starts in the first world, whole');
    eq(worldAt(WORLD_M - FADE_M).mix, 0, 'and a world is whole until its last stretch');
    let last = 0;
    for (let m = WORLD_M - FADE_M; m < WORLD_M; m += 10) {
      const w = worldAt(m);
      if (w.a !== 0 || w.b !== 1) throw new Error(`${m}m: between worlds ${w.a} and ${w.b}, not the first two`);
      if (w.mix < last || w.mix - last > 0.03) throw new Error(`${m}m: the next world came ${(w.mix - last).toFixed(3)} nearer in 10m: not gradual`);
      last = w.mix;
    }
    near(last, 1, 0.01, 'the next world has all but arrived when its own stretch begins');
    eq(JSON.stringify(worldAt(WORLD_M)), JSON.stringify({ a: 1, b: 2, mix: 0 }), 'and then it is the world');
    eq(new Set(Array.from({ length: WORLDS }, (_, k) => worldAt(k * WORLD_M).a)).size, WORLDS, 'every world is crossed before one comes back');
    eq(worldAt(WORLDS * WORLD_M).a, 0, 'and then the first again');
    const starts = [0, 1, 2, 3, 4].map((pass) => worldAt(pass * road.period + 100).a);
    eq(new Set(starts).size, 5, `the first five passes of the road start in five different worlds (they start in ${starts})`);
    if (road.period < 6500) throw new Error(`the sequence is ${road.period.toFixed(0)}m: he asked for a longer road`);
  });
  check('the endless road: what stands on it agrees across the seam, lap after lap', () => {
    const loop = createRoadLoop(built, road, sys.reattach, () => {});
    for (const lap of [0, 1, 3]) {
      const now = loop.lay(lap), then = loop.lay(lap + 1);
      const ahead = now.filter((o) => o.row > to), there = then.filter((o) => o.row <= to);
      if (ahead.length < 10) throw new Error(`lap ${lap}: only ${ahead.length} arrowheads stand on the copy ahead`);
      ahead.forEach((o, k) => {
        const twin = there[k];
        near(o.x - twin.x, road.shift.x, 0.8, `lap ${lap}: arrowhead ${k} ahead is where it will be next lap`);
        near(o.z - twin.z, road.shift.z, 0.8, `lap ${lap}: arrowhead ${k} ahead is where it will be next lap`);
        eq(o.kind, twin.kind, 'and is the same arrowhead');
      });
      for (const o of now) { const r = S[o.row], lat = ((o.x - r.x) * r.right.x + (o.z - r.z) * r.right.z) / (r.right.x ** 2 + r.right.z ** 2); near(o.y, r.y + r.right.y * lat, 0.2, 'each arrowhead stands on the road, at its own level and on its bank'); }
    }
  });
  check('endless: the speed ramp scales the engine and the ceiling, and nothing else is driven with it', () => {
    const run = (pace) => {
      const st = createPlayerState(road.map.start);
      if (pace !== undefined) st.pace = pace;
      for (let i = 0; i < 150; i++) stepPlayer(st, sys, { forward: 1, turn: 0, drift: false }, 1 / 120);
      return st;
    };
    const plain = run(), one = run(1), fast = run(1.5);
    eq(Math.hypot(one.vx, one.vz), Math.hypot(plain.vx, plain.vz), 'a pace of 1 is exactly the game everyone else plays');
    eq(one.x, plain.x, 'to the last digit');
    if (Math.hypot(fast.vx, fast.vz) < 1.3 * Math.hypot(plain.vx, plain.vz)) throw new Error('a pace of 1.5 pushes no harder off the line');
    const st = createPlayerState(road.map.start);
    st.pace = 1.5; st.vx = 0; st.vz = -119; // already past the usual ceiling of 80, on the opening straight
    stepPlayer(st, sys, { forward: 1, turn: 0, drift: false }, 1 / 120);
    if (Math.hypot(st.vx, st.vz) < 100) throw new Error('the ceiling did not rise with the pace');
    const cap = createPlayerState(road.map.start);
    cap.vz = -119;
    stepPlayer(cap, sys, { forward: 1, turn: 0, drift: false }, 1 / 120);
    if (Math.hypot(cap.vx, cap.vz) > 80.001) throw new Error('without it the ceiling is the game\'s own');
  });
  check('endless: a wall turns the cube along it and takes no speed, however square the hit and whichever way it steers', () => {
    const hit = (glide, degrees, turn) => {
      const st = createPlayerState(road.map.start);
      const onward = st.heading;
      st.glide = glide;
      st.heading += (degrees * Math.PI) / 180;
      st.vx = -Math.sin(st.heading) * 50; st.vz = -Math.cos(st.heading) * 50;
      const z0 = st.z;
      let touched = false;
      for (let i = 0; i < 120; i++) { stepPlayer(st, sys, { forward: 1, turn, drift: false }, 1 / 120); touched ||= st.touchingWall; }
      let off = st.heading - onward; off -= Math.round(off / (2 * Math.PI)) * 2 * Math.PI;
      return { speed: Math.hypot(st.vx, st.vz), gone: z0 - st.z, off: Math.abs(off) * 180 / Math.PI, touched };
    };
    for (const degrees of [80, -80, 45]) for (const turn of [-1, 0, 1]) {
      const g = hit(true, degrees, turn), was = hit(undefined, degrees, turn);
      if (!g.touched) throw new Error(`${degrees} degrees: the cube never reached the wall in this test`);
      if (g.speed < 50) throw new Error(`${degrees} degrees, steering ${turn}: left the wall at ${g.speed.toFixed(0)} m/s of 50`);
      if (g.gone < 35) throw new Error(`${degrees} degrees, steering ${turn}: only ${g.gone.toFixed(0)}m down the road in a second`); // a quarter of it is spent crossing to the wall
      if (g.speed < was.speed + 5) throw new Error('no better than the wall everyone else hits');
    }
    if (hit(true, 80, 0).off > 20) throw new Error('the nose was not swung along the wall');
    if (hit(undefined, 80, 0).speed > 40) throw new Error('the other modes\' wall changed: a square hit must still cost them');
  });
  check('endless: riding a wall drains speed and costs nothing else; a bounce is free', async () => {
    const { rideWall, WALL_FREE_S, WALL_DRAIN } = await load('/src/sim/glide.ts');
    const { createEndless } = await load('/src/sim/endless.ts');
    const drive = (seconds, touching) => {
      const run = createEndless(), p = { x: 0, z: 0, heading: 0, vx: 0, vz: -60, boost: 0, touchingWall: false };
      run.state.mult = 3;
      const seen = [];
      for (let i = 0; i < 120; i++) { p.touchingWall = i / 120 < seconds && touching(i); p.z += p.vz / 120; seen.push(...run.step(p, -p.z, 1 / 120).map((e) => e.kind)); }
      return { run, p, seen };
    };
    const bounce = drive(0.25, () => true), clean = drive(0, () => false);
    eq(bounce.p.vz, -60, 'a quarter of a second on a wall is a bounce: it costs no speed');
    eq(bounce.run.state.score, clean.run.state.score, 'and no points');
    const ridden = drive(1, () => true);
    if (-ridden.p.vz > 60 * (1 - WALL_DRAIN * 0.5)) throw new Error(`a second on a wall left ${(-ridden.p.vz).toFixed(0)} m/s of 60`);
    // THE ROAD PAYS AS USUAL ON A WALL (Paul, 2026-12-21): the slower cube earns less, and that is the whole cost.
    eq(ridden.seen.length, 0, 'nothing is announced');
    eq(ridden.run.state.mult, 3, 'the multiplier is kept');
    if (ridden.run.state.score < clean.run.state.score * 0.6) throw new Error('the road ridden on a wall stopped paying');
    if (ridden.run.state.score >= clean.run.state.score) throw new Error('riding a wall cost nothing at all');
    const flush = drive(1, (i) => i % 2 === 0);
    if (-flush.p.vz > 60 * (1 - WALL_DRAIN * 0.5)) throw new Error('a cube sliding flush touches every other step: that is riding too');
    const ride = { held: 0, away: 0 }, q = { touchingWall: true, vx: 10, vz: 0 };
    for (let i = 0; i < 120; i++) rideWall(q, ride, 1 / 120);
    q.touchingWall = false;
    for (let i = 0; i < 18; i++) rideWall(q, ride, 1 / 120);
    eq(rideWall(q, ride, 1 / 120), false, 'off the wall, it is over within a fifth of a second');
    if (WALL_FREE_S < 0.25) throw new Error('a bounce must stay free');
  });
  check('endless: the wall stands where it is drawn, banked or not (and the game\'s own stands further out, which is what the draw hides)', () => {
    const S = sys.builtTrack.samples;
    let at = 0;
    S.forEach((smp, i) => { if (Math.hypot(smp.right.x, smp.right.z) < Math.hypot(S[at].right.x, S[at].right.z)) at = i; });
    const smp = S[at], c = Math.hypot(smp.right.x, smp.right.z);
    if (c > 0.96) throw new Error('this road has no steep bank to test on');
    const past = (glide, side) => { // how far the cube's side ends past the drawn edge, level metres
      const st = createPlayerState(road.map.start);
      Object.assign(st, { x: smp.x, z: smp.z, y: smp.y + 0.5, glide, heading: Math.atan2(-side * smp.right.x, -side * smp.right.z) });
      st.vx = side * smp.right.x / c * 30; st.vz = side * smp.right.z / c * 30;
      sys.reattach?.(st.x, st.z, smp.y);
      let worst = -Infinity;
      for (let i = 0; i < 90; i++) {
        stepPlayer(st, sys, { forward: 0, turn: 0, drift: false }, 1 / 120);
        const n = S[st.lastTrackQuery.index], cn = Math.hypot(n.right.x, n.right.z);
        worst = Math.max(worst, Math.abs((st.x - n.x) * n.right.x + (st.z - n.z) * n.right.z) / cn + 0.5 - (n.width / 2) * cn);
      }
      return worst;
    };
    for (const side of [1, -1]) {
      if (past(true, side) > 0.02) throw new Error(`in endless the cube's side went ${past(true, side).toFixed(2)}m past the drawn edge`);
      if (past(undefined, side) < 0.5) throw new Error('expected the game\'s own wall to stand well past the drawn edge on this bank: has the physics changed?');
    }
  });
  check('the cube is DRAWN inside the wall on every track, square on or turned, and left alone in the middle of the road', async () => {
    const { fitToRoad } = await load('/src/render/wallfit.ts');
    for (const [mapFile] of SURVIVAL_MAPS) {
      const track = createMapSystem(pub(mapFile)).builtTrack;
      let worstBefore = 0;
      track.samples.forEach((smp, i) => {
        const c = Math.hypot(smp.right.x, smp.right.z), rx = smp.right.x / c, rz = smp.right.z / c, along = Math.atan2(-smp.tangent.x, -smp.tangent.z);
        for (const side of [1, -1]) {
          if (side > 0 ? smp.rightWallOpen : smp.leftWallOpen) continue;
          const stop = (smp.width / 2 - 0.5) / c; // where the physics stops the cube's middle, level metres
          worstBefore = Math.max(worstBefore, stop + 0.5 - (smp.width / 2) * c);
          for (const [turn, reach] of [[0, 0.5], [Math.PI / 4, Math.SQRT1_2]]) {
            const at = { x: smp.x + rx * side * stop, y: smp.y + stop * c * side * smp.right.y + 0.5, z: smp.z + rz * side * stop };
            fitToRoad(at, along + turn, track, i);
            const d = (at.x - smp.x) * rx + (at.z - smp.z) * rz;
            /* 2cm: on a road that climbs AND banks the tangent is not quite square to `right` on the level */ if (Math.abs(d) + reach > (smp.width / 2) * c + 0.02) throw new Error(`${mapFile} sample ${i}: drawn ${(Math.abs(d) + reach - (smp.width / 2) * c).toFixed(2)}m into the wall`);
            near(at.y, smp.y + (d / c) * smp.right.y + 0.5, 1e-6, `${mapFile} sample ${i}: the drawn cube sits on the drawn road`);
          }
        }
        const mid = { x: smp.x, y: smp.y + 0.5, z: smp.z };
        fitToRoad(mid, along, track, i);
        if (mid.x !== smp.x || mid.z !== smp.z || Math.abs(mid.y - smp.y - 0.5) > 1e-9) throw new Error(`${mapFile} sample ${i}: a cube in the middle of the road was moved`);
      });
      if (mapFile.includes('track2') && worstBefore < 0.3) throw new Error('expected the physics wall to stand past the drawn edge on the banks of the first track: has the physics changed?');
    }
  });
  check('the endless road: the real physics goes round twice, and is put back a sequence each time with nothing lost', () => {
    const loop = createRoadLoop(built, road, sys.reattach, () => {});
    const st = createPlayerState(road.map.start);
    const sv = createSurvival(built, trainer, null);
    let bot = createRaceBot(trainer.recording.frames);
    let wraps = 0, stuck = 0, top = 0, steps = 0, wall = 0, off = 0;
    const landed = [], jumps = createJumpRun(built, loop.jumps, { award: () => 0, call: (text) => landed.push(text), knock() {}, chime() {} });
    // The bot follows the middle of the road, which is no way to take a jump: on a ramp's last 20m a hand turns the wheel toward the landing.
    const pilot = () => { const i = st.lastTrackQuery?.index ?? 0, j = loop.jumps.find((q) => i <= q.lip && (q.lip - i) * 0.5 < 20); return j ? { forward: 1, turn: j.side, drift: false } : bot.drive(st); };
    for (; steps < 120 * 420 && wraps < 2; steps++) {
      stepPlayer(st, sys, pilot(), 1 / 120);
      if (jumps.step(st)) throw new Error(`the bot missed the jump on lap ${wraps + 1} and fell`);
      sv.state.melt = 0; // distance and laps are what is asked here, not the melt
      sv.step(st, 1 / 120, 0);
      const before = { x: st.x, z: st.z, i: st.lastTrackQuery.index, lap: sv.state.lap };
      if (loop.wrap(st)) {
        wraps++;
        near(st.x - before.x, -road.shift.x, 1e-9, 'put back one shift');
        near(st.z - before.z, -road.shift.z, 1e-9, 'put back one shift');
        near(st.lastTrackQuery.index, before.i - (to - from), 6, 'onto the same place of the road, on its own level');
        bot = createRaceBot(trainer.recording.frames); // the line starts again too
      }
      const q = st.lastTrackQuery, v = Math.hypot(st.vx, st.vz);
      top = Math.max(top, v);
      stuck = v < 3 && steps > 600 ? stuck + 1 : 0;
      if (st.wallNx || st.wallNz) wall++;
      if (stuck > 240) throw new Error(`stuck ${((q.index - from) * 0.5).toFixed(0)}m into the sequence, on lap ${wraps + 1}`);
      if (steps % 60 === 0 && !st.air) off = Math.max(off, Math.abs(st.y - 0.5 - q.groundHeight));
      if (q.index < from - 40 || q.index > to + 40) throw new Error(`the cube is at sample ${q.index}, outside the sequence (${from}..${to})`);
    }
    eq(wraps, 2, 'seven minutes was enough for two sequences');
    eq(landed.length, 2 * loop.jumps.length, `it made every jump on each (${landed.join(', ')})`);
    for (let i = 0; i < 20; i++) { stepPlayer(st, sys, bot.drive(st), 1 / 120); sv.step(st, 1 / 120, 0); } // survival sees the fall in distance on the next step
    eq(sv.state.lap, 2, 'survival counted each one');
    near(sv.state.metres, 2 * road.period, road.period * 0.03, 'and the distance is two sequences, with nothing lost at the seam');
    if (off > 1) throw new Error(`the cube was ${off.toFixed(1)}m off the road under it: it changed level on a helix`);
    const secs = steps / 120 / 2;
    if (secs > 190) throw new Error(`a sequence took the bot ${secs.toFixed(0)}s: something is holding it up`);
    console.log(`     (the bot's sequence: ${secs.toFixed(0)}s, top speed ${top.toFixed(0)} m/s, ${(wall / 120 / 2).toFixed(1)}s on a wall)`);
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

// THE BOOST WHOOSH (audio/boostcue.ts), with the real physics: a drift, its boost, and a second drift let go while that
// boost is still running. It sounded once (Paul, 2026-12-21: "the drift not playing sound when chained to a previous
// drift with boost still in tank").
{
  const { createBoostCue } = await load('/src/audio/boostcue.ts');
  const { createMapSystem } = await load('/src/sim/map.ts');
  const { createPlayerState, stepPlayer } = await load('/src/sim/player.ts');
  const drive = (plan) => { // plan: [seconds, input] in order; the cue is asked every fourth step, as a 30fps frame would
    // A plain straight road 300m wide: the real tracks turn into a wall inside three seconds.
    const map = { track: Array.from({ length: 80 }, (_, i) => ({ x: 0, z: -i * 15, elevation: 0, width: 300, banking: 0, grip: 1 })), closedLoop: false, start: { x: 0, z: -20, rotation: 0 } };
    const sys = createMapSystem(map), st = createPlayerState(map.start), cue = createBoostCue();
    const cues = [];
    let step = 0;
    for (const [secs, input] of plan) for (let k = 0; k < secs * 120; k++, step++) { stepPlayer(st, sys, input, 1 / 120); if (step % 4 === 0 && cue(st)) cues.push({ at: step / 120, boost: st.boost }); }
    return { cues, st };
  };
  const go = { forward: 1, turn: 0, drift: false }, slide = (turn) => ({ forward: 1, turn, drift: true });
  check('the boost whoosh: once for a drift, and AGAIN for a drift chained onto a boost still running', () => {
    const single = drive([[3, go], [1, slide(0.5)], [2, go]]);
    eq(single.cues.length, 1, 'one drift that pays, one whoosh');
    // The second drift begins a tenth of a second after the first one's boost began to flow: most of it is still in the tank,
    // and it is held there while the cube slides.
    const gap = single.cues[0].at - 4 + 0.1, chained = drive([[3, go], [1, slide(0.5)], [gap, go], [0.8, slide(-0.5)], [2, go]]);
    if (chained.st.boost > 0) throw new Error('the run ended with boost still left: the test did not see it out');
    eq(chained.cues.length, 2, 'the chained drift whooshes too');
    if (chained.cues[1].at < 4 + gap + 0.8) throw new Error('the second whoosh came before the second drift was let go');
    const twitch = drive([[3, go], [1, slide(0.5)], [gap, go], [0.15, slide(-0.5)], [2, go]]);
    eq(twitch.cues.length, 1, 'a tap of the drift key under a running boost buys nothing and sounds nothing');
  });
}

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

check('endless: the secret behind the start: the road there winds down and ends as the start runs, the leap has no jump in it, and it comes home on the line at full speed', async () => {
  const J = await load('/src/sim/jellyleap.ts'), { buildRoad } = await load('/src/sim/endlessroad.ts'), { buildMap } = await load('/src/sim/map.ts');
  const road = buildRoad(), S = buildMap(road.map).samples, from = road.from ?? 4186, edge = S[from - J.EDGE_M * 2], start = S[from + 28];
  const along = (s, q) => (s.tangent.x * q.tangent.x + s.tangent.z * q.tangent.z) / Math.hypot(s.tangent.x, s.tangent.z) / Math.hypot(q.tangent.x, q.tangent.z);
  for (let i = from - J.EDGE_M * 2; i < from - J.EDGE_M * 2 + 60; i++) if (along(edge, S[i]) < 0.995) throw new Error('the last 30m to the edge bend');
  eq(along(edge, S[from]) > 0.995, true, 'the edge looks the way the start does: the leap home is a straight one');
  eq(S[from].y - edge.y > 40 && S[from].y - edge.y < 60, true, `it goes down all the way (${(S[from].y - edge.y).toFixed(0)}m)`);
  let turns = 0, was0 = 0;
  for (let i = from - 40; i > from - J.EDGE_M * 2; i -= 20) { const c = Math.sign(Math.round(40 * (S[i].tangent.x * S[i - 20].tangent.z - S[i].tangent.z * S[i - 20].tangent.x))); if (c && c !== was0) { turns++; was0 = c; } if (S[i - 20].y > S[i].y + 0.6) throw new Error('it climbs on the way'); }
  eq(turns >= 3, true, `with turns, ${turns} of them one way then the other`);
  const away = { x: -edge.tangent.x, z: -edge.tangent.z }, home = { back: -((start.x - edge.x) * away.x + (start.z - edge.z) * away.z), up: start.y - edge.y };
  let was = J.leapAt(0, home, 80), fastest = 0;
  eq(Math.abs(was.away) + Math.abs(was.up) < 1e-9, true, 'it starts on the edge');
  for (let t = 0.005; t < J.LEAP_END; t += 0.005) {
    const l = J.leapAt(t, home, 80), v = Math.hypot(l.away - was.away, l.up - was.up) / 0.005;
    if (!Object.values(l).every(Number.isFinite)) throw new Error(`not a number at ${t}`);
    if (v > 700) throw new Error(`the cube jumps at ${t.toFixed(2)}s: ${v.toFixed(0)} m/s`);
    fastest = Math.max(fastest, v);
    was = l;
  }
  const end = J.leapAt(J.LEAP_END - 1e-6, home, 80), before = J.leapAt(J.LEAP_END - 0.01, home, 80);
  eq(Math.abs(end.away + home.back) < 0.1 && Math.abs(end.up - home.up) < 0.1, true, 'it ends on the start line');
  const v = (before.away - end.away) / 0.01;
  eq(v > 65 && v < 95, true, `it lands at about top speed (${v.toFixed(0)} m/s across)`);
  eq(fastest > 250, true, `and was flung far faster than any run (${fastest.toFixed(0)} m/s)`);
  eq(J.leapAt(J.SNAP_AT - 1e-3, home, 80).dent > 9.5, true, 'the bell is pushed deep before it lets go');
});

check('endless: the wrong way drains 25 health a second after two seconds of the sign, until there is none; nothing puts the cube back', async () => {
  const { createWayBack, DRAIN_HP } = await load('/src/sim/wayback.ts'), { HP } = await load('/src/sim/endlessperks.ts');
  const { buildRoad } = await load('/src/sim/endlessroad.ts'), { buildMap, createMapSystem } = await load('/src/sim/map.ts'), { createRoadLoop } = await load('/src/core/roadloop.ts');
  const { createBackRun } = await load('/src/core/endlessback.ts'), { createEndless } = await load('/src/sim/endless.ts'), { createPlayerState } = await load('/src/sim/player.ts');
  const road = buildRoad(), built = buildMap(road.map), sys = createMapSystem(road.map, built), S = built.samples, loop = createRoadLoop(built, road, sys.reattach, () => {});
  const rules = createEndless(), said = [], back = createBackRun(built, rules, (t) => said.push(t)), p = createPlayerState(road.map.start), dt = 1 / 120;
  const ride = (i, dir, v) => { const s = S[Math.round(i)], f = Math.hypot(s.tangent.x, s.tangent.z); Object.assign(p, { x: s.x, y: s.y + 0.5, z: s.z, vx: dir * v * s.tangent.x / f, vz: dir * v * s.tangent.z / f, heading: Math.atan2(-dir * s.tangent.x, -dir * s.tangent.z), lastTrackQuery: { ...(p.lastTrackQuery ?? {}), index: Math.round(i) } }); };
  // Backwards at 60 m/s from 1,500m in: it goes on until the health is gone, twelve seconds of drain and the 2.7 before it.
  let t = 0, i = loop.from + 3000, over = false;
  while (!over && t < 20) { t += dt; i -= 60 * dt * 2; ride(i, -1, 60); over = back.step(p, dt); if (t < 2.6) eq(rules.state.ice, 1, `${t.toFixed(1)}s against the road costs nothing yet`); }
  near(t, HP / DRAIN_HP + 2.7, 0.1, 'a full bar lasts this long');
  eq(rules.state.over && rules.state.ice === 0, true, 'and then the run is over');
  eq(said.join(), 'Losing health', 'told once');
  // The built road ends two kilometres behind the start: with health still left, the run ends there, on road.
  rules.reset(); back.reset(); over = false;
  for (i = 700; !over && i > 1; i -= 1) { ride(i, -1, 60); rules.state.ice = 1; over = back.step(p, dt); }
  eq(over && i > 1, true, 'never driven off the end of what is built');
  const way = createWayBack(); let lost = 0;
  for (let k = 0; k < 120 * 6; k++) lost += way.step({ vx: 0, vz: 20, heading: Math.PI }, { x: 0, z: -1 }, dt).drain;
  near(lost, DRAIN_HP * (6 - 0.7 - 2), 0.5, 'six seconds of it: 0.7 for the sign, 2 to turn round, then the drain');
  const rev = createWayBack(); lost = 0;
  for (let k = 0; k < 120 * 6; k++) lost += rev.step({ vx: 0, vz: 5.5, heading: 0 }, { x: 0, z: -1 }, dt).drain;
  eq(lost, 0, 'reversing out of a wall is not the wrong way');
});

check('endless: fins stand on the way to the secret, pointing as every fin does, a way through each row, on the first lap only, and pay their close calls', async () => {
  const { EDGE_M } = await load('/src/sim/jellyleap.ts'), { buildRoad } = await load('/src/sim/endlessroad.ts'), { buildMap, createMapSystem } = await load('/src/sim/map.ts'), { createRoadLoop } = await load('/src/core/roadloop.ts');
  const { createEndless } = await load('/src/sim/endless.ts');
  const road = buildRoad(), built = buildMap(road.map), S = built.samples, loop = createRoadLoop(built, road, createMapSystem(road.map, built).reattach, () => {});
  const behind = (lap) => loop.lay(lap).filter((o) => o.row < loop.from), fins = behind(0), rows = [...new Set(fins.map((o) => o.row))];
  eq(behind(1).length, 0, 'none once the road goes on there');
  eq(rows.length >= 4, true, `${rows.length} rows`);
  for (const row of rows) {
    const s = S[row], here = fins.filter((o) => o.row === row), m = (loop.from - row) / 2;
    if (m < 35 || m > EDGE_M - 35) throw new Error(`a row ${m}m back: no clear stretch at the ends`);
    if (here.some((o) => (o.tx * s.tangent.x + o.tz * s.tangent.z) / Math.hypot(s.tangent.x, s.tangent.z) < 0.99)) throw new Error('a fin that faces the wrong way');
    // The widest air between fins, and the walls: a cube and room to spare.
    const at = here.map((o) => [(o.x - s.x) * s.right.x + (o.z - s.z) * s.right.z, o.hw]).sort((a, b) => a[0] - b[0]);
    let gap = 0, end = -s.width / 2;
    for (const [c, hw] of at) { gap = Math.max(gap, c - hw - end); end = c + hw; }
    if (Math.max(gap, s.width / 2 - end) < 3) throw new Error(`${m}m back no way through`);
  }
  // Driven past, close, at speed, it pays as any other; driven into, it cuts.
  const rules = createEndless(), o = fins[0], go = (aside, way = 1, v = 60) => { rules.reset(); rules.put([{ ...o, passed: false, lon: NaN }]); for (let d = -8; d < 8; d += 0.4) rules.step({ x: o.x + o.tx * d * way - o.tz * aside, z: o.z + o.tz * d * way + o.tx * aside, y: o.y + 0.5, vx: o.tx * v * way, vz: o.tz * v * way, heading: Math.atan2(-o.tx * way, -o.tz * way) }, 0, 1 / 120); return rules.state; };
  eq(go(o.hw + 0.8).closeCalls, 1, 'a close call is a close call');
  eq(go(o.hw + 0.8, -1).closeCalls, 1, 'the wrong way too');
  eq([go(o.hw + 0.8, 1, 39).closeCalls, go(o.hw + 0.8, 1, 41).closeCalls].join(), '0,1', 'from 40 up: a slow one pays nothing');
  eq(go(0, -1).hits, 1, 'and its back cuts');
  eq(go(o.hw + 3, -1).closeCalls, 0, 'not from three metres');
  // A drift the wrong way counts the road it covers for the first time, and going to and fro over it no more than that.
  const { createBackRoad } = await load('/src/sim/wayback.ts'), ground = createBackRoad();
  let m = 0;
  for (const [a, b] of [[1000, 900], [900, 1000], [1000, 900], [900, 860]]) for (let i = a; i !== b; i += Math.sign(b - a)) m += ground.step(i);
  near(m, 70, 1, 'seventy metres of it, however often it is driven');
  ground.moved();
  ground.step(900);
  eq(ground.step(890), 0, 'nor a second trip to the secret over the same road');
  ground.step(100);
  eq(ground.step(860), 0, 'moved by the game, it has covered nothing');
  eq(go(0).hits, 1, 'and a hit is a hit');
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

check('the locker: a hat is bought once with enough cash, worn only when owned, and the first is within reach of the first races', async () => {
  const L = await load('/src/sim/locker.ts');
  const S = await load('/src/sim/stages.ts');
  const empty = L.newLocker();
  const sold = L.ITEMS.filter((i) => !i.secret), cheapest = Math.min(...sold.map((i) => i.price));
  const straw = L.ITEMS.find((i) => i.id === 'straw');
  // Short of cash: nothing changes. Exactly enough: owned, worn, and the cash is gone.
  eq(L.buy(empty, straw.price - 1, 'straw'), null, 'one short buys nothing');
  const bought = L.buy(empty, straw.price + 30, 'straw');
  eq([bought.locker.owned, bought.locker.worn.top, bought.cash], [['straw'], 'straw', 30], 'bought, worn, paid for');
  eq(L.buy(bought.locker, 99999, 'straw'), null, 'never bought twice');
  // Only what is owned can be worn; no hat is always allowed.
  eq(L.wear(bought.locker, 'witch').worn.top, 'straw', 'a hat not owned is not worn');
  eq(L.bare(bought.locker, 'top').worn.top, undefined, 'no hat');
  eq(L.wear(L.bare(bought.locker, 'top'), 'straw').worn.top, 'straw', 'an owned hat goes back on');
  // SECTIONS (Paul, 2026-12-21): tops, sides, tails, trails; one worn in each, and they do not take each other's place.
  for (const { slot } of L.SLOTS) if (L.ITEMS.filter((i) => i.slot === slot).length < 3) throw new Error(`the ${slot} section has under three items`);
  const two = L.buy(bought.locker, 99999, 'pigtail').locker, three = L.buy(L.buy(two, 99999, 'wand').locker, 99999, 'sharktail').locker;
  eq(JSON.stringify(three.worn), JSON.stringify({ top: 'straw', tail: 'sharktail', side: 'wand' }), 'one per section: the second tail took the first one\'s place and nothing else\'s');
  eq(L.wear(three, 'pigtail').worn.tail, 'pigtail', 'the first tail is still owned');
  eq(JSON.stringify(L.bare(three, 'tail').worn), JSON.stringify({ top: 'straw', side: 'wand' }), 'taking the tail off leaves the rest on');
  // A save from before the sections ({ owned, hat }) keeps its hat; one that claims what it does not own, or wears a tail on its head, keeps nothing of that.
  eq(JSON.stringify(L.readLocker({ owned: ['witch'], hat: 'witch' })), JSON.stringify({ owned: ['witch'], worn: { top: 'witch' } }), 'an old save keeps its hat');
  eq(JSON.stringify(L.readLocker({ owned: ['witch', 'pigtail', 'nonsense'], worn: { top: 'santa', side: 'pigtail', tail: 'pigtail' } })), JSON.stringify({ owned: ['witch', 'pigtail'], worn: { tail: 'pigtail' } }), 'only what is owned, in its own section');
  // THE FIRST HAT IS NEAR: winning the first two stages once each pays for the cheapest
  // (a shop whose first item is ten races away is a shop nobody opens twice).
  const twoWins = S.payout(0, 1, false, 'gold', null).race + S.payout(0, 1, false, 'gold', null).bonus + S.payout(1, 1, false, 'gold', null).race + S.payout(1, 1, false, 'gold', null).bonus;
  eq(twoWins >= cheapest, true, `two first wins (${twoWins}) buy the cheapest hat (${cheapest})`);
  // THE CHEAP ONES ARE PAUL'S (2026-12-22: "an object can be bought after most newcomers' first games").
  const cheap = (slot) => sold.filter((i) => i.slot === slot).sort((a, b) => a.price - b.price)[0];
  eq(L.SLOTS.map(({ slot }) => `${cheap(slot).id} ${cheap(slot).price}`).join(), 'straw 150,whiskers 300,lizardtail 250,wake 250', 'the cheapest of each section, as he set them');
  const priceOf = (id) => L.ITEMS.find((i) => i.id === id).price;
  eq(['santa', 'catears', 'witch', 'wand', 'sharkfins', 'pigtail'].map(priceOf).join(), '300,450,800,450,950,450', 'and the six others he priced, the two over 650 raised with what a run pays (2026-12-24)');
  eq(new Set(L.ITEMS.map((i) => i.id)).size, L.ITEMS.length, 'item ids are unique');
  // THE SECRET ONE is never sold and not shown until it is found; found, it is owned, worn, and kept by the save.
  eq(L.buy(L.newLocker(), 1e6, 'jelly'), null, 'no coins buy the jellyfish');
  eq(L.shownIn(L.newLocker(), 'top').some((i) => i.secret), false, 'and the menu does not give it away');
  const found = L.find(L.newLocker(), 'jelly');
  eq(JSON.stringify([found, L.readLocker(JSON.parse(JSON.stringify(found)))]), JSON.stringify([found, { owned: ['jelly'], worn: { top: 'jelly' } }]), 'found, it is worn and saved');
  eq(L.shownIn(found, 'top').some((i) => i.id === 'jelly'), true, 'and it has its square from then on');
});

check('the stage road: tracks arrive in order at fixed stages, a bronze opens the next, ice is a time, and every race pays', async () => {
  const S = await load('/src/sim/stages.ts');
  const assert = { deepEqual: (x, y, what = 'the stage road') => eq(x, y, what), equal: (x, y, what = 'the stage road') => eq(x, y, what), ok: (x, what = 'the stage road') => eq(!!x, true, what) };
  const { TRACKS } = await load('/src/data/tracks.ts');
  // The table: stage one is the gentle one, every track appears, in TRACKS order, and packs never get slower.
  assert.deepEqual([S.STAGES[0].laps, S.STAGES[0].melt], [1, false], 'stage one: one lap, no melting');
  assert.deepEqual([S.STAGES[1].laps, S.STAGES[1].melt], [1, true], 'stage two: one lap, and it melts');
  assert.ok(S.STAGES.slice(1).every((st) => st.melt), 'melting from stage two on');
  const firsts = TRACKS.map((_, t) => S.STAGES.findIndex((st) => st.track === t));
  assert.ok(firsts.every((i) => i >= 0), 'every track has a stage');
  assert.deepEqual(firsts, [...firsts].sort((a, b) => a - b), 'tracks arrive in TRACKS order');
  assert.ok(S.STAGES.every((st, i) => i === 0 || st.lap < S.STAGES[i - 1].lap), 'every pack is faster than the last, against its own trainer');
  assert.ok(S.STAGES.every((st, i) => (i < 2 ? st.laps === 1 : st.laps === 2 || st.laps === 3)), 'one lap for the first two stages, a flying lap from the third');
  // Every stage's shipped pack was made for the lap count the stage has now: a mismatch is an EMPTY grid (net/stagepack.ts).
  S.STAGES.forEach((st, i) => assert.equal(pub(`packs/stage-${i + 1}.json`).laps, st.laps, `stage ${i + 1}: re-run scripts/makestagepacks.mjs ${i + 1}`));
  assert.deepEqual(S.STAGES.map((st) => st.track), [0, 0, 1, 2, 3, 4, 5], 'the first track twice, then each track once (Paul, 2026-12-17)');
  // Medals: the podium, and ice is the win under the time.
  const ice = S.iceRaceMs(12000, 2);
  assert.equal(ice, 25500, 'two ice laps and a standing start');
  assert.deepEqual([1, 2, 3, 4, 6].map((pl) => S.medalFor(pl, false, 40000, ice)), ['gold', 'silver', 'bronze', null, null]);
  assert.equal(S.medalFor(1, false, 25400, ice), 'ice');
  assert.equal(S.medalFor(2, false, 25400, ice), 'silver', 'ice wants the win too');
  assert.equal(S.medalFor(1, true, null, ice), null, 'a melted cube earns no medal');
  assert.equal(S.medalFor(1, false, 20000, null), 'gold', 'a track with no ice lap has no ice medal');
  // The road: only stage one is open; a miss opens nothing and still pays; a bronze opens the next.
  let p = S.newProgress();
  assert.deepEqual([S.stageOpen(0, p), S.stageOpen(1, p), S.frontier(p)], [true, false, 0]);
  assert.deepEqual(TRACKS.map((_, t) => S.trackReached(t, p)), [true, false, false, false, false, false]);
  let r = S.applyStage(p, 0, 5, false, 60000, ice);
  assert.deepEqual([r.medal, r.opened, r.progress.cash], [null, null, 20]);
  r = S.applyStage(r.progress, 0, 1, true, null, ice);
  assert.deepEqual([r.medal, r.opened, r.paid.race, r.paid.bonus], [null, null, S.MELT_PAY, 0], 'melted: paid least, never nothing');
  r = S.applyStage(r.progress, 0, 3, false, 60000, ice);
  assert.deepEqual([r.medal, r.opened, r.paid.race, r.paid.bonus, r.paid.newMedals], ['bronze', 1, 50, 50, ['bronze']]);
  assert.equal(S.frontier(r.progress), 1);
  // Gold later: the bonus is silver and gold only (bronze was paid), and nothing is opened twice.
  r = S.applyStage(r.progress, 0, 1, false, 60000, ice);
  assert.deepEqual([r.medal, r.opened, r.paid.bonus, r.paid.newMedals], ['gold', null, 300, ['silver', 'gold']]);
  const again = S.applyStage(r.progress, 0, 1, false, 60000, ice);
  assert.deepEqual([again.paid.bonus, again.paid.race, again.progress.medals[0]], [0, 100, 'gold'], 'a medal pays once; the race pays every time');
  assert.equal(S.applyStage(again.progress, 0, 3, false, 60000, ice).progress.medals[0], 'gold', 'the best medal is kept');
  // A first-race win is 450: the cheapest hat should sit near it (two or three races).
  assert.equal(S.applyStage(S.newProgress(), 0, 1, false, 60000, ice).progress.cash, 450);
  // Pay falls with place, rises with the stage, and stage two on Short Circuit opens track two's stage next.
  const pays = [1, 2, 3, 4, 5, 6].map((pl) => S.payout(0, pl, false, null, null).race);
  assert.deepEqual(pays, [...pays].sort((a, b) => b - a));
  assert.ok(S.payout(S.STAGES.length - 1, 1, false, null, null).race > S.payout(0, 1, false, null, null).race);
  p = S.applyStage(S.applyStage(S.newProgress(), 0, 1, false, 60000, ice).progress, 1, 2, false, 60000, ice).progress;
  assert.deepEqual([S.frontier(p), S.trackReached(1, p), S.trackReached(2, p)], [2, true, false]);
  // The end of the road opens nothing.
  const full = { medals: S.STAGES.map(() => 'gold'), cash: 0 };
  assert.equal(S.applyStage(full, S.STAGES.length - 1, 1, false, 60000, ice).opened, null);
  assert.equal(S.stageOpen(S.STAGES.length, full), false);
  // WHAT "PLAY" MEANS: the first open stage with no medal, so a newcomer is offered stage
  // one and a medal moves the offer on; with every open stage medalled, the furthest one.
  assert.equal(S.nextToPlay(S.newProgress()), 0);
  assert.equal(S.nextToPlay(p), 2);
  assert.equal(S.nextToPlay(full), S.STAGES.length - 1);
  // A fourth place opens nothing, so the offer stays where it was.
  assert.equal(S.nextToPlay(S.applyStage(S.newProgress(), 0, 4, false, 60000, ice).progress), 0);
  // The menu passes its own test of "open" (a track an old rank ladder had opened): the
  // offer is still the first stage without a medal, never one past what is open.
  assert.equal(S.nextToPlay(S.newProgress(), (i) => i < 4), 0);
  assert.equal(S.nextToPlay({ medals: ['gold', 'gold', null, null, null, null, null], cash: 0 }, (i) => i < 2), 1);
  // THE BEST RACE TIME IS KEPT PER STAGE (the menu's stage panel shows it): any place, the
  // faster of two, never a melted race, and a save from before it had times still works.
  let t = S.applyStage(S.newProgress(), 0, 4, false, 25000, ice).progress;
  assert.equal(t.times[0], 25000, 'a fourth place has a time too');
  t = S.applyStage(t, 0, 1, false, 26000, ice).progress;
  assert.equal(t.times[0], 25000, 'a slower race does not replace it');
  t = S.applyStage(t, 0, 6, true, null, ice).progress;
  t = S.applyStage(t, 0, 2, false, 21000.4, ice).progress;
  assert.deepEqual([t.times[0], t.times[1]], [21000, null]);
  assert.equal(S.applyStage({ medals: ['gold'], cash: 5 }, 1, 1, false, 30000, ice).progress.times[1], 30000);
  // THE MENU'S SUMMARY OF EACH STAGE'S RACERS is written by the pack script from the packs:
  // re-running a stage without it leaves the menu naming cubes that are no longer raced.
  const fields = pub('packs/stage-fields.json');
  S.STAGES.forEach((_, i) => {
    const names = pub(`packs/stage-${i + 1}.json`).entries.map((e) => e.name).sort();
    assert.deepEqual(fields[i].map((r) => r.name).sort(), names, `stage ${i + 1}: run node scripts/makestagepacks.mjs --fields`);
    assert.deepEqual(fields[i].map((r) => r.ms), [...fields[i].map((r) => r.ms)].sort((x, y) => x - y), 'fastest first');
  });
});

// THE MEDALS ARE DRAWINGS (scripts/makemedals.mjs -> src/assets/medals/): one file per tier,
// each named by style.css. A missing file is a medal that silently shows nothing.
check('medal art: every tier has its drawing, and the stylesheet names it', () => {
  const css = readFileSync(`${ROOT}src/style.css`, 'utf8');
  for (const tier of ['bronze', 'silver', 'gold', 'ice']) {
    const art = readFileSync(`${ROOT}src/assets/medals/${tier}.svg`, 'utf8');
    if (!art.startsWith('<svg') || !art.includes('viewBox="0 0 120 120"')) throw new Error(`${tier}.svg is not the drawing: run node scripts/makemedals.mjs`);
    if (!css.includes(`url('./assets/medals/${tier}.svg')`)) throw new Error(`style.css does not put ${tier}.svg on .medal.${tier}`);
  }
});

// SOLID GHOSTS (sim/solidpack.ts, a dev prototype): what must hold whatever the feel
// numbers become. A ghost nobody touches races exactly as recorded; a blocked one loses
// TIME and never drives through the player; with room it pulls out and gets past; a side
// knock springs back; and a player on a wall is not pushed into it.
check('the endless dashboard: a run reads back as it was packed, and the stream becomes visits', async () => {
  const assert = (ok, what) => eq(!!ok, true, what);
  const { packRun, readRun } = await load('/src/net/runslug.ts');
  const { toVisits, byPlayer, isPlayed } = await load('/src/dev/endlessruns.ts');
  const run = { end: 'wrongway', n: 12, score: 1234567, seconds: 3599, coins: 6172, picked: 440 };
  assert(JSON.stringify(readRun(packRun(run))) === JSON.stringify(run), 'a run does not survive its slug');
  assert(packRun(run).length <= 64, 'the insert policy refuses a slug over 64 characters, quietly');
  assert(readRun('blade n3 s18450 t95 c117')?.picked === 0 && readRun('jellyfish') === null, 'an old slug or a stray one is misread');
  let t = 0;
  const row = (session_id, event, track_slug = 'endless', time_ms = null, active_ms = 0, mode = 'survival') => ({ session_id, user_id: `u-${session_id[0]}`, event, track_slug, time_ms, host: 'itch.zone', device: 'mouse', mode, active_ms, created_at: new Date(1e12 + t++ * 1000).toISOString() });
  const wait = (s) => (t += s);
  const rows = [
    row('a1', 'view_track'), row('a1', 'ready'), row('a1', 'race_start'),
    wait(90), row('a1', 'endless_jump', 'miss', 1, 40_000), wait(60), row('a1', 'endless_end', 'blade n1 s9000 t60 c45 p0', 3100, 60_000),
    row('b1', 'shop_buy', 'straw', 150),
    row('a1', 'race_start', 'endless', null, 60_000), wait(30), row('a1', 'race_start', 'endless', null, 70_000), // restarted from the pause panel
    row('a1', 'view_track', 'endless', null, 0), row('a1', 'race_start', 'endless', null, 0), // a new page: its clock starts again
    row('a1', 'session_end', null, null, 72_000), // the page before's last word, late: 2 more seconds of it, not 72
    wait(90), row('a1', 'endless_end', 'abyss n2 s12000 t80 c60 p12', 4000, 80_000), row('a1', 'session_end', null, null, 80_000),
    row('a2', 'view_track'), row('a2', 'endless_jump', 'good', 1),
    // ...and the same visit goes on in time trial, then in Grand Prix on the same track
    row('a2', 'view_track', 'track2', null, 0, 'trial'), row('a2', 'ready', 'track2', null, 0, 'trial'), row('a2', 'race_start', 'track2', null, 0, 'trial'),
    wait(40), row('a2', 'lap_finish', 'track2', 17_000, 17_000, 'trial'), row('a2', 'session_end', null, null, 20_000, 'trial'),
    row('a2', 'view_track', 'track2', null, 0, 'grandprix'), wait(99), row('a2', 'race_start', 'track2', null, 90_000, 'grandprix'),
  ].filter((r) => typeof r === 'object');
  const visits = toVisits(rows, 'endless'), trial = toVisits(rows, 'trial').filter(isPlayed);
  const [a, b] = visits;
  assert(visits.length === 3 && a.loaded && isPlayed(a) && !isPlayed(b), 'visits are cut wrong');
  assert(a.starts === 4 && a.runs.length === 2 && a.runs[0].again && !a.runs[1].again, `runs: ${JSON.stringify(a.runs)}`);
  assert(a.runs[0].metres === 3100 && a.driveMs === 152_000, `playing time ${a.driveMs}, the clock starts again with the page`);
  assert(byPlayer(visits, (v) => v.jumps).get('u-a').map((j) => j.landing).join() === 'miss,good', "a player's jumps run on from visit to visit");
  assert(trial.length === 1 && trial[0].starts === 1 && trial[0].laps.length === 1 && trial[0].driveMs === 20_000, `time trial is mixed with the other modes: ${JSON.stringify(trial)}`);
  assert(visits[2].driveMs === 0 && visits[2].starts === 0, 'time trial counted as endless');
  assert(b.buys[0].price === 150, 'a hat bought from the menu is lost');
});

check('solid ghosts: untouched is as recorded, blocked loses time, room means a pass', async () => {
  const P = await load('/src/sim/solidpack.ts');
  const assert = { deepEqual: (x, y, what = 'solid ghosts') => eq(x, y, what), equal: (x, y, what = 'solid ghosts') => eq(x, y, what), ok: (x, what = 'solid ghosts') => eq(!!x, true, what) };
  const dt = 1 / 120;
  const line = Array.from({ length: 2400 }, (_, i) => ({ x: (i * 20) / 120, z: 0, heading: 0 })); // 20 m/s down +x
  const run = (player, room, steps, dodge = false, drive = 10) => {
    const b = P.freshBody();
    let through = false, passedAt = -1;
    for (let step = 0; step < steps; step++) {
      player.vx += (drive - player.vx) * 0.02; // the player's own engine, holding its pace
      player.x += player.vx * dt;
      player.z += player.vz * dt;
      const plan = P.planAt(line, step - b.delay);
      P.stepSolid(player, b, plan, room, dt, dodge);
      const at = P.bodyAt(P.planAt(line, step + 1 - b.delay), b);
      if (Math.hypot(player.x - at.x, player.z - at.z) < P.CONTACT_M * 0.6) through = true;
      if (passedAt < 0 && at.x > player.x + 2) passedAt = step;
    }
    return { b, through, passedAt };
  };
  const you = (x, z = 0) => ({ x, z, heading: -Math.PI / 2, vx: 10, vz: 0, touchingWall: false, wallNx: 0, wallNz: 0 });
  // Nobody near: nothing moves, nothing is lost.
  const alone = run(you(0, 40), { pos: 5, neg: 5 }, 1200).b;
  assert.deepEqual([alone.delay, alone.lat, alone.lon, alone.side], [0, 0, 0, 0]);
  // No room either side: it sits behind you, late, and is never through you.
  const held = run(you(6), { pos: 0, neg: 0 }, 720);
  assert.equal(held.through, false);
  assert.equal(held.passedAt, -1);
  assert.ok(held.b.delay > 120, `a blocked ghost loses time: ${held.b.delay.toFixed(0)} steps`);
  // Room, holding its line: it hits you, then pulls out and is past, late by what the hit cost.
  const hold = run(you(6), { pos: 5, neg: 5 }, 1200);
  assert.equal(hold.through, false);
  assert.ok(hold.passedAt > 0 && hold.b.delay > 0, `hit, then past: step ${hold.passedAt}, ${hold.b.delay.toFixed(0)} steps late`);
  assert.ok(Math.abs(hold.b.lat) < 0.05 && hold.b.side === 0, `back on its line: lat ${hold.b.lat.toFixed(2)}`);
  // Room, dodging: it pulls out first, is past within three seconds, loses little, and is back on its line.
  const free = run(you(6), { pos: 5, neg: 5 }, 1200, true);
  assert.equal(free.through, false);
  assert.ok(free.passedAt > 0 && free.passedAt < 360, `passed at step ${free.passedAt}`);
  assert.ok(free.b.delay < 60, `a clean pass costs little: ${free.b.delay.toFixed(0)} steps`);
  assert.ok(Math.abs(free.b.lat) < 0.05 && free.b.side === 0, `back on its line: lat ${free.b.lat.toFixed(2)}`);
  // A knock from the side moves it off its line, and it comes back.
  const b = P.freshBody();
  const side = { x: 5, z: 0.9, heading: 0, vx: 20, vz: -4, touchingWall: false, wallNx: 0, wallNz: 0 };
  P.stepSolid(side, b, P.planAt(line, 30), { pos: 5, neg: 5 }, dt);
  assert.ok(side.vz > -4 && b.vlat !== 0, 'both take the knock');
  for (let i = 0; i < 360; i++) P.stepSolid(you(500), b, P.planAt(line, 31 + i), { pos: 5, neg: 5 }, dt);
  assert.ok(Math.abs(b.lat) < 0.02, `sprung back: ${b.lat.toFixed(3)}`);
  // On a wall, pushed toward it: the player stays put and the ghost takes all of it.
  const wall = { x: 5, z: 0.9, heading: 0, vx: 20, vz: 0, touchingWall: true, wallNx: 0, wallNz: 1 };
  P.stepSolid(wall, P.freshBody(), P.planAt(line, 30), { pos: 5, neg: 5 }, dt);
  assert.deepEqual([wall.x, wall.z], [5, 0.9]);
  // BOXES, not circles: two cubes corner to corner touch where circles of the same width would not,
  // and side by side a metre apart they do not.
  assert.ok(P.boxOverlap(0, 0, Math.PI / 4, 1.3, 0, Math.PI / 4), 'corners meet at 1.3m');
  assert.equal(P.boxOverlap(0, 0, 0, 1.01, 0, 0), null);
  assert.ok(P.boxOverlap(0, 0, 0, 0.95, 0, 0), 'flat sides meet under 1m');
});

// ENDLESS: HIGH SPEED PAYS (sim/highspeed.ts, Paul 2026-12-22), and THE CAMERA SEES THE CUBE (render/camclear.ts).
{
  const H = await load('/src/sim/highspeed.ts');
  const { createEndless } = await load('/src/sim/endless.ts');
  check('endless: high speed is 67 on the gauge; its seconds, its road and what that road scored are counted apart', () => {
    eq(H.HIGH_SPEED, 67, 'his number');
    near(H.SLOW_SHARE, 0.2, 1e-9, 'his ratio: a kilometre under it against 200 metres at it');
    const f = { fastS: 0, fastMetres: 0, fastWon: 0, slowWon: 0 }, dt = 1 / 120;
    eq(H.stepFast(f, 66.9, 0.5, 2, dt), 1, 'the points are the road gained times its rate');
    eq([f.fastS, f.fastMetres, f.fastWon, f.slowWon].join(), '0,0,0,1', 'just under: counted as slow road');
    for (let i = 0; i < 120; i++) H.stepFast(f, 67, 67 * dt, 3, dt);
    near(f.fastS, 1, 1e-9, 'a second at it is a second');
    near(f.fastMetres, 67, 1e-6, 'the road gained in it is counted');
    near(f.fastWon, 201, 1e-6, 'and what it scored');
    near(H.DRIFT_FULL_S, 0.8 / 0.65, 1e-9, 'the slide that buys the longest boost');
  });
  check('endless: the real rules count the road at high speed, and a run at high speed scores what it always did', () => {
    const drive = (v) => { const run = createEndless(), p = { x: 0, z: 0, heading: 0, vx: 0, vz: -v, boost: 0 }; for (let i = 0; i < 240; i++) { p.z += p.vz / 120; run.step(p, -p.z, 1 / 120); } return run.state; };
    const fast = drive(90), slow = drive(50);
    near(fast.score, 180 * 3, 0.01, '180m at 90 m/s: three points a metre, as before');
    near(fast.fastWon, fast.score, 1e-6, 'all of it at high speed');
    near(fast.fastS, 2, 1e-6, 'two seconds of it');
    near(fast.fastMetres, 180, 1e-6, 'and 180m');
    eq(fast.slowWon, 0, 'none slow');
    near(slow.slowWon, slow.score, 1e-6, 'at 50 m/s all of it is slow road');
    eq(slow.fastS + slow.fastMetres + slow.fastWon, 0, 'and none is high speed');
  });
  const { buildRoad } = await load('/src/sim/endlessroad.ts');
  const { seams } = await load('/src/core/roadloop.ts');
  const { liftFor } = await load('/src/render/camclear.ts');
  const road = buildRoad(), S = createMapSystem(road.map).builtTrack.samples, { from, to } = seams({ samples: S }, road);
  check('the endless camera sees the cube over the road and its rails, and is left alone on a level road', () => {
    // Is any point of the line under the ribbon or inside a rail? The truth, with no air kept (camclear keeps some).
    const hidden = (i, cam, cube) => {
      for (let k = 1; k < 60; k++) {
        const t = k / 60, x = cam.x + (cube.x - cam.x) * t, y = cam.y + (cube.y - cam.y) * t, z = cam.z + (cube.z - cam.z) * t;
        let at = -1, best = 900;
        for (let j = Math.max(0, i - 80); j <= Math.min(S.length - 1, i + 8); j++) { const d = (S[j].x - x) ** 2 + (S[j].z - z) ** 2; if (d < best && Math.abs(S[j].y - cube.y) < 12) { best = d; at = j; } }
        if (at < 0) continue;
        const s = S[at], c = Math.hypot(s.right.x, s.right.z), half = (s.width / 2) * c, a = ((x - s.x) * s.right.x + (z - s.z) * s.right.z) / c;
        const ground = s.y + (Math.max(-half, Math.min(half, a)) / c) * s.right.y;
        if (Math.abs(a) < half - 0.3 && y < ground - 0.05 && y > ground - 1.5) return true;
        if (Math.abs(Math.abs(a) - half) < 0.34 && y < ground + 0.75 && y > ground - 0.5) return true;
      }
      return false;
    };
    let poses = 0, before = 0, after = 0, lifted = 0, calm = 0, calmLifted = 0;
    for (let i = from + 80; i < to; i += 24) {
      const s = S[i], yaw = Math.atan2(-s.tangent.x, -s.tangent.z), grade = s.tangent.y / Math.hypot(s.tangent.x, s.tangent.z);
      for (const lat of [-0.7, 0, 0.7]) for (const turn of [-0.5, 0, 0.5]) {
        const d = lat * (s.width / 2 - 0.6), cube = { x: s.x + s.right.x * d, y: s.y + s.right.y * d + 0.5, z: s.z + s.right.z * d }, h = yaw + turn;
        const cam = { x: cube.x + Math.sin(h) * 15.5, y: cube.y + 4.05, z: cube.z + Math.cos(h) * 15.5 }; // render/chasecamera.ts at top speed
        const lift = liftFor(S, i, cam, cube);
        poses++;
        if (hidden(i, cam, cube)) before++;
        if (hidden(i, { ...cam, y: cam.y + lift }, cube)) after++;
        if (lift > 0.05) lifted++;
        if (turn === 0 && lat === 0 && Math.abs(grade) < 0.03) { calm++; if (lift > 0.05) calmLifted++; }
      }
    }
    if (before < 40) throw new Error(`the cube was hidden in only ${before} of ${poses} poses with no lift: this test has nothing to hold`);
    eq(after, 0, 'poses where the road or a rail still hides the cube');
    if (lifted > poses * 0.2) throw new Error(`the camera is lifted in ${lifted} of ${poses} poses: it should be the exception`);
    if (calmLifted > calm * 0.02) throw new Error(`on a level road, in the middle, nose straight, it was lifted in ${calmLifted} of ${calm}`);
  });
}

// THE WALL SCAN, BY A GRID (2026-12-22). markEdgesOnRoad opens a wall wherever its edge lies on another stretch of road. It
// asked every sample about every other, which on 22,000 samples of endless road was most of the load; it now asks the
// samples in the squares round the edge. Walls are physics: every recorded lap depends on them. So the rule is written out
// again here, every sample against every other, and the two must agree on every wall of every track, and on a road drawn
// to cross itself all over (the real tracks open ten walls between them, which would hold very little alone).
{
  const { TRACKS } = await load('/src/data/tracks.ts');
  const { buildMap } = await load('/src/sim/map.ts');
  const { markEdgesOnRoad, SAMPLE_SPACING } = await load('/src/sim/track.ts');
  const slow = (S) => {
    const reachSq = (Math.max(...S.map((s) => s.width / 2)) + SAMPLE_SPACING) ** 2;
    return S.map((s) => [-1, 1].map((side) => {
      const px = s.x + side * s.right.x * (s.width / 2), pz = s.z + side * s.right.z * (s.width / 2);
      return S.some((o) => {
        const dx = px - o.x, dz = pz - o.z, r = o.right.x ** 2 + o.right.z ** 2, t = o.tangent.x ** 2 + o.tangent.z ** 2;
        if (dx * dx + dz * dz > reachSq || Math.abs(o.y - s.y) > 2.5 || r < 1e-6 || t < 1e-6) return false;
        return Math.abs((dx * o.right.x + dz * o.right.z) / r) < o.width / 2 - 2 && Math.abs((dx * o.tangent.x + dz * o.tangent.z) / t) <= SAMPLE_SPACING * 0.75;
      });
    }));
  };
  const agree = (name, map) => {
    const S = buildMap(map).samples;
    for (const s of S) s.leftWallOpen = s.rightWallOpen = false; // this pass alone: the folds and a fork's nose are others
    markEdgesOnRoad(S);
    const want = slow(S);
    let open = 0;
    S.forEach((s, i) => {
      if (s.leftWallOpen !== want[i][0] || s.rightWallOpen !== want[i][1]) throw new Error(`${name}: sample ${i} of ${S.length} has its walls open [${s.leftWallOpen}, ${s.rightWallOpen}], the rule says [${want[i]}]`);
      if (want[i][0] || want[i][1]) open++;
    });
    return open;
  };
  check('wall scan: the grid opens exactly the walls the every-against-every rule does, on every track', () => {
    for (const t of TRACKS) agree(t.url, pub(t.url));
    // a figure of eight wound three times round, 16m wide, on one level: it crosses itself and runs beside itself
    const points = Array.from({ length: 90 }, (_, i) => { const a = (i / 90) * Math.PI * 6, r = 30 + i * 0.5; return { x: Math.sin(a) * r, z: Math.sin(a * 2) * r * 0.6 - 2000, elevation: 0, width: 16, banking: 0, grip: 1 }; });
    const open = agree('the knot', { track: points, closedLoop: false, start: { x: 0, z: 0, rotation: 0 } });
    if (open < 200) throw new Error(`the knot opened only ${open} walls: this test has little to hold`);
  });
}

// A SAVE CARRIED INTO ANOTHER WINDOW (data/carry.ts).
{
  const { pack, unpack } = await server.ssrLoadModule('/src/data/carry.ts');
  const store = (o = {}) => { const m = new Map(Object.entries(o)); return { get length() { return m.size; }, key: (i) => [...m.keys()][i] ?? null, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), m }; };
  const frames = Array.from({ length: 2401 }, (_, i) => ({ x: Math.sin(i / 200) * 90, y: 4, z: i / 8, heading: i / 400 }));
  const mine = { 'webcube.lastTrack': 'maps/track2.json', 'webcube.stages': '{"cash":2761}', 'webcube.playerName': 'Zoé & "co"', 'webcube.picture': '2', other: 'not ours', 'webcube.record.v1.maps/track2.json': JSON.stringify({ timeMs: 20008.25, ghost: { frames } }) };
  check('carry: coins, name and laps arrive as they left, and nothing that is not the save', () => {
    const to = store(), hash = pack(store(mine));
    eq(unpack(hash, to), true);
    eq([to.getItem('webcube.stages'), to.getItem('webcube.playerName'), to.getItem('webcube.picture'), to.getItem('other')], [mine['webcube.stages'], mine['webcube.playerName'], null, null]);
    const lap = JSON.parse(to.getItem('webcube.record.v1.maps/track2.json'));
    eq([lap.timeMs, lap.ghost.frames.length], [20008.25, frames.length]);
    const off = Math.max(...lap.ghost.frames.map((f, i) => Math.hypot(f.x - frames[i].x, f.z - frames[i].z)));
    if (off > 0.05) throw new Error(`the ghost is ${off}m off its line`);
    if (hash.length > 12000) throw new Error(`one lap makes an address of ${hash.length} characters`);
  });
  check('carry: a browser that has played keeps its own save', () => {
    const to = store({ 'webcube.lastTrack': 'x', 'webcube.stages': '{"cash":5}' });
    eq([unpack(pack(store(mine)), to), to.getItem('webcube.stages'), to.m.size], [false, '{"cash":5}', 2]);
  });
  check('carry: main.ts takes it in before anything else', () => eq(/^import .*$/m.exec(readFileSync('src/core/main.ts', 'utf8'))[0].startsWith("import '../data/carry'"), true));
}

// THE QUALITY IS CHOSEN ONCE (core/quality.ts), from what a frame costs at each tier: made-up machines, and where each must land.
{
  const { chooseLook, looksFor } = await server.ssrLoadModule('/src/core/quality.ts');
  const computer = looksFor(false, 2), phone = looksFor(true, 3);
  const pick = (costs, kept = null, looks = computer) => { const asked = []; const tier = chooseLook((t) => (asked.push(t), costs[t]), kept, looks); return { tier, asked }; };
  check('quality: a strong machine gets everything, one a little weaker all but the smoothing', () => {
    eq(pick([6, 3, 2, 1]).tier, 0);
    eq(pick([14, 6, 5, 4]).tier, 1);
    eq(pick([30, 10, 7, 5]).tier, 1);
  });
  check('quality: a machine well within its means is not made to draw the smoothing to find out', () => eq(pick([99, 10, 7, 5]).asked.join(), '1'));
  check('quality: a weak machine gets a smaller picture, the weakest no glow', () => {
    eq(pick([60, 16, 10, 7]).tier, 2);
    eq(pick([120, 40, 28, 15]).tier, 3);
  });
  check('quality: where it is not the picture that is slow, the picture stays whole', () => eq(pick([31, 30, 29, 28]).tier, 1));
  check('quality: a near thing stays what it was last time', () => {
    for (const [costs, kept] of [[[8.5, 4, 3, 2], 0], [[7.5, 4, 3, 2], 1], [[40, 12, 8, 6], 1], [[40, 10, 8, 6], 2]]) eq(pick(costs, kept).tier, kept);
  });
  check('quality: a computer keeps its four looks; a phone with a fine screen gets two sharper ones over them', () => {
    eq(computer.map((l) => l.scale), [1, 1, 0.8, 0.65]);
    eq(phone.map((l) => l.scale), [2, 2, 1.5, 1, 0.8, 0.65]);
    eq(looksFor(true, 1).map((l) => l.scale), [1, 1, 0.8, 0.65]);
    eq(looksFor(true, 1.5).map((l) => l.scale), [1.5, 1.5, 1, 0.8, 0.65]);
  });
  check('quality: a phone is as sharp as it can afford, and a weak one is no worse off than it was', () => {
    eq(pick([6, 5, 4, 3, 2, 1], null, phone).tier, 0);
    eq(pick([12, 9, 6, 4, 3, 2], null, phone).tier, 1);
    eq(pick([30, 16, 10, 6, 5, 4], null, phone).tier, 2);
    eq(pick([60, 30, 20, 11.5, 10.9, 9], null, phone).tier, 3); // hardly cheaper smaller: whole, not blurred
    eq(pick([90, 60, 40, 24, 16, 8], null, phone).tier, 5);
    eq(pick([44, 40, 38, 36, 35, 34], null, phone).tier, 3); // the processor is slow: not made to draw the sharp ones either
  });
}

await Promise.all(pending);
await server.close();

const total = passed + failures.length;
if (failures.length) {
  console.error(`\n${failures.length}/${total} FAILED\n`);
  for (const f of failures) console.error(`  x ${f}\n`);
  process.exit(1);
}
console.log(`${passed}/${total} passed`);
