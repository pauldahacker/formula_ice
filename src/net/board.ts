// Building the rows the HUD and the pause panel actually render: the top of the
// board, the window around your own time, Professor Ice's row spliced in at the
// right place, and the rival mark.
//
// Kept together because they are one job. insertTrainer and markRival are only
// correct against a list already in time order, and both board builders below
// rely on that - separating them would let a caller do it out of order.
import { trackSlug, restGetPaged, playerNameOf } from './rest';
import { currentUserId } from './identity';
import type { LeaderboardEntry } from './leaderboard';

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
export function insertTrainer(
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
export function markRival(rows: LeaderboardRow[]): void {
  const trainerRow = rows.find((r) => r.isTrainer);
  if (trainerRow) {
    trainerRow.isRival = true;
    return;
  }
  const i = rows.findIndex((r) => r.isUser);
  if (i > 0) rows[i - 1].isRival = true;
}
