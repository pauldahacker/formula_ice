// Client calls into the leaderboard. Reads go straight to PostgREST (public
// data, anon key); the score write goes through the submit-score edge function
// so it can validate and hold secrets. No-ops cleanly when env vars are unset.
import type { GhostRecording } from '../render/ghost';
import { encodeGhost, decodeGhost } from './ghostcodec';
import { authFields, currentUserId } from './identity';
import { PHYSICS_TIMESTEP } from '../core/constants';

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

// Every score on the track, fastest first. Used to be filtered to the times that
// beat the trainer: measured, under half of the players who finish a lap ever do,
// so the board hid the majority from itself. A finished lap is the whole entry
// requirement now, and the field is however many people have driven one.
async function fetchTopTimes(
  mapUrl: string,
  trackVersion: number,
  limit: number
): Promise<LeaderboardEntry[]> {
  const q = new URLSearchParams({
    select: 'user_id,time_ms,verified,players(display_name)',
    track_slug: `eq.${trackSlug(mapUrl)}`,
    track_version: `eq.${trackVersion}`,
    // Ties broken by user_id so the page boundaries are stable: ordering by time
    // alone lets Postgres return a tied row on two different pages, or on
    // neither, and a board that drops or doubles a name between pages is worse
    // than a short one.
    order: 'time_ms.asc,user_id.asc',
  });
  const rows = await restGetPaged(`scores?${q}`, limit);
  return rows.map((r) => ({
    userId: r.user_id,
    name: playerNameOf(r),
    timeMs: r.time_ms,
    verified: r.verified,
  }));
}

// Professor Ice, spliced in at the time it was actually driven. Unranked: it's
// the pace benchmark and the ghost you race until you're past it, not a
// competitor holding a place on the board.
//
// Sitting in time order is what keeps markRival honest - the row above the
// player is the trainer while they're slower and a real player once they aren't,
// which is exactly the switch refreshRival makes for the pink cube. Hidden once
// beaten, the same rule the menu ladder uses: past it, the row is just clutter.
function insertTrainer(
  rows: LeaderboardRow[],
  trainer: TrainerRow | null | undefined,
  myTimeMs: number | null
): void {
  if (!trainer || (myTimeMs !== null && myTimeMs < trainer.timeMs)) return;
  const row: LeaderboardRow = {
    rank: null,
    name: trainer.name,
    timeMs: trainer.timeMs,
    isUser: false,
    isTrainer: true,
  };
  // A null time is the player's own placeholder row, which always sits last.
  const at = rows.findIndex((r) => r.timeMs === null || r.timeMs > trainer.timeMs);
  if (at === -1) rows.push(row);
  else rows.splice(at, 0, row);
}

// The whole board, for browsing on the pause screen: everyone who has finished a
// lap, ranked, with Professor Ice spliced in at its own time as the pace to beat.
// A player with no time yet is appended last and unranked - their row is visible
// without implying a standing they haven't earned, and "jump to your time" always
// has somewhere to go.
export async function fetchFullLeaderboard(
  mapUrl: string,
  trackVersion: number,
  myName: string,
  myTimeMs: number | null,
  trainer?: TrainerRow | null,
  // The whole field, not a top slice of it - fetched in 1000-row pages. The cap
  // is a runaway guard, not a design choice: it is far above any track's field
  // (the biggest is a few thousand) and exists so an unbounded board can't turn
  // into a multi-megabyte download and a DOM to match.
  limit = 20000
): Promise<LeaderboardRow[]> {
  const entries = await fetchTopTimes(mapUrl, trackVersion, limit);
  // Nothing to show at all: no field and no trainer to pace against.
  if (entries.length === 0 && !trainer) return [];
  const me = currentUserId();
  const rows: LeaderboardRow[] = entries.map((e, i) => ({
    rank: i + 1,
    name: e.name,
    timeMs: e.timeMs,
    isUser: e.userId === me,
    userId: e.userId,
  }));
  if (!rows.some((r) => r.isUser)) rows.push({ rank: null, name: myName, timeMs: myTimeMs, isUser: true });
  insertTrainer(rows, trainer, myTimeMs);
  // Pink marks whoever the pink ghost currently is, and the ordering makes that
  // fall out for free: the row above the player is Professor Ice while they're
  // slower than it, and their real rival once they aren't.
  markRival(rows);
  return rows;
}

// rank/timeMs are null for the user's own row before they've set a time.
// isRival marks the player one place above the user (the pink-ghost target).
// isTrainer marks the synthetic Professor Ice row, which has no rank - it's the
// pace to beat, not a player.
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

// What the board needs to know about the trainer: who, and the time to beat.
export type TrainerRow = { name: string; timeMs: number };

// The pink row has to name whatever the pink ghost currently is, or the board and
// the cube on track disagree about who is being chased.
//
// Professor Ice IS the ghost for as long as the player is slower than it
// (refreshRival), and insertTrainer puts its row on the board in exactly that
// same case - so whenever the trainer row is present, it's the rival. It no
// longer sits directly above the player the way the old pre-gate board forced it
// to: on an open board the player's rank is wherever their time lands, with real
// names below them.
//
// Otherwise the rival is the player one place above.
function markRival(rows: LeaderboardRow[]): void {
  const trainerRow = rows.find((r) => r.isTrainer);
  if (trainerRow) {
    trainerRow.isRival = true;
    return;
  }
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
      insertTrainer(rows, trainer, null);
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
    insertTrainer(rows, trainer, t);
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

// PostgREST answers with at most PAGE rows however large a `limit` the query
// asks for, so a field bigger than that has to be walked a page at a time.
// Try Not To Drift passed a thousand entries during pre-launch week and the
// board just stopped there: everyone from rank 1001 down was invisible, and a
// player ranked that low fell out of the fetched set entirely, so their OWN
// board appended them unranked at the bottom as though they had never set a
// time. The same cap fetchTimeDistribution pages around, for the same reason.
//
// A partial board beats no board: pages already in hand are ranked correctly, so
// a failure part-way through returns a short field rather than an empty one.
const PAGE = 1000;

async function restGetPaged(path: string, limit: number): Promise<any[]> {
  if (!leaderboardEnabled()) return [];
  const out: any[] = [];
  try {
    while (out.length < limit) {
      const from = out.length;
      const to = Math.min(from + PAGE, limit) - 1;
      const res = await fetch(`${BASE}/rest/v1/${path}`, {
        headers: {
          apikey: KEY!,
          authorization: `Bearer ${KEY}`,
          'Range-Unit': 'items',
          Range: `${from}-${to}`,
        },
      });
      if (!res.ok) break;
      const rows = (await res.json()) as any[];
      out.push(...rows);
      if (rows.length < to - from + 1) break; // short page - that was the last one
    }
  } catch {
    // Keep whatever arrived.
  }
  return out;
}
