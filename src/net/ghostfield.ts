// A field of real players' laps for the melt race (sim/meltrace.ts): recorded
// laps from people who sit where the player's rating says on the board, so the
// pack is beatable but not a gift.
//
// DIFFERENT PEOPLE MOST RACES. Taking the first laps past the target time gave
// the same four names every race at a given rating (Paul). Now each slice (see
// SPREAD) is a random draw, anyone raced in the last few races set aside while
// others remain. Only the drawn players' ghosts are downloaded - the window
// itself is ids and times.
//
// The ghosts are laps already public on the leaderboard, under the names their
// drivers chose - the same use as racing the rival above you.
import { restGet, trackSlug, leaderboardEnabled, playerNameOf } from './rest';
import { decodeGhost } from './ghostcodec';
import { fetchTimeDistribution } from './leaderboard';
import { currentUserId, guestId } from './identity';
import { PHYSICS_TIMESTEP } from '../core/constants';
import { isRolling, standingLap } from '../sim/racelaunch';
import type { FieldEntry } from '../sim/meltrace';
import { raceMsOf, raceTargets, centreRaceMs, pickByRace } from '../sim/packpick';
import { dealPack } from '../sim/racedirector';

// THE SPREAD. A single narrow band gave a pack within a few tenths of each other,
// so the running order barely moved (Paul). The window is split into one slice
// per ghost, from faster than the rating to slower than it, and one ghost is
// drawn from each: there is always someone clearly ahead and someone clearly
// behind. The window is cut in LAP TIME, not percentiles - the middle of a
// 6,000-player board packs 36 percentiles into half a second, which slicing by
// share turned back into a tight pack (measured: 16.60s to 17.10s).
const SPREAD = 0.06; // the window reaches this share of the target lap time either side of it
// A NEWCOMER'S FIRST RACES reach much further on the SLOW side (Paul): the slices
// stay equal, so one cube is a little faster than the target, one is about level,
// and three are strung out behind it, each clearly slower than the last. Someone
// who has never driven the game has cubes to catch and pass all race, and is as
// good as certain not to finish last on the road - the two melt-outs already kept
// them off the bottom of the RESULT, but watching cubes melt is not overtaking.
export const NEWCOMER_SLOW_SPREAD = 0.08; // was 0.2: strung out 4-8s apart by the finish, alone (2026-11-30)
const SLICE_ROWS = 200;
const PER_SLICE = 3; // usable laps kept per slice, for the pick by race time (sim/packpick.ts)
// CAPS, so a thin slice cannot turn into a stampede. At the fast end of a busy
// board most rows are laps driven from the rolling restart, which are filtered
// out here, and a search that just kept walking the slice fired 142 requests and
// took 25 seconds at Blizzard pace (measured) - the game sat on its loading
// screen the whole time (Paul). A slice now looks at CANDIDATES rows in batches
// of BATCH, and every slice is searched at once.
const CANDIDATES = 24;
const BATCH = 8;
// ALWAYS A FULL GRID (Paul: the better your rank, the fewer cubes you raced). At
// the fast end most laps are rolling-start ones and are refused, so a slice's 24
// candidates could all fail, and the one spare batch each empty seat then got
// usually failed too: measured at Ice pace on track2, packs of 3 and 4 where 5
// were asked for. So a short grid now looks FURTHER OUT in lap time, a ring at a
// time, skipping everyone already looked at, until it is full. Bounded: each ring
// is a handful of requests, and a board that truly has nobody left stops it.
const WIDEN = [2, 3.5, 6]; // x SPREAD either side of the target
const WIDEN_BATCHES = 4; // per ring

type Row = { user_id: string; time_ms: number };

export async function fetchEntryField(
  mapUrl: string,
  trackVersion: number,
  percentile: number,
  n: number,
  avoid: string[] = [],
  slowSpread = SPREAD,
  laps = 3
): Promise<FieldEntry[]> {
  if (!leaderboardEnabled()) return [];
  const times = await fetchTimeDistribution(mapUrl, trackVersion);
  if (!times.length) return [];
  const at = (p: number) => times[Math.min(times.length - 1, Math.max(0, Math.floor(times.length * p)))];
  const me = new Set([currentUserId(), `guest:${guestId()}`].filter(Boolean) as string[]);
  const base = { track_slug: `eq.${trackSlug(mapUrl)}`, track_version: `eq.${trackVersion}` };
  const target = at(percentile);
  const from = Math.round(target * (1 - SPREAD));
  const to = Math.round(target * (1 + slowSpread));

  const recent = new Set(avoid);
  const seen = new Set<string>(); // everyone whose ghost has been looked at, usable or not
  const shuffle = <T,>(xs: T[]) => {
    for (let i = xs.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [xs[i], xs[j]] = [xs[j], xs[i]];
    }
    return xs;
  };
  // Each slice is its own query: one query over the whole window stopped at
  // SLICE_ROWS fastest-first on a busy board and left the slow slices empty.
  const slice = async (lo: number, hi: number): Promise<Row[]> => {
    const q = new URLSearchParams({ select: 'user_id,time_ms', ...base, time_ms: `gte.${Math.round(lo)}`, order: 'time_ms.asc', limit: String(SLICE_ROWS) });
    q.append('time_ms', `lte.${Math.round(hi)}`);
    return ((await restGet(`scores?${q}`)) as Row[]).filter((r) => !me.has(r.user_id));
  };

  // Slice s of n, fastest first, widening into its neighbours if it is empty;
  // fresh faces before the recently raced.
  const w = (to - from) / n;
  const searched = await Promise.all(
    Array.from({ length: n }, async (_, s) => {
      let pool: Row[] = [];
      for (const grow of [0, w, 2 * w]) {
        pool = await slice(from + w * s - grow, from + w * (s + 1) + grow);
        if (pool.length) break;
      }
      const order = [...shuffle(pool.filter((r) => !recent.has(r.user_id))), ...shuffle(pool.filter((r) => recent.has(r.user_id)))];
      const rest = order.slice(0, CANDIDATES);
      return { got: await usableUpTo(rest, base, BATCH, seen, PER_SLICE), rest };
    })
  );

  // Every usable lap found, once (two slices can land on one player at the seams), chosen on its RACE.
  const cands = [...new Map(searched.flatMap((x) => x.got).map((e) => [e.userId!, { e, timeMs: e.timeMs, raceMs: raceMsOf(e, laps) }])).values()];
  const targets = raceTargets(centreRaceMs(target, cands), n, SPREAD, slowSpread);
  const out: FieldEntry[] = pickByRace(cands, targets).map((c) => c.e);
  const taken = new Set<string>(out.map((e) => e.userId!));
  // A slice whose candidates were all rolling-start laps leaves a gap; fill it
  // from what the other slices did not use, so the grid still fills up.
  if (out.length < n) {
    const spare = shuffle(searched.flatMap((x) => x.rest).filter((r) => !taken.has(r.user_id)));
    for (const got of await Promise.all(
      Array.from({ length: n - out.length }, (_, i) => firstUsable(spare.slice(i * BATCH, (i + 1) * BATCH), base, BATCH, seen))
    )) {
      if (got && !taken.has(got.userId!)) {
        taken.add(got.userId!);
        out.push(got);
      }
    }
  }
  for (const k of WIDEN) {
    if (out.length >= n) break;
    const ring = shuffle((await slice(target * (1 - SPREAD * k), target * (1 + Math.max(slowSpread, SPREAD) * k))).filter((r) => !taken.has(r.user_id) && !seen.has(r.user_id)));
    for (let b = 0; b < WIDEN_BATCHES && out.length < n && b * BATCH < ring.length; b++) {
      // One batch at a time: each may seat several, and the next is only needed if it did not.
      for (const got of await usableIn(ring.slice(b * BATCH, (b + 1) * BATCH), base, seen)) {
        if (out.length >= n || taken.has(got.userId!)) continue;
        taken.add(got.userId!);
        out.push(got);
      }
    }
  }
  // A last resort for a thin board: anyone at all, so the grid is never empty.
  if (!out.length) {
    const q = new URLSearchParams({ select: 'user_id,time_ms', ...base, order: 'time_ms.asc', limit: String(SLICE_ROWS) });
    const any = ((await restGet(`scores?${q}`)) as Row[]).filter((r) => !me.has(r.user_id));
    for (const got of await Promise.all(shuffle(any).slice(0, n).map((r) => firstUsable([r], base, 1, seen)))) {
      if (got && !taken.has(got.userId!)) {
        taken.add(got.userId!);
        out.push(got);
      }
    }
  }
  // Laps 2 and 3 dealt so the race changes hands (sim/racedirector.ts). Grid order: slowest to fastest, as before.
  dealPack(out, [...new Set([...cands.map((c) => c.e), ...out])], out.length === n ? targets : null, laps);
  return out.sort((a, b) => a.timeMs - b.timeMs);
}

// Every whole, standing-start lap among these candidates, in one request.
async function usableIn(rows: Row[], base: Record<string, string>, seen: Set<string>): Promise<FieldEntry[]> {
  const ids = rows.map((r) => r.user_id);
  if (!ids.length) return [];
  for (const id of ids) seen.add(id);
  const q = new URLSearchParams({ select: 'user_id,time_ms,players(display_name),ghosts(blob)', ...base });
  q.append('user_id', `in.(${ids.map((id) => `"${id}"`).join(',')})`);
  const fetched = await restGet(`scores?${q}`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- PostgREST rows, as restGet types them
  const byId = new Map<string, any>(fetched.map((r) => [String(r.user_id), r]));
  const out: FieldEntry[] = [];
  for (const id of ids) {
    const r = byId.get(id);
    if (!r?.ghosts?.blob) continue;
    let recording;
    try {
      recording = decodeGhost(r.ghosts.blob);
    } catch {
      continue; // a blob that will not decode is simply not a candidate
    }
    // One frame per physics step (as fetchGhostFor): half the lap's steps is the floor for "the whole lap".
    if (recording.frames.length < (r.time_ms / 1000 / PHYSICS_TIMESTEP) * 0.5) continue;
    // A rolling-restart lap is at full speed from its first frame; it is given the launch it
    // skipped (sim/racelaunch.ts) rather than refused, or the fast end of the board has no pack.
    const rolling = isRolling(recording);
    out.push({ userId: id, name: playerNameOf(r), timeMs: r.time_ms, recording: rolling ? standingLap(recording) : recording, flying: rolling ? recording : undefined });
  }
  return out;
}

// Downloads candidates' ghosts a batch at a time until `want` usable ones are in hand.
async function usableUpTo(order: Row[], base: Record<string, string>, batch: number, seen: Set<string>, want: number): Promise<FieldEntry[]> {
  const out: FieldEntry[] = [];
  for (let i = 0; i < order.length && out.length < want; i += batch) out.push(...(await usableIn(order.slice(i, i + batch), base, seen)));
  return out.slice(0, want);
}
const firstUsable = async (order: Row[], base: Record<string, string>, batch: number, seen: Set<string>) => (await usableUpTo(order, base, batch, seen, 1))[0] ?? null;
