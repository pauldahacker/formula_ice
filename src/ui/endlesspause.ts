// THE PAUSE PANEL IN ENDLESS (Paul, 2026-12-21: "the pause menu is the same in endless and in the other modes, with
// leaderboards and all, change it"). The game's panel (ui/ui.ts) is survival's here: a name to enter, medals, a board
// of other players. None of it is this mode's: nothing is sent, and there is no board. So those are hidden
// (style.css, body.endless-mode .pause) and this stands in their place: THE RUN SO FAR, in the end screen's own
// language (ui/endlessend.ts): the score and a bar each for distance, close calls and drifts, against the best ever
// done of each, and the coins it is worth so far. Continue and Restart are the game's own buttons.
// `&pause=b` is the plain one (the score and the best in words, no bars), kept while he picks between the two.
import { rowsOf, barOf, shown } from '../sim/endlessstats';
import type { RunStats, Bar, Row } from '../sim/endlessstats';
import { coinsFor, coinParts } from '../sim/endlessperks';
import { loadEndless, boostsNow } from '../data/endlesssave';
import { COIN } from './stagetext';

const num = (n: number) => Math.round(n).toLocaleString('en-US');
const bar = (b: Bar) => `<div class="en-bar${b.isBest ? ' best' : ''}" style="--w:${(b.fill * 100).toFixed(1)}%;--d:0s"><i></i>${b.mark === null ? '' : `<u style="left:${(b.mark * 100).toFixed(1)}%"></u>`}</div>`;
const versus = (b: Bar, id?: Row['id']) => (b.isBest ? '<em class="en-new">New best!</em>' : `<em>Best ${id ? shown(id, b.best) : num(b.best)}</em>`);

export function createEndlessPause(): { set(state: Omit<RunStats, 'metres'>, metres: number): void } {
  const el = document.createElement('div');
  const plain = new URLSearchParams(location.search).get('pause') === 'b';
  el.className = 'en-pause' + (plain ? ' en-pause-plain' : '');
  let state: Omit<RunStats, 'metres'> | null = null, metres = 0;
  const paint = () => {
    if (!state) return;
    const panel = document.querySelector('.pause'); // the game's panel may be built after this HUD
    if (!el.parentElement) panel?.insertBefore(el, panel.querySelector(':scope > .pause-name-row, :scope > .pause-middle'));
    const run: RunStats = { ...state, metres };
    const { bests } = loadEndless(), coins = coinsFor(run, boostsNow()), total = barOf(Math.round(run.score), bests.score);
    el.innerHTML =
      `<div class="en-total"><span>Score so far</span><b>${num(run.score)}</b>${versus(total)}${plain ? '' : bar(total)}</div>` +
      (plain
        ? `<div class="en-pause-line">${num(run.metres)} m - ${shown('fastS', run.fastS)} at high speed - ${num(run.closeCalls)} close calls - ${num(run.drifts)} drifts</div>`
        : `<div class="en-rows">${rowsOf(run, bests, coins, coinParts(run, boostsNow())).map((r) => `<div class="en-row"><span class="en-row-name">${r.name}</span><b class="en-row-val">${shown(r.id, r.value)}</b>${versus(r, r.id)}${bar(r)}</div>`).join('')}</div>`) +
      `<div class="en-pause-coins">${COIN}<i class="st-plus">+${num(coins)}</i><small>so far</small></div>`;
  };
  // Painted when the panel opens, not every frame: the run stands still behind it.
  new MutationObserver(() => { if (document.body.classList.contains('is-paused')) paint(); }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  return { set(s, m) { state = s; metres = m; } };
}
