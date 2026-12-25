// The menu's GRAND PRIX entry, which is the melt race (race.html). Internally
// the mode is still 'survival' - survival's code, storage and analytics are all
// kept, only what the menu shows and where its tiles lead changed (Paul,
// 2026-09-14). This module is the menu's side of the race: the rating ladder's
// storage, which tracks its rank has opened, each track's medal, and the way into a race.
import { TRACKS } from './tracks';
import type { TrackDef } from './tracks';
import { freshLadder, rankOf, TIERS } from '../sim/raceladder';
import { mapOpen, legacyKept, trackRank } from '../sim/racetracks';
import type { Ladder, RaceMedal } from '../sim/raceladder';
import { noStats } from '../sim/racestats';
import type { TrackStats } from '../sim/racestats';

const KEY = 'race.ladder.v1';
export const RACE_ORDER = TRACKS.map((t) => t.url);

// DEV: ?icicles=N looks at the game from any rank without earning it - the menu's
// tile, which maps are open, the pack's pace, the end screen (with race.html's
// ?finish=). A LOOK, never a change: while the param is there nothing is saved,
// so the real ladder is as it was when the param comes off. Rank and maps are
// both read at N (the peak too), so a low N shows what a newcomer sees.
function previewRating(): number | null {
  if (!import.meta.env.DEV) return null;
  const v = new URL(location.href).searchParams.get('icicles');
  const n = Number(v);
  return v !== null && v !== '' && Number.isFinite(n) ? Math.min(2, Math.max(0, n / 1000)) : null;
}

export function loadLadder(): Ladder {
  try {
    const url = new URL(location.href);
    if (url.searchParams.get('ladder') === 'reset') {
      localStorage.removeItem(KEY);
      // Once: left in the URL, the reload after the next finish would wipe it again.
      url.searchParams.delete('ladder');
      history.replaceState(null, '', url);
    }
    const raw = localStorage.getItem(KEY);
    const o = (raw ? JSON.parse(raw) : {}) as Partial<Ladder>;
    const preview = previewRating();
    if (preview !== null) return { rating: preview, medals: o.medals ?? {}, races: Number(o.races ?? 0), peak: preview };
    const rating = Number(o.rating ?? freshLadder().rating);
    // `tier`: the best rank reached, which is never lost (raceladder.ts heldRank). Absent on the oldest ladders.
    const tier = Number.isInteger(o.tier) ? o.tier : undefined;
    // `fails` / `ease`: misses against the pack in front of them, and the slower pack they have earned (sim/racepace.ts).
    // A ladder stored under the old rules has neither, and is owed nothing; a new one starts with a newcomer's ease.
    const ease = raw ? (Number.isFinite(o.ease) ? Number(o.ease) : 0) : freshLadder().ease;
    const fails = Number.isFinite(o.fails) ? Number(o.fails) : 0;
    const l: Ladder = { rating, medals: o.medals ?? {}, races: Number(o.races ?? 0), peak: Math.max(Number(o.peak ?? 0), rating), tier, fails, ease, tracks: o.tracks ?? {}, finished: Number.isFinite(o.finished) ? Number(o.finished) : undefined, seed: Number.isFinite(o.seed) ? Number(o.seed) : undefined };
    // A ladder from before ranks opened tracks keeps the ones the older rules had opened, counted once (sim/racetracks.ts).
    const opened = (o as { opened?: number }).opened; // the races-finished rule's count, stored until 2026-12-04
    l.kept = Number.isFinite(o.kept) ? Number(o.kept) : raw ? legacyKept(l, Number.isFinite(opened) ? Number(opened) : undefined, RACE_ORDER) : 0; // nothing stored: a newcomer, owed nothing
    return l;
  } catch {
    return freshLadder();
  }
}

/** False for someone who has never had a Grand Prix ladder on this device: the moment a veteran's seed can be adopted (net/gpboard.ts). */
export function hasStoredLadder(): boolean {
  try {
    return localStorage.getItem(KEY) !== null;
  } catch {
    return true; // storage blocked: nothing could be kept, so nothing is adopted
  }
}

export function saveLadder(l: Ladder): void {
  try {
    if (previewRating() !== null) return; // a look, not a change
    localStorage.setItem(KEY, JSON.stringify(l));
  } catch {
    /* storage blocked: the ladder lasts the tab */
  }
}

/** Is the track at `index` (TRACKS order) open to this ladder: its rank, or what an older rule left it (sim/racetracks.ts). */
export const trackOpen = (index: number, ladder: Ladder): boolean => mapOpen(index, rankOf(ladder), ladder.kept);
/** The name of the rank that opens the track at `index`. */
export const rankThatOpens = (index: number): string => TIERS[trackRank(index)].name;

/** Null when the track is open; otherwise the rank that opens it. */
export function raceGate(track: TrackDef, ladder = loadLadder()): { rank: string } | null {
  const i = RACE_ORDER.indexOf(track.url);
  return trackOpen(i, ladder) ? null : { rank: rankThatOpens(i) };
}

export function raceOpenCount(ladder = loadLadder()): number {
  return RACE_ORDER.filter((_, i) => trackOpen(i, ladder)).length;
}

export const raceStats = (url: string, ladder = loadLadder()): TrackStats => ladder.tracks?.[url] ?? noStats();
export const raceMedal = (url: string, ladder = loadLadder()): RaceMedal | null => ladder.medals[url] ?? null;

// The race page sits beside index.html in every build; strip whichever page we
// are on to find it.
export function racePath(url: string): string {
  const dir = location.pathname.replace(/[^/]*$/, '');
  return `${dir}race.html?track=${encodeURIComponent(url)}&mode=survival&unlock=all`;
}
export function openRace(url: string): void {
  location.href = racePath(url);
}

// The last few races' opponents, set aside while others remain (net/ghostfield.ts).
const RECENT_KEY = 'race.recentOpponents';

export function recentOpponents(): string[] {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as string[];
  } catch {
    return [];
  }
}

export function rememberOpponents(ids: string[]): void {
  try {
    const old = recentOpponents().filter((id) => !ids.includes(id));
    localStorage.setItem(RECENT_KEY, JSON.stringify([...ids, ...old].slice(0, 16)));
  } catch {
    /* storage blocked: every race is a fresh draw anyway */
  }
}

// The menu's home, from the race page or the game: index.html, BY NAME, in the
// folder this page is in. It used to strip "race.html" and go to the bare folder,
// which a web server answers with its index.html - and an object store does not.
// itch serves uploads from a bucket, where ".../html/12345/" is an object that does
// not exist: the home button on Grand Prix's page, the default mode, was a 404
// ("Is this your bucket?") for every itch player (Paul, 2026-09-19). Every other
// navigation here reuses the current page's own file name and was never affected.
export function menuPath(): string {
  return location.pathname.replace(/[^/]*$/, '') + 'index.html';
}
