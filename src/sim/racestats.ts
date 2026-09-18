// What a player has done on ONE track in Grand Prix: the menu's track panel
// (ui/ratingpanel.ts). Medals were there first, and were spent in a race: packs
// are drawn to be beaten (sim/racepace.ts), so most players hold gold on a track
// the first time they drive it, and a row of three medals had nothing left to say
// (Paul). A record does: a best race time can always be beaten, like a time-trial
// best, and the icicles won here is a number that only that track has.
//
// Pure: the ladder stores it per track url; applyRace keeps it.
export type TrackStats = {
  races: number;
  wins: number;
  /** Best finishing place, among races finished. 0: never finished one. */
  bestPos: number;
  /** Best three-lap time, ms. 0: never finished one. */
  bestMs: number;
  /** Net icicles from races here: what the track has been worth, losses included. */
  icicles: number;
};

export const noStats = (): TrackStats => ({ races: 0, wins: 0, bestPos: 0, bestMs: 0, icicles: 0 });

/** `timeMs`: the race time, absent or null on a melt or a forfeit. `icicles`: what the race moved the rating by. */
export function statsAfter(prev: TrackStats | undefined, r: { position: number; dnf: boolean; timeMs?: number | null }, icicles: number): TrackStats {
  const s = prev ?? noStats();
  const finished = !r.dnf;
  const ms = finished && r.timeMs ? Math.round(r.timeMs) : 0;
  return {
    races: s.races + 1,
    wins: s.wins + (finished && r.position === 1 ? 1 : 0),
    bestPos: finished ? (s.bestPos ? Math.min(s.bestPos, r.position) : r.position) : s.bestPos,
    bestMs: ms ? (s.bestMs ? Math.min(s.bestMs, ms) : ms) : s.bestMs,
    icicles: s.icicles + icicles,
  };
}
