import './style.css';
import { moveInput, resetAutoDrive, setKeyAutoAccel } from './input';
import { autoAccelPref, hasDriftedPref, hasPausedPref, liftHintSeenPref } from './controlprefs';
import type { GhostRecording } from './ghost';
import { loadRecord, saveRecord } from './records';
import { submitRun, fetchRival, fetchLeaderboardAround, fetchFullLeaderboard, fetchGhostFor, fetchMyBest, fetchTimeDistribution, trackSlug } from './net/leaderboard';
import type { LeaderboardRow } from './net/leaderboard';
import { trackEvent } from './net/analytics';
import {
  initCrazyGames,
  cgLoadingStart,
  cgLoadingStop,
  cgGameplayStart,
  cgGameplayStop,
  crazyGamesMuted,
  watchCrazyGamesAudio,
} from './net/crazygames';
import { computeTargets, medalFor, MEDAL_ORDER } from './medals';
import type { MedalTargets, MedalTier } from './medals';
import { loadTrainer, exportTrainer } from './trainer';
import { playerName, isAutoGuestName } from './net/identity';
import { createSfx, installEventSfx, playSound, setSfxMuted } from './sfx';
import { renderHome, createTopBar, goHome } from './menu';
import { createSettings } from './settings';
import { musicMutedPref, sfxMutedPref } from './audioprefs';
import { TRACKS, selectedTrack, nextTrack, openTrack } from './tracks';
import { PHYSICS_TIMESTEP, MAX_FRAME_DELTA, PLAYER_SIZE } from './constants';

async function init() {
  const params = new URLSearchParams(location.search);
  void initCrazyGames(); // never awaited: a slow SDK must not delay the game

  // ?cube=1 renders the hero cube alone as a downloadable PNG (store covers).
  // Dev-only, so it's tree-shaken out of the published build.
  if (import.meta.env.DEV && params.has('cube')) {
    const { renderCubeShot } = await import('./cubeshot');
    renderCubeShot(params);
    hideLoading();
    return;
  }

  // ?photo=1 strips every overlay for capturing store covers / preview video:
  // in-game it leaves the bare 3D scene, on the home page the clean flythrough.
  if (params.has('photo')) {
    document.body.classList.add('photo-mode');
  }

  // ?hints=reset clears the "already learned" flags behind the in-game lessons.
  // Dev-only, so it never ships. They are one-shot for life by design, which is
  // right for a player and useless for testing: once you have drifted or paused
  // once, on any track, no amount of replaying shows you the hint again, and the
  // only way back was editing localStorage by hand.
  if (import.meta.env.DEV && params.get('hints') === 'reset') {
    for (const pref of [hasDriftedPref, hasPausedPref, liftHintSeenPref]) pref.set(false);
  }

  // Button-click and event sounds work on both the home page and in-game.
  installEventSfx();
  setSfxMuted(sfxMutedPref.get()); // restore the SFX mute choice (home + game)
  setKeyAutoAccel(autoAccelPref.get()); // restore the PC auto-accelerate choice

  // No track chosen yet: show the home/landing page (track select) and stop -
  // the 3D game is only built once a track is picked (?track=<url>).
  const track = selectedTrack();
  if (!track) {
    // Everyone lands here, first visit or hundredth. A first-time visitor used to
    // be redirected onto a track so the game was the first thing they met, which
    // meant the five tracks, their medal ladders and their boards were never
    // shown to the one person who most needed to see there was a game here.
    trackEvent('view_home');
    renderHome(TRACKS);
    hideLoading();
    // Paired with view_home above: the gap between the two is the menu build,
    // and the ratio of the two is who waited through it.
    trackEvent('ready');
    return;
  }
  // Everything below is the 3D game, and none of it exists until a track is
  // picked. CrazyGames scores gameplay conversion on the landing page, where
  // three.js is ~150 kB gzipped a player looking at five tiles should never
  // download - let alone parse, which is the slower half of it on a phone.
  const [
    THREE,
    {
      createPlayerObject,
      createPlayerState,
      stepPlayer,
      syncPlayerObject,
      snapPlayerPrev,
      updateCamera,
      resetPlayer,
    },
    { createWorld },
    { createAurora },
    { createCubeEffects },
    { createGhost, createGhostRecorder },
    { createMapSystem, loadMap },
    { createMinimap },
    { createQualityMonitor, MAX_TIER },
    { createUI },
    { createMusicPlayer },
    { createSpray },
    { EffectComposer },
    { RenderPass },
    { UnrealBloomPass },
    { OutputPass },
  ] = await Promise.all([
    import('three'),
    import('./player'),
    import('./world'),
    import('./aurora'),
    import('./effects'),
    import('./ghost'),
    import('./map'),
    import('./minimap'),
    import('./quality'),
    import('./ui'),
    import('./music'),
    import('./spray'),
    import('three/addons/postprocessing/EffectComposer.js'),
    import('three/addons/postprocessing/RenderPass.js'),
    import('three/addons/postprocessing/UnrealBloomPass.js'),
    import('three/addons/postprocessing/OutputPass.js'),
  ]);

  // The start screen carries only the controls; timer, board and gauges appear
  // on the first input. Removed at race start, re-added by restartRace.
  document.body.classList.add('pre-race');
  const MAP_URL = track.url;
  const TRACK_VERSION = track.version ?? 1;
  trackEvent('view_track', trackSlug(MAP_URL));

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
  const [mapData, trainer] = await Promise.all([loadMap(MAP_URL), loadTrainer(MAP_URL)]);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x08114C);
  // Fog matches the background so the terrain's square edge fades into the
  // sky instead of ending in a visible hard line.
  scene.fog = new THREE.Fog(0x2A0B4D, 100, 400);
  const mapSystem = createMapSystem(mapData);
  const world = createWorld(scene, mapSystem.builtTrack);
  createAurora(scene);
  const music = createMusicPlayer();
  const sfx = createSfx();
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
    onRestart: () => restartRace(),
    onSettings: () => settings.open(),
    onHome: () => {
      cgGameplayStop();
      goHome();
    },
  });
  const effects = createCubeEffects(scene);
  const spray = createSpray(scene);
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
  const playerState = createPlayerState(mapData.start);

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
  scene.add(player);
  scene.add(camera);

  const renderer = new THREE.WebGLRenderer();
  document.body.appendChild(renderer.domElement);

  // Silver walls need something to reflect: bake the aurora sky and world into
  // an environment map once. `far` must reach past the sky dome (radius 500).
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(scene, 0, 0.1, 1000).texture;
  pmrem.dispose();

  // Selective glow: bloom lights up only pixels above `threshold` (the ice
  // rails and bright frost), leaving the matte terrain and road crisp.
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(
    new THREE.Vector2(window.innerWidth, window.innerHeight),
    0.7, // strength
    0.5, // radius
    0.7 // threshold
  );
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  // Render scale drops with the quality tier; the canvas keeps its CSS size, so
  // the browser upscales rather than the layout changing.
  let renderScale = 1;

  function updateSize() {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(renderScale);
    renderer.setSize(window.innerWidth, window.innerHeight);
    composer.setPixelRatio(renderScale);
    composer.setSize(window.innerWidth, window.innerHeight);
  }
  window.addEventListener('resize', updateSize);

  // Resolution first: bloom cost scales with it, so shrinking the render buys
  // most of the frame back while the scene still looks like itself. Dropping
  // post entirely is the last resort - it takes the glow off the aurora and ice
  // and reads as a different art direction, not a lower setting.
  const TIER_SCALE = [1, 0.8, 0.65, 0.65];
  let usePost = true;
  const quality = createQualityMonitor((tier) => {
    renderScale = TIER_SCALE[tier];
    usePost = tier < MAX_TIER;
    updateSize();
    // Distinct event names keep time_ms free for what it means everywhere else.
    trackEvent(`quality_tier_${tier}`, trackSlug(MAP_URL));
  });

  const timer = new THREE.Timer();
  timer.connect(document);

  type RaceState = 'idle' | 'running';
  let raceState: RaceState = 'idle';
  // Lap the goal callout was last shown for, so lap 1 and lap 2 each get one
  // (warm-up, then the stakes) and later laps get none.
  let hintedLap = -1;
  // True while the touch drift hint is up and hasn't been acted on yet.
  let driftHintUp = false;
  // Seconds of actual driving on this track page, in ms: it only advances while a
  // lap is running, so a player reading the pre-race board or sitting in the pause
  // menu never ages towards a lesson they aren't in a position to use. Deliberately
  // NOT reset by restartRace - a player who restarts has still spent that time
  // learning the game, and resetting would hand a crash-and-restart beginner an
  // endlessly deferred hint, which is the exact failure lap counting had.
  let drivingMs = 0;
  // Where the two clock-driven lessons land. Measured against the playtime view:
  // the median play reaches gameplay for ~94s and the mean ~159s, so both of these
  // fall inside a typical session, and they clear the drift hint (gone by ~13.5s)
  // and each other with room to spare.
  const LIFT_HINT_AT_MS = 25_000;
  const PAUSE_HINT_AT_MS = 50_000;
  let liftHinted = false;
  let pauseHinted = false;
  let elapsedMs = 0;
  let paused = false;
  let bestMs: number | null = null;
  // Previous step's wall contact, so the hit sound fires once per collision.
  let prevTouchingWall = false;
  // Fixed-timestep accumulator: render deltas pour in, physics drains in
  // whole PHYSICS_TIMESTEP steps, and the remainder becomes the render
  // interpolation factor - so the sim is identical at any refresh rate.
  let accumulator = 0;

  // Shared by the pause bar's restart icon and the result screen's button.
  // A function declaration so the top bar (built earlier) can reference it.
  // No gameplayStop here: a restart puts the cube back on the same line of the
  // same track, which is still gameplay. Only leaving for the menu ends it.
  function restartRace() {
    resetPlayer(player, playerState, mapData.start, camera);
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
    lapIndex = 0; // restart means a standing start again
    raceState = 'idle';
    resetAutoDrive(); // restart waits for fresh input, not last lap's throttle
    elapsedMs = 0;
    accumulator = 0;
    prevTouchingWall = false;
    paused = false;
    topBar.setPaused(false);
    ui.setTime(0);
    ui.hideResult();
    ui.hidePause();
    ui.showControls();
    driftHintUp = false;
    // Back to the bare start screen: the HUD only appears once you're driving.
    document.body.classList.add('pre-race');
    document.body.classList.remove('is-paused');
    // Parked again, so the board is offered again.
    showPreRaceBoard();
  }

  const ui = createUI(restartRace);

  // The pause panel's way on to the next track. Tagged with where it goes, so
  // "did the nudge work?" is a query rather than a guess.
  const upNext = nextTrack(track);
  ui.setNextTrack(upNext.name, () => {
    trackEvent('next_track', trackSlug(upNext.url));
    cgGameplayStop();
    openTrack(upNext.url);
  });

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
    if (inNewcomerWarmup() && trainer) {
      ghost.hide();
      rivalGhost.show(trainer.recording);
      shownRivalName = trainer.name;
      return;
    }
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
  const boardLocked = () => bestMs === null;

  // The board, in the HUD board's own corner, for as long as the cube is parked.
  // Rows with a stored lap can be clicked to watch it.
  function showPreRaceBoard() {
    if (raceState !== 'idle') return;
    // Before the first lap the board is shown LOCKED rather than hidden. Hiding
    // it taught a newcomer that the game has no competitive half at all - they
    // left believing they had seen it. Greyed out, the same field is an invitation.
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
      if (rec) rivalGhost.show(rec);
      else rivalGhost.hide();
      shownRivalName = name;
    }
    // First start happened before the rival landed - say the goal now.
    announceGoal();
  }

  // True once the player's own best beats Professor Ice - they've graduated off
  // the trainer and know the track.
  function hasBeatenTrainer(): boolean {
    return trainer !== null && bestMs !== null && bestMs < trainer.timeMs;
  }

  // One callout per lap for the first two laps only. Silent afterwards - by then
  // the player knows what the pink cube is - and silent throughout for anyone
  // who has already beaten the trainer, for whom every line is just noise.
  function announceGoal() {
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
    if (lapIndex === 0) {
      return racingTrainer && trainer
        ? { text: `Warm-up: try to beat ${trainer.name}`, kind: 'rival' }
        : { text: 'Warm-up', kind: 'own' };
    }
    if (racingTrainer && trainer) {
      return { text: `catch the pink ghost — ${trainer.name}`, kind: 'rival' };
    }
    return { text: `catch the pink ghost — ${rivalName}`, kind: 'rival' };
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
  // How many players are on the board while we are not yet on it. Recovered from
  // the rows rather than plumbed through a return type: with no time the window is
  // the SLOWEST players, so the largest rank in it IS last place. It exists so a
  // first lap has an honest number to climb from - before the lap the player was
  // behind everyone holding a time, so entering at fieldSize + 1 and settling at
  // their real rank is exactly what happened, not a rank invented for the count.
  let fieldSize = 0;

  function refreshLeaderboard(): Promise<number | null> {
    return fetchLeaderboardAround(MAP_URL, TRACK_VERSION, bestMs, playerName(), trainer).then((rows) => {
      const compact = window.matchMedia('(pointer: coarse)').matches;
      // Insert on desktop too, not just in the two-row phone HUD: a rival picked
      // off the pre-race board can sit anywhere in the field, and a board that
      // silently drops them says you are chasing nobody. The row is the answer to
      // "who am I racing", which outranks keeping the window a clean rank slice.
      const marked = withPinnedRival(rows, true);
      ui.setLeaderboard(compact ? marked.filter((r) => r.isUser || r.isRival) : marked, boardLocked());
      myRank = rows.find((r) => r.isUser)?.rank ?? null;
      // Only while unranked: once we hold a rank the window is centred on us and
      // its largest rank is whoever sits just below, not the size of the field.
      if (myRank === null) {
        fieldSize = rows.reduce((max, r) => (r.rank !== null && r.rank > max ? r.rank : max), 0);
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

  function togglePause() {
    paused = !paused;
    if (paused) {
      // Found it - the key, or the top bar button. Nothing pauses on the player's
      // behalf any more (the name prompt was the last thing that did), so every
      // pause that reaches here is one they reached for. The lesson is over.
      hasPausedPref.set(true);
      ui.dismissHint('pause');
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
      ui.showPause();
      ui.setPauseMedals(medalTargets, bestMs);
      // Fetched per pause so it reflects any run finished since the last one.
      // Same correction as the HUD: the pink row follows the chosen opponent.
      void fetchFullLeaderboard(MAP_URL, TRACK_VERSION, playerName(), bestMs, trainer).then((rows) => {
        pauseBoardRows = rows;
        // No handler until they're on the board, matching the pre-race one: with
        // one, the rows took the pickable styling and the line above them offered
        // a gesture that canPickRival then refused.
        ui.setPauseLeaderboard(withPinnedRival(rows), boardLocked() ? undefined : raceAgainst);
      });
    } else {
      ui.hidePause();
    }
  }

  window.addEventListener('keydown', (e) => {
    // Hands off while the player is typing: the pause panel carries the nickname
    // field, and a game that swallows Space there refuses to let anyone be called
    // "Ice Cube". P would have been eaten the same way; Escape doing nothing mid-
    // word beats it closing the panel out from under the name being entered.
    const el = e.target as HTMLElement | null;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
    // Esc or P, the two keys players actually try. Space used to pause and that
    // was the wrong instinct to fight: it's the handbrake everywhere else, so it
    // drifts now (input.ts) and only has to be stopped from scrolling the page.
    if ((e.code === 'Escape' || e.code === 'KeyP') && !e.repeat) {
      e.preventDefault();
      togglePause();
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

    timer.update(timestamp);
    const delta = Math.min(timer.getDelta(), MAX_FRAME_DELTA);

    if (!paused) {
      if (raceState === 'idle' && (moveInput.forward !== 0 || moveInput.turn !== 0)) {
        raceState = 'running';
        music.start();
        lapStep = 0;
        ghostRecorder.reset();
        // Green across the gate ahead on the first input - the same pop a faster
        // lap gets, read here as the lights going out.
        world.flashStartLine(true);
        // Not hidden outright on touch: the steering hint has done its job, and
        // the drift half now gets its turn to say what it is.
        ui.flashDriftHint();
        driftHintUp = true;
        document.body.classList.remove('pre-race');
        // Back to the two-row glance: mid-lap there is no reading a whole field,
        // and the rows stop being clickable the moment they'd be a distraction.
        ui.endPreRaceBoard();
        refreshLeaderboard();
        showGhosts();
        trackEvent('race_start', trackSlug(MAP_URL));
        // Name the goal out loud - new players otherwise never learn the pink
        // cube is their target.
        announceGoal();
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
        ui.dismissHint('drift');
      }

      // The remaining lessons go by the clock, not by lap count. Lap boundaries
      // were the wrong trigger and backwards for the people they were written
      // for: a beginner spends most of a session on lap 1, crashing and
      // recovering, so gating on "finished two laps" meant the players who most
      // needed to hear about lifting off and pausing were the ones who never got
      // there. Time reaches everyone at the same point in their session.
      if (raceState === 'running') {
        drivingMs += delta * 1000;
        if (!liftHinted && drivingMs >= LIFT_HINT_AT_MS) {
          liftHinted = true;
          ui.flashLiftHint();
        }
        if (!pauseHinted && drivingMs >= PAUSE_HINT_AT_MS) {
          pauseHinted = true;
          ui.flashPauseHint();
        }
      }

      // Physics only runs during a lap - while idle the cube stays exactly
      // where settleCube put it, so slopes can't pull it before the start.
      if (raceState === 'running') {
        accumulator += delta;
        while (accumulator >= PHYSICS_TIMESTEP) {
          accumulator -= PHYSICS_TIMESTEP;
          stepPlayer(playerState, mapSystem, moveInput, PHYSICS_TIMESTEP);

          // Wall hit sound fires once, on the frame contact begins; rubbing
          // along the wall keeps touchingWall true, so it won't repeat.
          if (playerState.touchingWall && !prevTouchingWall) playSound('wall');
          prevTouchingWall = playerState.touchingWall;

          // Timer advances with physics steps, not render frames, so a
          // recorded time means the same thing on every machine.
          elapsedMs += PHYSICS_TIMESTEP * 1000;
          // One ghost frame per physics step, including the finishing one -
          // playback indexed by lapStep stays locked to the lap clock.
          ghostRecorder.capture(playerState);
          lapStep++;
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
          if (crossed !== null) {
            // The cube passed the gate partway through this step, so the rest
            // of the step belongs to the next lap, not this one. Rounded to the
            // millisecond the board stores; without it a lap could only ever be
            // a whole number of physics steps, and near-identical runs tied.
            const carryMs = (1 - crossed) * PHYSICS_TIMESTEP * 1000;
            const lapMs = Math.round(elapsedMs - carryMs);
            const prevBest = bestMs;
            const isNewBest = prevBest === null || lapMs < prevBest;
            // Advance before the PB handling below: a board redrawn here must
            // already show the flying trainer time, not lap 1's standing one.
            lapIndex++;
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
            ui.flashLapDelta(prevBest === null ? null : lapMs - prevBest, newMedal);
            // Cheer a new best (or first lap); buzzer otherwise.
            playSound(isNewBest ? 'newBest' : 'lapFail');
            if (isNewBest) {
              bestMs = lapMs;
              bestRecording = ghostRecorder.takeRecording();
              saveRecord(MAP_URL, { timeMs: bestMs, ghost: bestRecording });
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
              void refreshLeaderboard().then((rankAfter) => {
                if (rankAfter === null) return;
                if (rankBefore !== null && rankAfter < rankBefore) ui.flashRankGain(rankBefore, rankAfter);
                else if (isFirstLap) ui.flashRankGain(null, rankAfter);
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
          }
        }
        ui.setTime(elapsedMs);
      }
      ui.setSpeed(Math.hypot(playerState.vx, playerState.vz));
    }

    const alpha = accumulator / PHYSICS_TIMESTEP;
    syncPlayerObject(player, playerState, mapSystem, alpha, delta);
    // Pause freezes puddle aging/dropping (delta 0) but keeps the shadow glued.
    effects.update(player, playerState, mapSystem, paused ? 0 : delta);
    sfx.update(playerState);
    spray.update(player, playerState, paused ? 0 : delta);
    ghost.sync(mapSystem, lapStep, alpha, delta);
    rivalGhost.sync(mapSystem, lapStep, alpha, delta);
    const ownA = ghost.anchor();
    const rivalA = rivalGhost.anchor();
    minimap.update(
      player.position.x,
      player.position.z,
      ownA ? { x: ownA.x, z: ownA.z } : null,
      rivalA ? { x: rivalA.x, z: rivalA.z } : null
    );
    updateCamera(camera, player, delta);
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
    if (usePost) composer.render();
    else renderer.render(scene, camera);
    quality.sample(delta);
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
  trackEvent('ready', trackSlug(MAP_URL));
  // Gameplay starts HERE, at the parked cube, not at the first input that drops
  // the lights: the track is built, the controls are live, and from CrazyGames'
  // side the player is in the game. Their loader takes the first gameplayStart as
  // the end of the initial download it measures against the 50MB cap, and it has
  // no way to press a key - gated behind input, the event simply never fired for
  // them ("first gameplay start: no" in the portal's checks).
  cgGameplayStart();

  requestAnimationFrame(() => {
    updateSize();
    animate();
    // The scene has painted its first frame - drop the loading overlay.
    hideLoading();
  });
}

// Fades out and removes the boot loading overlay (index.html #loading).
function hideLoading() {
  const el = document.getElementById('loading');
  if (!el) return;
  el.classList.add('hidden');
  setTimeout(() => el.remove(), 500);
}

init();
