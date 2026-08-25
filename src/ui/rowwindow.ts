// The virtualised, sounding scroll window every full-field board runs on: the
// time-trial pre-race and pause boards (ui.ts) and survival's start-line and
// pause boards (survivalstartboard.ts, via ui.ts). Pulled out of the createUI
// closure because it was the one piece of the leaderboard renderer with no
// closure state of its own - exactly the seam ui.ts's own header says to cut
// first - and because survival's boards, which deliberately stay out of that
// closure, need the identical behaviour rather than a copy of it.
import { playSound } from '../audio/oneshots';

// A ten-position window over the whole field, which scrolls behind it.
export const VISIBLE_ROWS = 10;

// How many rows beyond the visible window stay rendered on each side. Enough
// that a flick of the wheel never outruns the repaint, few enough that the DOM
// stays small.
const OVERSCAN = 10;

// A scrolling board that holds the whole field but only ever puts the rows near
// the viewport into the DOM. Try Not To Drift is past 2800 names and laying all
// of them out cost over a second of blocked main thread every time a board was
// built; a window of ~40 rows costs single-digit milliseconds.
//
// Every row is the same height, so the field above and below the window is
// represented by padding on an inner element rather than by elements. That is
// what keeps scrollTop, the scrollbar and the index jumps below exact - there
// is nothing to measure per row, and the scroller's full height is real.
export type RowWindow = {
  setRows(rows: unknown[]): void;
  scrollToIndex(i: number, place: 'centre' | 'bottom'): void;
  repaint(): void;
  rowHeight(): number;
  /** Detaches every listener this window put on the scroller. Callers that
   *  rebuild a window on the SAME element must call this on the old one first:
   *  the survival start board rebuilds once per retry and the pause board once
   *  per open, and twenty retries were stacking twenty scroll handlers - each
   *  repainting the full window - on one element. */
  destroy(): void;
};

// The board sounding as it moves, ONE TICK PER ROW THAT PASSES.
//
// Not per unit of time, which is what this was first: a ratchet on a timer
// ticks at the same rate whether the board crawled or flew, so one flick that
// coasted a long way sounded like a machine gun while a careful drag of two
// rows sounded the same. Rows are what the player sees going by, so rows are
// what should click - and it falls out of the geometry for free, because every
// row in this list is the same height.
//
// ARMED BY A GESTURE, and only then. The scroll event cannot tell a flick from
// a jump the game performed itself, and this list scrolls itself often: it
// jumps to your row when it opens, restores its position on every redraw, and
// moves when a jump button is pressed. Sounding those would put a ratchet under
// opening the pause menu. `wheel` and `touchstart` only ever come from a
// player, so one of those has to have happened recently for a tick to fire.
//
// That also ends the sound when the FINGER does: a fling on touch keeps
// scrolling after the finger has gone, and those rows travel in silence, which
// is the half of this that reads as letting go. A trackpad is the exception -
// its inertia arrives as more wheel events, so a coast there keeps ticking.
const SCROLL_ARM_MS = 140;
// Never faster than this, however quickly the rows go by: past about twenty a
// second the ticks stop being separable and become a tone again, which is the
// thing this whole mechanism exists to avoid.
const SCROLL_MIN_GAP_MS = 45;

function soundScrolling(scroller: HTMLElement, rowHeight: () => number, signal: AbortSignal): void {
  let armedUntil = 0;
  let lastTop = 0;
  let lastTick = 0;
  const arm = () => {
    armedUntil = performance.now() + SCROLL_ARM_MS;
  };
  scroller.addEventListener('wheel', arm, { passive: true, signal });
  scroller.addEventListener('touchstart', arm, { passive: true, signal });
  scroller.addEventListener('touchmove', arm, { passive: true, signal });
  scroller.addEventListener(
    'scroll',
    () => {
      const now = performance.now();
      const top = scroller.scrollTop;
      // Unarmed means the game moved the board, not the player: follow the
      // position so the next real gesture measures from where it starts.
      if (now > armedUntil) {
        lastTop = top;
        return;
      }
      const h = rowHeight();
      if (h <= 0 || Math.abs(top - lastTop) < h) return;
      lastTop = top;
      if (now - lastTick < SCROLL_MIN_GAP_MS) return;
      lastTick = now;
      playSound('scroll');
    },
    { passive: true, signal }
  );
}

// `html` renders a slice of the field; `offset` is the slice's index within it,
// so a board with clickable rows can keep absolute indices on them. Generic
// over the row type: the window slices and forwards, and only the caller that
// created it ever puts rows in, so the one cast below is safe by construction.
export function createRowWindow<T>(
  scroller: HTMLElement,
  html: (rows: T[], offset: number) => string
): RowWindow {
  const inner = document.createElement('div');
  scroller.replaceChildren(inner);
  let all: T[] = [];
  let rowH = 0;
  let first = -1;
  let shown = 0;

  // Taken from a real rendered row, and re-taken whenever the list is replaced:
  // the webfonts land after the first paint and grow every row, and the
  // breakpoints size rows differently.
  function measure(): number {
    const el = inner.querySelector('.lb-row') as HTMLElement | null;
    const h = el?.getBoundingClientRect().height ?? 0;
    if (h > 0) rowH = h;
    return rowH;
  }

  function paint(force = false): void {
    if (!all.length) {
      inner.replaceChildren();
      return;
    }
    const h = rowH || measure();
    if (h <= 0) return;
    // clientHeight is 0 while the board is hidden or still being sized; fall
    // back to the window the board is about to be sized to, so the first paint
    // is never a single row that then has to be redone.
    const view = scroller.clientHeight || h * VISIBLE_ROWS;
    const start = Math.max(0, Math.floor(scroller.scrollTop / h) - OVERSCAN);
    const end = Math.min(all.length, Math.ceil((scroller.scrollTop + view) / h) + OVERSCAN);
    if (!force && start === first && end - start === shown) return;
    first = start;
    shown = end - start;
    inner.style.paddingTop = `${start * h}px`;
    inner.style.paddingBottom = `${(all.length - end) * h}px`;
    inner.innerHTML = html(all.slice(start, end), start);
  }

  // One controller for every listener, so destroy() is a single abort rather
  // than a bookkeeping list that has to stay in step with the handlers.
  const listeners = new AbortController();
  scroller.addEventListener('scroll', () => paint(), { passive: true, signal: listeners.signal });
  soundScrolling(scroller, () => rowH || measure(), listeners.signal);

  return {
    setRows(rows) {
      all = rows as T[];
      first = -1;
      shown = 0;
      // A first pass with no padding, purely so there is a real row to measure;
      // the padded paint that follows is the one the player sees.
      inner.style.padding = '0';
      inner.innerHTML = html(all.slice(0, OVERSCAN * 2), 0);
      measure();
      paint(true);
    },
    scrollToIndex(i, place) {
      const h = rowH || measure();
      if (h <= 0 || i < 0) return;
      const view = scroller.clientHeight || h * VISIBLE_ROWS;
      const top = place === 'bottom' ? i * h + h - view : i * h - view / 2 + h / 2;
      scroller.scrollTop = Math.max(0, top);
      paint(true);
    },
    repaint() {
      rowH = 0;
      paint(true);
    },
    rowHeight() {
      return rowH || measure();
    },
    destroy() {
      listeners.abort();
    },
  };
}
