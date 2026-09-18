// Grand Prix's side of the slot beside the track grid, where time trial shows its
// board. TWO PANELS, not one (Paul, 2026-09-18), each its own frame:
//
// ON TOP, THE HOVERED TRACK: its name, in the face time trial's panel names it in,
// and YOUR RECORD there (sim/racestats.ts) - best finish, best race time, wins,
// and the icicles the track has been worth. It was three medals (3rd, 2nd, 1st):
// packs are drawn to be beaten now, so most players hold gold on a track the first
// time they drive it, and the row had nothing left to say. A locked track keeps
// the rows, with a padlock for each value, so the panel never changes size.
//
// UNDER IT, YOUR RANK: the tile (ui/ranktile.ts, shared with the race's end
// screen) and the RANK BOARD (ui/rankboard.ts) - the players holding that rank,
// by icicles. The tile's arrows page the board with it. The frame is the rank's
// colour and the tile inside it is unframed: a framed tile in a framed panel was
// a box in a box, which is what the end screen had before it was fixed.
import type { TrackDef } from '../data/tracks';
import { displayName } from '../data/tracks';
import { loadLadder, raceGate, raceStats } from '../data/racemode';
import { tierOf, rankOf, points } from '../sim/raceladder';
import { createRankTile } from './ranktile';
import { createRankBoard } from './rankboard';
import { TIERS } from '../sim/raceladder';
import { iconLock } from './icons';

export type RatingPanel = { el: HTMLElement; show(track: TrackDef): void };

// Small menus hide the panel entirely (style.css), so the rank rides in the
// mode note's place instead: emblem, rank, icicles.
export function rankChipHtml(): string {
  const ladder = loadLadder();
  const t = tierOf(ladder.rating, rankOf(ladder));
  return `<b>${t.name}</b><span>${points(ladder.rating)} icicles</span>`;
}

const place = (n: number) => (n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`);
const raceClock = (ms: number) => `${Math.floor(ms / 60000)}:${((ms % 60000) / 1000).toFixed(2).padStart(5, '0')}`;
// tov-rows: the board's own rows, so the panel reads as time trial's does.
const row = (label: string, value: string, cls = '') =>
  `<div class="tov-row tov-goal"><span></span><span class="tov-name">${label}</span><span class="tov-time ${cls}">${value}</span></div>`;

export function createRatingPanel(): RatingPanel {
  const el = document.createElement('div');
  el.className = 'rating-panel';
  el.innerHTML =
    `<div class="rp-panel rp-track"><div class="tov-title"></div><div class="tov-ladder rp-record-rows"></div></div>` +
    `<div class="rp-panel rp-rank"></div>`;
  const rankEl = el.querySelector('.rp-rank') as HTMLElement;
  const board = createRankBoard();
  let mine = { tier: 0, icicles: 0 };
  const tile = createRankTile((viewed) => {
    rankEl.className = `rp-panel rp-rank tier-${TIERS[viewed].name.toLowerCase()}`;
    board.show(viewed, mine);
  });
  rankEl.append(tile.el, board.el);
  const titleEl = el.querySelector('.tov-title') as HTMLElement;
  const rowsEl = el.querySelector('.rp-record-rows') as HTMLElement;

  function show(track: TrackDef) {
    const ladder = loadLadder();
    mine = { tier: rankOf(ladder), icicles: points(ladder.rating) }; // before the tile, which reports to the board
    tile.show(ladder.rating, mine.tier);
    titleEl.textContent = displayName(track);
    // A LOCKED TRACK KEEPS THE SAME FOUR ROWS, a padlock where each value would be
    // (Paul): the panel is the same size whatever is hovered, so the rank panel under
    // it does not jump as the mouse crosses the grid. What opens it is said on the
    // tile and, on a click, in the menu's subtitle.
    if (raceGate(track, ladder)) {
      const lock = `<span class="rp-lock">${iconLock}</span>`;
      rowsEl.innerHTML = ['best finish', 'best race', 'wins', 'icicles won here'].map((label) => row(label, lock)).join('');
      return;
    }
    // '-' for what has not happened yet: a track never raced has a record to set, not an empty panel.
    const s = raceStats(track.url, ladder);
    rowsEl.innerHTML =
      row('best finish', s.bestPos ? place(s.bestPos) : '-', s.bestPos === 1 ? 'rp-first' : '') +
      row('best race', s.bestMs ? raceClock(s.bestMs) : '-') +
      row('wins', s.races ? `${s.wins} of ${s.races}` : '-') +
      row('icicles won here', s.races ? `${s.icicles > 0 ? '+' : ''}${s.icicles}` : '-', s.icicles > 0 ? 'rp-up' : s.icicles < 0 ? 'rp-down' : '');
  }

  return { el, show };
}
