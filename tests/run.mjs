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
