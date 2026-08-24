// The end-of-run screen: what the run was worth, the ladder it moved you along,
// and the two ways out of it.
//
// Split from survivalhud.ts, which is the LIVE readout - the size bar, the
// distance, the red closing in. This is the panel that appears once all of that
// has stopped, it owns its own retry latch and its own next-track tile, and the
// two share nothing but the .sv element they sit in. They were one file until the
// ladder arrived and pushed it past 200 lines, which is the linter noticing the
// same thing.
import type { SurvivalState } from '../sim/survival';
import type { SurvivalBest } from '../data/survivalrecords';
import { createTrackTile } from './tracktile';
import { playClimb } from './survivalclimb';
import { createRetryLatch } from './survivalretry';
import type { TrackDef } from '../data/tracks';
import { survivalMedalFor, nextSurvivalTarget, lapReached } from '../data/survivalmedals';
import type { SurvivalTargets } from '../data/survivalmedals';
import { MEDAL_ORDER } from '../data/medals';

export type SurvivalResult = {
  /** Both land from the network, after the screen is already up - a rank arriving
   *  a moment later beats a screen that waits for one. `from`/`to` drive the
   *  climb: the row starts where the player was and travels to where they are. */
  setStanding(rank: number, total: number, from: number | null): void;
  setBoard(html: string, from: number | null, to: number): void;
  /** `prev` is the best BEFORE this run - the screen is a comparison against it. */
  show(s: SurvivalState, prev: SurvivalBest, isBest: boolean, onRetry: () => void, onHome: () => void): void;
  /** The map offered after a run. Same tile the time-trial result uses, so the
   *  way out of a track is the same object in both modes. */
  setNextTrack(track: TrackDef, onGo: () => void): void;
  hide(): void;
};

/** `host` is the .sv layer; the panel mounts inside it. `targets` is the track's
 *  authored lap ladder, or null on a track that has none. */
export function createSurvivalResult(host: HTMLElement, targets: SurvivalTargets | null): SurvivalResult {
  const root = document.createElement('div');
  root.className = 'sv-result';
  root.innerHTML =
    // Laps read as levels: lap first, distance under it as the tiebreak it is.
    `<h2>Melted</h2>` +
    // The stat rows share one grid - .sv-l left, .sv-r right, one seam. See
    // .sv-result-stats in style.css.
    `<div class="sv-result-stats">` +
    `<p class="sv-result-lap"></p>` +
    `<p class="sv-result-dist"></p>` +
    // The ladder, and what the next rung costs. This is the line that makes a
    // retry a decision rather than a habit: a player two laps off gold has a
    // reason to press it that a distance in metres never gave them. One row, not
    // two - this screen has to fit a landscape phone above the fold.
    `<p class="sv-result-ladder"><span class="sv-l sv-ladder"></span>` +
    `<span class="sv-r sv-to-next"></span></p>` +
    // Where the run put them. Says what the time-trial reel says - "47th to 12th"
    // - as a line rather than a reel, because this screen is read at rest while
    // that one is a moment that has to perform.
    `<p class="sv-rank hidden"></p>` +
    `</div>` +
    // THE PAUSE PANEL'S SHAPE: board in the middle, next track off its right, the
    // button underneath - so the two screens a survival player sees are one
    // layout rather than two sharing a palette. The mirror column is its trick
    // too, balancing the tile so the BOARD sits on the centre line.
    `<div class="sv-result-middle">` +
    // The board, with the run's row already in its new place - the climb puts it
    // back where it started for long enough to travel.
    `<div class="leaderboard sv-result-board hidden"></div>` +
    // A way ONWARD as well as a way again. Without it the only exit from a
    // survival run was the pause menu, and a mode whose runs last half a minute
    // needs its next track one click from where the last one ended.
    `<div class="sv-next"><span>up next</span></div>` +
    `</div>` +
    `<button class="ice-btn pause-action sv-retry">Try again</button>` +
    // UNDERNEATH and quieter: the screen restarts on ANY tap, so a button beside
    // Try again is one a thumb can clip - and clipping THIS one leaves the game
    // instead of replaying it. The loop is the button; this is the door.
    `<button class="sv-home">Back to menu</button>`;
  host.appendChild(root);

  const resultLap = root.querySelector('.sv-result-lap') as HTMLElement;
  const resultP = root.querySelector('.sv-result-dist') as HTMLElement;
  const ladderEl = root.querySelector('.sv-ladder') as HTMLElement;
  const toNextEl = root.querySelector('.sv-to-next') as HTMLElement;
  const ladderRow = root.querySelector('.sv-result-ladder') as HTMLElement;
  const rankEl = root.querySelector('.sv-rank') as HTMLElement;
  const boardEl = root.querySelector('.sv-result-board') as HTMLElement;
  const retryEl = root.querySelector('.sv-retry') as HTMLButtonElement;
  const homeEl = root.querySelector('.sv-home') as HTMLButtonElement;
  const nextEl = root.querySelector('.sv-next') as HTMLElement;
  // How this screen is dismissed - its own module, see survivalretry.ts.
  // Both exempt from the any-tap restart - see survivalretry.ts.
  const retry = createRetryLatch(retryEl, [nextEl, homeEl]);

  function show(s: SurvivalState, prev: SurvivalBest, isBest: boolean, onRetry: () => void, onHome: () => void) {
    homeEl.onclick = onHome;
    // BOTH LINES ARE THE SAME SENTENCE: what this run did, then what stood before
    // it - and the badge takes the second half's place when this run IS the new
    // mark. The lap used to carry no comparison and the distance line carried
    // both ("best lap 2, 900 m"), which put the lap record on the line about
    // metres and left the line about laps saying nothing.
    //
    // Two spans, not one sentence: the score is the fact and the badge is the
    // reaction, and only the badge should move: a whole line that pulses is a
    // number you cannot read while it moves.
    //
    // STRICTLY further, for the lap badge. Distance decides the record, so a best
    // distance is common; reaching a lap you have never reached is not, and a
    // badge that fires on both lines every time stops meaning anything.
    //
    // A FIRST RUN IS A BEST LAP TOO, though. Leaving the lap bare with nothing
    // stored reads well in isolation - a record over an empty slot is not a
    // record - but the distance line calls that same run a new best from that
    // same empty slot, so one line celebrated while the one above it did not.
    const hasPrev = prev.metres > 0;
    const bestLapRun = !hasPrev || s.lap > prev.laps;
    resultLap.innerHTML =
      `<span class="sv-l">Lap ${s.lap + 1}</span>` +
      (bestLapRun
        ? `<b class="sv-r sv-best">New Best!</b>`
        : `<span class="sv-r sv-prev">best ${prev.laps + 1}</span>`);
    const metres = Math.round(s.metres);
    resultP.innerHTML =
      `<span class="sv-l sv-score">${metres} metres</span>` +
      (isBest
        ? `<b class="sv-r sv-best">New Best!</b>`
        : `<span class="sv-r sv-prev">best ${prev.metres} m</span>`);
    // The ladder reads the BEST, not this run: it is a standing record of where
    // the player is on the track, and a bad run should not empty it.
    const bestLap = Math.max(lapReached(s.lap), hasPrev ? lapReached(prev.laps) : 0);
    ladderRow.classList.toggle('hidden', targets === null);
    if (targets) {
      const earned = survivalMedalFor(bestLap, targets);
      const earnedRank = earned === null ? -1 : MEDAL_ORDER.indexOf(earned);
      ladderEl.innerHTML = MEDAL_ORDER.filter((t) => targets[t] !== undefined)
        .map(
          (t) =>
            `<span class="medal ${t}${MEDAL_ORDER.indexOf(t) <= earnedRank ? ' earned' : ''}"` +
            ` title="${t}: lap ${targets[t]}"></span>`
        )
        .join('');
      const next = nextSurvivalTarget(bestLap, targets);
      // Nothing to say to a player holding the top rung - "0 laps to nothing"
      // is worse than a strip that simply reads as full.
      // The tier is NAMED here, so it is named in its own colour - the same rule
      // the in-game medal banner and the board's own times follow, so the word
      // "gold" means the same thing wherever it turns up.
      toNextEl.innerHTML = next
        ? `${next.lap - bestLap} lap${next.lap - bestLap === 1 ? '' : 's'} to ` +
          `<b class="medal-line ${next.tier}">${next.tier}</b>`
        : '';
    }
    root.classList.toggle('best', isBest);
    root.classList.add('on');
    retry.arm(onRetry);
    retryEl.focus();
  }
  function setNextTrack(track: TrackDef, onGo: () => void) {
    // The tile carries the circuit's shape and its record, which a button with
    // a name on it does not - and it is the same component the landing page
    // and the pause panel use, so it cannot drift from them.
    nextEl.appendChild(createTrackTile(track, { onPick: onGo }));
  }
  function hide() {
    // CLEARED WHEN THE SCREEN GOES, not when it arrives. Both of these land from
    // the network, and show() is itself deferred behind the medal celebration
    // when one is owed - so a board that had already arrived was being wiped by
    // the very screen it was waiting for, which is why a new best (the run most
    // likely to earn a medal) was the case that never showed one.
    // Clearing on the way out instead means either order works: land early and
    // survive the show, or land late and paint into it.
    rankEl.classList.add('hidden');
    rankEl.textContent = '';
    boardEl.classList.add('hidden');
    boardEl.innerHTML = '';
    retry.disarm();
    root.classList.remove('on');
  }

  function setStanding(rank: number, total: number, from: number | null) {
    // Only a real climb gets the arrow. A player who has not moved gets their
    // rank plainly rather than an arrow between two identical numbers, which
    // would read as the game reporting that nothing happened - the same rule the
    // medal screen's reel follows.
    const climbed = from !== null && from > rank;
    rankEl.innerHTML = climbed
      ? `<span class="sv-l"><span class="sv-prev">${from}</span>` +
        `<i class="sv-climb-arrow"></i>` +
        `<b class="sv-rank-now">#${rank}</b></span>` +
        `<span class="sv-r sv-prev">of ${total}</span>`
      : `<b class="sv-l sv-rank-now">#${rank}</b><span class="sv-r sv-prev">of ${total}</span>`;
    rankEl.classList.remove('hidden');
  }

  function setBoard(html: string, from: number | null, to: number) {
    boardEl.innerHTML = html;
    boardEl.classList.toggle('hidden', html === '');
    if (html !== '') playClimb(boardEl, from, to);
  }

  return { show, setNextTrack, hide, setStanding, setBoard };
}
