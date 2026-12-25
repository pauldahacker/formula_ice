// Endless's rank, drawn (rules: sim/endlessranks.ts; Paul picked the places from pictures, 2026-12-25): the whole ladder in the menu's
// panel on the right, where the five bests stood; where a window has no room for that panel, the rank alone in the band (its bottom
// left corner on a phone's side; the stylesheet shows one or the other); and beside the score at the end of a run (ui/rankup.ts).
// NO SUMS TO DO: it said "27,600 to Blizzard", "which for people who dont like maths doesnt really make sense" (same day). What
// is needed is said whole ("Blizzard at 120,000"), and in the panel, which stands far from the best score, over that score.
import { RANKS, standingOf } from '../sim/endlessranks';
import type { RankId, Standing } from '../sim/endlessranks';

const num = (n: number) => n.toLocaleString('en-US');
export const badge = (id: RankId, extra = '') => `<i class="rk-badge ${id} ${extra}"></i>`;
/** `from`: where the bar was before this run, on the end screen, which grows it from there. */
const bar = (s: Standing, from = s.share) => `<div class="rk-bar"><i style="--w:${(s.share * 100).toFixed(1)}%;--w0:${(from * 100).toFixed(1)}%"></i></div>`;

/** Badge, name, bar, and what the next rank asks. `share`: how full the bar ends, when it is not the rank's own. */
export function rankChip(s: Standing, cls = 'st-rank', from?: number, share = s.share): string {
  return `<div class="${cls}">${badge(s.rank.id)}<div class="rk-in"><b>${s.rank.name}</b>${bar({ ...s, share }, from)}<span>${s.next ? `${s.next.name} at ${num(s.next.from)}` : 'Top rank'}</span></div></div>`;
}
/** The panel's: the ladder, the top rank on top, the one held lit and open, those behind it ticked in green. */
export function rankLadder(best: number): string {
  const s = standingOf(best);
  const row = (i: number) => {
    const r = RANKS[i], on = i === s.index;
    return `<div class="rk-row${on ? ' on' : i < s.index ? ' had' : ''}">${badge(r.id)}<span>${r.name}</span>` +
      (on ? `<div class="rk-to">${bar(s)}<span>Best<em> score</em> <b>${num(Math.round(best))}</b>${s.next ? ` / ${num(s.next.from)}` : ''}</span></div>` : `<b>${num(r.from)}</b>`) + '</div>';
  };
  return `<div class="tov-title">Your rank</div><div class="rk-list">${RANKS.map((_, i) => row(i)).reverse().join('')}</div>`;
}
