// Client calls into the leaderboard. Reads go straight to PostgREST (public
// data, anon key); the score write goes through the submit-score edge function
// so it can validate and hold secrets. No-ops cleanly when env vars are unset.
import type { GhostRecording } from '../ghost';
import { encodeGhost, decodeGhost } from './ghostcodec';
import { authFields, currentUserId } from './identity';
import { PHYSICS_TIMESTEP } from '../constants';

const BASE = import.meta.env.VITE_SUPABASE_URL as string | undefined;
// Publishable key (legacy name: anon key). Public on purpose - RLS gates it.
const KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

export type LeaderboardEntry = { userId: string; name: string; timeMs: number; verified: boolean };

export function leaderboardEnabled(): boolean {
  return !!(BASE && KEY);
}

// '/maps/track2.json' -> 'track2', matching the tracks table slug.
export function trackSlug(mapUrl: string): string {
  return mapUrl.split('/').pop()!.replace(/\.json$/, '');
}

export async function submitRun(
  mapUrl: string,
  trackVersion: number,
  timeMs: number,
  ghost: GhostRecording
): Promise<{ improved: boolean; bestMs: number } | null> {
  if (!leaderboardEnabled()) return null;
  try {
    const { b64, frameCount } = encodeGhost(ghost);
    const auth = await authFields();
    const res = await fetch(`${BASE}/functions/v1/submit-score`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: KEY!, ...auth.headers },
      body: JSON.stringify({
        trackSlug: trackSlug(mapUrl), trackVersion, timeMs, ghost: b64, frameCount,
        guestId: auth.guestId, displayName: auth.displayName,
      }),
    });
    if (!res.ok) return null;
    const out = await res.json();
    return { improved: !!out.improved, bestMs: out.best_ms ?? timeMs };
  } catch {
    return null; // never let a failed upload interrupt play
  }
}

// The full ascending time distribution for a track - feeds the derived medal
// targets (medals.ts). One cheap query; boards are hundreds of rows at most.
export async function fetchTimeDistribution(mapUrl: string, trackVersion: number): Promise<number[]> {
  const q = new URLSearchParams({
    select: 'time_ms',
    track_slug: `eq.${trackSlug(mapUrl)}`,
    track_version: `eq.${trackVersion}`,
    order: 'time_ms.asc',
    limit: '1000',
  });
  const rows = await restGet(`scores?${q}`);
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

// The joined players row carries the name now; fall back defensively.
function playerNameOf(r: any): string {
  return r?.players?.display_name ?? 'Player';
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

// Push a display-name change to every board at once (via the set-name function).
export async function submitName(name: string): Promise<boolean> {
  if (!leaderboardEnabled()) return false;
  try {
    const auth = await authFields();
    const res = await fetch(`${BASE}/functions/v1/set-name`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: KEY!, ...auth.headers },
      body: JSON.stringify({ displayName: name, guestId: auth.guestId }),
    });
    return res.ok;
  } catch {
    return false;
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

// Every score that beat the trainer, fastest first. The cutoff is the query's
// job, so the board's length is the size of the qualified field rather than
// whatever slice happened to be fetched.
async function fetchQualified(
  mapUrl: string,
  trackVersion: number,
  trainerMs: number | null,
  limit: number
): Promise<LeaderboardEntry[]> {
  const q = new URLSearchParams({
    select: 'user_id,time_ms,verified,players(display_name)',
    track_slug: `eq.${trackSlug(mapUrl)}`,
    track_version: `eq.${trackVersion}`,
    order: 'time_ms.asc',
    limit: String(limit),
  });
  // Strictly faster, matching how everything else decides you've beaten it.
  if (trainerMs !== null) q.set('time_ms', `lt.${Math.round(trainerMs)}`);
  const rows = await restGet(`scores?${q}`);
  return rows.map((r) => ({
    userId: r.user_id,
    name: playerNameOf(r),
    timeMs: r.time_ms,
    verified: r.verified,
  }));
}

// The whole board, for browsing on the pause screen. With a trainer, the board
// IS the set of times that beat it - so "beat Professor Ice to enter the
// leaderboard" is literally what the board shows, rather than something the
// messaging claims while the board quietly ranks you anyway.
//
// Professor Ice sits last and unranked: it's the gate, not a competitor, and it
// stays visible after you clear it so the line the board is drawn at is always
// explained. A player who hasn't cleared it is appended below, also unranked -
// their time is visible without implying a standing they haven't earned, and
// "jump to your time" always has somewhere to go.
export async function fetchFullLeaderboard(
  mapUrl: string,
  trackVersion: number,
  myName: string,
  myTimeMs: number | null,
  trainer?: TrainerRow | null,
  // Everyone who cleared the gate, not a top slice of them. The cap is a runaway
  // guard, not a design choice: at ~60 bytes a row even a thousand names is a
  // 60KB response, and the boards scroll.
  limit = 2000
): Promise<LeaderboardRow[]> {
  // Filtered server-side by the trainer time rather than fetched-then-trimmed:
  // the old top-100-then-filter meant a player ranked past 100 was missing from
  // their own board, appended unranked under Professor Ice as though they had
  // never beaten him.
  const entries = await fetchQualified(mapUrl, trackVersion, trainer?.timeMs ?? null, limit);
  // Nothing to show at all: no field and no gate to aim at.
  if (entries.length === 0 && !trainer) return [];
  const me = currentUserId();
  const rows: LeaderboardRow[] = entries.map((e, i) => ({
    rank: i + 1,
    name: e.name,
    timeMs: e.timeMs,
    isUser: e.userId === me,
    userId: e.userId,
  }));
  if (trainer) {
    rows.push({ rank: null, name: trainer.name, timeMs: trainer.timeMs, isUser: false, isTrainer: true });
  }
  if (!rows.some((r) => r.isUser)) rows.push({ rank: null, name: myName, timeMs: myTimeMs, isUser: true });
  // Pink marks whoever the pink ghost currently is, and the ordering makes that
  // fall out for free: an unqualified player sits directly under Professor Ice,
  // so the row above them IS the trainer. Once they clear the gate they move up
  // into the ranked list and the row above becomes their real rival.
  markRival(rows);
  return rows;
}

// rank/timeMs are null for the user's own row before they've set a time.
// isRival marks the player one place above the user (the pink-ghost target).
// isTrainer marks the synthetic Professor Ice row, which has no rank - it isn't a player.
export type LeaderboardRow = {
  rank: number | null;
  name: string;
  timeMs: number | null;
  isUser: boolean;
  isRival?: boolean;
  isTrainer?: boolean;
  // Whose run this row is, so the pre-race board can go and fetch their lap to
  // watch. Absent on the trainer row (a baked asset, not a scores row) and on a
  // placeholder own-row for a player who hasn't set a time yet.
  userId?: string;
};

// What the board needs to know about the trainer: who, and the time that unlocks
// the real leaderboard.
export type TrainerRow = { name: string; timeMs: number };

// The tail of the qualified field - the players just above the gate, who are the
// only ones an unqualified player has any chance of catching. Absolute ranks come
// from the total count, so row N of the board really is Nth on the track.
// Returns nothing on a failed or disabled network, which keeps the pre-gate board
// working offline as Professor Ice plus you.
async function fetchSlowestQualified(
  mapUrl: string,
  trackVersion: number,
  trainerMs: number,
  limit: number
): Promise<LeaderboardRow[]> {
  if (!leaderboardEnabled()) return [];
  const q =
    `select=user_id,time_ms,players(display_name)` +
    `&track_slug=eq.${trackSlug(mapUrl)}&track_version=eq.${trackVersion}` +
    `&time_ms=lt.${Math.round(trainerMs)}&order=time_ms.desc&limit=${limit}`;
  try {
    const res = await fetch(`${BASE}/rest/v1/scores?${q}`, {
      headers: { apikey: KEY!, authorization: `Bearer ${KEY}`, Prefer: 'count=exact' },
    });
    if (!res.ok) return [];
    const slowestFirst = (await res.json()) as any[];
    const total = parseCount(res.headers.get('content-range')) ?? slowestFirst.length;
    // slowestFirst[0] is the last qualified player (rank = total); flip to read
    // top-down like every other board.
    return slowestFirst
      .map((r, i) => ({
        rank: total - i,
        name: playerNameOf(r),
        timeMs: r.time_ms,
        isUser: false,
        userId: r.user_id,
      }))
      .reverse();
  } catch {
    return [];
  }
}

// The row directly above the user's is the rival (their pink ghost). Mark it.
function markRival(rows: LeaderboardRow[]): void {
  const i = rows.findIndex((r) => r.isUser);
  if (i > 0) rows[i - 1].isRival = true;
}

// The board window shown in-game: the players ranked just above the user plus
// the user's own row (always present, even with no time yet - shown unranked
// with a blank time). Each carries its absolute rank.
export async function fetchLeaderboardAround(
  mapUrl: string,
  trackVersion: number,
  myTimeMs: number | null,
  myName: string,
  trainer?: TrainerRow | null
): Promise<LeaderboardRow[]> {
  // Before the gate: the last few players who DID clear it, then Professor Ice,
  // then you. Shown greyed by the caller - the field is what the gate is for, and
  // a board collapsed to two rows told a newcomer there was nothing to join.
  // Ranks are absolute, counted from the size of the qualified field, so the
  // names above the trainer are the ones a player could realistically catch.
  if (trainer && (myTimeMs === null || myTimeMs >= trainer.timeMs)) {
    const gateRows = await fetchSlowestQualified(mapUrl, trackVersion, trainer.timeMs, 9);
    const rows: LeaderboardRow[] = [
      ...gateRows,
      { rank: null, name: trainer.name, timeMs: trainer.timeMs, isUser: false, isTrainer: true },
      { rank: null, name: myName, timeMs: myTimeMs === null ? null : Math.round(myTimeMs), isUser: true },
    ];
    // Still the trainer: it sits directly above the player, and it is the ghost
    // they are actually racing until they clear it.
    markRival(rows);
    return rows;
  }
  if (!leaderboardEnabled()) return [];
  const base = `${BASE}/rest/v1/scores`;
  const auth = { apikey: KEY!, authorization: `Bearer ${KEY}` };
  // user_id comes along so main.ts can recognise a CHOSEN rival in this window:
  // without it every row here was anonymous, the pinned-rival match never hit,
  // and picking someone off the pre-race board lost its pink row the moment the
  // in-race HUD took the corner back.
  const select = 'user_id,time_ms,players(display_name)';
  try {
    // Exclude our own server row: we inject the canonical own-row below, so a
    // stale copy (e.g. the just-beaten PB before its upsert lands) can't double up.
    const userId = currentUserId();
    const mine = userId ? `&user_id=neq.${userId}` : '';
    const common = `track_slug=eq.${trackSlug(mapUrl)}&track_version=eq.${trackVersion}${mine}`;
    if (myTimeMs === null) {
      // No time yet: the user is effectively last, so show the 9 SLOWEST players
      // (the ones just above the blank row), last place directly above the user.
      // That keeps the pink rival row in sync with the pink ghost, which
      // fetchRival also picks as the slowest player when there's no PB yet.
      const res = await fetch(
        `${base}?select=${select}&${common}&order=time_ms.desc&limit=9`,
        { headers: { ...auth, Prefer: 'count=exact' } }
      );
      if (!res.ok) return [];
      const slowestFirst = (await res.json()) as any[];
      const total = parseCount(res.headers.get('content-range')) ?? slowestFirst.length;
      // slowestFirst[0] is last place (rank = total); reverse to display ascending.
      const rows: LeaderboardRow[] = slowestFirst
        .map((r, i) => ({
          rank: total - i,
          name: playerNameOf(r),
          timeMs: r.time_ms,
          isUser: false,
          userId: r.user_id,
        }))
        .reverse();
      rows.push({ rank: null, name: myName, timeMs: null, isUser: true });
      markRival(rows);
      return rows;
    }
    // Up to 9 other players, preferring those ranked above (strictly faster).
    // The count of everyone faster (= our rank - 1) comes from Content-Range.
    const t = Math.round(myTimeMs);
    const WANT = 9;
    const aboveRes = await fetch(
      `${base}?select=${select}&${common}&time_ms=lt.${t}&order=time_ms.desc&limit=${WANT}`,
      { headers: { ...auth, Prefer: 'count=exact' } }
    );
    if (!aboveRes.ok) return [];
    const aboveRaw = (await aboveRes.json()) as any[];
    const totalAbove = parseCount(aboveRes.headers.get('content-range')) ?? aboveRaw.length;
    const myRank = totalAbove + 1;

    const rows: LeaderboardRow[] = aboveRaw
      .map((r, i) => ({
        rank: totalAbove - i,
        name: playerNameOf(r),
        timeMs: r.time_ms,
        isUser: false,
        userId: r.user_id,
      }))
      .reverse();
    rows.push({ rank: myRank, name: myName, timeMs: t, isUser: true });

    // Other players tied at exactly our time (self is already excluded by
    // `common`'s user_id filter). They sit between lt.t and gt.t, so without
    // this query they vanish from our OWN board while appearing on everyone
    // else's. Competition ranking gives a tie our rank; list them right after
    // us so the row directly above stays the strictly-faster rival (pink ghost).
    const tieRes = await fetch(
      `${base}?select=${select}&${common}&time_ms=eq.${t}&limit=${WANT}`,
      { headers: auth }
    );
    const tieRaw = tieRes.ok ? ((await tieRes.json()) as any[]) : [];
    tieRaw.forEach((r) =>
      rows.push({ rank: myRank, name: playerNameOf(r), timeMs: t, isUser: false, userId: r.user_id })
    );

    // Too few above to fill the window? Backfill with the players just below.
    // Their rank counts everyone faster-or-tied above them (us + any siblings).
    const belowWant = WANT - aboveRaw.length - tieRaw.length;
    if (belowWant > 0) {
      const belowRes = await fetch(
        `${base}?select=${select}&${common}&time_ms=gt.${t}&order=time_ms.asc&limit=${belowWant}`,
        { headers: auth }
      );
      if (belowRes.ok) {
        const belowRaw = (await belowRes.json()) as any[];
        const belowBase = myRank + tieRaw.length + 1; // rank of the first row below
        belowRaw.forEach((r, j) => {
          rows.push({
            rank: belowBase + j,
            name: playerNameOf(r),
            timeMs: r.time_ms,
            isUser: false,
            userId: r.user_id,
          });
        });
      }
    }
    markRival(rows);
    return rows;
  } catch {
    return [];
  }
}

// PostgREST returns "start-end/total"; we want the total after the slash.
function parseCount(contentRange: string | null): number | null {
  if (!contentRange) return null;
  const n = Number(contentRange.split('/')[1]);
  return Number.isFinite(n) ? n : null;
}

async function restGet(path: string): Promise<any[]> {
  return (await restGetResult(path)).rows;
}

// Same request, but saying whether the server actually answered. A board with no
// times and a board we couldn't reach both arrive as an empty array, and the menu
// has to tell a player which one they are looking at.
async function restGetResult(path: string): Promise<{ rows: any[]; reachable: boolean }> {
  if (!leaderboardEnabled()) return { rows: [], reachable: false };
  try {
    const res = await fetch(`${BASE}/rest/v1/${path}`, { headers: { apikey: KEY!, authorization: `Bearer ${KEY}` } });
    if (!res.ok) return { rows: [], reachable: false };
    return { rows: await res.json(), reachable: true };
  } catch {
    return { rows: [], reachable: false };
  }
}
