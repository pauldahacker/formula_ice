// lint-exempt:size the mode is one rule, and its constants are only defensible next to the paragraphs saying what was measured and what it broke.
// Survival: you are melting from the moment you start, and it only gets worse.
//
// THE RULE, in one line: the ice always melts, snowflakes on the road refill it,
// and every lap it melts faster. There is nothing to chase and nowhere to hide -
// what you are managing is a countdown you can only ever reset, never stop.
//
// THIS REPLACED A CHASE. Earlier versions measured you against Professor Ice's
// recorded lap: ahead of his pace was safe, behind it melted. It was legible on
// paper and unreadable in the car - the thing that decided your fate was an
// invisible line whose position you could only infer from a HUD word, and every
// attempt to draw it (a pink ghost, then a green wash, then a frost zone on the
// road) either cluttered the road or read as decoration. Snowflakes solve the
// same problem with an object: a thing you can see, aim at and take.
//
// LAPS ARE LEVELS. A completed lap fully refreezes the cube and winds the melt
// up, so the run is a ladder of laps rather than one long decline - which is
// also why the end screen leads with the lap you died on.
//
// Writes nothing time trial can see - no lap times, no bests, no leaderboard,
// no medals. main.ts guards all of it.
import { followTrackIndex, findContainingSampleIndex } from './trackquery';
import type { BuiltTrack } from './track';
import type { PlayerState } from './player';
import type { Trainer } from '../data/trainer';

// Seconds to melt away completely from full, at LAP ONE speed and with every
// flake missed. Under a new player's lap time on every map, so lap one cannot be
// finished by driving alone - the flakes are the lap, not a bonus on top of it.
const MELT_FULL_S = 19;
// Multiplied into that rate per completed lap. 1.28 doubles it by lap three and
// triples it by lap five, which is where the flakes stop being a comfort and
// start being the only way through.
const MELT_LAP_RAMP = 1.28;
// The wall. At 4.5x a full cube is gone in under six seconds, so nobody rides
// the ladder forever no matter how cleanly they drive.
const MELT_RATE_MAX = 4.5;

// Per lap. Two, so a lap is one decision and then one more - three left enough
// slack that missing one barely registered, and a refill you can shrug off is
// not a refill worth driving for.
const FLAKES_PER_LAP = 2;
// Metres either side of his racing line, so a flake is something you steer at
// rather than something you collect by driving normally.
const FLAKE_SPREAD = 2.4;
// Metres of road that must stay between a flake and the wall. He drives the
// racing line, which on most corners IS the wall, so an offset measured from his
// line alone put flakes in places you cannot reach without crashing. This is
// measured from the road instead and clamps the offset into it.
const WALL_MARGIN = 3.5;
// Metres, and this is the WHOLE rule: inside it the flake is yours, on the
// frame you get there. Generous enough to forgive a slide, small enough that
// you have to drive at it.
//
// A homing version was tried and cut. The flake latched on within 4m and flew
// at the cube at 42m/s, which sounds fast until the cube is doing 35 in the
// other direction - the flake closed at walking pace, trailed behind for half a
// lap, and the player melted waiting for the refill they had already earned.
// Anything that makes collection depend on the two speeds is broken the same
// way. Collection is a distance test and nothing else; the flying-in is drawn
// afterwards (render/snowflake.ts) and cannot change the outcome.
const FLAKE_REACH = 4;
const FLAKE_REACH_SQ = FLAKE_REACH * FLAKE_REACH;
// How high above the cube's own centre line a flake floats.
const FLAKE_HOVER = 0.55;

/** One pickup, in world space. Plain numbers: sim/ does not know about meshes. */
export type Flake = { x: number; y: number; z: number; taken: boolean };

export type SurvivalState = {
  /** 0 intact .. 1 gone. */
  melt: number;
  /** Melt speed right now, as a multiple of the lap-one rate. */
  meltRate: number;
  /** Laps completed this run - the level you are on. */
  lap: number;
  /** This lap's pickups, in track order. */
  flakes: Flake[];
  /** How many of them are still out there. */
  flakesLeft: number;
  elapsedMs: number;
  /** Metres travelled - the distance score. */
  metres: number;
  over: boolean;
};

export type Survival = {
  state: SurvivalState;
  step(player: PlayerState, dt: number): void;
  /** True once per completed lap, for the caller to flash the line. Clears when read. */
  takeLapped(): boolean;
  /** True once per flake collected, for the caller to sound it. Clears when read. */
  takeCollected(): boolean;
  reset(): void;
};

// Deterministic in both arguments and nothing else - no Math.random anywhere in
// here. Every player driving lap one of a track finds the same three flakes in
// the same three places, which is the only way two runs are comparable.
function hash01(a: number, b: number): number {
  const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return x - Math.floor(x);
}

// A lap coordinate that survives forks. arcLength restarts at zero on every path
// and totalLength is the first path only, so neither is one; the seconds at
// which the trainer passed each sample are monotone along a real lap, so they
// are. Only used to notice the line being crossed.
function buildLapClock(track: BuiltTrack, trainer: Trainer): Float32Array {
  const frames = trainer.recording.frames;
  const table = new Float32Array(track.samples.length).fill(-1);
  let hint = 0;
  for (let i = 0; i < frames.length; i++) {
    hint = followTrackIndex(track, frames[i].x, frames[i].z, hint);
    if (table[hint] < 0) table[hint] = i / 120;
  }
  // Samples he never claimed (the far side of a fork he did not take) inherit
  // the last known time, so the lookup never returns a hole.
  let last = 0;
  for (let i = 0; i < table.length; i++) {
    if (table[i] < 0) table[i] = last;
    else last = table[i];
  }
  return table;
}

export function createSurvival(track: BuiltTrack, trainer: Trainer): Survival {
  const lapClock = buildLapClock(track, trainer);
  const drivenLapS = trainer.recording.frames.length / 120;
  const frames = trainer.recording.frames;
  const frameCount = frames.length;

  // Spread around HIS RECORDED LAP rather than around the sample array. The
  // recording is a complete, drivable lap on every map, so no flake can strand
  // itself on a fork leg nobody takes - and it puts them on the racing line by
  // construction, which is what makes a detour to one an actual decision.
  function placeFlakes(lap: number): Flake[] {
    const out: Flake[] = [];
    for (let i = 0; i < FLAKES_PER_LAP; i++) {
      const spread = (i + 0.5) / FLAKES_PER_LAP + (hash01(lap, i) - 0.5) * 0.12;
      const f = frames[Math.floor((((spread % 1) + 1) % 1) * frameCount)];
      out.push(place(f, (hash01(lap + 7, i) - 0.5) * 2 * FLAKE_SPREAD));
    }
    return out;
  }

  // One flake: his recorded position, shifted `want` metres across the road and
  // then clamped to leave WALL_MARGIN either side.
  //
  // The sample is found by a GLOBAL containing search, never by a hinted walk.
  // followTrackIndex only ever walks the path its hint is already on, so asking
  // it about a point a third of a lap from the last one lands on the wrong path
  // on the two forked maps - which is how an earlier version put a flake 80
  // metres off a 28-metre road. The search here is O(samples) and runs three
  // times a lap.
  function place(f: { x: number; y: number; z: number }, want: number): Flake {
    const idx = findContainingSampleIndex(track, f.x, f.z, f.y, 3);
    const s = idx >= 0 ? track.samples[idx] : null;
    const rightSq = s ? s.right.x * s.right.x + s.right.z * s.right.z : 0;
    if (!s || rightSq < 1e-6) {
      // No road found under a recorded position should be impossible - but if it
      // ever is, his own line is the one place guaranteed to be drivable.
      return { x: f.x, y: f.y + FLAKE_HOVER, z: f.z, taken: false };
    }
    const lat = ((f.x - s.x) * s.right.x + (f.z - s.z) * s.right.z) / rightSq;
    const room = Math.max(0, s.width / 2 - WALL_MARGIN);
    const at = Math.min(room, Math.max(-room, lat + want));
    return {
      x: s.x + s.right.x * at,
      y: f.y + FLAKE_HOVER,
      z: s.z + s.right.z * at,
      taken: false,
    };
  }

  const state: SurvivalState = {
    melt: 0, meltRate: 1, lap: 0, flakes: placeFlakes(0), flakesLeft: FLAKES_PER_LAP,
    elapsedMs: 0, metres: 0, over: false,
  };
  // Lap detection is done HERE, off the lap clock, not by lapFinish - which
  // refuses a lap driven untidily, correct for a leaderboard and wrong for a
  // mode where untidy laps are the norm.
  let prevAt = -1;
  let lapped = false;
  let collected = false;

  function startLap(lap: number) {
    state.lap = lap;
    state.melt = 0;
    state.flakes = placeFlakes(lap);
    state.flakesLeft = FLAKES_PER_LAP;
  }

  return {
    state,

    step(player: PlayerState, dt: number) {
      if (state.over) return;
      state.elapsedMs += dt * 1000;
      // Straight-line travel, which keeps counting through a spin.
      state.metres += Math.hypot(player.x - player.prevX, player.z - player.prevZ);

      const q = player.lastTrackQuery;
      if (q) {
        const at = lapClock[q.index] ?? 0;
        // A big jump backwards through the lap clock is the line crossed.
        if (prevAt >= 0 && prevAt - at > drivenLapS * 0.5) {
          startLap(state.lap + 1);
          lapped = true;
        }
        prevAt = at;
      }

      // Flat XZ distance: a flake hovering above the road should be catchable
      // from a bank or a crest without asking the player to judge height.
      for (const f of state.flakes) {
        if (f.taken) continue;
        const dx = player.x - f.x;
        const dz = player.z - f.z;
        if (dx * dx + dz * dz > FLAKE_REACH_SQ) continue;
        f.taken = true;
        state.flakesLeft--;
        // A FULL refill, not a top-up. Partial credit turns every flake into
        // arithmetic mid-corner; full means the decision is simply whether the
        // detour is worth it, which is a decision you can make at speed.
        state.melt = 0;
        collected = true;
      }

      state.meltRate = Math.min(MELT_RATE_MAX, Math.pow(MELT_LAP_RAMP, state.lap));
      state.melt += (dt / MELT_FULL_S) * state.meltRate;
      if (state.melt >= 1) {
        state.melt = 1;
        state.over = true;
      }
    },

    takeLapped() {
      const was = lapped;
      lapped = false;
      return was;
    },

    takeCollected() {
      const was = collected;
      collected = false;
      return was;
    },

    reset() {
      startLap(0);
      state.meltRate = 1;
      state.elapsedMs = 0;
      state.metres = 0;
      state.over = false;
      prevAt = -1;
      lapped = false;
      collected = false;
    },
  };
}
