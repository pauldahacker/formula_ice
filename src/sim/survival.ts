// Survival: you are melting from the moment you start, and it only gets worse.
// PROTOTYPE.
//
// THE LADDER. Professor Ice's recorded lap is the same every time, so on its own
// he is a fixed bar a good player clears forever. What escalates instead is the
// SPEED he is replayed at: on lap one he runs slower than his eased self and is
// easy to hold, and every completed lap winds him up. The melt winds up with him.
//
// Finishing a lap refreezes part of the cube, and that is the whole reward loop:
// the only way to buy time is to keep completing laps against a pace that is
// getting away from you. Every run ends. The question is how far you got.
//
// WHY TIME AND NOT DISTANCE for the pace comparison: arcLength restarts at zero
// on every path, so on the two forked maps it is not a lap coordinate at all.
// Asking "what time did he pass this spot" sidesteps that entirely.
//
// Writes nothing time trial can see - no lap times, no bests, no leaderboard,
// no medals. main.ts guards all of it.
import { followTrackIndex } from './trackquery';
import type { BuiltTrack } from './track';
import type { PlayerState } from './player';
import type { Trainer } from '../data/trainer';

// AHEAD OF HIM IS SAFE. Not "melting slower" - not melting at all. That makes
// the rule something a player can hold in their head at speed: get in front, stay
// in front. A constant drain regardless of position said the opposite, that
// position barely mattered.
//
// Runs still end, because what escalates is HIM: every completed lap winds his
// replay speed up, so the position that was safe last lap is not safe this one.
// The ceiling comes from the ladder, not from an unavoidable drain.
//
// Seconds to melt away completely when a full LAG_SPAN_S behind, at lap-one
// intensity. Closer than that melts proportionally slower.
const MELT_FULL_S = 14;
// How far behind counts as fully in trouble.
const LAG_SPAN_S = 8;

// How fast he is replayed on lap one, as a multiple of his eased rate. Below 1
// so the mode opens gently - the players who cannot finish a lap today have to
// get a score out of this, and the first thing it does must not punish them.
const PACE_START = 0.72;
// Added per completed lap, and the ceiling. He passes his own eased pace around
// lap three and keeps going.
const PACE_STEP = 0.11;
const PACE_MAX = 1.45;

// The melt winds up alongside him, so late laps bite even if you are holding him.
const INTENSITY_STEP = 0.14;
const INTENSITY_MAX = 2.2;

// A completed lap FULLY refreezes the cube. The ladder still closes, because
// what escalates is how fast the next lap drains you and how quickly he pulls
// away - not a health bar you can never top up. Full heal also makes the lap
// line the thing you are driving at, which is the point.

export type SurvivalState = {
  /** Seconds behind his CURRENT pace, at the point of track you are on. */
  lagSec: number;
  /** 0 intact .. 1 gone. */
  melt: number;
  /** Current melt speed. Zero whenever you are in front of him. */
  meltRate: number;
  /** In front of Professor Ice, and therefore not melting at all. */
  safe: boolean;
  /** Laps completed this run. */
  lap: number;
  /** His replay speed right now, as a multiple of his eased rate. */
  paceScale: number;
  elapsedMs: number;
  /** Metres travelled - the score. */
  metres: number;
  over: boolean;
};

export type Survival = {
  state: SurvivalState;
  step(player: PlayerState, dt: number): void;
  /**
   * The lapStep to replay his ghost at, LOOPED. ghost.sync hides the cube once
   * playback runs past the recording, so driving it from the player's lapStep
   * made him vanish part-way through every lap - earlier each time, as his pace
   * climbed. Feeding his own clock back keeps him on track forever.
   */
  ghostStep(): number;
  /** True once per completed lap, for the caller to flash the line. Clears when read. */
  takeLapped(): boolean;
  reset(): void;
};

// Seconds AS HE DROVE IT at which he passed each track sample. Kept unscaled, so
// his replay speed can change mid-run without rebuilding the table.
//
// Uses followTrackIndex with its own hint rather than mapSystem.query, because
// that query owns a hint shared with the physics.
function buildPaceTable(track: BuiltTrack, trainer: Trainer): Float32Array {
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
  const pace = buildPaceTable(track, trainer);
  const drivenLapS = trainer.recording.frames.length / 120;

  const state: SurvivalState = {
    lagSec: 0, melt: 0, meltRate: 0, safe: true, lap: 0,
    paceScale: PACE_START, elapsedMs: 0, metres: 0, over: false,
  };
  let intensity = 1;
  let hisElapsed = 0; // his own clock, advanced at his current speed
  // Lap detection is done HERE, by unwrapping the pace table, not by lapFinish -
  // which refuses a lap driven untidily, correct for a leaderboard and wrong for
  // a mode where untidy laps are the norm.
  let prevAt = -1;
  let lapped = false;
  const frameCount = trainer.recording.frames.length;

  return {
    state,

    step(player: PlayerState, dt: number) {
      if (state.over) return;
      state.elapsedMs += dt * 1000;
      // Straight-line travel, which keeps counting through a spin.
      state.metres += Math.hypot(player.x - player.prevX, player.z - player.prevZ);

      // His clock runs at trainer.rate * paceScale of real time.
      hisElapsed += dt * trainer.rate * state.paceScale;

      const q = player.lastTrackQuery;
      if (q) {
        // TOTAL progress on both sides, never lap-relative. The previous version
        // compared his position-within-a-lap against mine and then "corrected"
        // the wrap, which reported a player a full lap AHEAD as being behind -
        // the modulo had thrown away the only thing that distinguished them.
        const at = pace[q.index] ?? 0;
        // A big jump backwards through the pace table is the line crossed.
        if (prevAt >= 0 && prevAt - at > drivenLapS * 0.5) {
          state.lap++;
          state.melt = 0;
          state.paceScale = Math.min(PACE_MAX, state.paceScale + PACE_STEP);
          intensity = Math.min(INTENSITY_MAX, intensity + INTENSITY_STEP);
          // HE RESTARTS THE LAP WITH YOU, wherever he happened to be. Each lap is
          // a fresh race against a faster him, rather than a deficit that
          // compounds until it is unrecoverable - and no accumulated surplus to
          // coast on either. Nothing carries over but his speed.
          hisElapsed = 0;
          lapped = true;
        }
        prevAt = at;
        // Both sides are now within the SAME lap, so no lap counting is needed.
        const lag = hisElapsed - at;
        // In real seconds rather than his stretched ones. Positive = behind him.
        state.lagSec = lag / Math.max(0.01, trainer.rate * state.paceScale);
      }

      // In front of him: safe, full stop. Behind: melt in proportion to how far.
      state.safe = state.lagSec <= 0;
      const depth = Math.min(1, Math.max(0, state.lagSec / LAG_SPAN_S));
      state.meltRate = state.safe ? 0 : depth * intensity;
      state.melt += (dt / MELT_FULL_S) * state.meltRate;

      if (state.melt >= 1) {
        state.melt = 1;
        state.over = true;
      }
    },

    ghostStep() {
      // pos inside ghost.sync is (lapStep + alpha) * rate, and rate is
      // trainer.rate * paceScale, so invert that and wrap into the recording.
      const rate = Math.max(0.01, trainer.rate * state.paceScale);
      // Kept a whisker short of the end: ghost.sync adds alpha before scaling and
      // HIDES once playback reaches the last frame, so landing exactly on the
      // boundary made him blink out for a frame at the top of every lap.
      const frames = Math.min((hisElapsed * 120) % frameCount, frameCount - 2);
      return frames / rate;
    },

    takeLapped() {
      const was = lapped;
      lapped = false;
      return was;
    },

    reset() {
      state.lagSec = 0;
      state.melt = 0;
      state.meltRate = 0;
      state.safe = true;
      state.lap = 0;
      state.paceScale = PACE_START;
      state.elapsedMs = 0;
      state.metres = 0;
      state.over = false;
      intensity = 1;
      hisElapsed = 0;
      prevAt = -1;
      lapped = false;
    },
  };
}
