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

function check(name, fn) {
  try {
    fn();
    passed++;
  } catch (err) {
    failures.push(`${name}\n    ${err.message}`);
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
const { mapPaths } = await load('/src/sim/map.ts');
const { decodeGhost, encodeGhost } = await load('/src/net/ghostcodec.ts');
const { TRACKS } = await load('/src/data/tracks.ts');
const { buildTracks } = await load('/src/sim/track.ts');
const { createSurvival } = await load('/src/sim/survival.ts');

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
  if (!(rates[4] <= 5)) throw new Error(`melt rate is unbounded: lap 20 melts at ${rates[4]}`);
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

await server.close();

const total = passed + failures.length;
if (failures.length) {
  console.error(`\n${failures.length}/${total} FAILED\n`);
  for (const f of failures) console.error(`  x ${f}\n`);
  process.exit(1);
}
console.log(`${passed}/${total} passed`);
