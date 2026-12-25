// AN ENDLESS RUN IN ONE STRING, AND BACK. The events table has one number per row and `endless_end` gives it to the metres,
// so the rest rides in track_slug (64 characters at most: the insert policy refuses a longer one, quietly):
// "blade n3 s18450 t95 c117 p25" = how it ended, run of the visit, score, seconds, coins paid, those of them off the road.
// Written by net/endlessevents.ts, read by dev/endlessruns.ts: side by side, so one cannot change without the other.
export type RunEnd = 'blade' | 'abyss' | 'wrongway';
export type PackedRun = { end: RunEnd; n: number; score: number; seconds: number; coins: number; picked: number };

export const packRun = (r: PackedRun): string =>
  `${r.end} n${r.n} s${Math.round(r.score)} t${Math.round(r.seconds)} c${r.coins} p${r.picked}`;

/** Null when it is not one. The first builds sent no `p`: read as 0. */
export function readRun(slug: string): PackedRun | null {
  const m = /^(blade|abyss|wrongway) n(\d+) s(\d+) t(\d+) c(\d+)(?: p(\d+))?$/.exec(slug);
  return m && { end: m[1] as RunEnd, n: +m[2], score: +m[3], seconds: +m[4], coins: +m[5], picked: +(m[6] ?? 0) };
}
