// WHAT AN ENDLESS RUN SENDS (2026-12-22, for shipping the mode): three events, so its play can be read before a portal
// measures it. The mode was removed from CrazyGames on average play time and endless is the answer to that, unmeasured.
// - `endless_end`: time_ms is METRES. track_slug packs the rest, since the table has one number per row:
//   "<blade|abyss|wrongway> n<run of this visit> s<score> t<seconds it lasted> c<coins it paid> p<of those, picked up off the road>", e.g.
//   "blade n3 s18450 t95 c117 p25" (25 of the 117 off the road).
// - `endless_jump`: track_slug is the landing (perfect, good, rough, miss), time_ms which lip of the road (1 or 2).
// - `shop_buy`: track_slug is what was bought (an item's id, or "icebar<level>"), time_ms its price.
// The generic funnel events of an endless page (view_track, ready, race_start, pause_open) carry track_slug "endless"
// (core/main.ts). `mode` stays "survival": the events policy refuses any other word, QUIETLY, and a migration that adds
// "endless" must be on the server before a build sends it.
import { trackEvent } from './analytics';
import { packRun } from './runslug';
import type { RunEnd } from './runslug';

const KEY = 'webcube.endlessRuns'; // per visit: a retry does not reload the page, Race from the menu does
function nextRun(): number {
  try {
    const n = Number(sessionStorage.getItem(KEY) ?? 0) + 1;
    sessionStorage.setItem(KEY, String(n));
    return n;
  } catch {
    return 0; // no storage: the run is still reported, uncounted
  }
}

export function reportRun(run: { score: number; metres: number; picked: number }, coins: number, end: RunEnd, elapsedMs: number): void {
  trackEvent('endless_end', packRun({ end, n: nextRun(), score: run.score, seconds: elapsedMs / 1000, coins, picked: run.picked }), Math.round(run.metres));
}
/** The secret behind the start line was reached (core/endlesssecret.ts); time_ms is 1 the first time on this browser, else 0. */
export const reportSecret = (first: boolean): void => trackEvent('endless_secret', 'jellyfish', first ? 1 : 0);
export const reportJump = (landing: string, lip: number): void => trackEvent('endless_jump', landing, lip);
export const reportBuy = (what: string, price: number): void => trackEvent('shop_buy', what, price);
