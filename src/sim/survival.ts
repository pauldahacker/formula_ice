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
// flake missed.
//
// 32 was set against a metric - CrazyGames scores a play by whether it held
// someone a minute, and only 43.9% of ours do - on the reasoning that a
// newcomer who fumbles everything should still see half a minute. It made the
// mode trivial: a lap refills the cube completely, so at 32 seconds a budget
// against laps of eighteen the flakes were optional for the first three laps
// and the run had no shape. Paul's call to bring it down; the metric argument
// is recorded above rather than repeated, and this is the dial to move if the
// one-minute number suffers for it.
//
// At 20 the budget is 20s on lap one against a newcomer's ~25s lap, so lap one
// forgives ONE missed flake and not two, lap two forgives none, and from lap
// three the flakes are the lap.
const MELT_FULL_S = 20;
// Multiplied into that rate per completed lap. Only lap one is flat, so the
// heat is already on by lap two; it doubles by lap four, triples by lap six and
// hits the ceiling at lap eight, which is where flakes stop being a comfort and
// start being the only way through.
const MELT_LAP_RAMP = 1.28;
// The wall. At 4.5x a full cube is gone in seven seconds, so nobody rides the
// ladder forever no matter how cleanly they drive.
const MELT_RATE_MAX = 4.5;
// Laps that melt at the base rate before the ramp starts biting. ONE: lap one
// teaches the refill and lap two already asks for it.
//
// This was two, on the argument that 88% of players only ever finish laps on one
// track and a fifth drive a single lap, so a ladder whose second rung already
// bites is a ladder almost nobody sees the designed part of. Paul's call to
// bring it forward - the mode reads as flat if nothing changes when a lap does,
// and a run that never gets harder is not a run. The generous MELT_FULL_S is
// what keeps lap one survivable while the ramp starts this early.
const MELT_FLAT_LAPS = 1;

// Flakes are spaced by TIME ALONG HIS LAP, and the count falls out of that. A
// fixed number cannot work across these maps: two put a flake every 250m on
// firstreal and every 800m on track6, and 800m is 17 seconds of his own pace
// against a 19-second melt - the second flake was not a decision, it was out of
// range. Seconds rather than metres because they already carry how fast a map
// drives, and 200m of open sweep is not the same ask as 200m of hairpin.
//
// Eight of his seconds, against MELT_FULL_S: a player at three-quarter pace
// covers a gap in about eleven, so lap one has slack and the ramp is the thing
// that takes it away.
const FLAKE_GAP_S = 8;
// Two, so a lap is still one decision and then one more - at one there is
// nothing to weigh. Six, so a long map is a road you drive rather than a trail
// of coins you follow.
const FLAKES_MIN = 2;
const FLAKES_MAX = 6;
// Where the taught first flake sits, as a fraction of his lap. Far enough in
// that the player has stopped reading the start line and is driving, early
// enough that it lands well inside the first melt.
const FIRST_FLAKE_AT = 0.2;
// Metres either side of his racing line on LAP ONE, so a flake is something you
// steer at rather than something you collect by driving normally.
//
// THE MINIMUM IS THE WHOLE POINT, and its absence was a real bug. The offset
// used to be uniform in +/-2.4m while the pickup reach is 3.2m - so every flake
// on lap one sat INSIDE the reach of his racing line, and a player following
// the road swept up all of them without ever steering at one. It read as
// "I survived six laps without collecting a snowflake", because collecting them
// was invisible. Anything under FLAKE_REACH is not a decision, it is scenery
// you drive through, so the offset now starts beyond it.
const FLAKE_OFFSET_MIN = 4.2;
const FLAKE_SPREAD = 6.5;
// ...and this much further out per lap after that, to a ceiling. THIS IS THE
// PLACEMENT'S DIFFICULTY RAMP, and it is the only one placement can honestly
// provide: moving a flake along the lap changes which stretch is long, not how
// hard it is, because the gaps are shared out evenly by construction. Moving it
// ACROSS the road changes the price - a flake on the racing line is free, one
// against the wall costs a line, a lift and a real chance of the barrier.
// Clamped into the road by WALL_MARGIN, so on a narrow map the ramp simply
// stops rather than asking for something unreachable.
const FLAKE_SPREAD_PER_LAP = 0.55;
const FLAKE_SPREAD_MAX = 9;
// How much each between-refill stretch may vary from the mean, as a fraction.
// At 0.35 a lap can deal a stretch two thirds the usual length and another a
// third longer, which is felt; much past that and a single stretch gets long
// enough that no flake can save you and the lap is decided by the draw.
const GAP_JITTER = 0.35;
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
// 4 read as magnetic - flakes you had not aimed at came to you.
const FLAKE_REACH = 3.2;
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
  /** The ladder as 0..1, bottom rung to ceiling. What the world is told, so the
   *  sky and the sim can never disagree about how hot it has got. */
  heat: number;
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
// here. Every player driving lap one of a track finds the same flakes in the
// same places, which is the only way two runs are comparable.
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

// How far off his line this lap's flakes sit: a signed offset that never lands
// inside the pickup reach, so every one of them costs a deliberate move.
// `u` and `side` are the two hash draws, kept as arguments so the placement
// stays a pure function of the lap and the index.
function offsetForLap(lap: number, u: number, side: number): number {
  const max = Math.max(
    FLAKE_OFFSET_MIN,
    Math.min(FLAKE_SPREAD_MAX, FLAKE_SPREAD * (1 + lap * FLAKE_SPREAD_PER_LAP))
  );
  return (side < 0.5 ? -1 : 1) * (FLAKE_OFFSET_MIN + u * (max - FLAKE_OFFSET_MIN));
}

export function createSurvival(track: BuiltTrack, trainer: Trainer): Survival {
  const lapClock = buildLapClock(track, trainer);
  const drivenLapS = trainer.recording.frames.length / 120;
  const frames = trainer.recording.frames;
  const frameCount = frames.length;
  const flakesPerLap = Math.min(
    FLAKES_MAX,
    Math.max(FLAKES_MIN, Math.round(drivenLapS / FLAKE_GAP_S))
  );

  // Spread around HIS RECORDED LAP rather than around the sample array. The
  // recording is a complete, drivable lap on every map, so no flake can strand
  // itself on a fork leg nobody takes - and it puts them on the racing line by
  // construction, which is what makes a detour to one an actual decision.
  //
  // THE START LINE IS A REFILL TOO. Crossing it refreezes the cube completely,
  // so the things spaced around a lap are not the flakes - they are the GAPS
  // BETWEEN REFILLS, and there are one more of those than there are flakes:
  // line -> flake -> ... -> flake -> line. Placing n flakes at (i + 0.5)/n
  // ignored that and produced, for two flakes, gaps of 0.25 / 0.50 / 0.25: the
  // middle stretch twice as long as either end, the two beside the line nearly
  // free, and - once the jitter was widened - flakes landing at 7% of the lap,
  // metres from a refill you had just been given. Sharing the lap into n + 1
  // equal stretches puts every gap under the same pressure, which is the only
  // arrangement where moving a flake changes the difficulty rather than just
  // moving where the easy part is.
  function placeFlakes(lap: number): Flake[] {
    const out: Flake[] = [];
    const n = flakesPerLap;
    // The gaps are what gets randomised, not the flakes. Jittering each flake
    // inside its own slot leaves every gap the same length on average and the
    // lap reads as "the same layout, nudged" - which is what it felt like.
    // Drawing the STRETCHES instead means a lap can genuinely hand you two
    // quick refills and then a long committed run, and the next one won't.
    const weights: number[] = [];
    let total = 0;
    for (let k = 0; k <= n; k++) {
      const w = 1 + (hash01(lap * 31 + k, k) - 0.5) * 2 * GAP_JITTER;
      weights.push(w);
      total += w;
    }
    let acc = 0;
    for (let i = 0; i < n; i++) {
      acc += weights[i];
      // THE FIRST FLAKE OF THE FIRST LAP IS A FREEBIE, and it is the most
      // important object in the mode. It sits early and exactly on his line
      // with no lateral offset, so a player who does nothing but follow the
      // road drives through it. Every other flake is a decision; this one is the
      // sentence that teaches what a flake DOES, and it has to be read before
      // the mechanic is ever tested.
      if (lap === 0 && i === 0) {
        out.push(place(frames[Math.floor(frameCount * FIRST_FLAKE_AT)], 0));
        continue;
      }
      const at = acc / total;
      const f = frames[Math.min(frameCount - 1, Math.floor(at * frameCount))];
      out.push(place(f, offsetForLap(lap, hash01(lap + 7, i), hash01(lap + 19, i))));
    }
    return out;
  }

  // One flake: his recorded position, shifted `want` metres across the road and
  // then clamped to leave WALL_MARGIN either side.
  //
  // THE SIDE IS CHOSEN, NOT DICTATED. `want`'s sign is only a preference. His
  // racing line hugs the wall through most corners, so an offset pushing into
  // that wall was clamped straight back onto his line - flakes measured 0.2m,
  // 0.4m and 1.3m from the line he drives, well inside the 3.2m pickup reach,
  // and free. Trying both sides and keeping whichever actually clears the reach
  // is what makes the minimum offset mean anything on a real road.
  //
  // The sample is found by a GLOBAL containing search, never by a hinted walk.
  // followTrackIndex only ever walks the path its hint is already on, so asking
  // it about a point a third of a lap from the last one lands on the wrong path
  // on the two forked maps - which is how an earlier version put a flake 80
  // metres off a 28-metre road. The search here is O(samples) and runs a
  // handful of times a lap.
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
    const reach = (sign: number) => {
      const put = Math.min(room, Math.max(-room, lat + sign * Math.abs(want)));
      return { put, got: Math.abs(put - lat) };
    };
    const wanted = reach(want < 0 ? -1 : 1);
    const other = reach(want < 0 ? 1 : -1);
    // The preferred side wins when it delivers a real detour; otherwise take
    // whichever side the road actually has space on. Where neither clears the
    // reach the road is simply too narrow there, and the flake is a gift - see
    // FLAKE_OFFSET_MIN.
    const at = wanted.got >= FLAKE_OFFSET_MIN || wanted.got >= other.got ? wanted.put : other.put;
    return {
      x: s.x + s.right.x * at,
      y: f.y + FLAKE_HOVER,
      z: s.z + s.right.z * at,
      taken: false,
    };
  }

  const state: SurvivalState = {
    melt: 0, meltRate: 1, heat: 0, lap: 0, flakes: placeFlakes(0), flakesLeft: flakesPerLap,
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
    state.flakesLeft = flakesPerLap;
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

      const rung = Math.max(0, state.lap - (MELT_FLAT_LAPS - 1));
      state.meltRate = Math.min(MELT_RATE_MAX, Math.pow(MELT_LAP_RAMP, rung));
      // Square-rooted, and that is not decoration. The rate ramps GEOMETRICALLY,
      // so a linear reading of it sits at 0.08 on lap two and 0.18 on lap three -
      // the sky would not visibly move until lap five, by which point most runs
      // are over. The curve front-loads the change so the second lap already
      // looks hotter than the first, which is when the player needs telling.
      state.heat = Math.sqrt((state.meltRate - 1) / (MELT_RATE_MAX - 1));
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
      state.heat = 0;
      state.elapsedMs = 0;
      state.metres = 0;
      state.over = false;
      prevAt = -1;
      lapped = false;
      collected = false;
    },
  };
}
