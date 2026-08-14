// lint-exempt:size single-track/single-player reads plus the barrel that keeps net/leaderboard one import for callers.
// Client calls into the leaderboard. Reads go straight to PostgREST (public
// data, anon key); the score write goes through the submit-score edge function
// so it can validate and hold secrets. No-ops cleanly when env vars are unset.
import type { GhostRecording } from '../render/ghost';
import { decodeGhost } from './ghostcodec';
import { currentUserId } from './identity';
import { PHYSICS_TIMESTEP } from '../core/constants';

// Reads that answer a question about ONE player or ONE track - your best, your
// standing, the field size, the time distribution, a ghost, a rival - plus the
// barrel that keeps `net/leaderboard` the single import for all of it.
import {
  BASE,
  KEY,
  leaderboardEnabled,
  trackSlug,
  restGet,
  restGetResult,
  restGetPaged,
  parseCount,
  playerNameOf,
} from './rest';

export { leaderboardEnabled, trackSlug } from './rest';
export { submitRun, submitName } from './submit';
export { fetchFullLeaderboard } from './board';
export { fetchLeaderboardAround } from './boardwindow';
export type { LeaderboardRow, TrainerRow } from './board';

export type LeaderboardEntry = { userId: string; name: string; timeMs: number; verified: boolean };

// The full ascending time distribution for a track - feeds the DERIVED medal
// targets (medals.ts), which read percentiles straight out of this array.
//
// It used to be one query with limit=1000 and the note "boards are hundreds of
// rows at most". That stopped being true, and the failure was silent in the worst
// way: ascending order means a truncated fetch keeps the FASTEST 1000 and drops
// the slow tail, so every percentile reads far too fast. On Try Not To Drift
// (2,874 times) medals.ts would take times[499] as the median - 14.08s, the real
// 17th percentile - against a true median of 15.83s, and hand out a "top half"
// bronze to the top sixth. A cap on a distribution is not a smaller sample, it is
// a different distribution.
//
// So: walk the whole board through restGetPaged, the same pager the pause-screen
// field already uses against the same cap. The ceiling is a runaway guard rather
// than a sample size - a board past it wants its percentiles computed in a view,
// not downloaded - and callers with an authored ladder in tracks.ts skip this
// entirely rather than pay for a distribution computeTargets would discard.
const DISTRIBUTION_MAX = 25_000;

export async function fetchTimeDistribution(mapUrl: string, trackVersion: number): Promise<number[]> {
  const q = new URLSearchParams({
    select: 'time_ms',
    track_slug: `eq.${trackSlug(mapUrl)}`,
    track_version: `eq.${trackVersion}`,
    order: 'time_ms.asc',
  });
  const rows = await restGetPaged(`scores?${q}`, DISTRIBUTION_MAX);
  return rows.map((r) => r.time_ms as number);
}

export async function fetchLeaderboard(mapUrl: string, trackVersion: number, limit = 20): Promise<LeaderboardEntry[]> {
  return (await fetchLeaderboardPage(mapUrl, trackVersion, limit)).entries;
}

// The board plus whether the server answered at all - the home page says
// different things about a track nobody has driven and a board it can't reach.
export async function fetchLeaderboardPage(
  mapUrl: string,
  trackVersion: number,
  limit = 20
): Promise<{ entries: LeaderboardEntry[]; reachable: boolean }> {
  const q = new URLSearchParams({
    select: 'user_id,time_ms,verified,players(display_name)',
    track_slug: `eq.${trackSlug(mapUrl)}`,
    track_version: `eq.${trackVersion}`,
    order: 'time_ms.asc',
    limit: String(limit),
  });
  const { rows, reachable } = await restGetResult(`scores?${q}`);
  return {
    entries: rows.map((r) => ({ userId: r.user_id, name: playerNameOf(r), timeMs: r.time_ms, verified: r.verified })),
    reachable,
  };
}


// This player's own stored best on a track (time + ghost), to reconcile the
// local record with the server on load so a cleared/new-device localStorage
// can't let a slower lap masquerade as a PB. Guest mode only for now.
export async function fetchMyBest(
  mapUrl: string,
  trackVersion: number
): Promise<{ timeMs: number; ghost: GhostRecording } | null> {
  const userId = currentUserId();
  if (!leaderboardEnabled() || !userId) return null;
  const q = new URLSearchParams({
    select: 'time_ms,ghosts(blob)',
    track_slug: `eq.${trackSlug(mapUrl)}`,
    track_version: `eq.${trackVersion}`,
    user_id: `eq.${userId}`,
    limit: '1',
  });
  const r = (await restGet(`scores?${q}`))[0];
  if (!r) return null;
  return { timeMs: r.time_ms, ghost: r.ghosts?.blob ? decodeGhost(r.ghosts.blob) : { frames: [] } };
}

// Any player's stored lap on a track, to watch from the pre-race board. Same
// row fetchMyBest reads, just someone else's - the ghost is already keyed by
// (track, version, user) because racing the rival needs exactly that.
// A ghost is one frame per physics step of the lap it belongs to, so its length
// and its time have to agree. One stored recording covers 0.5s of an 11.5s lap -
// raced, it vanished a blink after the lights, which reads as "no ghost at all"
// rather than as a bug. Half the expected length is far below any real lap and
// far above this, so a truncated recording counts as no recording.
function ghostMatchesLap(ghost: GhostRecording, timeMs: number): boolean {
  const expectedSteps = timeMs / 1000 / PHYSICS_TIMESTEP;
  return ghost.frames.length >= expectedSteps * 0.5;
}

export async function fetchGhostFor(
  mapUrl: string,
  trackVersion: number,
  userId: string
): Promise<GhostRecording | null> {
  if (!leaderboardEnabled()) return null;
  const q = new URLSearchParams({
    select: 'time_ms,ghosts(blob)',
    track_slug: `eq.${trackSlug(mapUrl)}`,
    track_version: `eq.${trackVersion}`,
    user_id: `eq.${userId}`,
    limit: '1',
  });
  const row = (await restGet(`scores?${q}`))[0];
  const blob = row?.ghosts?.blob;
  if (!blob) return null;
  const ghost = decodeGhost(blob);
  if (ghost.frames.length === 0 || !ghostMatchesLap(ghost, row.time_ms)) return null;
  return ghost;
}

// This player's standing on a track for the home page: their rank (how many
// players are faster, + 1) out of the total field. `null` offline or empty.
export async function fetchMyStanding(
  mapUrl: string,
  trackVersion: number,
  timeMs: number
): Promise<{ rank: number; total: number } | null> {
  if (!leaderboardEnabled()) return null;
  const base = `${BASE}/rest/v1/scores`;
  const common = `track_slug=eq.${trackSlug(mapUrl)}&track_version=eq.${trackVersion}`;
  const auth = { apikey: KEY!, authorization: `Bearer ${KEY}` };
  // count=exact + limit=1: we only want the Content-Range total, not the rows.
  const count = { ...auth, Prefer: 'count=exact' };
  try {
    const t = Math.round(timeMs);
    const [totalRes, fasterRes] = await Promise.all([
      fetch(`${base}?select=user_id&${common}&limit=1`, { headers: count }),
      fetch(`${base}?select=user_id&${common}&time_ms=lt.${t}&limit=1`, { headers: count }),
    ]);
    if (!totalRes.ok || !fasterRes.ok) return null;
    const total = parseCount(totalRes.headers.get('content-range'));
    const faster = parseCount(fasterRes.headers.get('content-range'));
    if (total === null || faster === null) return null;
    return { rank: faster + 1, total };
  } catch {
    return null;
  }
}

// How many players hold a time on a track. One number, no rows: count=exact plus
// limit=1 means PostgREST answers with the total in Content-Range and a single
// row of payload, so six of these on the landing page cost about as much as one
// small fetch.
//
// Separate from fetchMyStanding, which returns the same total, because that one
// needs a time to rank against and so can only answer for a player who already
// has one. This is the number a tile wants precisely when they do not.
export async function fetchFieldSize(mapUrl: string, trackVersion: number): Promise<number | null> {
  if (!leaderboardEnabled()) return null;
  try {
    const res = await fetch(
      `${BASE}/rest/v1/scores?select=user_id&track_slug=eq.${trackSlug(mapUrl)}` +
        `&track_version=eq.${trackVersion}&limit=1`,
      { headers: { apikey: KEY!, authorization: `Bearer ${KEY}`, Prefer: 'count=exact' } }
    );
    if (!res.ok) return null;
    return parseCount(res.headers.get('content-range'));
  } catch {
    return null; // offline: the tile just goes without
  }
}


// The rival to chase: the entry ranked one place above (the immediately-faster
// time), with their ghost ready to race.
export async function fetchRival(
  mapUrl: string,
  trackVersion: number,
  myTimeMs: number | null
): Promise<{ entry: LeaderboardEntry; ghost: GhostRecording } | null> {
  // No PB yet is the trainer's case (trainer.ts) - picking the board's slowest
  // player as a newcomer's first opponent is worse than showing none.
  if (myTimeMs === null) return null;
  const q = new URLSearchParams({
    select: 'user_id,time_ms,verified,ghosts(blob),players(display_name)',
    track_slug: `eq.${trackSlug(mapUrl)}`,
    track_version: `eq.${trackVersion}`,
    order: 'time_ms.desc',
    // Was 1. A truncated recording used to cost the player their rival entirely;
    // now the search falls through to the next faster lap that has a usable one.
    limit: '5',
  });
  // With a time: the player just above (immediately faster). Without one (no PB
  // yet): the slowest player on the board, so a newcomer always has a target.
  // time_ms is an integer column, so round - PostgREST rejects a decimal (400).
  if (myTimeMs !== null) q.set('time_ms', `lt.${Math.round(myTimeMs)}`);
  const rows = await restGet(`scores?${q}`);
  for (const r of rows) {
    const blob = r?.ghosts?.blob;
    if (!blob) continue;
    const ghost = decodeGhost(blob);
    if (!ghostMatchesLap(ghost, r.time_ms)) continue;
    return {
      entry: { userId: r.user_id, name: playerNameOf(r), timeMs: r.time_ms, verified: r.verified },
      ghost,
    };
  }
  return null;
}

