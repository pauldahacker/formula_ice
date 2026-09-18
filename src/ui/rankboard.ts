// The menu's RANK BOARD: the players holding one rank, by icicles (Paul,
// 2026-09-18). It sits under the rank tile (ui/ranktile.ts) and follows its
// arrows, so paging to Glacier shows who is at Glacier. Your own row is marked,
// and added at the foot with its place when you are not among the rows shown.
//
// The rows are time trial's (.tov-row, ui/boardhtml.ts), so the two modes' panels
// read alike. Server data (net/gpboard.ts): it says so when it cannot be reached
// rather than showing an empty rank, and a player who has never finished a race
// online is simply not on it yet.
import { fetchRankBoard, fetchRankStanding } from '../net/gpboard';
import { currentUserId, guestId } from '../net/identity';
import { rowHtml } from './boardhtml';
import { TIERS } from '../sim/raceladder';

const ROWS = 8; // what the panel has room for; the foot row is your own
// The panel repaints on every track hover and the tile reports its rank each time,
// so without this the menu fired three requests per tile the mouse crossed. A rank's
// board is good for a minute; your own place in it, for as long as your icicles are.
const FRESH_MS = 60_000;
type Answer = { at: number; icicles: number; board: Awaited<ReturnType<typeof fetchRankBoard>>; standing: Awaited<ReturnType<typeof fetchRankStanding>> };

export type RankBoard = {
  el: HTMLElement;
  /** Show `tier`'s board. `mine`: your held rank and icicles, so your row can be marked and placed. */
  show(tier: number, mine: { tier: number; icicles: number }): void;
};

export function createRankBoard(): RankBoard {
  const el = document.createElement('div');
  el.className = 'rank-board';
  el.innerHTML = `<div class="rp-section-title"></div><div class="tov-rows rank-board-rows"></div>`;
  const titleEl = el.querySelector('.rp-section-title') as HTMLElement;
  const rowsEl = el.querySelector('.rank-board-rows') as HTMLElement;
  let token = 0; // an older rank's slower fetch must not overwrite a newer one
  const cache = new Map<number, Answer>();

  return {
    el,
    show(tier, mine) {
      const t = ++token;
      titleEl.textContent = `${TIERS[tier].name} players`;
      const me = new Set([currentUserId(), `guest:${guestId()}`].filter(Boolean) as string[]);
      const paint = ({ board, standing }: Answer) => {
        if (!board.reachable) {
          rowsEl.innerHTML = `<div class="tov-empty">Board unavailable</div>`;
          return;
        }
        if (!board.entries.length) {
          rowsEl.innerHTML = `<div class="tov-empty">Nobody here yet</div>`;
          return;
        }
        // Your own SEEDED row is left off: it is where your time-trial pace puts you, not where
        // you stand, and beside your tile it read as being in two places at once (Paul).
        const shown = board.entries.filter((e) => e.played || !me.has(e.userId));
        rowsEl.style.setProperty('--lb-rank-w', `${String(standing?.rank ?? ROWS).length * 9 + 8}px`);
        // Placed by their time-trial pace, never raced here: shown, and shown as that (.seeded is quieter).
        let html = shown
          .map((e, i) => rowHtml(i + 1, e.name, String(e.icicles), me.has(e.userId)).replace('class="tov-row', e.played ? 'class="tov-row' : 'class="tov-row seeded'))
          .join('');
        // Your own rank, and you are below what is shown: your row, with its place.
        if (standing && !shown.some((e) => me.has(e.userId)) && standing.rank > shown.length) {
          html += `<div class="tov-gap"></div>` + rowHtml(standing.rank, 'you', String(mine.icicles), true);
        }
        rowsEl.innerHTML = html;
        // AS MANY AS FIT, AND ALWAYS YOU. The panel's height is whatever the menu leaves
        // it, and rows that do not fit are clipped from the BOTTOM - which is where your
        // own row is. So the board gives up rows from just above the foot until it fits.
        const rows = () => [...rowsEl.querySelectorAll<HTMLElement>('.tov-row')];
        while (rowsEl.scrollHeight > rowsEl.clientHeight + 1) {
          const spare = rows().filter((r) => !r.classList.contains('me'));
          if (spare.length <= 1) break;
          spare[spare.length - 1].remove();
        }
      };
      const held = cache.get(tier);
      if (held && Date.now() - held.at < FRESH_MS && held.icicles === mine.icicles && held.board.reachable) {
        paint(held);
        return;
      }
      rowsEl.innerHTML = `<div class="tov-empty">Loading...</div>`;
      void Promise.all([fetchRankBoard(tier, ROWS), tier === mine.tier ? fetchRankStanding(tier, mine.icicles) : null]).then(([board, standing]) => {
        const answer = { at: Date.now(), icicles: mine.icicles, board, standing };
        cache.set(tier, answer);
        if (t === token) paint(answer);
      });
    },
  };
}
