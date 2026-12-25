// The endless run's glue (Paul, 2026-12-19): the rules (sim/endless.ts), what they look like (render/) and their readouts
// (ui/endlesshud.ts), behind the calls the game loop makes. It rides SURVIVAL: same loop, laps, distance and sky; the melt
// clock is off (main.ts steps survival at scale 0) and survival's `melt` is written from the ice here.
import { y8NoteRace } from '../net/y8ads';
import type * as THREE from 'three';
import type { BuiltTrack } from '../sim/tracktypes';
import type { PlayerState } from '../sim/player';
import type { Survival } from '../sim/survival';
import { createEndless, HITS, type EndlessEvent } from '../sim/endless';
import { createObstacleField } from '../render/obstacles';
import { createEndlessHud } from '../ui/endlesshud';
import { createChipFx } from '../render/chipfx';
import type { RoadLoop } from './roadloop';
import { createRush, rushOn } from '../render/rush';
import { createAbyss } from '../render/abyss';
import { tunnelSpans, depthAt } from '../render/roadtunnel';
import { boostsNow, bankRun, type Paid } from '../data/endlesssave';
import { worldAt } from '../sim/endlessworlds';
import { setWorld, worldNow } from '../render/roadworlds';
import { ROAD_DAY } from '../render/roadsky';
import { createJumpRun } from './endlessjump';
import { createBackRun } from './endlessback'; import { createSecret } from './endlesssecret';
import { createCamClear } from '../render/camclear';
import { createEndlessDev } from './endlessdev';
import { HIGH_SPEED } from '../sim/highspeed';
import { createEndlessGauge } from '../ui/endlessgauge'; import { MAX_SPEED } from './constants';
import { createEndlessCues } from '../audio/endlesscues';
import { reportRun, reportJump } from '../net/endlessevents';
import { takeCoins, isLast, type Coin } from '../sim/endlesscoins';
import { createRoadCoins } from '../render/roadcoins';
import { createCoinTag } from '../ui/cointag';

// THE RUN GETS FASTER (Paul, 2026-12-19: "right now i dont have enough sensations when racing... maybe speed should increase
// as distance increases"): the engine and the ceiling climb with it, to RAMP times the game's own by RAMP_M (sim/player.ts
// `pace`, set here and nowhere else). `&ramp=1` turns it off, `&ramp=2` tries another.
const RAMP = 1.6, RAMP_M = 8000;
const FOG_NEAR = 170, MIST_M = 120; // where the road's fog begins (core/main.ts), and how much nearer in the mistiest world
const STOP_MS = 40, STOP_PER_MS = 120; // THE BEAT OF A HIT, OFF since 2026-12-21 (Paul: "the ice cube looks like it stops for a bit when hitting a fin"; "its better with beat=0"): the run stood still this long, and per share lost, 80ms a hit. `&beat=1` in the link brings it back
const BLINK_MS = 1500, BLINK_EVERY_MS = 90; // the cube put back after a missed jump blinks this long

export type EndlessSound = { play(cue: 'wall' | 'pickup'): void }; // a landing's knock, a close call's chime; the rest is audio/endlesscues.ts

export type EndlessRun = {
  /** One physics step, right after survival's own. */
  step(p: PlayerState, survival: Survival, dt: number): void;
  /** Once a frame, after the cube has been placed. */
  frame(player: THREE.Object3D, dt: number): void;
  /** Around the draw, after the camera has read the cube: the cut, the wobble, the camera's jolt. */
  pose(player: THREE.Object3D, camera: THREE.Camera): void;
  unpose(camera: THREE.Camera): void;
  /** The speed gauge's full ring here, m/s: the run's ceiling, not the game's top speed. */
  top: number;
  /** How fast time runs: under 1 over the top of a jump (HANG TIME, off with `&hang=0`). */
  time(): number;
  /** True while the run stands still: the first-hit lesson, and the beat of a hit. */
  holding(): boolean;
  /** The run is over: the card, with a way back in. */
  end(survival: Survival, onRetry: () => void): void;
  reset(survival: Survival): void;
};

export function createEndlessRun(scene: THREE.Scene, track: BuiltTrack, lapDistance: ArrayLike<number>, lapMetres: number, sound: EndlessSound, loop: RoadLoop | null = null): EndlessRun {
  const rules = createEndless();
  const ramp = Math.max(1, Number(new URLSearchParams(location.search).get('ramp') ?? RAMP) || 1);
  const beat = Math.max(0, Number(new URLSearchParams(location.search).get('beat') ?? 0) || 0);
  const field = createObstacleField(scene), gold = createRoadCoins(scene);
  let coins: Coin[] = [];
  const hud = createEndlessHud(), tag = createCoinTag();
  // The ice bar bought on the menu counts from the next run: read at each start (sim/endlessperks.ts).
  const arm = () => { rules.reset(boostsNow()); hud.bar(rules.bar()); };
  arm();
  let paid: Paid | null = null; // the run is banked once, however often its card is asked for
  const fx = createChipFx(scene), cues = createEndlessCues();
  const rush = rushOn() ? createRush(scene) : null, abyss = createAbyss(), camClear = createCamClear(track.samples);
  const spans = loop ? tunnelSpans(loop.from, loop.to, loop.jumps.map((j) => [j.open, j.end])) : [];
  // THE JUMPS (sim/jump.ts): the endless road has some. A cube that misses one falls: that costs a hit, as a fin does.
  const jump = loop?.jumps.length ? createJumpRun(track, loop.jumps, { award: rules.award, call: (text, points) => hud.call(text, points), knock: () => sound.play('wall'), chime: () => sound.play('pickup'),
    // THE POP (Paul, 2026-12-21: "missing a pop..."): at the lip a knock, then the air for as long as the flight; the lens opens (render/rush.ts), time slows over the top; coming down, the camera takes the knock and ice sprays.
    leave: (seconds) => { flight = seconds; cues.leave(); }, report: reportJump,
    land: (t) => { cues.land(); thump = Math.min(1, 0.3 + t.skew / 20); } }) : null;
  const back = loop && createBackRun(track, rules, (text) => hud.call(text, undefined, 'speed')); // the wrong way costs health
  const hang = new URLSearchParams(location.search).get('hang') !== '0';
  const gauge = createEndlessGauge(MAX_SPEED * ramp, HIGH_SPEED); // HIGH SPEED PAYS (sim/highspeed.ts): a mark on the speed gauge, green over it
  let blinkUntil = 0, fell = false, strayed = false, falling = false, flight = 0, airAt = -1, thump = 0, velX = 0, velZ = 0, onSample = -1;
  let speed = 0, metres = 0, depth = 0, lastFrame = 0, laidLap = -1, stopUntil = 0;
  const hits: { e: Pick<Extract<EndlessEvent, { kind: 'hit' }>, 'cut' | 'side'>; vx: number; vz: number; last: boolean }[] = [];
  const lay = (survival: Survival) => {
    laidLap = survival.state.lap;
    // NO SNOWFLAKES in this mode: ice never comes back (sim/endless.ts). Survival lays its own each lap; they are taken away here.
    survival.state.flakes = [];
    survival.state.flakesLeft = 0;
    if (loop) rules.put(loop.lay(laidLap)); // the endless road lays its own, so both sides of the seam agree (core/roadloop.ts)
    else rules.lay(track, lapDistance, lapMetres, laidLap, []);
    field.show(rules.obstacles);
    gold.show((coins = loop?.coins(laidLap) ?? [])); // after the rows: a line stands by the ones it goes through
  };
  // THE SECRET behind the start line (core/endlesssecret.ts): THE RUN GOES ON when the cube is back from it, what it scored on the way kept and NO HEALTH GIVEN BACK (Paul: "once the secret has been discovered, the user should not regenerate health").
  const secret = loop && createSecret(scene, track, loop, cues, (found) => { back?.home(); hud.call(found ? 'Secret hat unlocked' : 'Boing!', undefined, found ? 'feat' : 'close'); });
  const dev = createEndlessDev(track, loop, rules, field, fx.heal); // `window.__endless`: stills and staged hits (core/endlessdev.ts)
  dev.secret = secret;
  const was = { at: null as THREE.Vector3 | null, turn: null as THREE.Quaternion | null };
  return {
    step(p, survival, dt) {
      const s = survival.state;
      if (s.lap !== laidLap) lay(survival);
      if (secret?.step(p)) return;
      p.pace = 1 + (ramp - 1) * Math.min(1, s.metres / RAMP_M);
      p.glide = true; // walls turn the cube along them here: no stop, no rub (sim/player.ts `glideOff`)
      speed = Math.hypot((velX = p.vx), (velZ = p.vz));
      onSample = p.air ? -1 : (p.lastTrackQuery?.index ?? -1);
      airAt = p.air && !p.air.lost && flight ? p.air.t / flight : -1;
      gauge.fast(speed >= HIGH_SPEED);
      metres = s.metres;
      depth = depthAt(spans, p.lastTrackQuery?.index ?? -1);
      for (const e of rules.step(p, s.metres, dt, back?.road(p))) {
        if (e.kind === 'hit') {
          hits.push({ e: { cut: e.cut, side: e.side }, vx: p.vx, vz: p.vz, last: rules.state.over }); // drawn at the next frame, where the cube's mesh is
          stopUntil = performance.now() + (STOP_MS + STOP_PER_MS * e.lost) * dev.slow * beat;
          if (!rules.state.over) hud.hit(Math.ceil(rules.state.ice * HITS - 1e-6)); // how many more it can take // the hit that ends the run needs no lesson
          cues.hit(rules.state.over);
        } else {
          hud.call(e.kind === 'close' ? 'Close call!' : 'Drift!', e.points, e.kind);
          if (e.ice > 0) hud.gain(e.ice, rules.state.ice / rules.bar()), fx.heal.go();
          if (e.kind === 'close') sound.play('pickup');
        }
      }
      const got = rules.state.over ? [] : takeCoins(coins, p);
      for (const c of got) (rules.state.picked += c.worth), rules.state.grabbed++, tag.show(c.worth, isLast(c)), cues.coin();
      if (!!p.air?.lost !== falling && (falling = !falling)) cues.fall(); // the swoosh of a missed jump starts as it is lost, so it peaks as the cube is put back
      if (jump?.step(p)) { // A MISS COSTS A HIT, NOT THE RUN (core/endlessjump.ts): the last ice is still the abyss
        const st = rules.state;
        Object.assign(st, { hits: st.hits + 1, mult: 1, ice: st.ice - 1 / HITS < 1e-6 ? 0 : st.ice - 1 / HITS });
        if (st.ice === 0) fell = st.over = true;
        else { jump.back(p); loop?.seat(p); fx.clearLoose(); blinkUntil = performance.now() + BLINK_MS; hud.hit(Math.ceil(st.ice * HITS - 1e-6)); hud.call('Missed the jump', 'health lost', 'speed'); }
      }
      if (back?.step(p, dt)) (strayed = true), cues.fall(); // it has melted to nothing: no blow, no pieces
      s.melt = 1 - rules.state.ice / rules.bar();
      if (loop) {
        const w = dev.world === null ? worldAt(s.metres) : { a: Math.floor(dev.world), b: Math.floor(dev.world) + 1, mix: dev.world % 1 };
        setWorld(ROAD_DAY, w.a, w.b, w.mix); // the sky, the fog and the lights read this keyframe (render/roadsky.ts); the heat stays 0
        if (scene.fog) (scene.fog as THREE.Fog).near = FOG_NEAR - MIST_M * worldNow.mist.value; // a misty world's fog begins nearer; it ends where it always did (the seam is built to that)
        if (loop.wrap(p)) fx.clearLoose(), secret?.wrapped(), back?.wrapped(); // loose pieces are a sequence behind now
      }
      if (rules.state.over) s.over = true;
    },
    frame(player, dt) {
      fx.frame(player, Math.max(0.04, rules.edge()), dt / dev.slow, performance.now() < stopUntil);
      for (const { e, vx, vz, last } of hits.splice(0)) {
        if (last) fx.shatter(player, vx, vz);
        else fx.hit(player, e.cut, e.side, vx, vz); // no sidestep, drawn or real: the blade goes through (sim/endless.ts)
      }
      if (thump) fx.thump(player, thump, velX, velZ), (thump = 0);
      secret?.frame(player, dt), gold.frame();
      hud.update(rules.state, metres), hud.drain(!!back?.draining() && !secret?.on() && !rules.state.over);
    },
    top: MAX_SPEED * ramp,
    // HANG TIME: over the middle of a flight time runs at little more than half speed. Nothing is steered up there, so it costs no control.
    time: () => (hang && airAt >= 0 ? 1 - 0.45 * Math.sin(Math.PI * Math.min(1, Math.max(0, (airAt - 0.2) / 0.6))) ** 2 : 1),
    pose(player, camera) {
      const now = performance.now();
      if (now < blinkUntil) player.visible = Math.floor((blinkUntil - now) / BLINK_EVERY_MS) % 2 === 1; // back on the pad after a missed jump: it blinks, so it is seen to be back (core/main.ts shows it again each frame)
      secret?.pose(camera), rush?.frame(camera as THREE.PerspectiveCamera, secret?.on() ? secret.rush() : speed, Math.min(0.1, (now - lastFrame) / 1000), airAt >= 0);
      lastFrame = now;
      abyss.enter(scene, depth);
      if (onSample >= 0 && !secret?.on()) camClear.pose(camera, player.position, onSample); // a steep descent: the camera stays over the road
      fx.pose(player, camera), tag.place(player, camera);
      if (!dev.view) return;
      was.at = camera.position.clone();
      was.turn = camera.quaternion.clone();
      const [r, u, b] = dev.view, h = player.rotation.y;
      camera.position.set(player.position.x + Math.cos(h) * r + Math.sin(h) * b, player.position.y + u, player.position.z - Math.sin(h) * r + Math.cos(h) * b);
      camera.lookAt(player.position);
    },
    unpose(camera) {
      abyss.leave(scene);
      if (was.at && was.turn) (camera.position.copy(was.at), camera.quaternion.copy(was.turn), (was.at = null));
      else fx.unpose(camera);
      camClear.unpose(camera);
    },
    holding: () => hud.holding() || !!secret?.on() || performance.now() < stopUntil,
    end(survival, onRetry) {
      const run = { ...rules.state, metres: survival.state.metres };
      if (!paid) y8NoteRace(), reportRun(run, (paid = bankRun(run)).coins, fell ? 'abyss' : strayed ? 'wrongway' : 'blade', survival.state.elapsedMs); // banked and reported once, however often its card is asked for
      hud.showResult(run, paid, onRetry);
    },
    reset(survival) {
      arm();
      cues.quiet();
      if (loop) setWorld(ROAD_DAY, 0, 1, 0); // a new run starts in the first world, from the line (core/main.ts re-reads the sky)
      paid = null;
      secret?.stop(), back?.reset(), (fell = strayed = falling = false), (metres = 0), gauge.fast(false), tag.hide();
      blinkUntil = 0;
      hud.reset(), fx.reset();
      hits.length = stopUntil = 0;
      lay(survival);
    },
  };
}
