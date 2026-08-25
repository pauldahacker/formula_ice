// Survival's start-line board, grown into the whole browsable field: the same
// scroll window, jump buttons and sizing the time-trial pre-race board uses
// (rowwindow.ts), on survival's own DOM so the mode stays deletable. Split from
// survivalhud.ts the way panic and the result screen are - the HUD composes it
// and callers still see one surface.
import { createRowWindow, VISIBLE_ROWS } from './rowwindow';
import type { RowWindow } from './rowwindow';
import { iconArrowRight, iconArrowUp } from './icons';

export type SurvivalStartBoard = {
  /** The whole field. Empty rows hide the board; `ownIndex` is the player's
   *  row, where the own-row jump lands. */
  set<T>(rows: T[], html: (slice: T[], offset: number) => string, ownIndex: number): void;
};

export function createSurvivalStartBoard(boardEl: HTMLElement): SurvivalStartBoard {
  const isTouch = window.matchMedia('(pointer: coarse)').matches;
  // The same chrome as the time-trial pre-race board, minus its note line: the
  // note teaches the pick gesture, and these rows answer no clicks. `full` is
  // load-bearing twice over - it is what gives the board pointer events under
  // the .sv layer's pointer-events:none, and what input.ts treats as a UI
  // target so a touch here scrolls the board instead of starting a drift.
  boardEl.classList.add('full');
  boardEl.innerHTML =
    `<div class="lb-scroll"></div>` +
    `<div class="lb-nav">` +
    `<button class="ice-btn lb-jump" data-jump="top">${iconArrowUp}<span>Top</span></button>` +
    // Short forms, same reason as the pre-race board's: the corner board is
    // 240px (184px on touch), and "Your distance" - which the pause panel's
    // wider button carries - measurably clips to "Your ..." here. "Your best"
    // is the width of "Your time", which this board already fits.
    `<button class="ice-btn lb-jump" data-jump="me">${iconArrowRight}` +
    `<span>${isTouch ? 'You' : 'Your best'}</span></button>` +
    `</div>`;
  const scroller = boardEl.querySelector('.lb-scroll') as HTMLElement;
  let rowWin: RowWindow | null = null;
  let ownIndex = -1;

  boardEl.addEventListener('click', (e) => {
    const jump = (e.target as HTMLElement).closest('.lb-jump') as HTMLElement | null;
    if (!jump) return;
    if (jump.dataset.jump === 'top') {
      scroller.scrollTop = 0;
      // Repaint here rather than waiting on the scroll event: that arrives a
      // frame later, and the jump would land on rank 1 while the rows on screen
      // were still whatever the player had scrolled to.
      rowWin?.repaint();
    } else rowWin?.scrollToIndex(ownIndex, 'bottom');
  });

  // Ten rows or the room below the board's top, whichever is less - the same
  // measured-chrome sizing as the pre-race board, without its match-the-HUD
  // clause: survival has no two-row corner HUD for this to grow out of.
  function size() {
    const h = rowWin?.rowHeight() ?? 0;
    if (h <= 0) return;
    const box = boardEl.getBoundingClientRect();
    const chrome = box.height - scroller.getBoundingClientRect().height;
    const room = window.innerHeight - box.top - chrome - 16;
    scroller.style.height = `${Math.max(h * 2, Math.min(h * VISIBLE_ROWS, room))}px`;
    rowWin?.repaint();
  }

  return {
    set(rows, html, own) {
      boardEl.classList.toggle('hidden', rows.length === 0);
      if (rows.length === 0) return;
      ownIndex = own;
      boardEl.style.setProperty('--lb-rank-w', `${Math.max(2, String(rows.length).length)}ch`);
      // The scroller is the constructor's, reused across every retry - the old
      // window's listeners must go with it (see RowWindow.destroy).
      rowWin?.destroy();
      rowWin = createRowWindow(scroller, html);
      rowWin.setRows(rows);
      size();
      // Again once the webfonts land - they grow every row - and the player's
      // own row parked at the bottom of the window, the rows worth reading
      // above it, exactly as the pre-race board opens.
      void document.fonts?.ready.then(size);
      rowWin.scrollToIndex(own, 'bottom');
    },
  };
}
