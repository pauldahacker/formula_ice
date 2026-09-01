// The network-fed half of the melted screen: the chase line and the board with
// its climb. Split from survivalresult.ts - that file is the panel (layout,
// retry latch, the ways out), while both of these land from the network after
// the death and share nothing with it but the elements it hands over.
import { playClimb } from './survivalclimb';

export type SurvivalStanding = {
  /** `chase` is the nearest player above, when there is one: their name and
   *  the metres they are ahead by. A named forty-metre gap is a reason to
   *  press retry, and unlike the medal ladder it never runs out. `total` and
   *  `from` are kept for the callers - the rank LINE they once painted is
   *  gone (2026-08-31: it duplicated the board's own highlighted row), but
   *  rank still decides the "You lead the board" case. */
  setStanding(
    rank: number,
    total: number,
    from: number | null,
    chase?: { name: string; gapM: number } | null
  ): void;
  setBoard(html: string, from: number | null, to: number): void;
  /** The screen is up: play a climb that landed before it did. */
  flush(): void;
  /** Cleared when the screen GOES, not when it arrives - see clear(). */
  clear(): void;
};

/** `shown` reports whether the panel is on screen: a climb that lands while a
 *  medal celebration still owns the screen is held for flush() - the panel
 *  hides with opacity, not display, so playing it on arrival ran the whole
 *  thing invisibly, with the scroll sound under the medal instead of under
 *  the rows moving. */
export function createSurvivalStanding(
  chaseEl: HTMLElement,
  boardEl: HTMLElement,
  shown: () => boolean
): SurvivalStanding {
  let pendingClimb: { from: number | null; to: number } | null = null;

  return {
    setStanding(rank, _total, _from, chase) {
      // textContent, deliberately: the name is another player's and unescaped.
      if (chase && chase.gapM > 0) {
        chaseEl.textContent = `${chase.gapM} m to catch ${chase.name}`;
        chaseEl.classList.remove('hidden');
      } else if (rank === 1) {
        chaseEl.textContent = 'You lead the board';
        chaseEl.classList.remove('hidden');
      } else {
        chaseEl.classList.add('hidden');
      }
    },
    setBoard(html, from, to) {
      boardEl.innerHTML = html;
      boardEl.classList.toggle('hidden', html === '');
      if (html === '') return;
      if (shown()) playClimb(boardEl, from, to);
      else pendingClimb = { from, to };
    },
    flush() {
      if (!pendingClimb) return;
      playClimb(boardEl, pendingClimb.from, pendingClimb.to);
      pendingClimb = null;
    },
    // CLEARED WHEN THE SCREEN GOES, not when it arrives. Both of these land
    // from the network, and show() is itself deferred behind the medal
    // celebration when one is owed - so a board that had already arrived was
    // being wiped by the very screen it was waiting for, which is why a new
    // best (the run most likely to earn a medal) was the case that never
    // showed one. Clearing on the way out instead means either order works:
    // land early and survive the show, or land late and paint into it.
    clear() {
      chaseEl.classList.add('hidden');
      chaseEl.textContent = '';
      boardEl.classList.add('hidden');
      boardEl.innerHTML = '';
      pendingClimb = null;
    },
  };
}
