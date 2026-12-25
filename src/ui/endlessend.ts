// THE END OF AN ENDLESS RUN (rules: sim/endlessstats.ts; Paul, 2026-12-21: "i hate the end screen... visual stats of
// the last game, maybe as horizontal bars filling up more or less depending on the best score of the metric, focusing
// on cash [earned] for each, total cash earned, and points"). The score, then a bar per thing that scored (road, close
// calls, drifts) measured against the best ever done of it, with the points it scored and the coins those are, then the
// coins earned and the wallet, home and Retry. NO UPGRADES HERE: they live on the home menu with the cosmetics.
// THE BAND, picked from three stills of the real page (the others: the coins as the headline, a panel docked on the
// right): the score on top, the bars in the middle, the coins and the buttons in a band along the bottom, which is
// the stage end's language (dev/racestage.ts). NO HEADLINE: "Shattered!" and "Into the abyss!" stood over the score and are
// gone (Paul, 2026-12-25: "remove... completely"). ONE POINTER TO THE MENU, for a newcomer who can afford their first upgrade and
// has never bought anything (Paul, 2026-12-25: "a small 'Upgrade your ice cube' on top of menu, to appear for newcomers
// whenever they have enough cash"): over the home button, once the coins have landed; gone for good after a first purchase. Styles: style.css (.en-end*).
import { rowsOf, barOf, shown } from '../sim/endlessstats';
import type { RunStats, Bar, Row } from '../sim/endlessstats';
import { shopIsNews } from '../data/endlesssave';
import type { Paid } from '../data/endlesssave';
import { menuPath } from '../data/racemode';
import { COIN } from './stagetext';
import { iconHome } from './icons';
import { rankAtEnd, aimRankUp, UP_S } from './rankup';
import { playSound } from '../audio/oneshots';

const num = (n: number) => Math.round(n).toLocaleString('en-US');
// ONE BAR AT A TIME, EACH LANDING ON A PUNCH, THEN THE COINS CLINK (Paul, 2026-12-22: "punch-05 to be used for each
// horizontal bar reaching the completed value, that would be satisfying"; "clinking-coins should be used when we receive
// money on the end-screens"; "no overlapping sounds that would sound weird played together"). The bars all ran at once,
// 0.12s apart: five one-second punches on top of each other. Now each fills in FILL_S and the next starts when it has
// landed; an empty bar takes no turn and no punch. The first waits START_S: the final blow, or the swoosh of a fall, has
// ended by then. THE BAR ITSELF CALLS ITS PUNCH, the frame its fill ends (`animationend`), and the coins clink as the coins
// pop (`animationstart`). They were timers set beside the animations and the two clocks came apart: "they play way too
// early and dont wait for each bar to reach the top" (Paul, same day).
// THE SCORE'S BAR RIDES A RISER of its own (his clip, same day: "make sure it happens on the hit like the others"): the clip
// builds and hits 1.70s in, so it starts WITH the bar, SCORE_FILL_S before that hit (HEAD, audio/oneshots.ts: 0.8), and the
// two arrive together. Its tail is gone 0.4s later, before the first row's punch.
const START_S = 1.0, SCORE_FILL_S = 0.9, FILL_S = 0.45, COINS_AFTER_S = 0.4;
// The fill grows from nothing; the white tick is where the old best stood. `from`, `fill`: when it starts, and how long it takes, in seconds.
const bar = (b: Bar, from: number, fill = FILL_S) =>
  `<div class="en-bar${b.isBest ? ' best' : ''}" style="--w:${(b.fill * 100).toFixed(1)}%;--d:${from.toFixed(2)}s;--t:${fill}s"><i${b.fill > 0 ? ' data-lands="1"' : ''}></i>${b.mark === null ? '' : `<u style="left:${(b.mark * 100).toFixed(1)}%"></u>`}</div>`;
const versus = (b: Bar, id?: Row['id']) => (b.isBest ? '<em class="en-new">New best!</em>' : `<em>Best ${id ? shown(id, b.best) : num(b.best)}</em>`);

export function createEndlessEnd(root: HTMLElement): { show(run: RunStats, paid: Paid, onRetry: () => void): void; /** Left: what was still to sound is dropped. */ quiet(): void } {
  const el = document.createElement('div');
  el.className = 'en-end';
  root.appendChild(el);
  let retry = () => {};
  let sounding = false, paidOut = false, riser: (() => void) | undefined;
  const quiet = () => { sounding = false; riser?.(); riser = undefined; }; // the riser is long: cut, or it would hit over the new run
  el.addEventListener('animationend', (ev) => {
    if (ev.animationName === 'rk-gone' && (ev.target as HTMLElement).matches('.rk-up')) (ev.target as HTMLElement).remove(); // the new rank has been shown
    if (sounding && ev.animationName === 'en-fill' && (ev.target as HTMLElement).closest('.en-row') && (ev.target as HTMLElement).dataset.lands) playSound('punch'); // the rows' bars alone: the score's has its riser (Paul: "i dont expect the score bar to play the sound, only the metrics bar")
  });
  el.addEventListener('animationstart', (ev) => {
    if (sounding && ev.animationName === 'en-fill' && (ev.target as HTMLElement).closest('.en-total') && (ev.target as HTMLElement).dataset.lands) riser = playSound('riser');
    if (sounding && ev.animationName === 'rk-ring') playSound('gate'); // the new badge landing: the chime of a line crossed, alone (the riser is over, the punches have not begun)
    if (sounding && paidOut && ev.animationName === 'en-earn') playSound('coins');
  });
  el.addEventListener('click', (ev) => {
    const b = (ev.target as HTMLElement).closest('button');
    if (b) quiet();
    if (b?.classList.contains('en-retry')) retry();
    if (b?.matches('.en-home, .en-up')) location.href = menuPath() + '?mode=endless';
  });
  return {
    quiet,
    show(run, paid, onRetry) {
      retry = onRetry;
      const total = barOf(Math.round(run.score), paid.bests.score), rows = rowsOf(run, paid.bests, paid.coins, paid.parts);
      // When each bar starts: the score's first, then the rows', each as the one before it lands; an empty one takes no time.
      // A new rank is shown as the score lands, and the rows wait for it (ui/rankup.ts).
      const still = matchMedia('(prefers-reduced-motion: reduce)').matches, rank = rankAtEnd(paid.bests.score, Math.max(paid.bests.score, run.score), START_S, SCORE_FILL_S);
      let clock = START_S;
      const from = [total, ...rows].map((b, i) => { const at = clock; if (b.fill > 0) clock += i ? FILL_S : SCORE_FILL_S + (rank.up ? UP_S : 0); return at; });
      const landed = still ? START_S : clock;
      sounding = true;
      paidOut = paid.coins > 0;
      if (still && paidOut) window.setTimeout(() => sounding && playSound('coins'), (landed + COINS_AFTER_S) * 1000); // reduced motion: nothing moves, so nothing calls
      el.innerHTML =
        `<div class="en-head">` +
        `<div class="en-total"><span>Score</span><b>${num(run.score)}</b>${versus(total)}${bar(total, from[0], SCORE_FILL_S)}</div>${rank.chip}</div>` +
        `<div class="en-rows">` +
        rows.map((r, i) =>
          `<div class="en-row"><span class="en-row-name">${r.name}</span><b class="en-row-val">${shown(r.id, r.value)}</b>${versus(r, r.id)}` +
          `${bar(r, from[i + 1])}${r.detail && `<span class="en-row-pts">${r.detail}</span>`}<span class="en-row-coin">${COIN}<i class="st-plus">+${num(r.coins)}</i></span></div>`).join('') +
        `</div>` +
        `<div class="en-foot"><div class="en-cash"><span class="en-earned" style="--at:${(landed + COINS_AFTER_S).toFixed(2)}s">${COIN}<i class="st-plus">+${num(paid.coins)}</i><small>earned</small></span>` +
        `<span class="en-wallet">${COIN}<i>${num(paid.cash)}</i><small>total</small></span></div>` +
        `<div class="en-acts">${shopIsNews() ? `<button class="en-up" style="--at:${(landed + COINS_AFTER_S + 0.4).toFixed(2)}s">Upgrade your ice cube</button>` : ''}<button class="ice-btn pause-btn en-home" aria-label="Menu" title="Menu">${iconHome}</button><button class="ice-btn pause-action en-retry">Retry (R)</button></div></div>${rank.show}`;
      document.body.classList.add('en-over');
      aimRankUp(el);
    },
  };
}
