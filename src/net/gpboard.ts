// Grand Prix's rank board: the one write and the two reads.
//
// The ladder is played from localStorage (data/racemode.ts); this publishes a
// copy of where the player stands so the menu can show "the players of your
// rank" (ui/rankboard.ts). Nothing here is read back into the game, so a blocked
// network or a rejected submit costs a place on a board and nothing else.
//
// A sibling of survivalboard.ts, for survival's reasons: its own table
// (migration 0047), its own function (submit-gp), no write path shared with a
// year of time-trial records. Fails soft, like the rest of net/.
import { BASE, KEY, leaderboardEnabled, parseCount, restGetResult, playerNameOf } from './rest';
import { authFields, currentUserId, guestId } from './identity';
import { hasStoredLadder, saveLadder } from '../data/racemode';
import { seededLadder } from '../sim/racepace';
import { points, rankOf } from '../sim/raceladder';
import type { Ladder } from '../sim/raceladder';

/** `played`: false for a player placed here by their time-trial pace who has never raced Grand Prix (migration 0047). */
export type RankEntry = { userId: string; name: string; icicles: number; played: boolean };

/** Publishes the standing after a race. Fire and forget: the result screen never waits on it. */
export async function submitStanding(l: Ladder): Promise<boolean> {
  if (!leaderboardEnabled()) return false;
  try {
    const auth = await authFields();
    const res = await fetch(`${BASE}/functions/v1/submit-gp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: KEY!, ...auth.headers },
      body: JSON.stringify({ icicles: points(l.rating), tier: rankOf(l), races: l.races, guestId: auth.guestId, displayName: auth.displayName }),
    });
    return res.ok;
  } catch {
    return false; // never let a failed upload interrupt play
  }
}

/** The top of one rank, best first - and whether the server answered at all (an empty rank and an unreachable board both arrive empty). */
export async function fetchRankBoard(tier: number, limit = 50): Promise<{ entries: RankEntry[]; reachable: boolean }> {
  const q = new URLSearchParams({
    select: 'user_id,icicles,seeded,players(display_name)',
    tier: `eq.${tier}`,
    // Level on icicles, an earned standing before a seeded one; user_id then breaks ties, so a
    // page boundary is stable (the index in 0047 is this order).
    order: 'icicles.desc,seeded.asc,user_id.asc',
    limit: String(limit),
  });
  const { rows, reachable } = await restGetResult(`gp_ladder?${q}`);
  return { entries: rows.map((r) => ({ userId: r.user_id, name: playerNameOf(r), icicles: r.icicles, played: !r.seeded })), reachable };
}

/** Where `icicles` stands among the holders of a rank: how many hold more, plus one. */
export async function fetchRankStanding(tier: number, icicles: number): Promise<{ rank: number; total: number } | null> {
  if (!leaderboardEnabled()) return null;
  const base = `${BASE}/rest/v1/gp_ladder?select=user_id&tier=eq.${tier}`;
  const count = { apikey: KEY!, authorization: `Bearer ${KEY}`, Prefer: 'count=exact' };
  try {
    const [totalRes, aheadRes] = await Promise.all([
      fetch(`${base}&limit=1`, { headers: count }),
      fetch(`${base}&icicles=gt.${Math.round(icicles)}&limit=1`, { headers: count }),
    ]);
    if (!totalRes.ok || !aheadRes.ok) return null;
    const total = parseCount(totalRes.headers.get('content-range'));
    const ahead = parseCount(aheadRes.headers.get('content-range'));
    return total === null || ahead === null ? null : { rank: ahead + 1, total };
  } catch {
    return null;
  }
}

/**
 * THE PLAYERS JUST AHEAD of `icicles` in a rank, nearest first - who the next race
 * can actually pass. The top of a rank is a wall of seeded 1000s a hundred places
 * away; these are one good finish away (Paul, 2026-09-21). The board's order,
 * reversed, from your icicles up. Empty when nobody is ahead, or the network is not.
 */
export async function fetchRankAhead(tier: number, icicles: number, n = 2): Promise<RankEntry[]> {
  const q = new URLSearchParams({
    select: 'user_id,icicles,seeded,players(display_name)',
    tier: `eq.${tier}`,
    icicles: `gt.${Math.round(icicles)}`,
    order: 'icicles.asc,seeded.desc,user_id.desc',
    limit: String(n + 1), // one spare: your own seeded row can be among them, and is dropped by the caller
  });
  const { rows } = await restGetResult(`gp_ladder?${q}`);
  return rows.map((r) => ({ userId: r.user_id, name: playerNameOf(r), icicles: r.icicles, played: !r.seeded }));
}

// A first visit to Grand Prix by someone the server has already placed (0047):
// their ladder starts at that seed. Once - any stored ladder, of any age, means
// they have started, and a seed never overwrites what somebody earned. Resolves
// true when a ladder was adopted, so the menu can repaint. A dev preview
// (?icicles=) is left alone.
export async function adoptSeed(): Promise<boolean> {
  if (!leaderboardEnabled() || hasStoredLadder() || new URL(location.href).searchParams.has('icicles')) return false;
  const ids = [currentUserId(), `guest:${guestId()}`].filter(Boolean) as string[];
  const q = new URLSearchParams({ select: 'icicles', seeded: 'eq.true', limit: '1' });
  q.append('user_id', `in.(${ids.map((id) => `"${id}"`).join(',')})`);
  const { rows } = await restGetResult(`gp_ladder?${q}`);
  if (!rows.length || hasStoredLadder()) return false; // a race may have finished while this was in flight
  saveLadder(seededLadder(Number(rows[0].icicles)));
  return true;
}

