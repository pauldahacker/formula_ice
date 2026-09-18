// The menu's GRAND PRIX entry, which is the melt race (race.html). Internally
// the mode is still 'survival' - survival's code, storage and analytics are all
// kept, only what the menu shows and where its tiles lead changed (Paul,
// 2026-09-14). This module is the menu's side of the race: the rating ladder's
// storage, the rank unlock chain, each track's medal, and the way into a race.
import { TRACKS } from './tracks';
import type { TrackDef } from './tracks';
import { freshLadder } from '../sim/raceladder';
import { mapOpen, racesFor, finishedOf } from '../sim/racetracks';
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
  return v !== null && v !== '' && Number.isFinite(n) ? Math.min(0.98, Math.max(0, n / 1000)) : null;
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
    // `tier`: the rank held (raceladder.ts heldRank). Absent on a ladder stored before ranks were held.
    const tier = Number.isInteger(o.tier) ? o.tier : undefined;
    // `pace`: hidden, where they really drive (sim/racepace.ts). A ladder stored before it existed has none and reads its icicles.
    const pace = raw ? (Number.isFinite(o.pace) ? Number(o.pace) : undefined) : freshLadder().pace;
    return { rating, medals: o.medals ?? {}, races: Number(o.races ?? 0), peak: Math.max(Number(o.peak ?? 0), rating), tier, pace, tracks: o.tracks ?? {}, finished: Number.isFinite(o.finished) ? Number(o.finished) : undefined, seed: Number.isFinite(o.seed) ? Number(o.seed) : undefined };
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

/** Null when the track is open; otherwise how many races finished it needs (sim/racetracks.ts), and how many of those are still to drive. */
export function raceGate(track: TrackDef, ladder = loadLadder()): { races: number; away: number } | null {
  const i = RACE_ORDER.indexOf(track.url);
  if (mapOpen(i, ladder)) return null;
  return { races: racesFor(i), away: Math.max(1, racesFor(i) - finishedOf(ladder)) };
}

export function raceOpenCount(ladder = loadLadder()): number {
  return RACE_ORDER.filter((_, i) => mapOpen(i, ladder)).length;
}

export const raceStats = (url: string, ladder = loadLadder()): TrackStats => ladder.tracks?.[url] ?? noStats();
export const raceMedal = (url: string, ladder = loadLadder()): RaceMedal | null => ladder.medals[url] ?? null;

// The race page sits beside index.html in every build; strip whichever page we
// are on to find it.
export function openRace(url: string): void {
  const dir = location.pathname.replace(/[^/]*$/, '');
  location.href = `${dir}race.html?track=${encodeURIComponent(url)}&mode=survival&unlock=all`;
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

/** The menu's home, from the race page or the game. */
export function menuPath(): string {
  return location.pathname.replace(/race\.html$/, '');
}
