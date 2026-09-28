// The menu's RANK BOARD: the players holding one rank, by icicles (Paul,
// 2026-09-18). It sits under the rank tile (ui/ranktile.ts) and follows its
// arrows, so paging to Glacier shows who is at Glacier.
//
// TWO PARTS (Paul, 2026-09-21). The top thirty SCROLL, as time trial's board does.
// Under them, pinned, is what the next race is about: THE TWO PLAYERS JUST AHEAD OF
// YOU and your own row, with their places. The top of a rank is seeded 1000s a
// hundred places off; "127th 983, 128th 981, you 980" is somebody to pass tonight.
// When you are IN the thirty, your neighbours are the rows above yours, so the foot
// is empty and the list is scrolled to you instead.
//
// It used to show "as many rows as fit, and always you", trimming rows to the
// height it was given. On a short slot that height was 0 and it trimmed to the top
// player and you, both clipped out of sight. A list that scrolls over a foot that
// does not has no such arithmetic to get wrong.
//
// The rows are time trial's (.tov-row, ui/boardhtml.ts), so the two modes' panels
// read alike. Server data (net/gpboard.ts): it says so when it cannot be reached
// rather than showing an empty rank, and a player who has never finished a race
// online is simply not on it yet.
import { fetchRankAhead, fetchRankBoard, fetchRankStanding } from '../net/gpboard';
import type { RankEntry } from '../net/gpboard';
import { currentUserId, guestId } from '../net/identity';
import { rowHtml } from './boardhtml';
import { TIERS } from '../sim/raceladder';

const ROWS = 30; // the scrolling part. Not more: past here a rank's top is names that have never raced
const AHEAD = 2;
// The panel repaints on every track hover and the tile reports its rank each time,
// so without this the menu fired three requests per tile the mouse crossed. A rank's
// board is good for a minute; your own place in it, for as long as your icicles are.
const FRESH_MS = 60_000;
type Answer = { at: number; icicles: number; board: Awaited<ReturnType<typeof fetchRankBoard>>; standing: Awaited<ReturnType<typeof fetchRankStanding>>; ahead: RankEntry[] };

export type RankBoard = {
  el: HTMLElement;
  /** Show `tier`'s board. `mine`: your held rank and icicles, so your row can be marked and placed. */
  show(tier: number, mine: { tier: number; icicles: number }): void;
};

export function createRankBoard(): RankBoard {
  const el = document.createElement('div');
  el.className = 'rank-board';
  el.innerHTML = `<div class="rp-section-title"></div><div class="tov-rows rank-board-rows"></div><div class="rank-board-foot"></div>`;
  const titleEl = el.querySelector('.rp-section-title') as HTMLElement;
  const rowsEl = el.querySelector('.rank-board-rows') as HTMLElement;
  const footEl = el.querySelector('.rank-board-foot') as HTMLElement;
  let token = 0; // an older rank's slower fetch must not overwrite a newer one
  const cache = new Map<number, Answer>();
  // Placed by their time-trial pace, never raced here: shown, and shown as that (.seeded is quieter).
  const row = (rank: number, e: RankEntry, isMe: boolean, cls = '') =>
    rowHtml(rank, e.name, String(e.icicles), isMe).replace('class="tov-row', `class="tov-row${e.played ? '' : ' seeded'}${cls}`);

  return {
    el,
    show(tier, mine) {
      const t = ++token;
      titleEl.textContent = `${TIERS[tier].name} players`;
      const me = new Set([currentUserId(), `guest:${guestId()}`].filter(Boolean) as string[]);
      const paint = ({ board, standing, ahead }: Answer) => {
        footEl.innerHTML = '';
        if (!board.reachable || !board.entries.length) {
          rowsEl.innerHTML = `<div class="tov-empty">${board.reachable ? 'Nobody here yet' : 'Board unavailable'}</div>`;
          return;
        }
        // Your own SEEDED row is left off: it is where your time-trial pace puts you, not where
        // you stand, and beside your tile it read as being in two places at once (Paul).
        const shown = board.entries.filter((e) => e.played || !me.has(e.userId));
        el.style.setProperty('--lb-rank-w', `${String(Math.max(standing?.rank ?? 0, shown.length)).length * 9 + 8}px`);
        rowsEl.innerHTML = shown.map((e, i) => row(i + 1, e, me.has(e.userId))).join('');
        const mineEl = rowsEl.querySelector<HTMLElement>('.tov-row.me');
        if (mineEl) {
          // In the thirty: bring your row (and so the rows you are chasing) into view.
          rowsEl.scrollTop = Math.max(0, mineEl.offsetTop + mineEl.offsetHeight - rowsEl.clientHeight);
          return;
        }
        if (!standing || standing.rank <= shown.length) return;
        // Nearest first from the server; shown furthest first, so the foot reads down to you.
        const chase = ahead.filter((e) => !me.has(e.userId)).slice(0, AHEAD);
        footEl.innerHTML =
          chase.map((e, i) => row(standing.rank - 1 - i, e, false, i ? ' far' : '')).reverse().join('') +
          rowHtml(standing.rank, 'you', String(mine.icicles), true);
      };
      const held = cache.get(tier);
      if (held && Date.now() - held.at < FRESH_MS && held.icicles === mine.icicles && held.board.reachable) {
        paint(held);
        return;
      }
      rowsEl.innerHTML = `<div class="tov-empty">Loading...</div>`;
      footEl.innerHTML = '';
      const own = tier === mine.tier; // another rank's board has no place for you on it
      void Promise.all([fetchRankBoard(tier, ROWS), own ? fetchRankStanding(tier, mine.icicles) : null, own ? fetchRankAhead(tier, mine.icicles, AHEAD) : []]).then(([board, standing, ahead]) => {
        const answer = { at: Date.now(), icicles: mine.icicles, board, standing, ahead };
        cache.set(tier, answer);
        if (t === token) paint(answer);
      });
    },
  };
}
