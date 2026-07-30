import './style.css';
import * as THREE from 'three';
import {
  createPlayerObject,
  createPlayerState,
  stepPlayer,
  syncPlayerObject,
  snapPlayerPrev,
  updateCamera,
  resetPlayer,
} from './player';
import { moveInput, resetAutoDrive, setKeyAutoAccel } from './input';
import { autoAccelPref } from './controlprefs';
import { createWorld } from './world';
import { createAurora } from './aurora';
import { createCubeEffects } from './effects';
import { createGhost, createGhostRecorder } from './ghost';
import type { GhostRecording } from './ghost';
import { createMapSystem, loadMap } from './map';
import { createMinimap } from './minimap';
import { loadRecord, saveRecord } from './records';
import { submitRun, fetchRival, fetchLeaderboardAround, fetchMyBest, fetchTimeDistribution, trackSlug } from './net/leaderboard';
import { trackEvent } from './net/analytics';
import { initCrazyGames, cgLoadingStart, cgLoadingStop, cgGameplayStart, cgGameplayStop } from './net/crazygames';
import { computeTargets, medalFor, MEDAL_ORDER } from './medals';
import type { MedalTargets, MedalTier } from './medals';
import { loadTrainer, exportTrainer } from './trainer';
import { createQualityMonitor } from './quality';
import { playerName, isAutoGuestName } from './net/identity';
import { createUI } from './ui';
import { createMusicPlayer } from './music';
import { createSfx, installEventSfx, playSound, setSfxMuted } from './sfx';
import { createSpray } from './spray';
import { renderHome, createTopBar, goHome } from './menu';
import { musicMutedPref, sfxMutedPref } from './audioprefs';
import { TRACKS, selectedTrack, isFirstVisit, markVisited, openTrack, introTrack } from './tracks';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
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

  // Button-click and event sounds work on both the home page and in-game.
  installEventSfx();
  setSfxMuted(sfxMutedPref.get()); // restore the SFX mute choice (home + game)
  setKeyAutoAccel(autoAccelPref.get()); // restore the PC auto-accelerate choice

  // No track chosen yet: show the home/landing page (track select) and stop -
  // the 3D game is only built once a track is picked (?track=<url>).
  const track = selectedTrack();
  if (!track) {
    // A first-time visitor goes straight onto a track - meeting the game before
    // the menu. Everyone after that gets the home page as usual.
    if (isFirstVisit()) {
      markVisited();
      const intro = introTrack();
      trackEvent('intro_redirect', trackSlug(intro.url));
      openTrack(intro.url);
      return;
    }
    markVisited();
    trackEvent('view_home');
    renderHome(TRACKS);
    hideLoading();
    return;
  }
  markVisited(); // arriving via a shared ?track= link also counts as a visit
  const MAP_URL = track.url;
  const TRACK_VERSION = track.version ?? 1;
  trackEvent('view_track', trackSlug(MAP_URL));

  // Derived medal targets (board percentiles + author time); null until the
  // fetch lands or when there's no data - medal UI simply stays silent then.
  let medalTargets: MedalTargets | null = null;
  void fetchTimeDistribution(MAP_URL, TRACK_VERSION).then((times) => {
    medalTargets = computeTargets(times, track.authorTimeMs, track.medals);
  });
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
  // Audio mute state, restored from the saved preferences and toggled from the HUD.
  let musicMuted = musicMutedPref.get();
  let sfxMuted = sfxMutedPref.get();
  music.setMuted(musicMuted);
  const topBar = createTopBar(
    {
      onPause: () => togglePause(),
      onToggleMusic: () => {
        musicMuted = !musicMuted;
        music.setMuted(musicMuted);
        musicMutedPref.set(musicMuted);
        topBar.setMusicMuted(musicMuted);
      },
      onToggleSfx: () => {
        sfxMuted = !sfxMuted;
        setSfxMuted(sfxMuted);
        sfxMutedPref.set(sfxMuted);
        topBar.setSfxMuted(sfxMuted);
      },
    },
    { musicMuted, sfxMuted }
  );
  const effects = createCubeEffects(scene);
  const spray = createSpray(scene);
  const minimap = createMinimap(mapSystem.builtTrack);
  const ghost = createGhost(scene); // yellow: the player's own best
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
  // Name over the pink cube: what showGhosts actually put there, which differs
  // from rivalName on lap 1 (FROST paces it regardless of who the rival is).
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

  // Tier 1 renders the whole post chain smaller; tier 2 drops post-processing
  // entirely, which is where the bloom passes stop costing anything at all.
  let usePost = true;
  const quality = createQualityMonitor((tier) => {
    renderScale = tier === 0 ? 1 : 0.75;
    usePost = tier < 2;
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
  let elapsedMs = 0;
  let paused = false;
  let bestMs: number | null = null;
  // Previous step's wall contact, so the hit sound fires once per collision.
  let prevTouchingWall = false;
  // Fixed-timestep accumulator: render deltas pour in, physics drains in
  // whole PHYSICS_TIMESTEP steps, and the remainder becomes the render
  // interpolation factor - so the sim is identical at any refresh rate.
  let accumulator = 0;

  const ui = createUI(() => {
    if (raceState === 'running') cgGameplayStop();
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
    document.body.classList.remove('is-paused');
  }, () => { cgGameplayStop(); goHome(); }, () => togglePause());

  // FROST's standing lap is for someone who has never set a time here: on lap 1
  // a stored (flying) ghost would just vanish up the road, and a newcomer has
  // nothing else to chase. Anyone with a time already knows the track and would
  // rather see their own ghost and their rival, even briefly.
  function inNewcomerWarmup(): boolean {
    return lapIndex === 0 && bestMs === null && trainer !== null;
  }

  // Reveal the ghosts for the next lap: yellow is the player's own best, pink is
  // the rival above - except during the newcomer warm-up, which races FROST.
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

  // The pink ghost is the trainer until the player beats its flying lap, then the
  // leaderboard entry one place above. So the rival is never slower than the
  // trainer, and a fresh board or a blocked network still gives lap 1 a target.
  function refreshRival(timeMs: number | null) {
    if (trainer && (timeMs === null || timeMs >= trainer.timeMs)) {
      racingTrainer = true;
      setRival(trainer.recording, trainer.name);
      return;
    }
    racingTrainer = false;
    void fetchRival(MAP_URL, TRACK_VERSION, timeMs).then((r) => {
      setRival(r?.ghost ?? null, r?.entry.name ?? null);
    });
  }

  // Pop the new rival in mid-lap rather than making the player wait for the next.
  // On lap 1 it only lands in state - showGhosts keeps FROST on screen there.
  function setRival(rec: GhostRecording | null, name: string | null) {
    rivalRecording = rec;
    rivalName = name;
    if (raceState !== 'running') return;
    const pacedByTrainer = lapIndex === 0 && trainer;
    if (!pacedByTrainer) {
      if (rec) rivalGhost.show(rec);
      else rivalGhost.hide();
      shownRivalName = name;
    }
    // First start happened before the rival landed - say the goal now.
    announceGoal();
  }

  // One callout per lap for the first two laps only. Silent afterwards - by then
  // the player knows what the pink cube is.
  function announceGoal() {
    if (lapIndex > 1 || hintedLap === lapIndex) return;
    // Lap 1 always has something to say; later laps only when there's a target.
    if (lapIndex === 0) {
      hintedLap = 0;
      ui.flashChase(chaseText(), inNewcomerWarmup() ? 'rival' : 'own');
    } else if (rivalName) {
      hintedLap = lapIndex;
      ui.flashChase(chaseText(), 'rival');
    } else if (bestRecording) {
      hintedLap = lapIndex;
      ui.flashChase('beat your golden ghost', 'own');
    }
  }

  // Lap 1 starts from a standstill, so it only ever asks you to keep up - the
  // stakes are named on lap 2, the first lap that starts flying and so the first
  // whose time can realistically beat FROST's.
  function chaseText(): string {
    if (lapIndex === 0) {
      return racingTrainer && trainer ? `Warm-up: try to beat ${trainer.name}` : 'Warm-up';
    }
    if (racingTrainer && trainer) return `beat ${trainer.name} to enter the leaderboard`;
    return `catch the pink ghost — ${rivalName}`;
  }

  // Redraw the standings window (9 above + you); before any lap, the global
  // top 10. Runs on load and after each new best.
  function refreshLeaderboard() {
    void fetchLeaderboardAround(MAP_URL, TRACK_VERSION, bestMs, playerName(), trainer).then((rows) => {
      ui.setLeaderboard(rows);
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
  // Then reconcile our best with the server (fixes local/server drift).
  void reconcileBest();

  function togglePause() {
    paused = !paused;
    // Only report a gameplay break while a run is actually in progress.
    if (raceState === 'running') (paused ? cgGameplayStop : cgGameplayStart)();
    music.setPaused(paused);
    sfx.setPaused(paused);
    topBar.setPaused(paused);
    // Drives the phone-only reveal of the minimap + standings over the overlay.
    document.body.classList.toggle('is-paused', paused);
    if (paused) {
      ui.showPause();
    } else {
      ui.hidePause();
    }
  }

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && !e.repeat) {
      e.preventDefault();
      togglePause();
    }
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
        ui.hideControls();
        showGhosts();
        trackEvent('race_start', trackSlug(MAP_URL));
        cgGameplayStart();
        // Name the goal out loud - new players otherwise never learn the pink
        // cube is their target.
        announceGoal();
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
          if (playerState.lastTrackQuery && mapSystem.isFinish(playerState.lastTrackQuery)) {
            const lapMs = elapsedMs;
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
              refreshLeaderboard();
              // Only once the run is actually on the visible board - refreshRival
              // has just settled racingTrainer, and while it's true the board is
              // still only FROST and you, so there'd be no time there to name.
              if (!racingTrainer) ui.promptName();
            }
            elapsedMs = 0;
            // Next lap starts immediately: restart recording and replay the
            // (possibly just-updated) best run from its first frame. It also
            // starts flying, so from here the flying ghosts are the right ones.
            lapStep = 0;
            ghostRecorder.reset();
            showGhosts();
            ui.hideResult();
            // Leaving the warm-up: swap the board to FROST's flying time (unless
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
    // An auto-issued guest handle doesn't read as "that's me" among the other
    // Guest-##### ghosts, so mark the own-best ghost explicitly.
    const ownName = playerName();
    updateGhostTag('player', ghost, isAutoGuestName(ownName) ? `${ownName} (you)` : ownName);
    updateGhostTag('rival', rivalGhost, shownRivalName);
    const ownA = ghost.anchor();
    const rivalA = rivalGhost.anchor();
    minimap.update(
      player.position.x,
      player.position.z,
      ownA ? { x: ownA.x, z: ownA.z } : null,
      rivalA ? { x: rivalA.x, z: rivalA.z } : null
    );
    updateCamera(camera, player, delta);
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

  requestAnimationFrame(() => {
    updateSize();
    animate();
    // The scene has painted its first frame - drop the loading overlay.
    hideLoading();
    cgLoadingStop();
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
