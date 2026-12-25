// The melt race's snowflakes: ROWS OF THREE across the road, one every few
// seconds of the lap, back a moment after they are taken - Mario Kart's item boxes,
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
// the line so the refreeze the line gives is not doubled. Only for a track with
// no trainer lap to count seconds against: see rowFractions.
export const ROW_FRACTIONS = [0.18, 0.42, 0.66, 0.9];
// A REFILL EVERY FEW SECONDS, NOT FOUR A LAP (Paul, 2026-11-27). The bar is
// seconds and the rows were a share of the lap, so a 17s lap met one every 4s and
// a 34s lap every 8: recorded laps driven through the rows kept half their ice on
// Short Circuit and melted on Snow Splits at every rank above the first. Now the
// line and the rows are one refill per `everyS` of a RACING lap, evenly spaced, so
// how hard the melt bites is the rank's alone and not the track's. `everyS` is the
// rank's too (meltrank.ts): 3.0s in the climb (four or five rows on the short
// tracks, ten and seven on the long two) and 3.6s from Ice (three or four, eight
// and six). One spacing for everyone was tried first: slow laps leading a Snowflake
// race went from 0 melts in 22 to 3, because a line that is not aiming at flakes
// meets fewer of them with every row removed.
//
// A RACING LAP, NOT THE TRAINER'S. Spaced on bronze, Bumpy Slide got three rows
// where the other short tracks effectively had more: its trainer is quick for its
// board, so at Glacier pace a refill came every 4.4s there against 3.5-3.8s
// elsewhere, and Paul found it "too hard" within a day. These are the 22nd
// percentile of each track's board on 2026-11-27 (Glacier's own pace band); spaced
// on them the six tracks come out at 3.5-3.85s. A track not listed reads 0.82 of
// its trainer lap, the ratio five of the six share (Snow Splits is 0.72).
export const RACE_PACE_MS: Record<string, number> = {
  'maps/track2.json': 14500,
  'maps/forkspike.json': 14800,
  'maps/bumpyride.json': 17600,
  'maps/firstreal.json': 15400,
  'maps/track3.json': 32900,
  'maps/track6.json': 24300,
};
export const racePaceMs = (url: string, trainerMs?: number): number | undefined => RACE_PACE_MS[url] ?? (trainerMs ? trainerMs * 0.82 : undefined);
export const ROW_EVERY_S = 3.6;
export function rowFractions(paceMs?: number, everyS = ROW_EVERY_S): number[] {
  if (!paceMs) return ROW_FRACTIONS;
  const refills = Math.max(3, Math.round(paceMs / 1000 / everyS)); // the line is one of them
  return Array.from({ length: refills - 1 }, (_, k) => (k + 1) / refills);
}
// Seconds a taken flake stays gone. Short enough that the next cube through
// the row still finds two, long enough that the same cube cannot double back.
export const RESPAWN_S = 2; // was 4: a row stayed empty for most of the pack behind (Paul)
// Pickup reach in a race, metres. Survival's 3.2 took two flakes of a row at once
// from between them; at 1.8 you drive through the one you chose.
export const RACE_REACH_M = 1.8;
// ...ON A NARROW ROAD. Three flakes at 1.8m cover 10.8m, which is four fifths of
// Short Circuit's first row and a third of Snow Splits' widest: a row was a gate on
// one track and three dots in a field on another ("too easy to miss", Paul,
// 2026-11-27, of Bumpy Slide at 15-20m wide). So each flake's reach is this share
// of the road it sits on, never under 1.8, and it is DRAWN that much bigger
// (render/snowflake.ts): a row covers about 80% of the road everywhere, and what
// you can miss is the wall-side strips and nothing else.
export const REACH_SHARE = 0.8 / 6;
export const flakeReach = (roadWidth: number): number => Math.max(RACE_REACH_M, roadWidth * REACH_SHARE);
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
    for (const at of acrossFork(track, best)) {
      const s = track.samples[at];
      const room = Math.max(0, s.width / 2 - WALL_MARGIN);
      const reach = flakeReach(s.width);
      for (const k of LATERAL) {
        const lat = room * k;
        out.push({
          x: s.x + s.right.x * lat,
          y: s.y + s.right.y * lat + HOVER * (reach / RACE_REACH_M), // a bigger flake rides higher, or it sinks into the road
          z: s.z + s.right.z * lat,
          taken: false,
          reach,
        });
      }
    }
  }
  return out;
}

// A ROW INSIDE A FORK GOES ON EVERY BRANCH. The nearest sample is on one side
// only, so on Snow Splits, where most of the lap is a fork, two of the four rows
// sat on one branch and two on the other: whichever way you went, half the
// refills were on a road you were not on. The same share of the way along each
// sibling (same two junctions), by the path's own length, which does not depend
// on the lap coordinate being right on a branch the trainer never drove.
export function acrossFork(track: BuiltTrack, i: number): number[] {
  const own = track.paths[track.samples[i].pathIndex];
  const share = own.length > 0 ? track.samples[i].arcLength / own.length : 0;
  const out = [i];
  for (const p of track.paths) {
    if (p === own || p.from !== own.from || p.to !== own.to) continue;
    const want = share * p.length;
    let b = p.start;
    for (let j = p.start; j <= p.end; j++) {
      if (Math.abs(track.samples[j].arcLength - want) < Math.abs(track.samples[b].arcLength - want)) b = j;
    }
    out.push(b);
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
