// THE RANK TILE, trophy-road style: your rank's name and icicles, with arrows to
// look at the ranks above and below - what each one takes, and which you have
// already passed - instead of a list of all five. Icicles are the rating
// (sim/raceladder.ts, rating x 1000).
//
// ONE TILE, TWO PLACES (Paul): the menu's Grand Prix panel (ui/ratingpanel.ts)
// and the race's end screen (dev/raceladderui.ts), which used to draw its own
// smaller readout. The end screen also COUNTS it, from the rating the race
// started at to the one it ended on; that is animate(), then settle().
import { TIERS, tierOf, points } from '../sim/raceladder';

const tierCls = (name: string) => `tier-${name.toLowerCase()}`;
const COUNT_MS = 900;

export type RankTile = {
  el: HTMLElement;
  /** Paint at this rating, on your own rank (any paging is dropped). `rank`: the rank held (raceladder.ts heldRank), when it is not simply the rating's. */
  show(rating: number, rank?: number): void;
  /**
   * The race's result, played on the tile (Paul): the gain or loss appears beside
   * the icicles, the bar turns green or red and runs up or down, the number counts.
   * It stays IN THE RANK THE RACE STARTED IN - a bar that reaches the end, or
   * empties, is the moment; the new rank is what comes after it. `done` at the end.
   */
  animate(from: number, to: number, done?: () => void, ranks?: { from: number; to: number; /** How long the count takes; the full 900ms when absent. */ ms?: number }): void;
  /** After animate (and after a promotion has had the screen): the rank you are in now. */
  settle(): void;
};

/** `onView`: told which rank the tile is showing (and which is yours) whenever that changes - the menu's rank board follows it. */
export function createRankTile(onView?: (viewed: number, mine: number) => void): RankTile {
  const el = document.createElement('div');
  el.className = 'rp-tile';
  el.innerHTML =
    // Compact: a taller tile left the seven names under it running out of the
    // panel (measured at 1024x600).
    `<div class="rp-kicker">your rank</div>` +
    `<div class="rp-row">` +
    `<button class="rp-arrow" data-step="-1" aria-label="Rank below">&#9664;</button>` +
    `<div class="rp-card"><div class="rp-name"></div>` +
    // The delta is its own element, written once: paint() runs every frame of a
    // count, and a chip rebuilt with the line restarted its entrance every frame.
    `<div class="rp-icicles"><span class="rp-ic-text"></span><span class="rp-delta" hidden></span></div>` +
    `<div class="rp-bar"><div></div></div><div class="rp-note"></div></div>` +
    `<button class="rp-arrow" data-step="1" aria-label="Rank above">&#9654;</button>` +
    `</div>`;
  const kicker = el.querySelector('.rp-kicker') as HTMLElement;
  const nameEl = el.querySelector('.rp-name') as HTMLElement;
  const icicles = el.querySelector('.rp-ic-text') as HTMLElement;
  const deltaEl = el.querySelector('.rp-delta') as HTMLElement;
  const bar = el.querySelector('.rp-bar > div') as HTMLElement;
  const note = el.querySelector('.rp-note') as HTMLElement;
  let rating = 0;
  let viewing = -1; // the rank index on show; -1 = your own
  let counting = false; // the arrows wait for a count to finish
  let held = -1; // while counting: the rank index the tile stays in, whatever the number says
  let base: number | undefined; // the rank held when not counting; undefined reads the rating
  let after: number | undefined; // ...and the one settle() moves to
  let timedBar: number | null = null; // ...and its bar, on a count that leaves that rank (see animate)
  let told = -1; // the rank last reported to onView
  let hasDelta = false; // the race's gain or loss, beside the icicles from animate() on

  function paint() {
    // Held in the old rank, the bar runs to its end (or empties) instead of wrapping.
    const real = tierOf(rating, held >= 0 ? held : base);
    const mine = timedBar === null ? real : { ...real, progress: timedBar };
    const i = viewing < 0 ? mine.index : viewing;
    const tier = TIERS[i];
    const next = TIERS[i + 1];
    el.className = `rp-tile ${tierCls(tier.name)}${i === mine.index ? ' mine' : i < mine.index ? ' passed' : ' ahead'}`;
    // A rank above yours carries no label: the grey says it (style.css .rp-tile.ahead).
    // A non-breaking space keeps the line, so the tile does not jump as you page.
    kicker.textContent = i === mine.index ? 'your rank' : i < mine.index ? 'passed' : ' ';
    nameEl.textContent = tier.name;
    if (i === mine.index) {
      icicles.innerHTML = `<b>${points(rating)}</b> icicles`;
      bar.style.width = `${(mine.progress * 100).toFixed(1)}%`;
      note.textContent = next ? `${Math.max(0, points(next.from) - points(rating))} to ${next.name}` : 'the top rank';
    } else {
      icicles.innerHTML = `${i < mine.index ? 'from' : 'reach'} <b>${points(tier.from)}</b> icicles`;
      bar.style.width = i < mine.index ? '100%' : '0%';
      note.textContent = i < mine.index ? 'reached' : `${points(tier.from) - points(rating)} icicles away`;
    }
    deltaEl.hidden = !hasDelta || i !== mine.index; // it is about your rank, not the one paged to
    if (onView && i !== told) {
      told = i;
      onView(i, mine.index);
    }
    for (const b of el.querySelectorAll<HTMLButtonElement>('.rp-arrow')) {
      const to = i + Number(b.dataset.step);
      b.disabled = counting || to < 0 || to >= TIERS.length;
    }
  }

  el.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('.rp-arrow');
    if (!b || b.disabled) return;
    const mine = tierOf(rating, base).index;
    viewing = Math.max(0, Math.min(TIERS.length - 1, (viewing < 0 ? mine : viewing) + Number(b.dataset.step)));
    if (viewing === mine) viewing = -1;
    paint();
    b.blur(); // Enter and Space are drift keys
  });

  return {
    el,
    show(r, rank) {
      if (r !== rating) told = -1; // the icicles moved: whoever follows the tile reads it again
      rating = r;
      base = rank;
      viewing = -1;
      held = -1;
      timedBar = null;
      hasDelta = false;
      paint();
    },
    // Painted whole at every frame's rating rather than eased in CSS, so the
    // number, the bar and the "N to Frost" line move as one.
    animate(from, to, done, ranks) {
      counting = true;
      viewing = -1;
      held = ranks?.from ?? tierOf(from).index;
      after = ranks?.to;
      const d = points(to) - points(from);
      const way = d > 0 ? 'up' : d < 0 ? 'down' : '';
      deltaEl.className = `rp-delta ${way}`;
      deltaEl.textContent = `${d > 0 ? '+' : d < 0 ? '-' : '±'}${Math.abs(d)}`;
      hasDelta = true;
      // Across a rank the bar is timed, not read off the number: 260 to 340 leaves
      // Snowflake at 300, so a bar that followed it sat full for the second half of
      // the count (measured). It reaches its end as the number reaches its own.
      const crosses = (after ?? tierOf(to).index) !== held;
      const barFrom = tierOf(from, held).progress;
      const start = performance.now();
      const step = (now: number) => {
        const k = Math.min(1, (now - start) / (ranks?.ms ?? COUNT_MS));
        const eased = 1 - (1 - k) ** 3;
        rating = k < 1 ? from + (to - from) * eased : to;
        timedBar = crosses ? barFrom + ((to > from ? 1 : 0) - barFrom) * eased : null;
        paint();
        // After paint, which rewrites the class list: green for a gain, red for a loss.
        if (way) el.classList.add(way === 'up' ? 'gain' : 'loss');
        if (k < 1) requestAnimationFrame(step);
        else done?.();
      };
      requestAnimationFrame(step);
    },
    settle() {
      counting = false;
      held = -1;
      base = after;
      timedBar = null;
      paint(); // drops gain/loss with the class list: the bar eases back to the rank's colour
    },
  };
}
