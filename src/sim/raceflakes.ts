// The melt race's snowflakes: ROWS OF THREE across the road at fixed points of
// the lap, back a few seconds after they are taken - Mario Kart's item boxes,
// as refreezes. Survival's own flakes are a per-lap scatter on the driving line
// (survival.ts placeFlakes) laid to budget the melt; a race wants the same
// three choices at every row (inside, middle, outside) for every cube, every
// lap, so the line you take is the decision and not the luck of the layout.
//
// Pure geometry over the built track and the lap-distance table survival
// already keeps, so the rows land at the same fractions of the lap on every
// map. The respawn is a timer per flake, run by main.ts on the race clock.
import type { BuiltTrack } from './track';
import type { Flake } from './survival';

// Four rows a lap, off the line and off each other. The last one sits before
// the line so the refreeze the line gives is not doubled.
export const ROW_FRACTIONS = [0.18, 0.42, 0.66, 0.9];
// Seconds a taken flake stays gone. Short enough that the next cube through
// the row still finds two, long enough that the same cube cannot double back.
export const RESPAWN_S = 2; // was 4: a row stayed empty for most of the pack behind (Paul)
// Pickup reach in a race, metres. Survival's 3.2 took two flakes of a row at once
// from between them; at 1.8 you drive through the one you chose.
export const RACE_REACH_M = 1.8;
// Where the three sit across the road, as a share of the half-width past a
// wall margin: inside, centre, outside.
const LATERAL = [-0.62, 0, 0.62];
const WALL_MARGIN = 1.2;
const HOVER = 0.55; // survival.ts FLAKE_HOVER

export function layoutRows(
  track: BuiltTrack,
  lapDistance: ArrayLike<number>,
  lapMetres: number,
  fractions: number[] = ROW_FRACTIONS
): Flake[] {
  const out: Flake[] = [];
  for (const f of fractions) {
    const target = f * lapMetres;
    let best = -1;
    let bestGap = Infinity;
    for (let i = 0; i < track.samples.length; i++) {
      const gap = Math.abs(lapDistance[i] - target);
      if (gap < bestGap) {
        bestGap = gap;
        best = i;
      }
    }
    if (best < 0) continue;
    const s = track.samples[best];
    const room = Math.max(0, s.width / 2 - WALL_MARGIN);
    for (const k of LATERAL) {
      const lat = room * k;
      out.push({
        x: s.x + s.right.x * lat,
        y: s.y + s.right.y * lat + HOVER,
        z: s.z + s.right.z * lat,
        taken: false,
      });
    }
  }
  return out;
}

// Puts taken flakes back after `delayS` on whatever clock it is stepped with.
export type Respawner = { step(flakes: Flake[], nowS: number): void; reset(): void };
export function createRespawner(delayS = RESPAWN_S): Respawner {
  const takenAt = new Map<Flake, number>();
  return {
    step(flakes, nowS) {
      for (const f of flakes) {
        if (!f.taken) {
          takenAt.delete(f);
          continue;
        }
        const since = takenAt.get(f);
        if (since === undefined) takenAt.set(f, nowS);
        else if (nowS - since >= delayS) {
          f.taken = false;
          f.byGhost = false;
          takenAt.delete(f);
        }
      }
    },
    reset() {
      takenAt.clear();
    },
  };
}
