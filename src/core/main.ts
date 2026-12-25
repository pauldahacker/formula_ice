// lint-exempt:size init() is one closure over 92 locals; RaceSession extraction is Phase 3 work.
import '../data/carry'; // first: it puts a carried save in place before anything reads one
import { bootPage } from './boot';
import { installFocusGate, keysReachUs } from '../ui/focusgate';
import { currentMode, ENDLESS_OPEN } from '../data/mode';
// createSurvival, the palette and the survival visuals (melt, snowflake, lava)
// are loaded inside init()'s Promise.all, NOT here: each of them chains to
// three.js (trackquery's Vector3, palette -> aurora), and one static import
// from this entry file drags the whole 725 kB three chunk - and an
// unconditional modulepreload for it - onto the HOME page's first paint, which
// is exactly what the dynamic block below exists to prevent. Types are fine:
// they erase at compile time.
import { createSurvivalHud } from '../ui/survivalhud';
import { createBoostBar } from '../ui/boostbar';
import { loadSurvivalBest, saveSurvivalBest } from '../data/survivalrecords';
import { submitSurvivalRun, fetchSurvivalStanding, fetchSurvivalAbove, fetchSurvivalFieldSize, fetchSurvivalPage, fetchFullSurvivalBoard } from '../net/survivalboard';
import type { SurvivalEntry } from '../net/survivalboard';
import { survivalRowsHtml, survivalMineHtml, buildSurvivalRows, survivalLbRowsHtml } from '../ui/survivalboardhtml';
import type { SvBoardRow } from '../ui/survivalboardhtml';
import type { MeltVisual } from '../render/melt';
import { hideLoading, loadingAt, showLoadFailure, webglAvailable } from './loading';
import { wornNow } from '../data/locker';
import { trailPaint } from '../render/trailskins';
import '../style.css';
import { moveInput, resetAutoDrive } from '../input/input';
import { hasDriftedPref, hasDriftedSurvivalPref, hasPausedPref, keyBindingsPref, medalShownPref, rollingStartPref, visitHintsFired } from '../data/controlprefs';
import type { Ghost, GhostRecording } from '../render/ghost';
import { loadRecord, saveRecord } from '../data/records';
import { submitRun, fetchRival, fetchLeaderboardAround, fetchFullLeaderboard, fetchGhostFor, fetchMyBest, fetchTimeDistribution, fetchFieldSize, trackSlug } from '../net/leaderboard';
import type { LeaderboardRow } from '../net/leaderboard';
import { trackEvent } from '../net/analytics';
import { installErrorEvents } from '../net/blindspots';
import {
  cgLoadingStart,
  cgLoadingStop,
  cgGameplayStart,
  cgGameplayStop,
  cgHappytime,
  crazyGamesMuted,
  watchCrazyGamesAudio,
} from '../net/crazygames';
import { computeTargets, medalFor, MEDAL_ORDER } from '../data/medals';
import { y8Break, y8Due, MIN_RACES } from '../net/y8ads';
import { meltRaceField, meltScale, meltScaleNow, isDrifting, createProgress, raceResult, RACE_COLORS } from '../sim/meltrace';
import { projectLap1, rivalLapTargetMs, pickRival, answerOver } from '../sim/rival';
import { createWrongWay } from '../sim/wrongway';
import { placeRaceRecording } from '../sim/racelap';
import type { FieldEntry } from '../sim/meltrace';
import { createRaceBot } from '../sim/racebot';
import { layoutRows, rowFractions, racePaceMs, createRespawner, RACE_REACH_M } from '../sim/raceflakes';
import { stepPackMelt, freshRacer, doomOrder } from '../sim/packmelt';
import { freshBody, planAt, bodyAt, roomFor, stepSolid } from '../sim/solidpack';
import type { MedalTargets, MedalTier } from '../data/medals';
import { survivalMedalFor, lapReached } from '../data/survivalmedals';
import { loadTrainer, exportTrainer } from '../data/trainer';
import { playerName, isAutoGuestName } from '../net/identity';
import { createSfx, setSfxMuted } from '../audio/sfx';
import { playSound, playSoundFor } from '../audio/oneshots';
import { createBoostCue } from '../audio/boostcue';
import { createTopBar, goHome } from '../ui/menu';
import { createSettings } from '../ui/settings';
import { musicMutedPref, sfxMutedPref } from '../audio/audioprefs';
import { nextTrack, openTrack } from '../data/trackselect';
import { PHYSICS_TIMESTEP, MAX_FRAME_DELTA, PLAYER_SIZE, DRIFT_BOOST_MAX_S } from './constants';

// The first thing this file does, before init and before a single module of the
// game is imported.
//
// Every other event in here fires after the boot Promise.all has resolved, which
// means after the whole ~205 kB bundle has downloaded AND parsed. So a visit that
// gave up during the download left no trace at all, and our denominator quietly
// consisted of people who had already finished loading. That is why gameplay
// conversion read 73% on mobile against the 40.56% CrazyGames report: not a
// different numerator, a denominator that had the hard cases filtered out of it
// before we ever counted.
//
// This is as early as a module can run. It still misses anyone who leaves before
// main.js itself arrives - it is 18.5 kB gzipped, and it now downloads in parallel
// with three.js (vite.config.ts), so what it brackets is essentially the whole of
// the big download. keepalive on the request (analytics.ts) is what lets it
// survive the navigation away that it exists to record.
//
// No track slug: the URL is known here, but so is nothing else, and the point of
// this event is to be cheap and unconditional. Both pages fire it - the menu is a
// visit to the game too, and CrazyGames counts it as one.
trackEvent('arrive');
installErrorEvents();


// lint-exempt:fn One closure over 92 locals. Splitting it is the RaceSession
// extraction, which belongs with the survival hook in Phase 3 - finishTimedLap
// has to come out verbatim, because any behaviour change in that block
// silently corrupts leaderboard data.
async function init() {
  const track = await bootPage();
  // Home page, or a dev capture mode: boot.ts has already rendered and there is
  // no 3D game to build.
  if (!track) return;
  // The keyboard, on a portal, before anything else: a newcomer dropped on the grid has
  // clicked nothing yet, and an iframe that has not been clicked hears no keys (ui/focusgate.ts).
  installFocusGate();

  // Everything below is the 3D game, and none of it exists until a track is
  // picked. CrazyGames scores gameplay conversion on the landing page, where
  // three.js is ~150 kB gzipped a player looking at five tiles should never
  // download - let alone parse, which is the slower half of it on a phone.
  const [
    THREE,
    { createPlayerState, stepPlayer, snapPlayerPrev, boostEarned },
    { createPlayerObject, syncPlayerObject, resetPlayer, lightCube, muteCubeEnvironment },
    { updateCamera },
    { createWorld },
    { createAurora, setSkyHeat, sampleJourney },
    { createContrail },
    { createCubeEffects },
    { createGhost, createGhostRecorder },
    { createMapSystem, loadMap },
    { createMinimap },
    { settleQuality, LOOKS },
    { createUI },
    { createMusicPlayer, TRIAL_TRACK },
    { createSpray },
    { pointScale },
    { createFinish },
    { createSurvival, buildLapDistance, MELT_FULL_S },
    { ICE, EMBER, applyPalette },
    { createMeltVisual },
    { createSnowflakes },
    { createLava },
    { createWeather },
    { createFinishBanner },
    { createFinishCam },
    { buildRaceRecording, roadFollower },
    { followTrackIndex },
    { createLobbyCam },
  ] = await Promise.all([
    import('three'),
    import('../sim/player'),
    import('../render/cube'),
    import('../render/chasecamera'),
    import('../render/world'),
    import('../render/aurora'),
    import('../render/contrail'),
    import('../render/effects'),
    import('../render/ghost'),
    import('../sim/map'),
    import('../ui/minimap'),
    import('./quality'),
    import('../ui/ui'),
    import('../audio/music'),
    import('../render/spray'),
    import('../render/pointscale'),
    import('../render/finish'),
    import('../sim/survival'),
    import('../render/palette'),
    import('../render/melt'),
    import('../render/snowflake'),
    import('../render/lava'),
    import('../render/weather'),
    // Grand Prix only, but each chains to three: static, they put it back on the home page.
    import('../render/finishbanner'),
    import('../render/finishcam'),
    import('../sim/racelap'),
    import('../sim/track'),
    import('../render/lobbycam'),
  ]);

  // The start screen carries only the controls; timer, board and gauges appear
  // on the first input. Removed at race start, re-added by restartRace.
  document.body.classList.add('pre-race');
  const MAP_URL = track.url;
  const TRACK_VERSION = track.version ?? 1;
  const TRAINER_MS = track.medals?.bronze; // bronze IS the trainer lap (data/tracks.ts): the rival's unit of pace
  // AN ENDLESS RUN'S EVENTS SAY SO IN THEIR TRACK (net/endlessevents.ts): it is played on the first track's page, and the events policy has no word for its mode.
  const EVENT_SLUG = new URLSearchParams(location.search).has('endless') ? 'endless' : trackSlug(MAP_URL);
  trackEvent('view_track', EVENT_SLUG);

  // Medal targets. An authored ladder (tracks.ts) wins outright inside
  // computeTargets, so resolve it here and skip the board entirely - fetching a
  // distribution only to have it discarded cost a request per page load, and now
  // that the fetch pages it would cost several.
  // Derived targets stay async: null until the fetch lands, or when there's no
  // data at all, and the medal UI simply stays silent until then.
  let medalTargets: MedalTargets | null = track.medals
    ? computeTargets([], track.authorTimeMs, track.medals)
    : null;
  if (!track.medals) {
    void fetchTimeDistribution(MAP_URL, TRACK_VERSION).then((times) => {
      medalTargets = computeTargets(times, track.authorTimeMs, track.medals);
    });
  }
  // The trainer is a build asset, so it lands with the map - the first lap never
  // waits on the network to have an opponent.
  cgLoadingStart();
  loadingAt(0.7); // all the code is here: the road is next
  // THE ENDLESS ROAD (?endless=road, where the mode is open: data/mode.ts): a generated circuit and the lap down its middle stand in for the map file and its trainer.
  // `?endless=1`, the first prototype's blades on an ordinary track, stays a dev link.
  const endlessAsk = ENDLESS_OPEN ? new URLSearchParams(location.search).get('endless') : null;
  const endlessRoad = endlessAsk === 'road' ? (await import('./endlessroad')).makeEndlessRoad() : null;
  const [mapData, trainer] = endlessRoad ? [endlessRoad.map, endlessRoad.trainer] : await Promise.all([loadMap(MAP_URL), loadTrainer(MAP_URL, track.trainerEaseMs)]);

  loadingAt(0.9, 1.8); // the road is known: the world is built, and the page is frozen while it is
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x08114C);
  // Fog matches the background so the terrain's square edge fades into the
  // sky instead of ending in a visible hard line.
  scene.fog = new THREE.Fog(0x2A0B4D, 100, 400);
  if (endlessRoad) scene.fog = new THREE.Fog(0x2A0B4D, 170, endlessRoad.view); // the road's own reach: both sides of its seam are built that far
  const mapSystem = createMapSystem(mapData, endlessRoad?.built);
  // PROTOTYPE, and null in time trial - which is what keeps time trial from
  // being able to notice this feature exists at all.
  const survival =
    currentMode() === 'survival' && trainer
      ? // The ramp stops at the ladder's top rung - see createSurvival.
        createSurvival(
          mapSystem.builtTrack,
          trainer,
          track.survivalMedals?.ice ?? null,
          // The melt race: no per-lap ramp, and a pickup you have to aim for.
          meltRaceField() ? { flatMelt: true, reach: RACE_REACH_M } : {}
        )
      : null;
  // Authored per track (tracks.ts), so it is here from the first frame - no
  // fetch, no null window, nothing to redraw when data lands.
  const survivalTargets = track.survivalMedals ?? null;
  // MELT RACE PROTOTYPE (race.html, dev). A field of real players' laps runs
  // alongside and the melt is scaled by position - sim/meltrace.ts has the
  // rule. Null for every player of the shipped game, so all of this is inert.
  const meltRace = survival && trainer ? meltRaceField() : null;
  const raceLapDistance = meltRace && trainer ? buildLapDistance(mapSystem.builtTrack, trainer) : null;
  const raceLapMetres = raceLapDistance ? Math.max(...raceLapDistance) : 0;
  // Each ghost's whole race is one continuous recording - standing lap, then
  // flying laps, seams blended (sim/racelap.ts) - played by the race step.
  // A staggered two-wide grid beside and behind the player, dealt out at random.
  // SEATED PER RACE, not per page: the pack changes with the rating, and a reload
  // to change it put a loading screen after every finish (2.8s of pack fetch
  // alone at Snowflake, measured) - right where the player decides to go again.
  // The cubes are kept and handed new recordings; only the laps are new.
  const ghostPool: Ghost[] = [];
  // THE PLAYER'S OWN RACE, frame by frame (data/bestrun.ts): one frame per race step,
  // like every ghost's, from the lights to two seconds past the line, then handed to
  // the page, which keeps the fastest. A restart hands over whatever was driven.
  const raceRecorder = createGhostRecorder();
  let selfFinishStep = -1; // the step the player crossed the last line; -1 while racing
  let selfDelivered = false;
  const deliverRun = () => {
    if (selfFinishStep < 0 || selfDelivered) return;
    selfDelivered = true;
    meltRace?.onRun?.({ recording: raceRecorder.takeRecording(), finishStep: selfFinishStep });
  };
  let playerLap1Ms = 0; // the player's first lap of this race, once run (sim/rival.ts)
  function seatPack(entries: FieldEntry[]) {
    const slots = entries.map((_, i) => ({ lat: i % 2 ? 2.4 : -2.4, back: i * 3.5 }));
    for (let i = slots.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [slots[i], slots[j]] = [slots[j], slots[i]];
    }
    for (const g of ghostPool) g.hide();
    // Who is set to melt out this race, if anyone (sim/packmelt.ts).
    // Your own best is never the one set to melt out: it is the run you drove, not a pack cube.
    const doom = doomOrder(entries.map((e) => (e.self ? -1 : e.timeMs)), meltRace?.meltOuts ?? 0);
    // The rival and its two chasers answer lap 1 from the leader's pool of real laps (sim/rival.ts).
    const pool = entries.find((e) => e.rivals?.length)?.rivals;
    const over = answerOver(entries.map((e, i) => ({ timeMs: e.timeMs, hasPool: !!e.rivals?.length, whole: !!e.race, doomed: doom[i] !== undefined })));
    return entries.map((entry, i) => {
      // SOLID, not a hint: these are the cubes you are racing (Paul could not pick them out of
      // the desert at time trial's 0.45; 0.85 until 2026-12-17, "actual colored cubes").
      const color = RACE_COLORS[i % RACE_COLORS.length];
      const g = (ghostPool[i] ??= createGhost(scene, { bodyColor: color, trailColor: color, opacity: 1 }));
      // A race driven whole (your own best) is placed as it is; a lap is built into one.
      const race = entry.race ? placeRaceRecording(entry.race, slots[i], roadFollower(mapSystem.builtTrack), mapData.start) : buildRaceRecording(entry.recording, meltRace!.laps, undefined, slots[i], roadFollower(mapSystem.builtTrack), entry.dealt ?? entry.flying, mapData.start, !!entry.dealt); // dealt laps join at the speed the cube has (sim/racedirector.ts)
      g.show(race.recording);
      // THE RIVAL AND ITS CHASERS (sim/rival.ts): the chosen lap is built at the pick, the same as `race` up to lap 2.
      const slot = slots[i];
      const answer = pool && over[i] !== undefined ? { over: over[i]!, pool, build: (lap: GhostRecording) => buildRaceRecording(entry.recording, meltRace!.laps, undefined, slot, roadFollower(mapSystem.builtTrack), lap, mapData.start, true) } : undefined;
      // `pack`: this ghost's own melt (sim/packmelt.ts). `goneAt`: the step a melted
      // ghost leaves the track, a second after it stops. `base`: the race before the pick, back on a restart.
      return { entry, ghost: g, race, base: race, hint: 0, progress: 0, idx: 0, tracker: createProgress(raceLapMetres), pack: freshRacer(doom[i]), goneAt: -1, answer, picked: !answer, body: freshBody() };
    });
  }
  let seatedEntries = meltRace?.entries ?? [];
  let raceGhosts = seatPack(seatedEntries);
  // Rows of three across the road, one every few seconds of a racing lap, back
  // a moment after they are taken (sim/raceflakes.ts). They replace survival's scatter.
  // Re-laid when the rank's spacing changes (race.ts mutates the rule between races): fewer rows from Ice.
  // A stage that does not melt lays NO flakes (an empty layout, not survival's own): nothing to refill, nothing to explain.
  const layRaceFlakes = () => (meltRace?.noMelt ? [] : meltRace && raceLapDistance ? layoutRows(mapSystem.builtTrack, raceLapDistance, raceLapMetres, rowFractions(racePaceMs(MAP_URL, TRAINER_MS), meltRace.rule.rowEveryS)) : null);
  let raceFlakes = layRaceFlakes();
  let raceRowsEvery = meltRace?.rule.rowEveryS;
  const raceRespawn = createRespawner();
  function applyRaceFlakes() {
    if (meltRace && meltRace.rule.rowEveryS !== raceRowsEvery) {
      raceRowsEvery = meltRace.rule.rowEveryS;
      raceFlakes = layRaceFlakes();
    }
    if (!survival || !raceFlakes) return;
    for (const f of raceFlakes) f.taken = false;
    raceRespawn.reset();
    survival.state.flakes = raceFlakes;
    survival.state.flakesLeft = raceFlakes.length;
  }
  applyRaceFlakes();
  // The lap banner's words. 0-based lap in, a displayed one out - through lapReached, the
  // one place a lap becomes a number (CLAUDE.md). The last lap says so instead.
  const lapBanner = (lap: number, laps: number): string => (laps === 1 ? 'One lap!' : lap >= laps - 1 ? 'Last lap!' : `Lap ${lapReached(lap)}/${laps}`);
  const raceTagNdc = new THREE.Vector3();
  const raceColorCss = RACE_COLORS.map((c) => `#${c.toString(16).padStart(6, '0')}`);
  const RACE_TAG_RANGE_M = 70; // far enough to name the cube up the road, not just the one beside you
  // Said once per player, at the first race start: a rule nobody is told about
  // is a rule nobody plays around.
  const DRIFT_HINT_KEY = 'webcube.driftMeltHint';
  const driftHintSeen = () => {
    try {
      return localStorage.getItem(DRIFT_HINT_KEY) === '1';
    } catch {
      return true; // storage blocked: say nothing rather than every race
    }
  };
  const markDriftHint = () => {
    try {
      localStorage.setItem(DRIFT_HINT_KEY, '1');
    } catch {
      /* nothing to remember it with */
    }
  };
  let raceStep = 0; // physics steps since the race began - every ghost's playback head
  let lastKnockStep = -999; // solid ghosts: one knock sound, not a rattle
  let raceMeltScale = 1;
  let raceFinished = false; // crossed the last line or melted out: input no longer starts a lap
  // After the last line the cube drives on by itself (sim/racebot.ts) while the
  // result comes up; the chequered gate shows only on the final lap.
  const raceBot = meltRace && trainer ? createRaceBot(trainer.recording.frames) : null;
  let botDriving = false;
  const finishBanner = meltRace ? createFinishBanner(scene, mapSystem.builtTrack) : null;
  const finishCam = meltRace ? createFinishCam() : null;
  if (meltRace) meltRace.restart = () => restartRace();
  // THE LOBBY (race.ts): the camera rides the empty track while the pack is found.
  // Leaving it seats the pack with a restart, and the cubes then arrive on the grid
  // one by one (ARRIVE_STEP_MS apart) before the count: a grid filling, not a set piece.
  const lobbyCam = meltRace && trainer ? createLobbyCam(trainer.recording.frames) : null;
  let inLobby = !!meltRace?.lobby;
  const ARRIVE_STEP_MS = 200;
  let arriveAt = -1; // when the first cube arrives, -1 when none are due
  let arrived = 0;
  // How long after the gate chime the buzzer lands on a lap that missed the
  // best. Long enough to be heard as a second thing (the gate sample is 0.54s,
  // so this overlaps its tail), short enough to still belong to the crossing.
  const GATE_TO_BUZZER_MS = 300;
  // Boost/refreeze cues: 2.7s designed clips cut to their animations and faded, so
  // the trim reads as an ending. Boost spans the boost being spent plus a tail into
  // the contrail's ~0.85s puff fade; freeze covers the 0.45s regrow snap-back.
  const BOOST_SOUND_TAIL_S = 0.4;
  const BOOST_SOUND_FADE_S = 0.25;
  const FREEZE_SOUND_MS = 1000;
  const FREEZE_SOUND_FADE_S = 0.2;
  // Gap in px from the cube's screen centre to the left edge of the boost bar -
  // enough to clear the cube at its parked size. Tune by eye.
  const BOOST_BAR_OFFSET_PX = 48;
  // Both modes: drifting is shared physics, so the bar rides the cube everywhere.
  const boostBar = createBoostBar();
  const survivalHud = survival ? createSurvivalHud(survivalTargets) : null;
  // ENDLESS, THE PROTOTYPE (core/endlessrun.ts; Paul 2026-12-19): obstacles on this track, ice
  // as health, close calls. Survival with ?endless=1, dev only; null everywhere else.
  const endlessLap = survival && trainer && !meltRace && (endlessAsk === 'road' || (import.meta.env.DEV && endlessAsk !== null)) ? buildLapDistance(mapSystem.builtTrack, trainer) : null;
  const endlessRun = endlessLap ? (await import('./endlessrun')).createEndlessRun(scene, mapSystem.builtTrack, endlessLap, Math.max(...endlessLap), { play: playSound }, endlessRoad ? (await import('./roadloop')).createRoadLoop(mapSystem.builtTrack, endlessRoad.road, mapSystem.reattach, () => roadWrapped()) : null) : null;
  let roadWrapped = () => {}; // set once the things that remember where the cube was exist
  if (endlessRoad) document.body.classList.add('endless-road');
  if (survival) endlessRun?.reset(survival); // the first lap's obstacles stand on the road from the grid
  if (survival) document.body.classList.add('survival-mode');

  // Same maps, different world. Applied BEFORE anything is built, because the
  // terrain texture is baked once from these numbers. Keyed off `survival`, not
  // the mode: if the trainer asset ever fails to load, survival is null and the
  // run silently becomes a time trial - in the ICE world, so world and rules at
  // least agree. Rare (same-origin build asset), but it is the "connection"
  // variant of the sky-goes-dark reports.
  const palette = endlessRoad ? endlessRoad.palette : survival ? EMBER : ICE;
  applyPalette(palette);

  // ?props=0 is the decor A/B door: the same world bare, for screenshots and
  // for proving a perf complaint is or is not the scatter.
  const decor = new URLSearchParams(location.search).get('props') !== '0';
  const world = endlessRoad ? endlessRoad.world(scene, mapSystem.builtTrack, palette) : createWorld(scene, mapSystem.builtTrack, palette, decor);
  // The cube's melting - shape, wetness and drips. Built once the cube exists,
  // below; the handle is declared here so applyMelt can close over it.
  let meltVisual: MeltVisual | null = null;
  // The floating pickups. Cosmetic only - survival.ts owns where they are and
  // whether one has been taken.
  const snowflakes = survival ? createSnowflakes(scene) : null;

  // Liquid lava the whole circuit sits in. Sized off the track's own bounds so
  // it always reaches past the horizon, and dropped below the lowest point of
  // road so the dips fill and read as pools rather than a flat floor.
  let lava: { update(s: number): void } | null = null;
  if (survival && palette.lavaLevel !== undefined) {
    let minY = Infinity;
    let maxX = -Infinity;
    let minX = Infinity;
    let maxZ = -Infinity;
    let minZ = Infinity;
    for (const smp of mapSystem.builtTrack.samples) {
      minY = Math.min(minY, smp.y);
      minX = Math.min(minX, smp.x);
      maxX = Math.max(maxX, smp.x);
      minZ = Math.min(minZ, smp.z);
      maxZ = Math.max(maxZ, smp.z);
    }
    const span = Math.max(maxX - minX, maxZ - minZ) + 1200;
    lava = createLava(scene, span, minY - palette.lavaLevel);
  }

  // Survival's visible half, split by driver. The CUBE follows melt (applyMelt
  // below) - it shrinks, slumps and refreezes with the number the ice bar reads.
  // The WORLD follows heat (applyHeat, after the sky dome exists): the sun sets
  // as the melt rate ramps, and heat is monotonic within a run, so refreezing
  // saves the cube without un-setting the sun.
  //
  // Melt NEVER touches the physics: a cube that also handles worse would spiral,
  // and the players who melt are the ones least able to afford it.
  const fogRef = scene.fog;
  const coldFog = new THREE.Color(palette.fog);
  const coldFar = fogRef && 'far' in fogRef ? fogRef.far : 220;
  const bgRef = scene.background instanceof THREE.Color ? scene.background : null;
  const coldBg = new THREE.Color(palette.background);

  if (survival) {
    if (fogRef) fogRef.color.copy(coldFog);
    bgRef?.copy(coldBg);
  }

  function applyMelt(melt: number) {
    // The cube itself rounds off, slumps and goes glossy - see render/melt.ts.
    meltVisual?.apply(melt);
    // Everything CAST BY the cube is sized from the cube, not from the melt.
    // The trail is the width of the thing that laid it, the shadow is its
    // silhouette and the mist comes off its back face - so all three read one
    // number, the width melt.ts actually drew this frame (footprint()), as a
    // fraction of the unmelted cube.
    //
    // They used to be three separate guesses at the melt curve - 0.55, 0.5 and
    // 0.45 - and all three were wrong in the same direction: the body scales
    // down but the slump spreads its foot out, so the real silhouette barely
    // narrows at first and never reaches 0.45. A trail that thin behind a
    // slumped cube is the mismatch that shows.
    if (survival) {
      const spread = (meltVisual?.footprint() ?? PLAYER_SIZE / 2) / (PLAYER_SIZE / 2);
      effects.setTrailWidth(spread);
      effects.setShadowScale(spread);
      cubeLeft = spread;
    }
  }
  // Dev-only handle on the melt, so its look can be judged at any fraction
  // without driving a run badly enough to get there: __melt(0.6) in the console.
  // Overwritten by the next physics step, so it is a look, not a cheat.
  // Tree-shaken out of the published build.
  if (import.meta.env.DEV) {
    (window as unknown as { __melt?: (m: number) => void }).__melt = applyMelt;
  }
  const skyDome = createAurora(
    scene, palette.sky.horizon, palette.sky.zenith, palette.sky.boost, palette.sky.curtain, palette.sky.journey
  );
  // The whole atmosphere as one function of heat: sky dome, fog, background
  // and the scene lights all sample the same journey blend, so the fog is
  // always exactly the sky's horizon (the terrain-edge dissolve) and the rails
  // are lit by the same sun the dome shows. No journey (time trial) - no-op.
  function applyHeat(heat: number) {
    const journey = palette.sky.journey;
    if (!journey) return;
    setSkyHeat(skyDome, heat);
    const blend = sampleJourney(journey, heat);
    if (fogRef) {
      fogRef.color.copy(blend.fog);
      // The distance still closes in as the run heats up - fog is the one
      // pressure the sky sweep keeps from the old melt-driven version.
      if ('far' in fogRef) fogRef.far = coldFar - heat * (coldFar * (endlessRoad ? 0 : 0.45)); // the endless road keeps its reach: its seam is built to it
    }
    bgRef?.copy(blend.background);
    world.ambientLight.color.copy(blend.ambient);
    world.ambientLight.intensity = blend.ambientIntensity;
    world.sunLight.color.copy(blend.sun);
    world.terrainMat.color.copy(blend.ground);
  }
  // The real heat is a STAIRCASE - each crossing ramps the melt rate in one
  // step - and a sky that snaps with it reads as a glitch, not a sunset. The
  // shown heat glides up toward the real one at a rate slow enough that a lap's
  // step plays out as a few seconds of the light turning. It only ever climbs
  // within a run, so a target below it means a restart: snap, a fresh run
  // starts at its own dawn.
  const HEAT_FADE_PER_S = 0.06;
  let shownHeat = 0;
  function easeHeat(target: number, dt: number) {
    shownHeat = target < shownHeat ? target : Math.min(target, shownHeat + HEAT_FADE_PER_S * dt);
    applyHeat(shownHeat);
  }
  const music = createMusicPlayer(TRIAL_TRACK);
  const sfx = createSfx();
  // Same idea for the sky: __heat(0.6) in the console instead of surviving to
  // lap five to find out what lap five looks like. Drives the whole atmosphere
  // - dome, fog, lights - held until the next survival step overwrites it, and
  // tree-shaken out of the published build.
  if (import.meta.env.DEV) {
    (window as unknown as { __heat?: (h: number) => void }).__heat = applyHeat;
  }
  // Mute state is restored from the saved preferences; the toggles themselves
  // live in the settings panel, which owns the prefs and hands us the music one.
  // CrazyGames' own mute overrides both toggles, so every path goes through here.
  const applyMute = () => {
    music.setMuted(crazyGamesMuted() || musicMutedPref.get());
    setSfxMuted(crazyGamesMuted() || sfxMutedPref.get());
  };
  applyMute();
  void watchCrazyGamesAudio(applyMute);
  const settings = createSettings({ onMusicMuted: applyMute, onSfxMuted: applyMute });
  const topBar = createTopBar({
    onPause: () => togglePause(),
    onSettings: () => settings.open(),
  });
  const effects = createCubeEffects(scene, { paint: trailPaint(wornNow().trail) }); // the trail worn in the locker (render/trailskins.ts)
  // The boost made visible: contrails shed from the cube's top edges, hanging
  // in the world along the path it drove. Reads PlayerState.boost, writes nothing.
  const contrail = createContrail(scene);
  // Snowfall / rising embers around the cube. Behind the decor A/B door too,
  // so ?props=0 still means "the bare world".
  const weather = decor ? createWeather(scene, !!survival) : null;
  // How much cube is left to cast a wake, driven by applyMelt below. 1 in time
  // trial, where nothing ever melts.
  let cubeLeft = 1;
  const spray = createSpray(scene);
  roadWrapped = () => (contrail.reset(), spray.reset(), wrongWay.reset()); // they hold where the cube was, a sequence away now
  const minimap = createMinimap(mapSystem.builtTrack);
  const ghost = createGhost(scene); // blue: the player's own best
  // Pink: the leaderboard rival ranked one place above the player's best.
  const rivalGhost = createGhost(scene, { bodyColor: 0xff5fb0, trailColor: 0xff9ecb });
  const ghostRecorder = createGhostRecorder();
  // Best-lap recording, session-only for now (like bestMs itself).
  let bestRecording: GhostRecording | null = null;
  // The rival ranked one place above the player's best: their downloaded ghost
  // is what we actually race when the leaderboard has someone to chase, falling
  // back to the player's own best run when it doesn't.
  let rivalRecording: GhostRecording | null = null;
  // Rival's display name for the pink ghost's floating tag.
  let rivalName: string | null = null;
  // True while the pink ghost is the trainer (no PB yet, or slower than it).
  let racingTrainer = false;
  // Set once the player has chosen their own opponent off the pre-race board, so
  // the automatic rank-above pick stops overriding it. The row itself is kept,
  // not just the flag: every board in the game marks the rival by asking who is
  // one rank above, and once you've chosen an opponent that answer is wrong.
  let rivalPinned = false;
  let pinnedRival: LeaderboardRow | null = null;
  // The rows currently on the pre-race board, so picking one can re-mark them.
  let preRaceBoardRows: LeaderboardRow[] = [];
  // Ditto for the pause board, which is pickable too.
  let pauseBoardRows: LeaderboardRow[] = [];
  // Name over the pink cube: what showGhosts actually put there, which differs
  // from rivalName on lap 1 (Professor Ice paces it regardless of who the rival is).
  let shownRivalName: string | null = null;
  // Laps completed in this run. 0 means the standing-start lap.
  let lapIndex = 0;
  // Physics steps since the current lap started - the ghost's playback head.
  let lapStep = 0;
  const camera = new THREE.PerspectiveCamera(75, 1, 0.1, 1000);

  const player = createPlayerObject();
  // Its own white lights, so the ice keeps its colour under the ember sky and
  // the drift trail still looks like it came off this cube - see cube.ts.
  lightCube(scene, camera);
  if (survival) muteCubeEnvironment(player);
  const playerState = createPlayerState(mapData.start);
  // __boost(1) fires a full-strength boost on the spot, so the sparks and the
  // wind can be judged without landing a clean drift first. Overwritten by the
  // next physics step, so it is a look and not a cheat.
  if (import.meta.env.DEV) {
    (window as unknown as { __boost?: (p: number) => void }).__boost = (p) => {
      playerState.boost = DRIFT_BOOST_MAX_S * Math.min(1, Math.max(0, p));
    };
  }

  // Sits the cube on the road without running physics - used while idle so
  // slopes can't pull it before the run starts.
  function settleCube() {
    const q = mapSystem.query(playerState.x, playerState.z);
    playerState.y = q.groundHeight + PLAYER_SIZE / 2;
    playerState.lastTrackQuery = q;
    snapPlayerPrev(playerState);
    player.position.set(playerState.x, playerState.y, playerState.z);
  }

  resetPlayer(player, playerState, mapData.start, camera);
  settleCube();
  // Needs the cube's geometry to build its morph target, so it cannot be made
  // with the rest of survival's visuals above.
  if (survival) meltVisual = createMeltVisual(scene, player);
  // THE CUBE IS DRAWN AS THE MENU SHOWS IT (Paul, 2026-12-17): the ink line, and the hat
  // and everything worn in the locker (data/locker.ts: top, side, tail), in both modes. DEV: ?hat=, ?side=, ?tail=, ?trail=
  // with an item's id (or none) override the locker, to look at one without owning it.
  void import('../render/cubeink').then((ink) => ink.wearCube(player, wornNow(), meltVisual ?? undefined));
  // DEV look test: ?ink=world outlines the rails and the props too (render/worldink.ts).
  if (import.meta.env.DEV && new URLSearchParams(location.search).get('ink') === 'world') {
    void import('../render/worldink').then((m) => m.inkWorld(scene));
  }
  scene.add(player);
  scene.add(camera);

  // Thrown rather than limped past: without WebGL nothing below can exist, and
  // the guard on init() turns this into the no-WebGL sentence instead of the
  // opaque exception THREE.WebGLRenderer raises on these machines.
  if (!webglAvailable()) throw new Error('webgl-unavailable');
  const renderer = new THREE.WebGLRenderer();
  document.body.appendChild(renderer.domElement);
  // Dev-only free camera seam: lets tooling photograph any spot in the built
  // world (decor iteration) without driving there - render once, read pixels.
  if (import.meta.env.DEV) {
    (window as unknown as { __viz?: object }).__viz = { scene, renderer, THREE, samples: mapSystem.builtTrack.samples, moveInput, playerState, survival, get ui() { return ui; } };
  }

  // Silver walls need something to reflect: bake the aurora sky and world into
  // an environment map once. `far` must reach past the sky dome (radius 500).
  // Baked ONCE means survival's rails keep reflecting the day sky after it has
  // set - accepted: a mid-run rebake would hitch low-end devices for a
  // reflection nobody reads at speed.
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(scene, 0, 0.1, 1000).texture;
  pmrem.dispose();

  // Selective glow: bloom lights up only pixels above `threshold` (the ice
  // rails and bright frost), leaving the matte terrain and road crisp.
  // render/finish.ts draws the world, adds the glow (threshold 0.7, strength 0.7, radius 0.5) and smooths the edges.
  const finish = createFinish(renderer, scene, camera);
  if (import.meta.env.DEV) Object.assign((window as unknown as { __viz: object }).__viz, { finish }); // for measuring what each part costs

  // Render scale goes with the look chosen; the canvas keeps its CSS size, so
  // the browser upscales rather than the layout changing.
  let renderScale = 1;

  function updateSize() {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(renderScale);
    renderer.setSize(window.innerWidth, window.innerHeight);
    finish.setSize(window.innerWidth * renderScale, window.innerHeight * renderScale, renderScale);
    pointScale.value = renderScale;
  }
  // Resizing a canvas EMPTIES it, so it is done just before a draw and never after one: done after, it is a black frame.
  let resized = false;
  window.addEventListener('resize', () => (resized = true));

  // What there is to choose from is core/quality.ts's (LOOKS). The glow goes last and the rest of the chain stays: the old
  // fallback rendered raw and the whole sky collapsed to its dark base - a slow machine (or a throttled background tab)
  // silently swapped the palette, which players saw as "the sky randomly goes dark".
  const applyLook = (i: number) => {
    const look = LOOKS[i];
    renderScale = look.scale;
    finish.glow = look.glow !== false;
    finish.smooth(look.smooth ? 4 : 0);
    updateSize();
  };
  // CHOSEN ONCE, behind the loading screen, and never touched again until the next page (core/quality.ts says why): a few
  // draws of the real scene at a look, each waited for (reading a pixel back is what waits), in milliseconds a draw.
  const chooseQuality = () => {
    const gl = renderer.getContext(), pixel = new Uint8Array(4);
    const draw = (times: number) => {
      const from = performance.now();
      for (let i = 0; i < times; i++) {
        finish.render();
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      }
      return (performance.now() - from) / times;
    };
    const cost = (i: number) => {
      applyLook(i);
      draw(3); // new targets, shaders
      return Math.min(draw(3), draw(3));
    };
    applyLook(1);
    for (const from = performance.now(); performance.now() - from < 120; ) draw(1); // a GPU that was asleep while the road was built takes a while to come up to speed
    const { look, name, changed } = settleQuality(cost);
    // ?picture=show says what each look costs on this very device, and ?picture=0, 1, 2... forces one: a phone cannot be measured from here.
    const asked = new URLSearchParams(location.search).get('picture');
    if (asked !== null) {
      const note = document.createElement('div');
      note.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:99;padding:4px;font:12px/1.3 monospace;text-align:center;color:#fff;background:#000b;pointer-events:none';
      note.textContent = LOOKS.map((l, i) => `${i}: x${l.scale}${l.smooth ? ' smooth' : ''} ${cost(i).toFixed(1)}ms`).join(' | ') + ` | chosen ${look}, shown ${LOOKS[Number(asked)] && asked !== '' ? asked : look}`;
      document.body.append(note);
    }
    applyLook(asked && LOOKS[Number(asked)] ? Number(asked) : look);
    // Distinct event names keep time_ms free for what it means everywhere else.
    if (changed) trackEvent(name, EVENT_SLUG);
  };

  const timer = new THREE.Timer();
  timer.connect(document);

  type RaceState = 'idle' | 'running';
  let raceState: RaceState = 'idle';
  // GRAND PRIX COUNTS THE RACE IN (Paul, 2026-09-30): 3, 2, 1, Slide!, on its own,
  // a second after the grid shows. Lights that go out read as a race against
  // people; a start that waits for your first key read as a time trial with ghosts,
  // and 59% of newcomers' grids were never touched. Held input launches on the frame
  // of GO, the same frame the pack leaves, so a player holding the throttle gives
  // away no reaction time (the pack's launch follows player.ts's own law). Never
  // counted while paused, hidden or behind the focus gate: a race nobody can see
  // or steer is not a race they lost. Time trial still starts on the first input.
  const COUNT_BEAT_MS = 650; // 3, 2, 1: GO lands 1.95s after "3"
  const SLIDE_MS = 900; // "Slide!" alone on screen before the lap banner and lessons
  const NUDGE_AFTER_MS = 1500; // the clock running this long with the throttle untouched: say which key
  let raceSerial = 0; // bumped per restart, so a timer from the last race stays quiet
  let gridSince = -1; // when this grid was first drawn, -1 while not armed
  let countFrom = -1; // when "3" showed, -1 while not counting
  let firstGrid = true; // the page's first grid waits a second; a restart barely
  let drove = false; // any input since GO: race_start, as before, means "they drove"
  // PRESS W (Paul, 2026-11-27), both modes: the clock is running and the throttle has
  // not been touched - a turn key started a time trial, or the lights went out on a
  // still cube. The start plate's own keys say which one (ui.flashGoHint). It replaced
  // the race's "Press up to drive" line under "Slide!", which no time trial ever saw.
  let ranSince = -1; // when this run's clock started
  let accelerated = false; // forward input seen since
  let goHintUp = false;
  // WRONG WAY (sim/wrongway.ts): fed every physics step, shown per frame.
  const wrongWay = createWrongWay();
  let wrongWayNow = false;
  let wrongWayUp = false;
  let shownBeat: number | null = null;
  const showBeat = (b: number | null) => {
    if (b === shownBeat) return;
    shownBeat = b;
    meltRace?.onCountdown?.(b);
  };
  const stopCountdown = () => {
    gridSince = countFrom = -1;
    showBeat(null);
  };
  // rAF stops in a hidden tab, and coming back to a count that "ran" meanwhile would start the race at once.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && raceState === 'idle') stopCountdown();
  });
  // The keys went elsewhere mid-race (ui/focusgate.ts), or a Y8 ad came late, over a run already begun (net/y8ads.ts):
  // pause for it, and resume when NONE of them holds the game. Only a pause THIS took, never one the player asked for.
  const holders = new Set<string>();
  let pausedForThem = false;
  const hold = (who: string, now: boolean) => {
    holders.add(who);
    if (!now || raceFinished || paused || document.hidden) return;
    pausedForThem = true;
    togglePause(false);
  };
  const letGo = (who: string) => {
    holders.delete(who);
    if (holders.size) return;
    if (pausedForThem && paused) togglePause(false);
    pausedForThem = false;
  };
  document.addEventListener('keys-lost', () => hold('keys', raceState === 'running'));
  document.addEventListener('keys-back', () => letGo('keys'));
  document.addEventListener('ad-late', () => hold('ad', true)); // on the start line too: a key would start the run under it
  document.addEventListener('ad-gone', () => letGo('ad'));
  // Lap the goal callout was last shown for, so lap 1 and lap 2 each get one
  // (warm-up, then the stakes) and later laps get none.
  let hintedLap = -1;
  // Whether a snowflake has ever been collected this page load - the sticky
  // "grab the snowflakes" line shows at every race start until one is.
  let flakeGrabbed = false;
  // True while the touch drift hint is up and hasn't been acted on yet.
  let driftHintUp = false;
  // Which lap each remaining lesson lands on. Laps, not a stopwatch: a lap is the
  // unit the player is actually working in, and a crossing is a natural pause in
  // the driving where a line of text can be read. The old clock fired mid-corner
  // at whatever moment it happened to reach, which is the worst time to ask
  // someone to read anything.
  //
  // Lap 2 for pause, lap 3 for lift-off, so they arrive one lesson at a time with
  // a whole lap between them and neither lands on the standing start.
  const PAUSE_HINT_LAP = 2;
  const LIFT_HINT_LAP = 3;
  let liftHinted = visitHintsFired.has('lift');
  let pauseHinted = visitHintsFired.has('pause');
  let elapsedMs = 0;
  let paused = false;
  let bestMs: number | null = null;
  // Previous step's wall contact, so the hit sound fires once per collision.
  let prevTouchingWall = false;
  let wallQuietUntil = 0; // endless: when the wall may knock again (below)
  // Fixed-timestep accumulator: render deltas pour in, physics drains in
  // whole PHYSICS_TIMESTEP steps, and the remainder becomes the render
  // interpolation factor - so the sim is identical at any refresh rate.
  let accumulator = 0;
  // Latched while a boost whoosh is playing, so it fires ONCE per boost - at the
  // moment the contrail actually starts flowing, not every frame boost is spent.
  // Cleared when boost runs out. See the frame loop.
  const boostCue = createBoostCue();

  // Shared by the pause bar's restart icon and the result screen's button.
  // A function declaration so the top bar (built earlier) can reference it.
  // No gameplayStop here: a restart puts the cube back on the same line of the
  // same track, which is still gameplay. Only leaving for the menu ends it.
  // But the mirror is needed: a survival death arrives here through
  // freezeForWin, which DID stop the clock and pause both audio buses, and
  // nothing on the retry path goes through togglePause to undo that. Without
  // the restart below, CrazyGames (and our own active_ms) measured only the
  // first run of every session, and engine SFX stayed dead from run two on.
  // How far behind the line a rolling restart drops the cube: enough road to
  // be at FULL speed and settled well before the gate. Grown twice on Paul's
  // call (50 then 120 were both too short for a best start).
  const ROLLBACK_M = 180;
  // True from a rolling restart's first input until the cube crosses the line:
  // the run-up. The clock, ghosts and recorder all wait for the crossing.
  let rollingPending = false;

  // The spawn ~ROLLBACK_M before the gate, facing along the road. Walked back
  // through the samples of the path that ARRIVES at the start node - on forked
  // maps the samples array is not spatially contiguous across paths, so a
  // plain index walk from the gate could jump to an unrelated branch.
  function rollingSpawn(): { x: number; z: number; rotation: number } {
    const track = mapSystem.builtTrack;
    const samples = track.samples;
    const startNode = track.paths[0].from;
    const incoming = track.paths.find((p) => p.to === startNode);
    let i = incoming ? incoming.end : samples.length - 1;
    const stop = incoming ? incoming.start : 0;
    let travelled = 0;
    while (i > stop && travelled < ROLLBACK_M) {
      travelled += Math.hypot(samples[i].x - samples[i - 1].x, samples[i].z - samples[i - 1].z);
      i--;
    }
    const s = samples[i];
    // Facing along the tangent: player forward is (-sin h, -cos h), so the
    // heading that drives INTO the tangent is atan2 of its negation.
    return { x: s.x, z: s.z, rotation: Math.atan2(-s.tangent.x, -s.tangent.z) };
  }

  function restartRace() {
    // Where the restart puts the cube is the player's stored choice (the
    // settings "Restart from" toggle), never a per-press question. Survival
    // always stands: melt runs from the gun, and a run-up is ice thrown away.
    const rolling = !survival && rollingStartPref.get();
    survival?.reset();
    if (survival) endlessRun?.reset(survival);
    if (endlessRoad) easeHeat(0, 0); // the endless road's sky is rewritten by the run (render/roadsky.ts): read the first world's again now, not at the first step
    // A new run has earned nothing yet - and the medal it wins is what the end
    // screen celebrates, so a stale one here would replay the last run's cube.
    runMedal = null;
    // Melt is only applied while a run is LIVE, so nothing was putting the look
    // back: a retry re-armed the run and left a half-melted cube on the start
    // line. reset() takes the cube and its drips, applyMelt the heated world.
    //
    // ...and this takes the HUD, which is the same fault one layer up. The
    // readout is painted from update(), update() only runs while a run is live,
    // so everything it owns kept the dead run's values until the next one
    // actually started - an empty size bar, the last distance, and the panic
    // vignette at full melt over a fresh start line. Worst on the next-track
    // tile, where that red then sits there for the whole page load.
    // Called after survival.reset(), so the state it reads is already zeroed.
    if (survival) survivalHud?.update(survival.state);
    meltVisual?.reset();
    contrail.reset();
    applyMelt(0);
    snowflakes?.reset();
    survivalHud?.hide();
    // A rolling restart parks the cube ~ROLLBACK_M before the line instead:
    // the run-up builds speed, and the clock starts at the crossing (the
    // gateCross branch in the loop). Trial only - callers guard it.
    rollingPending = rolling;
    resetPlayer(player, playerState, rolling ? rollingSpawn() : mapData.start, camera);
    mapSystem.reset();
    settleCube();
    effects.reset();
    spray.reset();
    // Best recording survives reset (like bestMs); the ghost just hides
    // until the next lap actually starts.
    ghostRecorder.reset();
    ghost.hide();
    rivalGhost.hide();
    lapStep = 0;
    deliverRun(); // a restart before the cool-down ran out: the run is still the run
    raceRecorder.reset();
    selfFinishStep = -1;
    selfDelivered = false;
    raceStep = 0;
    raceMeltScale = 1;
    raceFinished = false;
    botDriving = false;
    raceBot?.reset();
    finishCam?.stop(camera);
    finishBanner?.hide();
    // A new pack was handed over for this race (race.ts, after the rating moved).
    if (meltRace && meltRace.entries !== seatedEntries) {
      seatedEntries = meltRace.entries;
      raceGhosts = seatPack(seatedEntries);
    }
    for (const r of raceGhosts) {
      r.progress = 0;
      r.idx = 0;
      r.pack = freshRacer(r.pack.doomAt); // the same race again: the same cubes are set to go
      r.goneAt = -1;
      r.body = freshBody();
      r.race = r.base; // and they answer this race's lap 1, not the last one's
      r.picked = !r.answer;
      r.tracker.reset();
      r.ghost.show(r.race.recording); // resets its trail, or it streaks from the finish to the grid
    }
    // Out of the lobby: the grid fills a cube at a time (the loop shows them).
    if (inLobby && meltRace && !meltRace.lobby) {
      inLobby = false;
      for (const r of raceGhosts) r.ghost.hide();
      arrived = 0;
      arriveAt = performance.now() + 250;
    }
    meltRace?.onReset?.();
    applyRaceFlakes(); // after survival.reset() above laid its own
    lapIndex = 0; // restart means a standing start again
    raceState = 'idle';
    stopCountdown();
    drove = false;
    raceSerial++;
    resetAutoDrive(); // restart waits for fresh input, not last lap's throttle
    elapsedMs = 0;
    accumulator = 0;
    prevTouchingWall = false;
    // Undo freezeForWin's pair when the restart came from a dead run. Guarded on
    // paused so a restart pressed mid-run (pause bar) doesn't fire a spurious
    // gameplayStart - the clock never stopped on that path.
    if (paused) {
      cgGameplayStart();
      music.setPaused(false);
      sfx.setPaused(false);
    }
    paused = false;
    topBar.setPaused(false);
    ui.setTime(0);
    ui.hideResult();
    ui.hidePause();
    ui.showControls();
    driftHintUp = false;
    ranSince = -1;
    accelerated = goHintUp = false;
    wrongWay.reset();
    wrongWayNow = false;
    // Back to the bare start screen: the HUD only appears once you're driving.
    document.body.classList.add('pre-race');
    document.body.classList.remove('is-paused');
    // Parked again, so the board is offered again.
    showPreRaceBoard();
  }

  // Restart BUTTONS take a Y8 ad break first (net/y8ads.ts); the R key does not.
  // In endless only once a few runs have ended, and a second press while a break is being asked for is not a second one.
  let asking = false;
  const retryRun = () => {
    if (!endlessRun || y8Due(MIN_RACES.endless)) {
      if (asking) return;
      asking = true;
      void y8Break('next', 'retry').then(() => ((asking = false), restartRace()));
    } else restartRace();
  };
  const ui = createUI(retryRun, () => togglePause(false), () => (cgGameplayStop(), goHome()));
  // Dev-only handle on the UI, so callout and hint timing can be driven from the
  // console without completing a lap. Tree-shaken out of the published build.
  if (import.meta.env.DEV) (window as unknown as { __ui?: typeof ui }).__ui = ui;
  // DEV: a faked finish (?finish=, race.ts) plays the REAL finish shot - the bot drives, the camera stands in front - so the end screen is seen as a player gets it.
  if (import.meta.env.DEV && finishCam) (window as unknown as { __finishShot?: () => void }).__finishShot = () => ((raceFinished = true), (raceState = 'running'), (botDriving = true), finishCam.start(camera, player, playerState.vx, playerState.vz));
  // The pause panel names the map it is about - survival's names differ.
  ui.setPauseTrack(survival ? track.survivalName ?? track.name : track.name);

  // The pause panel's way on to the next track. Tagged with where it goes, so
  // "did the nudge work?" is a query rather than a guess.
  //
  // Offered from the moment the track loads, not from lap 2. It used to wait for
  // the first crossing, on the reasoning that an exit offered during a standing
  // start invites someone to leave a track they have not actually played. That
  // trades a real cost for a hypothetical one: it made the panel's contents change
  // between one pause and the next, and it meant the one surface that says other
  // tracks exist was missing for exactly the players most likely to be looking for
  // a way out. Nobody leaves a track by accident - it is a tile you have to pick.
  //
  // nextTrack wraps (tracks.ts), so the last map's next is the first.
  const upNext = nextTrack(track);
  // Called again after every saved record: the offer is what shows the next map
  // going from locked to open (unlocks.ts), and both surfaces re-render in place.
  function offerNextTrack() {
    const go = () => {
      trackEvent('next_track', trackSlug(upNext.url));
      cgGameplayStop();
      // openTrack navigates to ?track=, and the MODE is read from storage rather
      // than the URL - so survival stays survival across the hop without the
      // link having to carry it.
      openTrack(upNext.url);
    };
    ui.setNextTrack(upNext, go);
    survivalHud?.setNextTrack(upNext, go);
  }
  offerNextTrack();

  // Professor Ice's standing lap is for someone who has never set a time here: on lap 1
  // a stored (flying) ghost would just vanish up the road, and a newcomer has
  // nothing else to chase. Anyone with a time already knows the track and would
  // rather see their own ghost and their rival, even briefly.
  function inNewcomerWarmup(): boolean {
    // A chosen opponent outranks the warm-up too. Otherwise lap 1 puts Professor
    // Ice in the pink cube while the board names the player you picked - the same
    // "pink row doesn't match the pink ghost" mismatch, from the other end.
    return !rivalPinned && lapIndex === 0 && bestMs === null && trainer !== null;
  }

  // Reveal the ghosts for the next lap: blue is the player's own best, pink is
  // the rival above - except during the newcomer warm-up, which races Professor Ice.
  function showGhosts() {
    // Survival shows NO ghost at all. There is nobody to race here: the mode is
    // you against a countdown, and a cube on the road ahead only ever suggested
    // otherwise. His recorded lap survives inside survival.ts as a lap
    // coordinate and as the line the flakes are placed along, and that is all.
    if (survival) {
      ghost.hide();
      rivalGhost.hide();
      shownRivalName = null;
      return;
    }
    if (inNewcomerWarmup() && trainer) {
      ghost.hide();
      rivalGhost.show(trainer.recording);
      // The trainer is the one ghost that is not replayed as driven: an eased
      // Professor Ice drives the same line more slowly (tracks.ts). Set on every
      // show, and reset below for anyone else, because the pink cube is shared
      // between the trainer and a real rival - leaving a rate behind would replay
      // another player's lap at the trainer's easing and quote the wrong time.
      rivalGhost.setRate(trainer.rate);
      shownRivalName = trainer.name;
      return;
    }
    rivalGhost.setRate(1);
    if (bestRecording) ghost.show(bestRecording);
    else ghost.hide();
    if (rivalRecording) rivalGhost.show(rivalRecording);
    else rivalGhost.hide();
    shownRivalName = rivalName;
  }

  // What the board waits for: a finished lap, and nothing else. Measured: under
  // half of the players who complete a lap ever beat the trainer, so gating the
  // standings - and rivals, and the pick list - on that hid the competitive half
  // of the game from the majority, who are exactly the ones needing a reason to
  // drive again. Professor Ice stays as the pace to beat and the medal benchmark;
  // it just doesn't hold the door any more. One expression, because several call
  // sites need it and a board that forgets it on a re-render (picking a rival
  // redraws it) un-greys itself for someone with no time yet.
  //
  // RE-GATED on Professor Ice, 2026-08-13. It had been "have you set any time at
  // all", which is what 6b1a546 reduced it to after the original trainer gate
  // proved brutal: measured on the old trainers, a player could drive 7-10 laps
  // and still be shut out a quarter of the time (74.4% cleared), and 4-6 laps
  // cleared only 54.7%. That is a gate that punishes willingness, and removing it
  // was right.
  //
  // What makes it viable now is that the trainers are 2s slower (tracks.ts). On
  // the same population that reads 83.3% cleared at 4-6 laps and 93.0% at 7-10 -
  // an apprenticeship rather than a wall, which is the property a gate has to have
  // to be fair.
  //
  // The trainer !== null guard is not defensive noise: a track whose tutor asset
  // is missing or fails to load has nothing to beat, and without this every player
  // on it would be locked out permanently with no way to earn their way in.
  const boardLocked = () => trainer !== null && !hasBeatenTrainer();

  // The board, in the HUD board's own corner, for as long as the cube is parked.
  // Rows with a stored lap can be clicked to watch it.
  function showPreRaceBoard() {
    if (raceState !== 'idle') return;
    // Survival's own field, in survival's own corner board rather than this one:
    // repainted on every return to the line, because the fetch can land while
    // the board is display:none (mid-run), where the scroll window measures rows
    // at zero height and needs a visible pass to size itself.
    if (survival) {
      paintSvStartBoard();
      return;
    }
    // Not before the player has driven at all. On a first-ever start the board can
    // only be the locked one, so the first thing the game would say to a brand-new
    // arrival is that they are not allowed in - before they have touched the
    // controls, and on the metric CrazyGames scores us on. Measured, that audience
    // is real: of players with a time, 1,818 (24%) drove exactly one lap, and only
    // 15% of them clear the eased trainer. From the second start it has context -
    // they have a time, they have seen Professor Ice, and "beat him to enter" is a
    // target rather than a refusal.
    //
    // bestMs, not lapIndex: a returning player with a stored time gets the board
    // on their first start of the session, which is right - they have driven here.
    if (bestMs === null) return;
    // Before beating the trainer the board is shown LOCKED rather than hidden.
    // Hiding it taught a newcomer that the game has no competitive half at all -
    // they left believing they had seen it. Greyed out, the same field is an
    // invitation.
    void fetchFullLeaderboard(MAP_URL, TRACK_VERSION, playerName(), bestMs, trainer).then((rows) => {
      if (raceState !== 'idle') return; // they started driving while it loaded
      // Through withPinnedRival like every other board: a fresh fetch marks the
      // rank above you, so after a restart this board named one opponent while
      // the pink cube on track was still the one the player had chosen.
      preRaceBoardRows = withPinnedRival(rows);
      ui.setPreRaceBoard(preRaceBoardRows, raceAgainst, boardLocked());
    });
  }

  // Pick a new opponent off the board: their stored lap becomes the pink ghost.
  // Pinned, because refreshRival re-picks the player one rank above on every new
  // PB - without this, choosing an opponent would silently undo itself the moment
  // the player improved.
  // Pickable from the start line and from the pause board mid-lap. Both ghosts
  // replay against elapsed lap time, so a swap mid-run just moves the pink cube
  // to where the new opponent was at this point in THEIR lap.
  // Parked or paused, and on the board. Not mid-lap: the corner HUD names the
  // rival rather than offering a new one, so a click while driving can't swap the
  // cube you're chasing halfway round. boardLocked replaces the old trainer gate
  // here - without it nothing guarded the pick at all, and a board still greyed
  // out and telling the player to finish a lap answered their clicks anyway.
  const canPickRival = () => (raceState === 'idle' || paused) && !boardLocked();

  async function raceAgainst(row: LeaderboardRow) {
    if (!canPickRival() || !row.userId) return;
    const who = row.isUser ? playerName() : row.name;
    const recording = await fetchGhostFor(MAP_URL, TRACK_VERSION, row.userId);
    if (!canPickRival()) return; // they started driving while it loaded
    // A row can carry a time and no ghost: scores predate ghost storage, and a
    // blocked network answers the same way. SAY so - silently doing nothing is
    // indistinguishable from a dead button, which is exactly how it read.
    if (!recording) {
      ui.flashChase(`no saved lap for ${who}`, 'own');
      return;
    }
    rivalPinned = true;
    pinnedRival = { ...row, isRival: true, isUser: false };
    racingTrainer = false;
    setRival(recording, who);
    ui.flashChase(`racing ${who}`, 'rival');
    // Re-mark whichever board is open so exactly one row is pink, and it is this
    // one. Paused, the pre-race board is long gone and its board is the live one.
    // keepScroll: the player is looking at the row they just picked, which is
    // rarely their own - snapping back to their rank would hide it.
    if (paused) {
      ui.setPauseLeaderboard(withPinnedRival(pauseBoardRows), raceAgainst, true);
    } else {
      preRaceBoardRows = withPinnedRival(preRaceBoardRows);
      ui.setPreRaceBoard(preRaceBoardRows, raceAgainst, boardLocked(), true);
    }
    // And the HUD board underneath, which neither branch above touches: picking
    // from the pause board left the corner still naming the previous rival until
    // the next lap finished, so the pink cube and the pink row disagreed for a
    // whole lap. Skipped while the pre-race board owns the corner (setLeaderboard
    // no-ops there anyway) - the race start refreshes it.
    refreshLeaderboard();
  }

  // The pink ghost is the trainer until the player beats its flying lap, then the
  // leaderboard entry one place above. So the rival is never slower than the
  // trainer, and a fresh board or a blocked network still gives lap 1 a target.
  // Guards against a slower earlier fetch answering after a newer one. Two are
  // genuinely in flight on load: refreshRival runs with the local best, then
  // reconcileBest can adopt a better server time and refresh again a round-trip
  // later. Out of order, you'd chase the easier rival that matched your old
  // time, silently. Bumped in the trainer branch too, so a pending fetch can't
  // overwrite a later synchronous assignment.
  let rivalToken = 0;

  function refreshRival(timeMs: number | null) {
    // A chosen opponent outranks the automatic one - see raceAgainst.
    if (rivalPinned) return;
    const token = ++rivalToken;
    if (trainer && (timeMs === null || timeMs >= trainer.timeMs)) {
      // Same easing as showGhosts, for the same shared pink cube.
      rivalGhost.setRate(trainer.rate);
      racingTrainer = true;
      setRival(trainer.recording, trainer.name);
      return;
    }
    racingTrainer = false;
    void fetchRival(MAP_URL, TRACK_VERSION, timeMs).then((r) => {
      if (token !== rivalToken) return; // a newer refresh already answered
      setRival(r?.ghost ?? null, r?.entry.name ?? null);
    });
  }

  // Pop the new rival in mid-lap rather than making the player wait for the next.
  // On lap 1 it only lands in state - showGhosts keeps Professor Ice on screen there.
  function setRival(rec: GhostRecording | null, name: string | null) {
    rivalRecording = rec;
    rivalName = name;
    if (raceState !== 'running') return;
    // Must be the SAME test showGhosts uses, or the two disagree about who paces
    // lap 1. `lapIndex === 0 && trainer` was wrong: for a returning player it
    // suppressed the reveal on lap 1 even though showGhosts had already decided
    // to race their real rival, so a fetch landing after the start left the pink
    // cube missing until lap 2.
    const pacedByTrainer = inNewcomerWarmup();
    if (!pacedByTrainer) {
      rivalGhost.setRate(1); // a real rival's lap is replayed as they drove it
      if (rec) rivalGhost.show(rec);
      else rivalGhost.hide();
      shownRivalName = name;
    }
    // First start happened before the rival landed - say the goal now.
    announceGoal();
  }

  // True once the player's own best beats Professor Ice - they've graduated off
  // the trainer and know the track.
  // A function declaration on purpose: boardLocked above is defined earlier and
  // calls this, which hoisting allows and a const arrow would not.
  function hasBeatenTrainer(): boolean {
    return trainer !== null && bestMs !== null && bestMs < trainer.timeMs;
  }

  // One callout per lap for the first two laps only. Silent afterwards - by then
  // the player knows what the pink cube is - and silent throughout for anyone
  // who has already beaten the trainer, for whom every line is just noise.
  // What a start says: the lap, the drift lesson and the goal. At the first input in
  // time trial; in a race, once "Slide!" has had the screen (SLIDE_MS after GO).
  function announceStart() {
    // EVERY LAP IS SAID, in the banner "Last lap!" uses (Paul): survival's own lap
    // banner is hidden on the race page, so laps one and two passed unannounced
    // and the final one arrived out of nowhere. The very first race says the
    // drift rule here instead, once - a rule nobody is told is a rule nobody
    // plays around - and that race's lap 1 goes without saying.
    // "Lap 1/3", not "Lap 1" (Paul): how long a race is should not have to be found
    // out. The drift rule used to take this banner's place in a player's first race,
    // so the one race that most needed to say "1/3" never did; it follows it now.
    if (meltRace) {
      ui.flashLapText(lapBanner(0, meltRace.laps));
      if (!meltRace.noMelt && !driftHintSeen()) { // kept for the first race that melts
        markDriftHint();
        window.setTimeout(() => raceState === 'running' && !raceFinished && ui.flashLapText('Drifting melts you faster'), 2700);
      }
    }
    // Not hidden outright on touch: the steering hint has done its job, and
    // the drift half now gets its turn to say what it is.
    // Survival forces it on the first survival run whatever the player has
    // done in time trial - see hasDriftedSurvivalPref for why it is a
    // separate lesson rather than the same one.
    ui.flashDriftHint(!!survival && !hasDriftedSurvivalPref.get());
    driftHintUp = true;
    // Name the goal out loud - new players otherwise never learn the pink
    // cube is their target.
    announceGoal();
  }

  function announceGoal() {
    // SURVIVAL SPEAKS TO EVERYONE, once, on lap one. The guards below are time
    // trial's: they go quiet for anyone who has already beaten the trainer,
    // because by then every line about him is noise. In survival that silenced
    // the one sentence explaining the mode - and the players it silenced are
    // exactly the experienced ones most likely to try it.
    if (survival) {
      // STICKY, not flashed, and re-shown every run until the first grab: a
      // timed flash was gone while a first-timer was still learning to steer,
      // and the flake is the one lesson with a completable goal - so the line
      // stays until the goal completes (dismissChase in the pickup handler).
      // Veterans grab on lap one and dismiss it in seconds.
      if (endlessRun) return void ui.flashChase('dodge the obstacles', 'own'); // the prototype's goal, said once a run
      if (meltRace?.noMelt) return void ui.flashChase('finish in the top 3', 'own'); // no melting on this stage: the goal, and nothing about flakes
      if (flakeGrabbed) return;
      ui.stickyChase('grab the snowflakes to refreeze', 'own');
      return;
    }
    if (hasBeatenTrainer()) return;
    if (lapIndex > 1 || hintedLap === lapIndex) return;
    // Lap 1 always has something to say; later laps only when there's a target.
    if (lapIndex === 0 || rivalName) {
      const hint = chaseHint();
      hintedLap = lapIndex;
      ui.flashChase(hint.text, hint.kind);
    } else if (bestRecording) {
      hintedLap = lapIndex;
      ui.flashChase('beat your blue ghost', 'own');
    }
  }

  // Lap 1 starts from a standstill, so it only ever asks you to keep up - the
  // stakes are named on lap 2, the first lap that starts flying and so the first
  // whose time can realistically beat Professor Ice's. The colour has to follow the text:
  // any line naming the pink cube must be pink, or it reads as being about the
  // blue one.
  function chaseHint(): { text: string; kind: 'rival' | 'own' } {
    // Survival's one line is an instruction, not an introduction: it names the
    // only thing on the road that helps. Blue, because there is no pink cube
    // any more for the pink wording to refer to.
    if (survival) return { text: endlessRun ? 'dodge the obstacles' : meltRace?.noMelt ? 'finish in the top 3' : 'grab the snowflakes to refreeze', kind: 'own' };
    if (lapIndex === 0) {
      return racingTrainer && trainer
        ? { text: `Warm-up: try to beat ${trainer.name}`, kind: 'rival' }
        : { text: 'Warm-up', kind: 'own' };
    }
    if (racingTrainer && trainer) {
      return { text: `catch the pink ghost: ${trainer.name}`, kind: 'rival' };
    }
    return { text: `catch the pink ghost: ${rivalName}`, kind: 'rival' };
  }

  // In-race the HUD carries only two rows: you, and the one player ahead of you
  // (the pink ghost). The full field is a pause-screen thing - mid-lap there is
  // no time to read a table, and the rival is the only target that matters.
  // markRival already tags the row directly above the user, so the filter keeps
  // them in order; it also covers the pre-trainer board, where that row is
  // Professor Ice. Runs on load and after each new best.
  // The pink row has to name the pink cube. With a chosen opponent that isn't
  // whoever sits one rank above any more, so the automatic mark is stripped and
  // moved onto the pick - marked in place, at the rank they actually hold.
  // `insertIfMissing` is only for the two-row touch HUD, which is a "you and your
  // target" pair rather than a board: with no ranking around it there is no
  // position to preserve, and without the row it would show one lonely line. On a
  // real board an injected row is a duplicate sitting at the wrong rank.
  function withPinnedRival(rows: LeaderboardRow[], insertIfMissing = false): LeaderboardRow[] {
    if (!pinnedRival) return rows;
    const out = rows.map((r) =>
      r.userId && r.userId === pinnedRival!.userId
        ? { ...r, isRival: true }
        : { ...r, isRival: false }
    );
    if (insertIfMissing && !out.some((r) => r.isRival)) {
      out.push({ ...pinnedRival, isRival: true });
      // Faster times first, so the board still reads top-down like a board.
      out.sort((a, b) => (a.timeMs ?? Infinity) - (b.timeMs ?? Infinity));
    }
    return out;
  }

  // Touch keeps the two-row HUD (you + rival) - a phone has no room beside the
  // timer for ten names. Everywhere else the full window comes back: the nine
  // ranked above you plus your own row, backfilled from below near the top.
  // Where this player stands, as of the last board fetch. Null until they have a
  // time. The board is the only thing that knows it - fetchLeaderboardAround
  // counts everyone faster than our time to place the row - and it is right the
  // moment the lap lands, because that count is taken against the new time and
  // never waits on submitRun reaching the server.
  let myRank: number | null = null;
  // Where the player stood when this session began, so the medal screen can show
  // what the session has been worth rather than only where they are now.
  //
  // sessionStorage, not a variable: opening a track is a page navigation, so a
  // plain field would reset to "wherever they already are" every time they moved
  // along the chain and every climb would read as zero. Per track, because a rank
  // on one board says nothing about another.
  //
  // Captured on the FIRST rank this session sees, whatever it is - including the
  // fieldSize+1 an unranked newcomer starts from, which is the honest answer to
  // "where did you begin" for someone who began off the board entirely.
  const START_RANK_KEY = `webcube.startRank.${MAP_URL}`;
  function sessionStartRank(): number | null {
    try {
      const v = sessionStorage.getItem(START_RANK_KEY);
      return v === null ? null : Number(v) || null;
    } catch {
      return null;
    }
  }
  function noteStartRank(rank: number) {
    try {
      if (sessionStorage.getItem(START_RANK_KEY) === null) {
        sessionStorage.setItem(START_RANK_KEY, String(rank));
      }
    } catch {
      // No storage: the climb line simply never shows. It is a flourish.
    }
  }
  // What the medal screen puts under the tier, or null when there is nothing to
  // report - no start on record, or no ground gained since it.
  function sessionClimb(): { from: number; to: number } | null {
    const from = sessionStartRank();
    if (from === null || myRank === null || from <= myRank) return null;
    return { from, to: myRank };
  }
  // How many players are on the board while we are not yet on it. Recovered from
  // the rows rather than plumbed through a return type: with no time the window is
  // the SLOWEST players, so the largest rank in it IS last place. It exists so a
  // first lap has an honest number to climb from - before the lap the player was
  // behind everyone holding a time, so entering at fieldSize + 1 and settling at
  // their real rank is exactly what happened, not a rank invented for the count.
  let fieldSize = 0;

  // The whole field's size, for the corner rank badge ("57/6023"). One count
  // per page load: it moves by a few players an hour, and the badge's rank
  // half is what actually changes lap to lap. Trial only.
  let fieldTotal: number | null = null;
  if (!survival) {
    void fetchFieldSize(MAP_URL, TRACK_VERSION).then((n) => {
      fieldTotal = n;
      ui.setRank(myRank, fieldTotal);
    });
  }

  function refreshLeaderboard(): Promise<number | null> {
    // The in-race corner board, and the one that was still showing in survival
    // after the pre-race and pause boards were silenced. Same reason: the mode
    // holds no times, so there is no field to be placed in.
    if (survival) return Promise.resolve(null);
    return fetchLeaderboardAround(MAP_URL, TRACK_VERSION, bestMs, playerName(), trainer).then((rows) => {
      const compact = window.matchMedia('(pointer: coarse)').matches;
      // Insert on desktop too, not just in the two-row phone HUD: a rival picked
      // off the pre-race board can sit anywhere in the field, and a board that
      // silently drops them says you are chasing nobody. The row is the answer to
      // "who am I racing", which outranks keeping the window a clean rank slice.
      const marked = withPinnedRival(rows, true);
      ui.setLeaderboard(compact ? marked.filter((r) => r.isUser || r.isRival) : marked, boardLocked());
      myRank = rows.find((r) => r.isUser)?.rank ?? null;
      if (myRank !== null) noteStartRank(myRank);
      ui.setRank(myRank, fieldTotal);
      // Only while unranked: once we hold a rank the window is centred on us and
      // its largest rank is whoever sits just below, not the size of the field.
      if (myRank === null) {
        fieldSize = rows.reduce((max, r) => (r.rank !== null && r.rank > max ? r.rank : max), 0);
        // The honest session start for a player not on the board: behind
        // everyone who is. The START_RANK_KEY comment has promised this since
        // it was written; without the note here a first-timer's start was
        // never captured at all, so the medal reel - the one moment built to
        // say "you came in from 6,025th" - stayed blank for exactly the player
        // it is most for. noteStartRank only fills an empty slot, so a ranked
        // player's real start is never overwritten.
        if (fieldSize > 0) noteStartRank(fieldSize + 1);
      }
      return myRank;
    });
  }

  // Reconcile the local record with the server: adopt the server's best when it
  // beats (or is our only) record, or push a better local one up. Stops a
  // cleared/new-device localStorage from letting a slower lap count as a PB.
  async function reconcileBest() {
    const serverBest = await fetchMyBest(MAP_URL, TRACK_VERSION);
    if (!serverBest) {
      if (bestMs !== null && bestRecording) void submitRun(MAP_URL, TRACK_VERSION, bestMs, bestRecording);
      return;
    }
    if (bestMs === null || serverBest.timeMs < bestMs) {
      bestMs = serverBest.timeMs;
      bestRecording = serverBest.ghost;
      saveRecord(MAP_URL, { timeMs: bestMs, ghost: bestRecording });
      refreshRival(bestMs);
      refreshLeaderboard();
    } else if (bestMs < serverBest.timeMs && bestRecording) {
      void submitRun(MAP_URL, TRACK_VERSION, bestMs, bestRecording);
    }
  }

  // Restore this map's saved personal record so the best time shows and its
  // ghost is ready to race on the first lap.
  const savedRecord = loadRecord(MAP_URL);
  if (savedRecord) {
    bestMs = savedRecord.timeMs;
    bestRecording = savedRecord.ghost;
  }
  // Survival's board, for the start-line corner and the pause panel both. One
  // fetch, two consumers - and the WHOLE field now, not a top ten: both surfaces
  // window it on the same scroller and jump buttons the time-trial boards use.
  // Rank is position in the fetched list, so the standing round-trip the old top
  // ten needed to pin the own row is gone with it.
  //
  // The rows are still rendered HERE rather than inside either surface, because
  // ui.ts is the time-trial closure - handing it a renderer keeps survival out
  // of it (the same seam setPauseSurvivalMedals uses), and the start-line board
  // takes the identical pair so the two can never drift.
  //
  // Declared above the showPreRaceBoard() boot call below, which repaints this
  // board in survival - a `let` any later would be read before it exists.
  let svBoardEntries: SurvivalEntry[] = [];
  async function loadSvBoard() {
    svBoardEntries = await fetchFullSurvivalBoard(MAP_URL, TRACK_VERSION);
    paintSvStartBoard();
  }
  // Rebuilt per paint rather than cached: the own row takes playerName() and the
  // local best at render time, so a rename or a fresh run lands on the next open.
  function svBoardRows(): SvBoardRow[] {
    if (svBoardEntries.length === 0) return [];
    return buildSurvivalRows(svBoardEntries, playerName(), loadSurvivalBest(MAP_URL));
  }
  function paintSvStartBoard() {
    const rows = svBoardRows();
    survivalHud?.setBoard(
      rows,
      (slice: SvBoardRow[], offset: number) => survivalLbRowsHtml(slice, offset, survivalTargets),
      rows.findIndex((r) => r.isUser)
    );
  }
  if (survival) void loadSvBoard();

  // Load the rival to chase: the player just above our best, or - with no time
  // yet - the slowest player on the board, so the first lap has a target too.
  refreshRival(bestMs);
  // Show standings from the start (top 10 until the player has a time).
  refreshLeaderboard();
  // ...then, while the cube is still parked, grow that same board into the whole
  // field with its rows clickable. The first input shrinks it back.
  showPreRaceBoard();
  // Then reconcile our best with the server (fixes local/server drift).
  void reconcileBest();

  // `byPlayer` false is the name prompt pausing on the player's behalf so it can
  // hand the keyboard to the nickname field. That must not count as having found
  // pause: they didn't reach for it, they were taken there.
  // Stop the world for the celebration without any of pause's meaning. It must not
  // set hasPausedPref (the player has not found pause, so the lesson still owes
  // them), must not log pause_open (that number is "who found the door", and this
  // opened it for them), and must not show the panel yet - the medal comes first.
  //
  // cgGameplayStop, though: from CrazyGames' side the player genuinely is not
  // driving, and their clock should agree with the screen.
  // The best medal earned on this track that the player has not been shown yet,
  // or null when they are square. Read from the stored tier rather than tracked in
  // a variable so it survives the page load that changing track causes.
  // NAMESPACED BY MODE. The pref is keyed on the map, and the two modes now each
  // have a ladder on it - sharing one key would let a gold in time trial swallow
  // survival's first bronze, or a survival medal replay a time-trial one.
  const MEDAL_KEY = survival ? `sv:${MAP_URL}` : MAP_URL;

  // The best lap this player has ever reached here, as the ladder counts them, or
  // null before there is a run to read. Re-read rather than cached: the run that
  // just ended writes it, and this is called right afterwards.
  function survivalBestLap(): number | null {
    const best = loadSurvivalBest(MAP_URL);
    return best.metres > 0 ? lapReached(best.laps) : null;
  }

  function heldMedal(): MedalTier | null {
    if (survival) {
      const lap = survivalBestLap();
      return lap === null || !survivalTargets ? null : survivalMedalFor(lap, survivalTargets);
    }
    if (bestMs === null || !medalTargets) return null;
    return medalFor(bestMs, medalTargets);
  }

  // The tier a LAP earns that the player has not been shown yet. Distinct from
  // unshownMedal below, which reads the stored best: mid-run there is no stored
  // best yet - the lap you are on is the fact, and it is only banked when the run
  // ends. Reaching lap six IS reaching lap six.
  function unshownLapMedal(lap: number): MedalTier | null {
    if (!survivalTargets) return null;
    const held = survivalMedalFor(lapReached(lap), survivalTargets);
    if (!held) return null;
    const shown = medalShownPref.get(MEDAL_KEY) as MedalTier | null;
    const shownRank = shown ? MEDAL_ORDER.indexOf(shown) : -1;
    return MEDAL_ORDER.indexOf(held) > shownRank ? held : null;
  }

  function unshownMedal(): MedalTier | null {
    const held = heldMedal();
    if (!held) return null;
    const shown = medalShownPref.get(MEDAL_KEY) as MedalTier | null;
    const shownRank = shown ? MEDAL_ORDER.indexOf(shown) : -1;
    return MEDAL_ORDER.indexOf(held) > shownRank ? held : null;
  }

  function markMedalShown(tier: MedalTier) {
    medalShownPref.set(MEDAL_KEY, tier);
  }

  // The best tier THIS RUN earned, which is not the same question as the pref
  // above. The pref is "have they ever been told", and the mid-lap banner has to
  // set it the instant a rung is crossed or every later lap re-announces the same
  // medal - so by the time the run ended, unshownMedal() found the medal already
  // marked shown and the spinning cube never played in survival at all. The
  // banner was eating its own celebration. Cleared by restartRace, so it only
  // ever describes the run that just finished; tiers only climb within a run, so
  // plain assignment keeps the best one.
  let runMedal: MedalTier | null = null;

  // WHERE THE SESSION BEGAN, on the survival board. Same shape and same reasoning
  // as START_RANK_KEY above: sessionStorage because moving along the next-track
  // chain is a page navigation, and per track because a rank on one board says
  // nothing about another. Captured once, on the first standing this session
  // sees - including the fieldSize + 1 an unranked newcomer starts from, which is
  // the honest answer to "where did you begin" for someone who began off it.
  const SV_START_KEY = `webcube.svStartRank.${MAP_URL}`;
  function svStartRank(): number | null {
    try {
      const v = sessionStorage.getItem(SV_START_KEY);
      return v === null ? null : Number(v) || null;
    } catch {
      return null;
    }
  }
  // ALWAYS WRITES, and that is the fix rather than a detail. It only wrote when
  // the slot was empty, which made the stored value "where the session began" -
  // right for a session-long story, wrong for this screen. A first run that
  // climbed 47 -> 12 left 47 in the slot, so every later run compared against 47
  // and replayed the same climb, including runs that fell short of the best they
  // were being credited with beating. What the end screen is asking is where you
  // stood before THIS run.
  // ...and the load-time read only SEEDS it, never overwrites: captureSvStart is
  // async, so a run that ends before it lands would otherwise have its result
  // stamped over by where the player stood when the page opened.
  function seedSvStartRank(rank: number) {
    try {
      if (sessionStorage.getItem(SV_START_KEY) === null) sessionStorage.setItem(SV_START_KEY, String(rank));
    } catch {
      // No storage: the climb line simply never shows. It is a flourish.
    }
  }

  function noteSvStartRank(rank: number) {
    try {
      sessionStorage.setItem(SV_START_KEY, String(rank));
    } catch {
      // No storage: the climb line simply never shows. It is a flourish.
    }
  }
  // Read once at load rather than after the first run, or the first run of a
  // session would always climb from wherever it just landed - which is zero.
  async function captureSvStart() {
    const best = loadSurvivalBest(MAP_URL);
    if (best.metres > 0) {
      const s = await fetchSurvivalStanding(MAP_URL, TRACK_VERSION, best.metres);
      if (s) seedSvStartRank(s.rank);
      return;
    }
    const n = await fetchSurvivalFieldSize(MAP_URL, TRACK_VERSION);
    if (n !== null) seedSvStartRank(n + 1);
  }
  if (survival) void captureSvStart();

  // The pause strip, in whichever ladder this mode has.
  function paintPauseMedals() {
    if (survival) ui.setPauseSurvivalMedals(survivalTargets, survivalBestLap());
    else ui.setPauseMedals(medalTargets, bestMs);
  }

  // The same field in the pause panel. Painted on every open rather than once,
  // so a run finished since the last pause is on it.
  function paintPauseSurvivalBoard() {
    const rows = svBoardRows();
    ui.setPauseSurvivalBoard(
      rows,
      (slice: SvBoardRow[], offset: number) => survivalLbRowsHtml(slice, offset, survivalTargets),
      rows.findIndex((r) => r.isUser)
    );
  }

  function freezeForWin() {
    if (paused) return;
    paused = true;
    cgGameplayStop();
    music.setPaused(true);
    sfx.setPaused(true);
  }

  // The hand-off. Everything togglePause does on the way in, minus the two things
  // that would misreport how the panel got opened.
  function openPauseForWin() {
    topBar.setPaused(true);
    document.body.classList.add('is-paused');
    ui.showPause();
    paintPauseMedals();
    // A pointer demonstrates the click. No added sentence and nothing dimmed: the
    // board already carries its own pink line saying the rows are clickable, and
    // the rest of the panel - the next track especially - is worth just as much
    // to a player who has only now been let in.
    ui.spotlightBoard(true);
    if (survival) {
      paintPauseSurvivalBoard();
      return;
    }
    void fetchFullLeaderboard(MAP_URL, TRACK_VERSION, playerName(), bestMs, trainer).then((rows) => {
      pauseBoardRows = rows;
      // Unlocked by definition here - that is what just happened - so the rows
      // are pickable, which is the entire point of stopping the game to say so.
      ui.setPauseLeaderboard(withPinnedRival(rows), raceAgainst);
    });
  }

  function togglePause(byPlayer = true) {
    // An endless run that is over stays over: it was frozen by `paused`, and P (or the pause button) un-froze it, so the
    // cube drove on behind the end screen (Paul, 2026-12-21). Its end screen has its own two ways out: home and Retry.
    if (byPlayer && endlessRun && survival?.state.over) return;
    paused = !paused;
    if (paused && byPlayer) {
      // Found it - the key, or the top bar button.
      hasPausedPref.set(true);
      ui.dismissHint('pause');
      // Logged because pause is the only door to the rest of the game: the full
      // board, the rival picker and the way to another track all live behind it,
      // so "what share of players ever open it" is the number that says whether
      // any of that is reachable in practice. Only a pause the PLAYER asked for -
      // the name prompt's own pause would count players who never touched it.
      // Fired on open, not on close, so it counts openings rather than round
      // trips; the session id on the row is what turns those into people.
      trackEvent('pause_open', EVENT_SLUG);
    }
    // Every pause is a gameplay break now, lap in progress or not: gameplay runs
    // from the moment the track is up, so pausing at the start screen is as much
    // an interruption as pausing mid-lap.
    (paused ? cgGameplayStop : cgGameplayStart)();
    music.setPaused(paused);
    sfx.setPaused(paused);
    topBar.setPaused(paused);
    // Drives the phone-only reveal of the minimap + standings over the overlay.
    document.body.classList.toggle('is-paused', paused);
    if (paused) {
      // A medal earned since the last celebration gets its moment here, before the
      // panel. The trainer win has its own immediate one; every medal after it -
      // silver, gold, ice - is won mid-lap with the board hidden and nothing on
      // screen to mark it, so pause is the first moment the game and the player
      // are both looking at the same thing.
      //
      // Ahead of showPause rather than over it: the animation is a still moment on
      // the track, and a panel already open behind it would be the interruption
      // this exists instead of.
      // Never in a race: its medals are the race page's, and survival's (a best
      // from before Grand Prix, on the same track) played the reel on a race pause.
      const owed = meltRace ? null : unshownMedal();
      if (owed) {
        // ONCE PER TIER PER MAP, and only here. The medal is marked shown the
        // moment it is celebrated, and unshownMedal() only answers with a tier
        // ABOVE the one already shown - so a player who holds gold on this map
        // never sees the gold reel twice, and a bronze regained after a gold is
        // nothing new. Both modes: in time trial this is now the ONLY place a
        // medal is celebrated (the trainer win no longer freezes the run), so a
        // player who beats Professor Ice and pauses two laps later gets the
        // moment then, on their own terms (Paul's call).
        markMedalShown(owed);
        // Skippable from the first frame: the player pressed pause, so they have
        // asked for the panel, and holding it back while an animation finishes
        // is the game ignoring an explicit request.
        ui.celebrateTrainerWin(owed, sessionClimb(), { skipAfterMs: 0 }, () => openPauseForWin());
        return;
      }
      ui.showPause();
      paintPauseMedals();
      // Back to the ordinary panel: the spotlight belongs to the moment the gate
      // opened, not to every pause afterwards.
      ui.spotlightBoard(false);
      // Fetched per pause so it reflects any run finished since the last one.
      // Same correction as the HUD: the pink row follows the chosen opponent.
      if (survival) paintPauseSurvivalBoard();
      if (!survival) {
        void fetchFullLeaderboard(MAP_URL, TRACK_VERSION, playerName(), bestMs, trainer).then((rows) => {
          pauseBoardRows = rows;
          // No handler until they're on the board, matching the pre-race one:
          // with one, the rows took the pickable styling and the line above them
          // offered a gesture that canPickRival then refused.
          ui.setPauseLeaderboard(withPinnedRival(rows), boardLocked() ? undefined : raceAgainst);
        });
      }
    } else {
      ui.hidePause();
    }
  }

  window.addEventListener('keydown', (e) => {
    // Hands off while the player is typing: the pause panel carries the nickname
    // field, and a game that swallows Space there refuses to let anyone be called
    // "Ice Cube". P would have been eaten the same way, so nobody could be "Pip".
    // The panel is not a dead end for it - its Continue button is the way out.
    const el = e.target as HTMLElement | null;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
    // P, and only P. Escape used to pause too, and it cannot: the game ships in an
    // iframe on every portal, the fullscreen button belongs to the portal, and so
    // Escape is the browser's way out of fullscreen - not something a page is
    // allowed to preventDefault. One press did two things on itch, dropping the
    // player out of fullscreen AND pausing underneath it. Space used to pause as
    // well and that was the wrong instinct to fight: it's the handbrake
    // everywhere else, so it drifts now (input.ts) and only has to be stopped
    // from scrolling the page.
    if (e.code === 'KeyP' && !e.repeat) {
      e.preventDefault();
      togglePause();
    }
    // R restarts, mid-lap included (Paul): a botched lap ends at the keyboard,
    // not through the pause panel. Skipped while settings is open (a key over
    // a panel must not restart the race behind it) and when the player has
    // rebound R as a driving key - steering must never also be restarting.
    // The rebind capture itself never reaches here (capture + stopPropagation).
    if (
      e.code === 'KeyR' && !e.repeat && !settings.isOpen() &&
      !Object.values(keyBindingsPref.get()).includes('KeyR')
    ) {
      e.preventDefault();
      restartRace();
    }
    if (e.code === 'Space') e.preventDefault();
    // Debug: press L to log where the cube is, in both world and track terms.
    // Dev-only - tree-shaken out of the production build we ship to CrazyGames.
    if (import.meta.env.DEV && e.code === 'KeyL' && !e.repeat) {
      const q = playerState.lastTrackQuery;
      const s = q ? mapSystem.builtTrack.samples[q.index] : null;
      console.log('[cube position]', {
        x: Number(playerState.x.toFixed(2)),
        y: Number(playerState.y.toFixed(2)),
        z: Number(playerState.z.toFixed(2)),
        heading: Number(playerState.heading.toFixed(3)),
        sampleIndex: q?.index ?? null,
        arcLength: s ? Number(s.arcLength.toFixed(1)) : null,
        groundHeight: q ? Number(q.groundHeight.toFixed(3)) : null,
      });
    }
    // Dev-only: G downloads the current best lap as this track's trainer asset.
    if (import.meta.env.DEV && e.code === 'KeyG' && !e.repeat) {
      if (bestMs !== null && bestRecording) exportTrainer(MAP_URL, bestMs, bestRecording);
      else console.warn('[trainer] no best lap to export yet');
    }
  });

  function animate(timestamp?: number) {
    requestAnimationFrame(animate);
    if (resized) (resized = false), updateSize();

    timer.update(timestamp);
    const delta = Math.min(timer.getDelta(), MAX_FRAME_DELTA);

    const input = moveInput.forward !== 0 || moveInput.turn !== 0;
    let go = !meltRace && input;
    if (arriveAt >= 0) {
      const due = Math.min(raceGhosts.length, Math.floor((performance.now() - arriveAt) / ARRIVE_STEP_MS) + 1);
      for (; arrived < due; arrived++) raceGhosts[arrived].ghost.show(raceGhosts[arrived].race.recording);
      if (arrived >= raceGhosts.length) arriveAt = -1;
    }
    if (meltRace && raceState === 'idle' && !raceFinished) {
      const now = performance.now();
      // Paused, in the lobby, while the grid fills, or behind the focus gate: the count
      // waits, the second on the grid does not, so a click on the gate starts it at once.
      if (paused || meltRace.lobby || arriveAt >= 0 || !keysReachUs()) {
        countFrom = -1;
        showBeat(null);
      }
      // From the SECOND frame: the first is called by hand, not by rAF, and its
      // render compiles every shader, which on a weak phone is most of that second.
      else if (gridSince < 0) {
        if (timestamp !== undefined) gridSince = now;
      }
      // A beat on the full grid (the lobby's cubes have just arrived), less on a restart.
      else if (countFrom < 0 && now - gridSince >= (firstGrid ? 500 : 300)) countFrom = now;
      if (countFrom >= 0) {
        const beat = Math.floor((now - countFrom) / COUNT_BEAT_MS);
        if (beat < 3) showBeat(3 - beat);
        else go = true;
      }
    }
    if (meltRace && raceState === 'running' && !drove && !raceFinished) {
      if (input) {
        drove = true;
        showBeat(null);
        trackEvent('race_start', EVENT_SLUG);
      }
    }
    if (raceState === 'running' && !raceFinished && !accelerated) {
      if (moveInput.forward > 0) {
        accelerated = true;
        if (goHintUp) ui.dismissHint('go');
        goHintUp = false;
      } else if (!goHintUp && !paused && performance.now() - ranSince > NUDGE_AFTER_MS) {
        goHintUp = true;
        ui.flashGoHint();
      }
    }

    if (!paused) {
      if (raceState === 'idle' && !raceFinished && go) {
        raceState = 'running';
        ranSince = performance.now();
        accelerated = moveInput.forward > 0;
        if (meltRace) {
          firstGrid = false;
          countFrom = -1;
          showBeat(0);
          // Held through the lights: that is the perfect launch, and it is driving.
          if (input) drove = true;
        }
        // The board is a lap result from here on: away for the lap, back at the
        // crossing (ui.revealBoard below).
        ui.hideBoardForLap();
        music.start();
        lapStep = 0;
        raceRecorder.reset();
        selfFinishStep = -1;
        selfDelivered = false;
        raceStep = 0;
        ghostRecorder.reset();
        // Green across the gate ahead on the first input - the same pop a faster
        // lap gets, read here as the lights going out.
        world.flashStartLine(true);
        document.body.classList.remove('pre-race');
        // Back to the two-row glance: mid-lap there is no reading a whole field,
        // and the rows stop being clickable the moment they'd be a distraction.
        ui.endPreRaceBoard();
        refreshLeaderboard();
        showGhosts();
        // race_start keeps meaning "they drove": in a race it waits for the first
        // input after GO (above), and race_go is the lights going out.
        if (!meltRace || drove) trackEvent('race_start', EVENT_SLUG);
        if (meltRace) trackEvent('race_go', trackSlug(MAP_URL));
        // ONE THING AT A TIME (Paul, 2026-09-30: "everything at once"): in a race GO
        // is "Slide!" alone, and the lap, the lessons and the goal follow it.
        if (meltRace) {
          ui.hideControls();
          const serial = raceSerial;
          window.setTimeout(() => serial === raceSerial && !raceFinished && announceStart(), SLIDE_MS);
        } else announceStart();
      }

      // The drift hint is asking to be acted on, so the answer dismisses it -
      // holding the half is proof it was read, and the shading has no business
      // sitting over the road for the rest of its timeout. On PC the hint is armed
      // on a delay rather than shown at the lights, so hideControls here usually
      // cancels it before it ever appears: a player who finds drift on their own
      // is never told about it.
      if (driftHintUp && moveInput.drift) {
        driftHintUp = false;
        // Remembered across sessions, so the lesson is taught once and then stops.
        hasDriftedPref.set(true);
        if (survival) hasDriftedSurvivalPref.set(true);
        ui.dismissHint('drift');
      }

      // Physics only runs during a lap - while idle the cube stays exactly
      // where settleCube put it, so slopes can't pull it before the start.
      if (raceState === 'running' && !endlessRun?.holding()) {
        accumulator += delta * (endlessRun?.time() ?? 1); // endless: time slows over the top of a jump

        while (accumulator >= PHYSICS_TIMESTEP) {
          accumulator -= PHYSICS_TIMESTEP;
          stepPlayer(playerState, mapSystem, botDriving && raceBot ? raceBot.drive(playerState) : moveInput, PHYSICS_TIMESTEP);
          if (!raceFinished && playerState.lastTrackQuery) {
            const road = mapSystem.builtTrack.samples[playerState.lastTrackQuery.index].tangent;
            wrongWayNow = wrongWay.step(playerState.vx, playerState.vz, road.x, road.z, PHYSICS_TIMESTEP, playerState.heading);
          }
          // The cool-down: the pack keeps running, the melt and the verdict stop.
          // The cube still drives, so it still collects - a flake it drives
          // through on the victory lap should go into it (Paul). Scale 0: the
          // step's pickups, laps and refreezes all run, none of it melts.
          if (botDriving && meltRace && raceLapDistance) {
            raceStep++;
            raceRecorder.capture(playerState);
            if (selfFinishStep >= 0 && raceStep >= selfFinishStep + 240) deliverRun(); // two seconds past the line: the cool-down is in
            for (const r of raceGhosts) {
              if (!r.pack.out) r.idx = Math.min(Math.floor(raceStep - r.body.delay), r.race.recording.frames.length - 1);
              r.body.lat *= 0.97; // the race is over: a pushed ghost drifts back to its line, nothing more is stepped
              r.body.lon *= 0.97;
            }
            if (survival && !survival.state.over) {
              survival.step(playerState, PHYSICS_TIMESTEP, 0);
              raceRespawn.step(survival.state.flakes, survival.state.elapsedMs / 1000);
              if (survival.takeCollected()) {
                playSound('pickup');
                playSoundFor('freeze', FREEZE_SOUND_MS, FREEZE_SOUND_FADE_S);
              }
              survivalHud?.update(survival.state);
            }
          }
          if (survival && !survival.state.over && !botDriving) {
            const lapBefore = survival.state.lap;
            if (meltRace && lapBefore === 0) playerLap1Ms = survival.state.elapsedMs; // the clock at the moment lap 1 is run: read once lap >= 1
            if (meltRace && raceLapDistance) {
              raceStep++;
              raceRecorder.capture(playerState);
              for (const r of raceGhosts) {
                // A melted ghost stays where it melted, then leaves the track.
                if (r.pack.out) {
                  if (r.goneAt >= 0 && raceStep >= r.goneAt) {
                    r.ghost.hide();
                    r.goneAt = -1;
                  }
                  continue;
                }
                // THE RIVAL ANSWERS THE PLAYER'S LAP ONE, at the step its own lap 2 begins
                // (sim/rival.ts): the candidate that brings it home a hair behind the race the
                // player's first lap predicts, its own lap 1 counted. Taken half a second before the line (rivalStep): up to there every
                // variant is the same frame, from there each bends toward its own lap 2.
                if (!r.picked && r.answer && raceStep - r.body.delay >= r.race.rivalStep) {
                  r.picked = true;
                  const lap1 = survival.state.lap >= 1 ? playerLap1Ms : null;
                  const target = rivalLapTargetMs(projectLap1(survival.state.elapsedMs, survival.state.metres / Math.max(1, raceLapMetres), lap1), (r.race.secondLap / 120) * 1000, meltRace.laps, TRAINER_MS, r.answer.over); // its lap 1 on the race clock: launch and grid hold included, not the board's rolling time
                  const k = pickRival(r.answer.pool.map((v) => v.timeMs), target);
                  if (k >= 0) { // slower as readily as faster: a rival that eases off is the point
                    r.race = r.answer.build(r.answer.pool[k].recording);
                    r.ghost.swap(r.race.recording);
                  }
                  // race_rival (the leader only): time_ms the lap the player's lap 1 predicted, position which candidate was picked (1 = fastest).
                  if (r.entry.rivals) trackEvent('race_rival', trackSlug(MAP_URL), Math.round(target), { position: k + 1, field: r.answer.pool.length, icicles: null });
                }
                // Past the line it drives a cool-down lap (sim/racelap.ts), then is gone.
                const frames = r.race.recording.frames;
                // SOLID (dev, ?solid=1; sim/solidpack.ts): a ghost you can hit runs `delay` steps late
                // from then on, so its head is no longer the race's. Off, delay is 0 and this is raceStep.
                const head = raceStep - r.body.delay;
                r.idx = Math.min(Math.floor(head), frames.length - 1);
                if (meltRace.solid && head < frames.length - 1) {
                  const plan = planAt(frames, head);
                  const knock = stepSolid(playerState, r.body, plan, roomFor(plan, mapSystem.builtTrack.samples[r.hint]), PHYSICS_TIMESTEP, meltRace.solid === 'dodge');
                  if (knock > 2 && (raceStep - lastKnockStep > 30 || raceStep < lastKnockStep)) {
                    lastKnockStep = raceStep;
                    playSound('wall');
                  }
                }
                const f = frames[r.idx];
                r.hint = followTrackIndex(mapSystem.builtTrack, f.x, f.z, r.hint);
                r.progress = r.tracker.update(raceLapDistance[r.hint] ?? 0);
              }
              raceRespawn.step(survival.state.flakes, survival.state.elapsedMs / 1000);
              // The pack melts under the same rule, takes flakes off the rows, and
              // can run dry - before the player's own step, so a flake one of them
              // took this step is gone for you too.
              stepPackMelt(
                raceGhosts.map((r) => r.pack),
                raceGhosts.map((r) => {
                  const frames = r.race.recording.frames;
                  const f = frames[r.idx];
                  return {
                    x: f.x,
                    z: f.z,
                    progress: r.progress,
                    finished: raceStep - r.body.delay >= r.race.finishStep,
                    frac: Math.min(1, r.idx / Math.max(1, r.race.finishStep)), // of its RACE, not of the recording
                  };
                }),
                survival.state.metres,
                survival.state.flakes,
                meltRace.rule,
                raceLapMetres,
                MELT_FULL_S,
                RACE_REACH_M * RACE_REACH_M,
                PHYSICS_TIMESTEP
              );
              for (const r of raceGhosts) if (r.pack.out && r.goneAt === -1 && r.ghost.anchor()) r.goneAt = raceStep + 120;
              const v = meltScale(
                survival.state.metres,
                raceGhosts.filter((r) => !r.pack.out).map((r) => r.progress), // a melted ghost is nobody's rival
                meltRace.rule
              );
              raceMeltScale = v.scale;
              meltRace.onVerdict?.(
                v,
                raceGhosts.map((r) => ({
                  name: r.entry.name,
                  progress: r.pack.out ? r.pack.outProgress : r.progress,
                  finishedMs: !r.pack.out && raceStep - r.body.delay >= r.race.finishStep ? r.race.finishMs + (r.body.delay / 120) * 1000 : null,
                  melted: r.pack.out,
                })),
                { lap: survival.state.lap, laps: meltRace.laps, elapsedMs: survival.state.elapsedMs, progress: survival.state.metres }
              );
            }
            // Sliding melts you faster (sim/meltrace.ts): the same scale the
            // position rule sets, times what the player is doing with the corner.
            // (The endless prototype has no melt clock: its ice is chipped, not timed.)
            survival.step(playerState, PHYSICS_TIMESTEP, endlessRun ? 0 : meltScaleNow(raceMeltScale, meltRace !== null && isDrifting(playerState), meltRace?.rule.rate ?? 1));
            endlessRun?.step(playerState, survival, PHYSICS_TIMESTEP);

            // THE FINISH: the last line, or the melt. Either ends the race here
            // and nothing of survival's own ending runs (the guard below) - a
            // race must never reach the survival board.
            if (meltRace && (survival.state.lap >= meltRace.laps || survival.state.over)) {
              raceFinished = true;
              const done = survival.state.lap >= meltRace.laps;
              if (done) selfFinishStep = raceStep; // the player's own run, to be handed over after its cool-down
              // Finished: the bot takes the wheel. Melted: the cube stays where it died.
              if (done) {
                botDriving = true;
                finishCam?.start(camera, player, playerState.vx, playerState.vz);
              } else raceState = 'idle';
              meltRace.onFinish?.(
                raceResult(
                  done ? Math.round(survival.state.elapsedMs) : null,
                  raceGhosts.map((r) => ({
                    name: r.entry.name,
                    timeMs: r.entry.timeMs,
                    totalMs: r.race.finishMs + (r.body.delay / 120) * 1000, // what it has lost to the player so far (solid ghosts)
                    dnf: r.pack.out,
                    progress: r.pack.out ? r.pack.outProgress : r.progress,
                  })),
                  meltRace.laps,
                  survival.state.metres
                )
              );
            }
            // A new lap re-lays survival's scatter; the race puts its rows back.
            if (meltRace && survival.state.lap > lapBefore) applyRaceFlakes();
            // The final lap: said on screen at the crossing; the chequered gate
            // itself goes up once it is out of sight (render/finishbanner.ts).
            if (meltRace && survival.state.lap > lapBefore && survival.state.lap < meltRace.laps) {
              ui.flashLapText(lapBanner(survival.state.lap, meltRace.laps));
              // THE LIFT-OFF LESSON, on the last lap, as time trial gives it on its third. It
              // hangs off time trial's lap-crossing code, which a race never runs, so a player
              // who only ever raced was never taught the one technique shown nowhere else.
              // (The pause lesson is not repeated here: P is on the grid's plate.) Once per
              // visit and once for life, like there; armHint holds it until the banner clears.
              if (survival.state.lap === meltRace.laps - 1 && !liftHinted) {
                liftHinted = true;
                visitHintsFired.add('lift');
                ui.flashLiftHint();
              }
            }
            // A MEDAL THE MOMENT THE LAP IS CROSSED, the way time trial marks a
            // lap that earned one - the same banner, in the same column, so the
            // two modes say it the same way. It stacks UNDER the lap readout
            // rather than over it: .sv-lap-banner is order -1 in the callout
            // column and this is order 0, so "Lap 6" sits above "gold medal!".
            //
            // Only the ones not already held, and marked shown immediately -
            // otherwise every later lap of the run would re-announce the same
            // tier, and so would the end screen behind it.
            // Survival's own medals and their analytics are survival's: a race
            // counts laps through the same state but earns neither.
            if (!meltRace && !endlessRun && survival.state.lap > lapBefore) {
              const won = unshownLapMedal(survival.state.lap);
              if (won) {
                markMedalShown(won);
                // ...and remember it for the end of the run, where the cube
                // animation is: mid-lap this can only be a banner, because a
                // full-screen celebration over someone still driving would take
                // the run away from them.
                runMedal = won;
                trackEvent('survival_medal', trackSlug(MAP_URL), lapReached(survival.state.lap));
                // Here, at the crossing that won it - not at the end-of-run
                // celebration, which replays this same medal minutes later.
                cgHappytime();
                ui.flashLapDelta(null, won);
              }
            }
            // THE GATE, not the medal, and in both modes. A medal is always won ON
            // a crossing, so playing one sound for each fired the same file twice
            // in the same frame - which is not emphasis, it is a flam.
            if (survival.state.lap > lapBefore && !endlessRoad) playSound('gate'); // the endless road has no line: its seam is not an event
            survivalHud?.update(survival.state);
            // The lap, in the callout column - see ui.setSurvivalLap. Driven from here
            // rather than from inside the HUD because the column is ui.ts's, and this
            // is the one line of survival that reaches into it.
            // "Refrozen!" rides the same banner from lap two on: crossing the
            // line fully refills the cube, and this is the only place that rule
            // is ever stated - it was pure discovery before. Every crossing,
            // not just the first: every crossing IS a refreeze, and the banner
            // fades in 2.2s either way.
            if (!endlessRoad) ui.setSurvivalLap(
              survival.state.lap === 0
                ? 'Lap 1'
                : endlessRun
                  ? `Lap ${lapReached(survival.state.lap)}`
                  : `Refrozen! Lap ${lapReached(survival.state.lap)}`
            );
            // The sky is the ladder, told in colour: the sun sets a little more
            // every lap, driven by the same number the melt rate comes from -
            // eased, so the crossing turns the light instead of switching it.
            easeHeat(survival.state.heat, PHYSICS_TIMESTEP);
            applyMelt(endlessRun ? 0 : survival.state.melt); // endless: a chipped cube is a smaller cube, not a slumped one
            if (survival.takeCollected()) {
              // A snowflake is a full refill - the same refreeze the line gives -
              // so it earns the freeze whoosh too, over its select tick.
              playSound('pickup');
              playSoundFor('freeze', FREEZE_SOUND_MS, FREEZE_SOUND_FADE_S);
              // The goal the sticky lesson was waiting on: answered, for good.
              flakeGrabbed = true;
              ui.dismissChase();
            }
            if (survival.state.over && endlessRun) {
              // The prototype's own ending: nothing saved, nothing sent, no medal.
              freezeForWin();
              survivalHud?.endRun();
              endlessRun.end(survival, retryRun);
            } else if (survival.state.over && !meltRace) {
              freezeForWin();
              survivalHud?.endRun();
              const metres = Math.round(survival.state.metres);
              // Read BEFORE the save: the result screen is a comparison against
              // what stood when the run started, and saving overwrites it.
              const prevBest = loadSurvivalBest(MAP_URL);
              const isBest = saveSurvivalBest(MAP_URL, { metres, laps: survival.state.lap });
              offerNextTrack(); // a medal lap opens the next map (unlocks.ts)
              // POSTED ONLY ON A LOCAL BEST. The function re-checks against what
              // it holds - it has to, since local storage is not evidence - but
              // sending every dead run would be one request per half-minute of
              // play from every player, to be told no most of the time.
              // Fire-and-forget: the result screen is already going up behind
              // this, and a board that fails must not hold up the retry loop.
              // ...except the medal celebration's climb reel, which rides the
              // same fetch: assigned inside the block, read by the celebration
              // below it. Resolves null on every path that has nothing to say.
              let celebClimb: Promise<{ from: number; to: number } | null> = Promise.resolve(null);
              {
                // POSTED ONLY ON A BEST, READ ON EVERY RUN. Gating both on isBest
                // is why an ordinary run showed no leaderboard at all: standing on
                // a board does not depend on having just improved on it.
                //
                // The write stays gated because the function re-checks against
                // what it holds anyway - local storage is not evidence - and
                // sending every dead run would be a request per half-minute of
                // play from every player, to be told no most of the time.
                //
                // The standing is read AFTER that write lands, not beside it: the
                // rank has to count the row this run just wrote, and a query that
                // races the write reports where the player stood before it. Read
                // from the STORED BEST rather than this run's metres, because the
                // best is what the row holds - on a run that did improve, the two
                // are the same number.
                // THE CLIMB IS FOR A RUN THAT CLIMBED, and nothing else. It used
                // to be decided by comparing ranks, which meant any bookkeeping
                // slip in the stored "before" rank showed an arrow to a player who
                // had just melted short of a best they already held - the worst
                // possible moment to be congratulated. A run that did not beat the
                // stored best did not move on the board, so it has no climb to
                // report and is not asked to prove it: null, and the screen shows
                // the standing plainly.
                const cameFrom = isBest ? svStartRank() : null;
                const posted = isBest
                  ? submitSurvivalRun(MAP_URL, TRACK_VERSION, metres, survival.state.lap)
                  : Promise.resolve(null);
                const gotP = posted.then(async () => {
                  const best = loadSurvivalBest(MAP_URL);
                  if (best.metres <= 0) return null;
                  // The standing and the nearest row above it, together: the
                  // rank says where the run left you, the named gap is what
                  // the next run is for (survivalstanding.ts).
                  const [standing, above] = await Promise.all([
                    fetchSurvivalStanding(MAP_URL, TRACK_VERSION, best.metres),
                    fetchSurvivalAbove(MAP_URL, TRACK_VERSION, best.metres),
                  ]);
                  return standing ? { standing, above, best } : null;
                });
                // The reel on the medal celebration: from where the run started
                // (svStartRank - which captureSvStart seeds at fieldSize + 1
                // for a first-timer, i.e. entering the board from last place)
                // to where it landed. cameFrom is null on a run that didn't
                // improve, and a medal-earning run always improves, so the
                // reel and the result screen's climb tell one story.
                celebClimb = gotP
                  .then((got) =>
                    got && cameFrom !== null && cameFrom > got.standing.rank
                      ? { from: cameFrom, to: got.standing.rank }
                      : null
                  )
                  .catch(() => null);
                void gotP
                  .then(async (got) => {
                    if (!got) return;
                    const { standing, above, best: myBest } = got;
                    const chase = above
                      ? { name: above.name, gapM: Math.max(1, above.metres - myBest.metres) }
                      : null;
                    survivalHud?.setStanding(standing.rank, standing.total, cameFrom, chase);
                    // Now that there IS a rank on record, a later run in this
                    // session climbs from it rather than from nothing.
                    noteSvStartRank(standing.rank);
                    // The full field this run just wrote itself into, so the
                    // next start line and pause open on a board that has it.
                    void loadSvBoard();
                    // Refetched, not reused: svBoardHtml was read at load and does
                    // not have the row this run just wrote, which is the one the
                    // climb is about. Five rows, because the result screen also
                    // has to fit a landscape phone.
                    const board = await fetchSurvivalPage(MAP_URL, TRACK_VERSION, 5);
                    if (board.entries.length === 0) return;
                    // The row on the board is the BEST, not this run - so a run
                    // that fell short still sees itself where it actually stands.
                    const best = loadSurvivalBest(MAP_URL);
                    const mine = {
                      rank: standing.rank, metres: best.metres, laps: best.laps, name: playerName(),
                    };
                    survivalHud?.setResultBoard(
                      survivalRowsHtml(board.entries, survivalTargets) +
                        survivalMineHtml(board.entries, mine, survivalTargets),
                      cameFrom,
                      standing.rank
                    );
                  });
              }
              const showResult = () => {
                // WITH THE SCREEN, not with the death. When a medal is owed the
                // celebration goes first and this whole call waits behind it, so
                // sounding the melt where the run ended would put it under the
                // cube animation instead of under the word.
                playSound('melted');
                survivalHud?.showResult(survival.state, prevBest, isBest, () => void y8Break('next', 'retry').then(restartRace), () => {
                  // Same pair the top bar's home button uses: tell CrazyGames the
                  // play has stopped before the navigation takes the page.
                  cgGameplayStop();
                  goHome();
                });
              };
              // A medal earned by this run gets its moment BEFORE the result
              // screen, the same way the trainer win goes before the pause panel:
              // the celebration is the reward and the result screen is the
              // paperwork, and paperwork first would spend the moment.
              //
              // The climb is a promise (celebClimb above): the rank is a fetch
              // behind the death and the celebration must not wait for it - the
              // reel joins mid-animation when the number lands, first-timers
              // counting in from last place, everyone else from their old rank.
              // freezeForWin has run above, so the world is already still.
              // This run's medal first, then the never-shown fallback: the
              // banner already marked the run's own tier as shown, so asking
              // unshownMedal() alone is asking the one question guaranteed to
              // come back empty. The fallback still covers a tier held from an
              // earlier session that was never celebrated.
              // If ads ever come back, this seam - between the celebration and
              // the result screen - is where a midgame break belongs; the
              // removed wrapper's contract is recorded in net/crazygames.ts.
              const owed = runMedal ?? unshownMedal();
              if (owed) {
                markMedalShown(owed);
                ui.celebrateTrainerWin(owed, celebClimb, {}, showResult);
              } else {
                showResult();
              }
              // Distance is the score, so that is what the event carries.
              trackEvent('survival_end', trackSlug(MAP_URL), metres);
            }
          }

          // Wall hit sound fires once, on the frame contact begins; rubbing
          // along the wall keeps touchingWall true, so it won't repeat.
          // ENDLESS: a cube sliding flush along a wall touches it every other step (its walls turn the cube, they do not hold
          // it: sim/glide.ts), and each touch was a new knock and a new buzz: twenty a second, measured, for a newcomer who
          // holds accelerate into a bend. There, no knock within 0.4s of the last contact.
          if (playerState.touchingWall && !prevTouchingWall && (!endlessRun || performance.now() > wallQuietUntil)) {
            playSound('wall');
            // Same edge, so it cannot buzz while grinding. Phones are 44% of
            // players and most of them play muted, which left a wall hit with no
            // feedback at all beyond the cube stopping. Absent on desktop and on
            // iOS Safari, where it is simply undefined - hence the guard.
            navigator.vibrate?.(8);
          }
          prevTouchingWall = playerState.touchingWall;
          if (playerState.touchingWall) wallQuietUntil = performance.now() + 400;

          // Timer advances with physics steps, not render frames, so a
          // recorded time means the same thing on every machine.
          elapsedMs += PHYSICS_TIMESTEP * 1000;
          // One ghost frame per physics step, including the finishing one -
          // playback indexed by lapStep stays locked to the lap clock.
          ghostRecorder.capture(playerState);
          // Held at zero through a rolling run-up, so the ghosts wait AT the
          // line rather than racing a player who has not reached it yet.
          if (!rollingPending) lapStep++;
          // Rolling restart's run-up: the cube starts ~ROLLBACK_M behind the
          // line, and the clock, the ghosts and the recorder all start at the
          // LINE, not at the throttle. The crossing is read raw (gateCross) -
          // lapFinish stays silent here by design, since no sectors have been
          // driven, which is also what stops the run-up booking a phantom lap.
          if (rollingPending) {
            const t = mapSystem.gateCross(
              playerState.prevX, playerState.prevY, playerState.prevZ,
              playerState.x, playerState.y, playerState.z
            );
            if (t !== null) {
              rollingPending = false;
              elapsedMs = (1 - t) * PHYSICS_TIMESTEP * 1000;
              ghostRecorder.reset();
              world.flashStartLine(true);
            }
          }
          const crossed =
            playerState.lastTrackQuery === null
              ? null
              : mapSystem.lapFinish(
                  playerState.lastTrackQuery,
                  playerState.prevX,
                  playerState.prevY,
                  playerState.prevZ,
                  playerState.x,
                  playerState.y,
                  playerState.z
                );
          // Survival never books a lap: no time, no best, no medal, no ghost,
          // no leaderboard row. This one guard is what makes the mode unable to
          // disturb time trial.
          if (crossed !== null && survival) {
            elapsedMs = (1 - crossed) * PHYSICS_TIMESTEP * 1000;
            lapStep = 0;
            world.flashStartLine(true);
            // Survival counts its own laps (see survival.ts) - this branch only
            // does the visual flash.
          } else if (crossed !== null) {
            // The cube passed the gate partway through this step, so the rest
            // of the step belongs to the next lap, not this one. Rounded to the
            // millisecond the board stores; without it a lap could only ever be
            // a whole number of physics steps, and near-identical runs tied.
            const carryMs = (1 - crossed) * PHYSICS_TIMESTEP * 1000;
            const lapMs = Math.round(elapsedMs - carryMs);
            const prevBest = bestMs;
            const isNewBest = prevBest === null || lapMs < prevBest;
            // Captured BEFORE bestMs moves below, because the whole question is
            // whether this lap is the one that crossed the line - not whether the
            // player is past it now, which they will be for the rest of the game.
            const wasLocked = boardLocked();
            // Advance before the PB handling below: a board redrawn here must
            // already show the flying trainer time, not lap 1's standing one.
            lapIndex++;
            // It is announced again, further down this branch - but not the way it
            // was. The old line fired on its own timer and told you to pause for
            // the next map, which with the pause lesson and the name prompt asked
            // a player to pause three separate times. What is there now takes the
            // name prompt's slot instead of adding one, names the track, and on
            // desktop goes straight there rather than pointing at pause again.
            // The tile in the pause panel is still the considered version of the
            // same offer; it just is no longer the only one.
            // Gate + banner: green on a new PB (or first lap), red when slower;
            // the banner shows the gap to the previous PB and any new medal.
            world.flashStartLine(isNewBest);
            trackEvent('lap_finish', trackSlug(MAP_URL), lapMs);
            let newMedal: MedalTier | null = null;
            if (medalTargets) {
              const before = prevBest === null ? null : medalFor(prevBest, medalTargets);
              const after = medalFor(lapMs, medalTargets);
              if (after && (before === null || MEDAL_ORDER.indexOf(after) > MEDAL_ORDER.indexOf(before)))
                newMedal = after;
            }
            ui.flashLapDelta(prevBest === null ? null : lapMs - prevBest, newMedal, lapMs);
            // The board comes back for as long as the lap was worth. The dwell IS
            // the time difference, per the design - a big swing earns a longer
            // look at where it put you - but clamped at both ends, because the
            // literal reading breaks at both: a 0.08s personal best would flash
            // the board for 80ms, and a first lap eleven seconds off the pace
            // would leave it parked over the road for the whole of the next one.
            // The floor is what makes it readable, the cap is what keeps it a
            // result rather than furniture. Raised from 3s/8s (Paul, 2026-08-26:
            // it was gone before the row had been found) - the floor is the felt
            // change, since most laps land within a few seconds of the best.
            //
            // A first lap has no previous best to differ from, so it takes the
            // middle of the range: it is the lap most players stop after, and the
            // one where "there is a board and you are on it" is news.
            const delta = prevBest === null ? null : Math.abs(lapMs - prevBest);
            ui.revealBoard(delta === null ? 6500 : Math.min(10000, Math.max(4500, delta)));
            // TWO EVENTS, TWO SOUNDS. The gate is the same in both modes and on
            // every lap - crossing it is the thing that happened. What the lap
            // was WORTH is separate, and only time trial has an opinion: a lap
            // that missed the stored best buzzes a beat later, so the pair reads
            // as a sentence rather than as a chord.
            playSound('gate');
            if (!isNewBest) window.setTimeout(() => playSound('lapFail'), GATE_TO_BUZZER_MS);
            // The rank fetch this crossing fires, when it fires one - the
            // trainer-win celebration further down reads its resolution for
            // the climb reel.
            let rankAfterP: Promise<number | null> | null = null;
            if (isNewBest) {
              // A personal best is CrazyGames' textbook happytime moment; their
              // SDK rate-limits it, so early sessions improving every lap are
              // their problem to smooth, not ours to pre-filter.
              cgHappytime();
              bestMs = lapMs;
              bestRecording = ghostRecorder.takeRecording();
              saveRecord(MAP_URL, { timeMs: bestMs, ghost: bestRecording });
              offerNextTrack(); // a medal on this record may have just opened the next map
              // Publish the run, then re-target the (now harder) rival above
              // and redraw the standings with the improved rank.
              void submitRun(MAP_URL, TRACK_VERSION, bestMs, bestRecording);
              refreshRival(bestMs);
              // How many places this lap was worth. The banner has already gone
              // up with the time; the rank is a fetch behind it, so it joins the
              // same banner as a second beat rather than taking the middle of the
              // screen for itself - a lap boundary can already fire four things
              // there.
              //
              // The first lap used to be silent here, on the reasoning that
              // "1,842nd" is no reward on a field this size. That was the wrong
              // read of it: the first lap is the ONLY one where the player does
              // not yet know a position exists to improve, and it is the lap most
              // of them stop after. It also has nothing else to say - a first lap
              // has no delta and usually no medal, so flashLapDelta drops the
              // banner outright and the finish passes in silence.
              //
              // fieldSize + 1 is where they actually started: behind everyone
              // holding a time. Landing last (or first on an empty board) leaves
              // nothing to count through, so that passes null and the line simply
              // states the position.
              const rankBefore = myRank ?? (fieldSize > 0 ? fieldSize + 1 : null);
              const isFirstLap = prevBest === null;
              // Held, not just voided: the trainer-win celebration below rides
              // this same fetch for its climb reel (the new rank is not known
              // until it lands).
              rankAfterP = refreshLeaderboard();
              void rankAfterP.then((rankAfter) => {
                if (rankAfter === null) return;
                if (rankBefore !== null && rankAfter < rankBefore) ui.flashRankGain(rankBefore, rankAfter);
                else if (isFirstLap) ui.flashRankGain(null, rankAfter);
                // Immediately behind the rank line, because that line is what makes
                // the offer make sense: it has just told them where they stand, and
                // this asks whose name should be sitting there. Inside the same
                // fetch callback so it can never arrive before the rank it follows.
                ui.promptName();
              });
              // Only for a player who already carries a name: an unnamed one has
              // nothing to put in the sentence. They are not left with a silent
              // first lap either - the rank line above places them on the board,
              // which is the same news in the form that needs no name.
              // prevBest, not the board's state: reliable the instant the lap
              // lands, and it can only ever fire once.
              if (prevBest === null && !isAutoGuestName(playerName())) {
                ui.flashChase(`${playerName()} is on the leaderboard`, 'own');
              }
            }
            elapsedMs = carryMs;
            // Next lap starts immediately: restart recording and replay the
            // (possibly just-updated) best run from its first frame. It also
            // starts flying, so from here the flying ghosts are the right ones.
            lapStep = 0;
            ghostRecorder.reset();
            showGhosts();
            ui.hideResult();
            // Leaving the warm-up: swap the board to Professor Ice's flying time (unless
            // a new PB above already redrew it) and name the stakes.
            if (lapIndex === 1 && !isNewBest) refreshLeaderboard();
            announceGoal();
            // The lessons go last, after every one of this crossing's own messages
            // has been queued above - the delta banner, the rank climb, the name
            // prompt, the goal callout. armHint holds each lesson until the plate
            // and the callout stack are both clear, so ordering them here is what
            // makes "after the banner" mean it rather than leaving it to a race.
            //
            // Marked fired for the visit, not just for the page: openTrack is a
            // navigation, so without this every track change would start the lap
            // count over and replay both lessons from scratch.
            if (lapIndex === PAUSE_HINT_LAP - 1 && !pauseHinted) {
              pauseHinted = true;
              visitHintsFired.add('pause');
              ui.flashPauseHint();
            }
            if (lapIndex === LIFT_HINT_LAP - 1 && !liftHinted) {
              liftHinted = true;
              visitHintsFired.add('lift');
              ui.flashLiftHint();
            }
            // The gate just opened. Last thing on the crossing, so the banner and
            // the rank line have already gone up behind it and the celebration
            // covers a screen that has finished saying everything else.
            //
            // Fires once by construction: boardLocked is false from here on, so
            // wasLocked can never be true again this session. A player who beats
            // the trainer on their FIRST lap gets it too - they have earned it in
            // exactly the same way, and they are the ones with least idea that a
            // board full of people to chase is what they just unlocked.
            if (wasLocked && !boardLocked()) {
              const won = medalTargets ? medalFor(lapMs, medalTargets) : null;
              // Bronze IS the trainer time (tracks.ts), so beating him always
              // earns at least bronze - but medalTargets can still be null on a
              // track whose ladder is derived and whose fetch has not landed, and
              // guessing a tier there would be worse than naming none.
              if (won) {
                trackEvent('trainer_beaten', trackSlug(MAP_URL), lapMs);
                // The single biggest win in time trial - the board just opened.
                cgHappytime();
                // NO forced celebration and NO forced pause (Paul, 2026-09-07):
                // the win used to freeze the world, play the spinning-cube reel
                // and open the pause panel over a player who was still driving.
                // The crossing's own banner names the medal (newMedal above),
                // the rank climb and the name ask follow on the fetch like any
                // other lap, and the board simply unlocks. The medal is NOT
                // marked shown here: the reel plays on the player's next pause,
                // once, from the owed-medal check in togglePause.
              }
            }
          }
        }
        // Survival's readout is distance and lives in its own HUD; the lap clock
        // is hidden by CSS in that mode rather than being repurposed. A rolling
        // run-up reads zero: the clock starts at the line.
        if (!survival) ui.setTime(rollingPending ? 0 : elapsedMs);
      }
      ui.setSpeed(Math.hypot(playerState.vx, playerState.vz), endlessRun?.top);
    }

    const againstRoad = raceState === 'running' && !raceFinished && wrongWayNow;
    if (againstRoad !== wrongWayUp) {
      wrongWayUp = againstRoad;
      ui.setWrongWay(againstRoad);
    }
    const alpha = accumulator / PHYSICS_TIMESTEP;
    syncPlayerObject(player, playerState, mapSystem, alpha, delta);
    endlessRun?.frame(player, paused && !survival?.state.over ? 0 : delta); // the last hit's pieces still fall behind the card
    // Pause freezes puddle aging/dropping (delta 0) but keeps the shadow glued.
    effects.update(player, playerState, mapSystem, paused ? 0 : delta);
    sfx.update(playerState);
    spray.update(player, playerState, paused ? 0 : delta);
    contrail.update(player, playerState.boost, playerState.isSliding, cubeLeft, paused ? 0 : delta);
    weather?.update(player.position.x, player.position.y, player.position.z, paused ? 0 : delta);
    // The boost whoosh, keyed to the SAME gate the contrail is: mist and sound
    // both start when the slide hooks up (boost banked but still sideways shows
    // nothing yet). Sized to the boost left to spend plus the puff fade tail, and
    // faded at the cut - boost.mp3 is 2.7s and the surge is under one. Both
    // modes: it was survival-only from before the boost bar reached time trial,
    // which left trial's boost a silent surge (Paul).
    // A drift chained onto a boost still running whooshes too: audio/boostcue.ts says when.
    if (boostCue(playerState)) playSoundFor('boost', (playerState.boost + BOOST_SOUND_TAIL_S) * 1000, BOOST_SOUND_FADE_S);
    ghost.sync(mapSystem, lapStep, alpha, delta);
    // Each opponent at the size its own melt says (sim/packmelt.ts): the pack has
    // always melted, but full-size cubes that vanished read as only you melting (Paul).
    for (const r of raceGhosts) {
      r.ghost.setMelt(r.pack.melt);
      // Off the end of its recording, sync() hides the cube: the cool-down is over,
      // and a cube parked on the line is what this replaced. A melted one stays
      // where it stopped (r.idx) until goneAt takes it.
      const frames = r.race.recording.frames;
      const head = Math.max(0, raceStep - r.body.delay);
      const off = r.body.lat || r.body.lon ? bodyAt({ ...planAt(frames, head), x: 0, z: 0 }, r.body) : null; // pushed off its recording (solid ghosts)
      r.ghost.sync(mapSystem, r.pack.out ? r.idx : Math.min(head, frames.length), alpha * (1 - r.body.slow), delta, off?.x, off?.z);
    }
    // Name tags over the pack, for the cubes near enough to matter.
    if (meltRace?.onTags) {
      meltRace.onTags(
        raceGhosts.map((r) => {
          const a = r.ghost.anchor();
          if (!a) return { name: r.entry.name, x: 0, y: 0, on: false, dist: Infinity };
          raceTagNdc.copy(a).project(camera);
          const dist = a.distanceTo(player.position);
          const on = dist < RACE_TAG_RANGE_M && raceTagNdc.z < 1 && Math.abs(raceTagNdc.x) < 1.05 && Math.abs(raceTagNdc.y) < 1.05;
          return {
            name: r.entry.name,
            x: (raceTagNdc.x * 0.5 + 0.5) * window.innerWidth,
            y: (-raceTagNdc.y * 0.5 + 0.5) * window.innerHeight,
            on,
            dist,
          };
        })
      );
    }
    // Survival has no ghosts to sync - there is nobody to race. All that is left of
    // the lap event is the line going green and the cube snapping back to full - the
    // refreeze, which gets freeze.mp3 sized to the regrow (the gate above is the lap
    // confirmation, a different beat).
    if (survival && survival.takeLapped() && !endlessRoad) {
      world.flashStartLine(true);
      playSoundFor('freeze', FREEZE_SOUND_MS, FREEZE_SOUND_FADE_S);
    }
    if (!survival) rivalGhost.sync(mapSystem, lapStep, alpha, delta);
    // NO GHOST DOTS IN SURVIVAL. Neither ghost is synced here (the line above),
    // but anchor() still answers with wherever each one was left standing - so the
    // minimap drew a pink rival that never moved, on a map with nobody to race,
    // and often off the road entirely because the position it kept was from
    // before the track was even under it.
    const ownA = survival ? null : ghost.anchor();
    const rivalA = survival ? null : rivalGhost.anchor();
    minimap.update(
      player.position.x,
      player.position.z,
      ownA ? { x: ownA.x, z: ownA.z } : null,
      rivalA ? { x: rivalA.x, z: rivalA.z } : null,
      survival?.state.flakes,
      // The melt race's pack, each dot in its cube's colour. Anchors come from
      // sync() above, so a dot is exactly where its cube is drawn this frame.
      raceGhosts.length
        ? raceGhosts.flatMap((r, i) => {
            const a = r.ghost.anchor();
            return a ? [{ x: a.x, z: a.z, color: raceColorCss[i % raceColorCss.length] }] : [];
          })
        : undefined
    );
    lava?.update((timestamp ?? 0) / 1000);
    // The melt is constant now, so the drips are too - they stop only in the
    // moment after a refill, which the rate gate inside handles on its own.
    meltVisual?.update(
      survival && !endlessRun ? survival.state.melt : 0,
      player.position.x,
      player.position.y - PLAYER_SIZE / 2,
      player.position.z,
      paused ? 0 : delta
    );
    // The cube is passed in because a flake being eaten flies into it, and it
    // keeps driving while that happens.
    if (survival && snowflakes) {
      snowflakes.update(survival.state.flakes, player.position, paused ? 0 : delta);
    }
    // The bar runs warm whenever the melt is running above normal: out in front,
    // or mid-slide. Once a frame, not once a step.
    if (meltRace) {
      // Two states, not one: leading runs the bar warm, sliding sets it alight.
      document.body.classList.toggle('ice-fast', raceMeltScale > 1);
      // The same test the melt is billed on (sim/meltrace.ts isDrifting): read off
      // isSliding alone, the bar went orange on a wall scrape that cost nothing (Paul).
      document.body.classList.toggle('ice-drift', isDrifting(playerState));
    }
    // An empty track in the lobby: no cube of yours on it yet, and the camera rides.
    player.visible = !meltRace?.lobby;
    if (meltRace?.lobby && lobbyCam) lobbyCam.update(camera, paused ? 0 : delta);
    else updateCamera(camera, player, delta, Math.hypot(playerState.vx, playerState.vz));
    finishBanner?.update(!!meltRace && !!survival && survival.state.lap >= meltRace.laps - 1, camera);
    // The finish shot overrides the chase camera for the cool-down lap.
    if (finishCam?.active()) finishCam.update(camera, player, playerState.vx, playerState.vz, paused ? 0 : delta);
    // Tags are placed AFTER the camera moves, against freshly inverted camera
    // matrices - project() reads matrixWorldInverse, which the renderer only
    // refreshes as it draws. Placing them before the camera update projected
    // every tag through the PREVIOUS frame's camera while the ghost itself was
    // drawn through this one, so the tag swam sideways whenever the view
    // turned - by roughly as much as the camera had rotated that frame.
    camera.updateMatrixWorld();
    // An auto-issued guest handle doesn't read as "that's me" among the other
    // Guest-##### ghosts, so mark the own-best ghost explicitly.
    const ownName = playerName();
    updateGhostTag('player', ghost, isAutoGuestName(ownName) ? `${ownName} (you)` : ownName);
    updateGhostTag('rival', rivalGhost, shownRivalName);
    // Same projection rule as the tags: after updateMatrixWorld, or it swims.
    updateBoostBar();
    endlessRun?.pose(player, camera);
    finish.render();
    endlessRun?.unpose(camera);
  }

  // Glue the drift-boost bar to the cube: project its centre to the screen and
  // hand the bar the px position plus the current boost fraction. Hidden when
  // the cube is behind the camera or the survival run is over (a trial win opens
  // the pause panel, which hides it via body.is-paused). Same order rule as the
  // tags below - runs after camera.updateMatrixWorld().
  const boostNdc = new THREE.Vector3();
  const boostTopNdc = new THREE.Vector3();
  function updateBoostBar() {
    boostNdc.copy(player.position).project(camera);
    if (boostNdc.z > 1 || (survival !== null && survival.state.over)) {
      boostBar.set(0, 0, 0, 0, false);
      return;
    }
    const x = (boostNdc.x * 0.5 + 0.5) * window.innerWidth;
    // The bar spans the UNMELTED cube: bottom stays planted (melt.ts keeps the
    // underside on the road), top is the full PLAYER_SIZE. Deliberately NOT the
    // drawn (melted) silhouette - a bar that shrinks with the cube becomes an
    // unreadable sliver exactly when the player is smallest and needs it most.
    // Projecting both ends keeps perspective scaling only.
    const drawnH = PLAYER_SIZE;
    const bottomY = player.position.y - PLAYER_SIZE / 2;
    boostNdc.set(player.position.x, bottomY, player.position.z).project(camera);
    boostTopNdc.set(player.position.x, bottomY + drawnH, player.position.z).project(camera);
    const yBottom = (-boostNdc.y * 0.5 + 0.5) * window.innerHeight;
    const yTop = (-boostTopNdc.y * 0.5 + 0.5) * window.innerHeight;
    const y = (yTop + yBottom) / 2;
    const h = Math.max(0, yBottom - yTop);
    // While the drift is HELD, show the reward earned so far, so the bar fills as
    // you drift. Once released it must fall back to the banked boost, which DRAINS
    // as it is spent - driftWork is stale after release (only cleared on the next
    // press), so without the moveInput.drift gate that stale value pins the bar at
    // max and it never falls.
    const pending = moveInput.drift ? boostEarned(playerState.driftHeld, playerState.driftWork) : 0;
    const frac = Math.min(1, Math.max(playerState.boost, pending) / DRIFT_BOOST_MAX_S);
    // ONLY WHILE IT MEANS SOMETHING: charging, or spending. An empty bar parked
    // on the cube for the whole run is furniture - it says nothing, and it says
    // it over the one thing the player is watching. Held drift shows it even
    // before the drift has earned anything, because filling from nothing IS the
    // feedback; the moment the boost runs out it goes.
    const live = moveInput.drift || playerState.boost > 0;
    boostBar.set(x + BOOST_BAR_OFFSET_PX, y, h, frac, live);
  }

  // Project a ghost's world anchor to screen space and place its name tag, or
  // hide the tag when the ghost is off-screen, behind the camera, or unnamed.
  const tagNdc = new THREE.Vector3();
  function updateGhostTag(which: 'player' | 'rival', gh: typeof ghost, name: string | null) {
    const anchor = name ? gh.anchor() : null;
    if (!anchor) {
      ui.hideGhostTag(which);
      return;
    }
    tagNdc.copy(anchor).project(camera);
    if (tagNdc.z > 1) {
      ui.hideGhostTag(which);
      return;
    }
    const x = (tagNdc.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-tagNdc.y * 0.5 + 0.5) * window.innerHeight;
    ui.setGhostTag(which, x, y, name!);
  }

  // Loading is over here: the map, the trainer and the scene are all built, and
  // everything below this is a paint. NOT inside the rAF - that never fires while
  // the tab is hidden, so a backgrounded load reported minutes of "loading" to
  // CrazyGames instead of the second or so it actually takes.
  cgLoadingStop();
  // The same moment CrazyGames is told loading ended, recorded on our side too -
  // theirs is a dashboard average, this one splits by device and by track.
  trackEvent('ready', EVENT_SLUG);
  // Gameplay starts HERE, at the parked cube, not at the first input that drops
  // the lights: the track is built, the controls are live, and from CrazyGames'
  // side the player is in the game. Their loader takes the first gameplayStart as
  // the end of the initial download it measures against the 50MB cap, and it has
  // no way to press a key - gated behind input, the event simply never fired for
  // them ("first gameplay start: no" in the portal's checks).
  cgGameplayStart();

  requestAnimationFrame(() => {
    updateSize();
    animate(); // places everything, and draws it
    chooseQuality();
    finish.render(); // the choice left an empty canvas
    // The scene has painted its first frame - drop the loading overlay.
    hideLoading();
  });
}

// Guarded: an unhandled throw anywhere on the boot path (a map fetch against a
// stale deploy, a machine without WebGL) used to leave the spinner up forever
// with CrazyGames' loadingStart never answered - the exact failure their QA
// writes up. The catch closes the loading bracket, says what happened in a
// sentence, and offers the one action that helps.
init().catch((e: unknown) => {
  console.error('[boot]', e);
  cgLoadingStop();
  showLoadFailure(
    e instanceof Error && e.message === 'webgl-unavailable'
      ? 'Formula Ice needs WebGL, which this browser or device has disabled. Try another browser, or enable hardware acceleration.'
      : "The game couldn't load - the connection may have dropped mid-download."
  );
});
