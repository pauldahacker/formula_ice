// The window of rows around YOUR time - the pause panel's board once you have
// set one. Its own module because it is a single 100-line query strategy: count
// what is faster, page to that offset, take the rows either side, and fall back
// to the top of the board when you have no time yet.
//
// Reuses insertTrainer and markRival from board.ts rather than re-deriving them,
// so Professor Ice lands in the same place and the rival mark means the same
// thing whichever board you are looking at.
import { BASE, KEY, leaderboardEnabled, trackSlug, parseCount, playerNameOf } from './rest';
import { currentUserId } from './identity';
import { insertTrainer, markRival } from './board';
import type { LeaderboardRow, TrainerRow } from './board';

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

