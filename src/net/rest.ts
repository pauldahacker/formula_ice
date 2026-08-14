// The Supabase REST seam: the anon-key headers, paging, and the two read
// helpers everything else in net/ is built on. Split out of leaderboard.ts so
// the board code reads as board code rather than as HTTP.
//
// Every function here fails soft. A blocked network or a missing env var must
// leave the game playable with no board rather than throw into the race loop.
export const BASE = import.meta.env.VITE_SUPABASE_URL as string | undefined;
// Publishable key (legacy name: anon key). Public on purpose - RLS gates it.
export const KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

export type LeaderboardEntry = { userId: string; name: string; timeMs: number; verified: boolean };

export function leaderboardEnabled(): boolean {
  return !!(BASE && KEY);
}

// '/maps/track2.json' -> 'track2', matching the tracks table slug.
export function trackSlug(mapUrl: string): string {
  return mapUrl.split('/').pop()!.replace(/\.json$/, '');
}


// PostgREST returns "start-end/total"; we want the total after the slash.
export function parseCount(contentRange: string | null): number | null {
  if (!contentRange) return null;
  const n = Number(contentRange.split('/')[1]);
  return Number.isFinite(n) ? n : null;
}

export async function restGet(path: string): Promise<any[]> {
  return (await restGetResult(path)).rows;
}

// Same request, but saying whether the server actually answered. A board with no
// times and a board we couldn't reach both arrive as an empty array, and the menu
// has to tell a player which one they are looking at.
export async function restGetResult(path: string): Promise<{ rows: any[]; reachable: boolean }> {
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
export const PAGE = 1000;

export async function restGetPaged(path: string, limit: number): Promise<any[]> {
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

// The joined players row carries the name now; fall back defensively.
export function playerNameOf(r: any): string {
  return r?.players?.display_name ?? 'Player';
}
