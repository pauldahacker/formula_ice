// The cool-down lap: after the last line the player's cube keeps driving on its
// own, the way Mario Kart hands a finished kart to the computer while the result
// comes up. Pure steering over a recorded racing line (the track's trainer lap),
// so it follows forks and never needs the map's geometry.
import type { MoveInput } from '../input/input';
import type { PlayerState } from './player';
import type { GhostFrame } from '../render/ghost';

// How far ahead on the line the bot aims, in frames of the recording: half a
// second. Shorter cuts corners into walls, longer swings wide on the hairpins.
const LOOKAHEAD = 60;
const GAIN = 2.2; // radians of heading error to full lock
// Past this much heading error it lifts: flat out through a hairpin ran wide to
// the wall edge (measured at 0.96 of the half-width, one wall hit in 8s).
const LIFT_RAD = 0.3;

export type RaceBot = { drive(state: PlayerState): MoveInput; reset(): void };

export function createRaceBot(line: GhostFrame[]): RaceBot {
  const n = line.length;
  let near = -1;
  const out: MoveInput = { forward: 1, turn: 0, drift: false };
  return {
    drive(state) {
      if (n < LOOKAHEAD * 2) return { forward: 0, turn: 0, drift: false };
      // Nearest frame: the whole line once, then a window ahead of the last one.
      const d2 = (i: number) => {
        const f = line[((i % n) + n) % n];
        return (f.x - state.x) ** 2 + (f.z - state.z) ** 2;
      };
      let best = near;
      if (near < 0) {
        best = 0;
        for (let i = 1; i < n; i++) if (d2(i) < d2(best)) best = i;
      } else {
        for (let i = near - 30; i <= near + 240; i++) if (d2(i) < d2(best)) best = i;
      }
      near = ((best % n) + n) % n;
      const t = line[(near + LOOKAHEAD) % n];
      // forward is (-sin h, -cos h), so the heading that faces a direction
      // (dx, dz) is atan2(-dx, -dz); a positive error turns left, which is +turn.
      const want = Math.atan2(-(t.x - state.x), -(t.z - state.z));
      const err = Math.atan2(Math.sin(want - state.heading), Math.cos(want - state.heading));
      out.forward = Math.abs(err) > LIFT_RAD ? 0 : 1;
      out.turn = Math.max(-1, Math.min(1, err * GAIN));
      out.drift = false;
      return out;
    },
    reset() {
      near = -1;
    },
  };
}
