// Survival's board: the one write and the three reads.
//
// A sibling of board.ts rather than an option on it. Everything in there is
// built on times ascending - insertTrainer splices Professor Ice in at the pace
// he drove, markRival points at the player one place FASTER, and both are only
// correct against a list in time order. Survival has no trainer row, no rival to
// chase mid-run and the opposite sort, so the shared parts would be the fetch
// helpers and nothing else - which is exactly what this imports.
//
// Fails soft, like the rest of net/: a blocked network or a missing env var
// leaves the game playable with no board rather than throwing into the run.
import { BASE, KEY, leaderboardEnabled, trackSlug, parseCount, restGetResult, restGetPaged, playerNameOf } from './rest';
import { authFields } from './identity';

/** One row of the survival board. `laps` is 0-BASED, as stored - callers put it
 *  through lapReached() to show it. */
export type SurvivalEntry = { userId: string; name: string; metres: number; laps: number; verified: boolean };

// Furthest first. The DESC index in migration 0041 is this order.
const ORDER = 'metres.desc';

/** Posts a finished run. Returns null when the board is off or unreachable, and
 *  `improved: false` when the server already held something further - the same
 *  answer saveSurvivalBest gives locally, from the same rule. */
export async function submitSurvivalRun(
  mapUrl: string,
  trackVersion: number,
  metres: number,
  laps: number
): Promise<{ improved: boolean; bestMetres: number } | null> {
  if (!leaderboardEnabled()) return null;
  try {
    const auth = await authFields();
    const res = await fetch(`${BASE}/functions/v1/submit-survival`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: KEY!, ...auth.headers },
      body: JSON.stringify({
        trackSlug: trackSlug(mapUrl), trackVersion, metres: Math.round(metres), laps,
        guestId: auth.guestId, displayName: auth.displayName,
      }),
    });
    if (!res.ok) return null;
    const out = await res.json();
    return { improved: !!out.improved, bestMetres: out.best_metres ?? Math.round(metres) };
  } catch {
    return null; // never let a failed upload interrupt play
  }
}

/** The top of the board, plus whether the server answered at all - a track
 *  nobody has survived yet and a board we could not reach both arrive empty, and
 *  the menu has to tell the player which one they are looking at. */
export async function fetchSurvivalPage(
  mapUrl: string,
  trackVersion: number,
  limit = 10
): Promise<{ entries: SurvivalEntry[]; reachable: boolean }> {
  const q = new URLSearchParams({
    // The name comes from the players embed, so a rename lands on every board at
    // once without this table storing a copy of it.
    select: 'user_id,metres,laps,verified,players(display_name)',
    track_slug: `eq.${trackSlug(mapUrl)}`,
    track_version: `eq.${trackVersion}`,
    // Ties broken by user_id so page boundaries are stable - two runs that ended
    // on the same metre would otherwise be free to appear on both pages or
    // neither, and a board that doubles a name is worse than a short one.
    order: `${ORDER},user_id.asc`,
    limit: String(limit),
  });
  const { rows, reachable } = await restGetResult(`survival_scores?${q}`);
  return {
    entries: rows.map((r) => ({
      userId: r.user_id,
      name: playerNameOf(r),
      metres: r.metres,
      laps: r.laps ?? 0,
      verified: r.verified,
    })),
    reachable,
  };
}

/** The whole field, furthest first - what the start-line and pause boards
 *  scroll, in 1000-row pages like the time-trial fetchFullLeaderboard. The cap
 *  is the same runaway guard that one carries, far above any real field, not a
 *  design choice. Rank is position in this list; a separate standing fetch
 *  would only re-derive it. */
export async function fetchFullSurvivalBoard(
  mapUrl: string,
  trackVersion: number,
  limit = 20000
): Promise<SurvivalEntry[]> {
  const q = new URLSearchParams({
    select: 'user_id,metres,laps,verified,players(display_name)',
    track_slug: `eq.${trackSlug(mapUrl)}`,
    track_version: `eq.${trackVersion}`,
    // Same tie-break as the page fetch above, for the same page-boundary reason.
    order: `${ORDER},user_id.asc`,
  });
  const rows = await restGetPaged(`survival_scores?${q}`, limit);
  return rows.map((r) => ({
    userId: r.user_id,
    name: playerNameOf(r),
    metres: r.metres,
    laps: r.laps ?? 0,
    verified: r.verified,
  }));
}

/** Where a distance stands: rank and field size. count=exact + limit=1 means
 *  PostgREST answers with the total in Content-Range and one row of payload. */
export async function fetchSurvivalStanding(
  mapUrl: string,
  trackVersion: number,
  metres: number
): Promise<{ rank: number; total: number } | null> {
  if (!leaderboardEnabled()) return null;
  const base = `${BASE}/rest/v1/survival_scores`;
  const common = `track_slug=eq.${trackSlug(mapUrl)}&track_version=eq.${trackVersion}`;
  const auth = { apikey: KEY!, authorization: `Bearer ${KEY}` };
  const count = { ...auth, Prefer: 'count=exact' };
  try {
    const m = Math.round(metres);
    // GREATER than, not less: the players above you are the ones who went
    // further. This is the one line where the inverted sort actually shows.
    const [totalRes, aheadRes] = await Promise.all([
      fetch(`${base}?select=user_id&${common}&limit=1`, { headers: count }),
      fetch(`${base}?select=user_id&${common}&metres=gt.${m}&limit=1`, { headers: count }),
    ]);
    if (!totalRes.ok || !aheadRes.ok) return null;
    const total = parseCount(totalRes.headers.get('content-range'));
    const ahead = parseCount(aheadRes.headers.get('content-range'));
    if (total === null || ahead === null) return null;
    return { rank: ahead + 1, total };
  } catch {
    return null;
  }
}

/** The row immediately ABOVE a distance: the nearest player still to catch.
 *  This is the result screen's "38 m to #21" line - a rank alone says where you
 *  are, a named gap forty metres wide says why to press retry. Ascending over
 *  the rows that beat you puts the nearest first; the user_id tie-break mirrors
 *  the board's, so the target named here is the row drawn above yours. */
export async function fetchSurvivalAbove(
  mapUrl: string,
  trackVersion: number,
  metres: number
): Promise<{ name: string; metres: number } | null> {
  if (!leaderboardEnabled()) return null;
  const q = new URLSearchParams({
    select: 'metres,players(display_name)',
    track_slug: `eq.${trackSlug(mapUrl)}`,
    track_version: `eq.${trackVersion}`,
    metres: `gt.${Math.round(metres)}`,
    order: 'metres.asc,user_id.desc',
    limit: '1',
  });
  const { rows } = await restGetResult(`survival_scores?${q}`);
  if (rows.length === 0) return null;
  return { name: playerNameOf(rows[0]), metres: rows[0].metres };
}

/** How many players hold a survival run on a track. The number a tile wants
 *  precisely when the player has none of their own to rank. */
export async function fetchSurvivalFieldSize(
  mapUrl: string,
  trackVersion: number
): Promise<number | null> {
  if (!leaderboardEnabled()) return null;
  try {
    const q = `select=user_id&track_slug=eq.${trackSlug(mapUrl)}&track_version=eq.${trackVersion}&limit=1`;
    const res = await fetch(`${BASE}/rest/v1/survival_scores?${q}`, {
      headers: { apikey: KEY!, authorization: `Bearer ${KEY}`, Prefer: 'count=exact' },
    });
    if (!res.ok) return null;
    return parseCount(res.headers.get('content-range'));
  } catch {
    return null;
  }
}
