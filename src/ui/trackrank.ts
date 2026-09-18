// The rank row of a track tile: your standing on the board for a track you have
// a result on, or the size of the field when you have none. One row, two modes,
// one component - split from tracktile.ts because it is the tile's only
// network, and the tile itself is a drawing with labels.
//
// The row is ALWAYS appended, even empty: tiles must be the same height whether
// or not they carry a rank, or the ones that do push their medals off the tile.
//
// No time means no rank - but blank is a waste of the one line on the tile that
// could say something about the track rather than the player. A dash says they
// are not on the board; it does not say that 5,229 other people are, which is
// the part that makes an unraced track look worth racing. The same number is the
// rank line's denominator once they do have a time, so the row keeps meaning the
// same thing across a first lap. Reusing the row rather than adding one matters:
// a fourth line on a 105px tile (three columns on a 375px phone) comes straight
// out of the drawing - measured, it took .track-thumb from 20px to 5px.
//
// Survival's row mirrors time trial's exactly. It used to carry "lap X", which
// the medal strip already says; where the distance PUTS you is the one thing on
// the tile nothing else answered.
//
// Every fetch is deferred like the thumbnail and the medals - one query per
// tile, none of it racing the paint. Blank rather than "0 players" on an empty
// or unreachable board: an empty board is not a selling point, and offline is
// not a fact about the track. Compact above a thousand - the full "5,229
// players" wraps inside a 105px tile, and a wrap costs the drawing exactly as a
// fourth line would.
//
// A LOCKED tile (unlocks.ts) gets the reserved row and no request at all:
// nothing about the field is worth a fetch for a map the player cannot open.
import type { TrackDef } from '../data/tracks';
import type { SavedRecord } from '../data/records';
import type { SurvivalBest } from '../data/survivalrecords';
import { fetchFieldSize, fetchMyStanding } from '../net/leaderboard';
import { fetchSurvivalStanding, fetchSurvivalFieldSize } from '../net/survivalboard';
import { afterLoad } from '../core/afterload';

export function appendRankRow(
  host: HTMLElement,
  track: TrackDef,
  o: { survival: boolean; locked: boolean; record: SavedRecord | null; svBest: SurvivalBest | null }
): void {
  const rank = document.createElement('span');
  rank.className = 'track-rank';
  host.append(rank);
  if (o.locked) return;
  const version = track.version ?? 1;
  const standing = (s: { rank: number; total: number } | null) => {
    if (s) rank.textContent = `#${s.rank} / ${s.total}`;
  };
  const field = (n: number | null | undefined) => {
    if (!n) return;
    const count = n >= 1000 ? `${(n / 1000).toFixed(1)}k` : `${n}`;
    rank.textContent = `${count} player${n === 1 ? '' : 's'}`;
  };
  if (o.survival) {
    if (o.svBest && o.svBest.metres > 0) void fetchSurvivalStanding(track.url, version, o.svBest.metres).then(standing);
    else void afterLoad().then(() => fetchSurvivalFieldSize(track.url, version)).then(field).catch(() => {});
  } else if (o.record) {
    void fetchMyStanding(track.url, version, o.record.timeMs).then(standing);
  } else {
    void afterLoad().then(() => fetchFieldSize(track.url, version)).then(field).catch(() => {});
  }
}
