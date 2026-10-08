// A NEWCOMER'S FIRST RACE STARTS WITHOUT A SEARCH.
//
// Measured on Y8 the day Grand Prix went up there (2026-09-21): the median time from
// a visitor's first event to a grid they could drive was 9.3 SECONDS, 11 of 43 visits
// left before it, and 13 more within two seconds of it. A first visit loads the menu's
// page, is sent on to the race page, and then - before anything is built - searches
// the leaderboard for five opponents: several requests and five recordings, 2.8s on a
// good line (measured), plus up to 1.5s waiting to hear whether this browser is a
// time-trial veteran, which a browser that has never run the game cannot be.
//
// So the five opponents of that one race ship with the game
// (public/packs/<slug>-newcomer.json, made by scripts/makepack.mjs with the game's own
// search at a newcomer's rate). One static file from the portal's own CDN, asked for
// the moment the page starts. They are real players' real laps, like every other pack;
// only the search is skipped. Everything after the first race is searched as before,
// in the background, while the player is driving.
//
// Fails soft: no file, a file for another version of the track, a short pack - the
// caller searches, exactly as it did.
import { decodeGhost } from './ghostcodec';
import type { FieldEntry } from '../sim/meltrace';
import type { TrackDef } from '../data/tracks';

type Stored = { track: string; version: number; /** The pack rate it was drawn at (raceladder.ts packPercentile): who it is for. */ rate?: number; entries: { userId?: string; name: string; timeMs: number; recording: string; flying?: string; rivals?: { timeMs: number; recording: string }[] }[] };

const BUDGET_MS = 2500; // a static file that takes longer than the search it replaces has lost its point

/** The first N tracks of the menu ship a pack (public/packs/, scripts/makepack.mjs). */
export const SHIPPED_TRACKS = 2;

/** How far a player's own pack rate may be from the shipped pack's for it to be theirs: 0.3 covers 0.2 to 0.4, a race-1 winner with or without the margin. */
export const PACK_TOLERANCE = 0.1;

/** The shipped pack for `track` at `rate`, or [] when there is none, it is stale, or it is for a faster or slower player than this. */
export function fetchStarterPack(track: TrackDef, rate: number): Promise<FieldEntry[]> {
  const slug = track.url.split('/').pop()!.replace(/\.json$/, '');
  const load = fetch(`packs/${slug}-newcomer.json`)
    .then((res) => (res.ok ? (res.json() as Promise<Stored>) : null))
    .then((pack) => {
      if (!pack || pack.track !== track.url || pack.version !== (track.version ?? 1)) return [];
      if (Math.abs((pack.rate ?? rate) - rate) > PACK_TOLERANCE) return []; // a veteran's second race is not a race-1 winner's
      return pack.entries
        .map((e) => ({ userId: e.userId, name: e.name, timeMs: e.timeMs, recording: decodeGhost(e.recording), flying: e.flying ? decodeGhost(e.flying) : undefined, rivals: e.rivals?.map((r) => ({ timeMs: r.timeMs, recording: decodeGhost(r.recording) })) }))
        .filter((e) => e.recording.frames.length > 0);
    })
    .catch(() => [] as FieldEntry[]);
  return Promise.race([load, new Promise<FieldEntry[]>((r) => window.setTimeout(() => r([]), BUDGET_MS))]);
}
