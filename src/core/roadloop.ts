// THE TREADMILL under the endless road (sim/endlessroad.ts has the road and why it repeats).
// The game holds ONE sequence of the road, with the end of the copy before it in front and
// the start of the copy after it behind. Past the far seam the cube is put back by one shift,
// onto the same place of the same road, and nothing on screen moves: the chase camera has no
// memory of where it was (render/chasecamera.ts), and what does (contrail, spray, loose
// pieces) is cleared by `onWrap`.
// What stands on the road has to agree across the seam too: a lap's arrowheads
// are laid on this sequence, and the START OF THE NEXT LAP'S on the copy ahead, so what was
// in sight before the wrap is what is there after it.
import type { BuiltTrack } from '../sim/tracktypes';
import { SAMPLE_SPACING } from '../sim/tracktypes';
import type { PlayerState } from '../sim/player';
import type { TrackQuery } from '../sim/map';
import type { Obstacle } from '../sim/endless';
import { DOWN_M, type Road } from '../sim/endlessroad';
import { layoutObstacles, layoutBehind } from '../sim/endlessrows';
import { EDGE_M } from '../sim/jellyleap';
import { layCoins } from '../sim/endlesscoins';
import type { Coin } from '../sim/endlesscoins';
import { jumpSpans } from '../sim/jump';
import type { JumpSpan } from '../sim/jump';


export type RoadLoop = {
  /** The samples where this sequence starts and where the next one does. */
  from: number; to: number;
  /** The jumps (sim/jump.ts). */
  jumps: JumpSpan[];
  /** After a physics step: past the far seam the cube is put back one sequence. True when it was. */
  wrap(p: PlayerState): boolean;
  /** Clears what remembers where the cube was: it has been moved. */
  cleared(): void;
  /** Seats the track's search at the cube (a restart: the path begins in the copy before, far from the grid). */
  seat(p: PlayerState): void;
  /** What stands on the road on this lap, and on the copy ahead as it will stand next lap. */
  lay(lap: number): Obstacle[];
  /** The coins of the lap `lay` was last asked for, here and on the copy ahead (sim/endlesscoins.ts). */
  coins(lap: number): Coin[];
};

/** The sample nearest a point, looked for around where the road's own lengths say it is. */
function sampleNear(track: BuiltTrack, x: number, z: number, about: number): number {
  let best = 0, d = Infinity;
  for (let i = Math.max(0, Math.round(about) - 1200); i < Math.min(track.samples.length, Math.round(about) + 1200); i++) {
    const s = track.samples[i], q = (s.x - x) ** 2 + (s.z - z) ** 2 + s.y * s.y * 4;
    if (q < d) { d = q; best = i; }
  }
  return best;
}

/** The two seams of a built road. */
export function seams(track: BuiltTrack, road: Road): { from: number; to: number } {
  return { from: sampleNear(track, 0, 0, road.lead / SAMPLE_SPACING), to: sampleNear(track, road.shift.x, road.shift.z, (road.lead + road.period) / SAMPLE_SPACING) };
}

export function createRoadLoop(track: BuiltTrack, road: Road, reattach: (x: number, z: number, y: number) => TrackQuery | null, onWrap: () => void): RoadLoop {
  const { from, to } = seams(track, road);
  const S = track.samples;
  // Distance along this sequence: what the row layout measures by.
  const here = new Float32Array(S.length).fill(-1e9);
  for (let i = from; i <= to; i++) here[i] = (i - from) * SAMPLE_SPACING;
  const jumps = jumpSpans(track, road);
  const off = (o: Obstacle) => !jumps.some((j) => o.row >= j.clear - DOWN_M * 2 && o.row <= j.end); // nothing stands on a jump: the descent it is read from (samples are 0.5m apart), its ramp, its landing, its run-out
  const shown = (S.length - 1 - to) * SAMPLE_SPACING - 30; // how much of the copy ahead there is to stand things on

  let now: Obstacle[] = [], next: Obstacle[] = []; // this lap's rows and the next one's first, both on this sequence: a line of coins stands by the rows it goes through
  const onAhead = <T extends { x: number; z: number; row?: number }>(o: T): T => ({ ...o, x: o.x + road.shift.x, z: o.z + road.shift.z, row: o.row! + to - from });

  return {
    from, to, jumps, cleared: () => onWrap(),
    wrap(p) {
      const q = p.lastTrackQuery;
      if (!q || q.index <= to + 1) return false;
      p.x -= road.shift.x; p.z -= road.shift.z;
      p.prevX -= road.shift.x; p.prevZ -= road.shift.z;
      p.lastTrackQuery = reattach(p.x, p.z, p.y - 0.5) ?? q;
      onWrap();
      return true;
    },
    seat(p) {
      p.lastTrackQuery = reattach(p.x, p.z, p.y - 0.5) ?? p.lastTrackQuery;
    },
    lay(lap) {
      // The start of the next lap's, laid on THIS sequence and stood one shift on: laid on the copy ahead itself, a road
      // 21.59m wide here and 21.60m there was five lanes on one side of the seam and six on the other.
      next = layoutObstacles(track, here, shown, lap + 1, [], road.period);
      now = layoutObstacles(track, here, road.period, lap, []).filter(off);
      return [...(lap === 0 ? layoutBehind(track, from, EDGE_M) : []), ...now, ...next.map(onAhead)]; // the first: the way to the secret edge, which is there on the first sequence only
    },
    coins: (lap) => [...layCoins(S, from, road.period, lap, now, jumps), ...layCoins(S, from, shown, lap + 1, next, []).map(onAhead)],
  };
}
