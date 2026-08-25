// The survival readout. Its own DOM, deliberately.
//
// ui.ts is one 1,900-line closure and every element in it is wired into the
// time-trial board, the hint machine and the callout queue. Adding survival's
// readout in there means touching that closure; building it here means survival
// can be deleted by removing two files. For a prototype that is the right trade.
import type { SurvivalState } from '../sim/survival';
import type { SurvivalBest } from '../data/survivalrecords';
import { createPanic } from './survivalpanic';
import { createSurvivalResult } from './survivalresult';
import { createSurvivalStartBoard } from './survivalstartboard';
import type { TrackDef } from '../data/tracks';
import { lapReached } from '../data/survivalmedals';
import type { SurvivalTargets } from '../data/survivalmedals';

// Fixed on-screen height of the boost bar, in px. Small - it is an object stuck
// to the cube, not a column. Shared with the .sv-boost height in style.css.
const BOOST_BAR_H = 64;

export type SurvivalHud = {
  update(s: SurvivalState): void;
  /** The drift-boost bar, glued to the cube each frame. `x`/`yCenter` are the
   *  cube's screen position (px); `frac` is 0..1 of full boost; `show` hides it
   *  when off-screen or the run is over. */
  setBoostBar(x: number, yCenter: number, frac: number, show: boolean): void;
  /** The run is over. Drops the live warnings - see endRun() below. */
  endRun(): void;
  /** The start-line board: the whole field on the shared scroll window, with
   *  the Top / own-row jumps (survivalstartboard.ts). Empty rows hide it. */
  setBoard<T>(rows: T[], html: (slice: T[], offset: number) => string, ownIndex: number): void;
  /** `prev` is the best BEFORE this run - the screen is a comparison against it. */
  showResult(
    s: SurvivalState,
    prev: SurvivalBest,
    isBest: boolean,
    onRetry: () => void,
    onHome: () => void
  ): void;
  /** The map offered after a run. Same tile the time-trial result uses, so the
   *  way out of a track is the same object in both modes. */
  setNextTrack(track: TrackDef, onGo: () => void): void;
  hide(): void;
  setStanding(rank: number, total: number, from: number | null, chase?: { name: string; gapM: number } | null): void;
  setResultBoard(html: string, from: number | null, to: number): void;
};

// The bar's colour, ice at full and fire at empty.
//
// This overturns an earlier call of mine that the bar should stay ice blue
// whatever happened, on the argument that a bar changing hue is talking about
// temperature when the only thing that changed is how much is left. Paul's call,
// and the reason is better than mine was: the cube IS getting hotter, the bar is
// the cube, and a resource you are about to run out of should not look identical
// to a full one at a glance.
const ICE_STOPS = [[126, 200, 255], [216, 242, 255]];
const FIRE_STOPS = [[255, 84, 20], [255, 190, 128]];

function mix(a: number[], b: number[], t: number): string {
  const c = a.map((v, i) => Math.round(v + (b[i] - v) * t));
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}

export function createSurvivalHud(targets: SurvivalTargets | null): SurvivalHud {
  const root = document.createElement('div');
  root.className = 'sv';
  root.innerHTML =
    // The one sentence a first-time player gets about what this mode IS, at the
    // start line, in the slot the distance readout takes over once they move.
    // It existed nowhere a new player could see it: the mode note renders only
    // on the home page, and first-time visitors skip the home page entirely
    // (trackselect.ts) - so their entire briefing was "grab the snowflakes to
    // refreeze", a callout that fires after the run has already started.
    `<div class="sv-objective">Go as far as you can without melting!</div>` +
    // Distance is the score, so it gets the big number where the lap clock used
    // to be.
    `<div class="sv-dist"><b>0</b><span>metres</span></div>` +
    // The lap, TWICE, doing two jobs. This one is the running readout: which lap
    // you are on, for the whole run, in the one corner nothing else claims
    // mid-run. The other is a banner at the bottom of the callout column (ui.ts)
    // that announces a CHANGE and fades - the same split time trial draws between
    // its lap-delta plate and its clock.
    // The corner rather than under the distance, because the callout column is
    // centred and hangs from y92, and "grab the snowflakes to refreeze" printed
    // straight through anything parked there.
    `<div class="sv-lap">Lap 1</div>` +
    // The board, at the start line only. Same frame, rows and jump buttons as
    // the time-trial pre-race board, because it is the same question asked in
    // the same place - where do you stand here - and a second look for it would
    // be a second thing to learn. Filled by survivalstartboard.ts.
    `<div class="leaderboard sv-board hidden"></div>` +
    // No flake counter. It sat where the gap to Professor Ice used to, and it
    // was answering a question the road already answers - the flakes are
    // visible objects up ahead, so a number saying how many are left is a
    // second, worse copy of something you can just look at.
    //
    // No lap/pace line either: it lived in the top-left corner, which is where
    // the pause button already is, so it spent the whole run underneath one.
    //
    // Melting is constant, so the ice left is the thing being managed. A thick
    // named column up the left edge: draining downward reads as the cube
    // shrinking, which draining sideways never did.
    // "Ice", not "Size": the column IS the cube's size, but "Size" names the
    // geometry while "Ice" names the resource - and the objective line above,
    // the callout and the flakes all talk about freezing, so the bar should
    // answer to the same word.
    `<div class="sv-ice"><span class="sv-ice-name">Ice</span>` +
    `<div class="sv-ice-track"><div class="sv-ice-fill"></div></div>` +
    `<span class="sv-rate"></span></div>` +
    // The drift-boost bar - a small green fill stuck to the cube's right side,
    // positioned every frame from main.ts (setBoostBar). No label: it sits ON the
    // cube, so what it belongs to is never in question.
    `<div class="sv-boost hidden"><div class="sv-boost-fill"></div></div>` +
    // The last-moments red. Fades in over the final quarter of the cube rather
    // than snapping on at a threshold: a wash that ARRIVES is a warning you can
    // act on, one that appears is a jump scare you can only flinch at.
    `<div class="sv-panic"></div>`;
  document.body.appendChild(root);

  const distEl = root.querySelector('.sv-dist b') as HTMLElement;
  const lapEl = root.querySelector('.sv-lap') as HTMLElement;
  const boardEl = root.querySelector('.sv-board') as HTMLElement;
  const iceFill = root.querySelector('.sv-ice-fill') as HTMLElement;
  const boostEl = root.querySelector('.sv-boost') as HTMLElement;
  const boostFill = root.querySelector('.sv-boost-fill') as HTMLElement;
  const panicEl = root.querySelector('.sv-panic') as HTMLElement;
  const rateEl = root.querySelector('.sv-rate') as HTMLElement;
  const panic = createPanic(root, panicEl);
  // The end-of-run panel is its own module and mounts itself into this layer -
  // see survivalresult.ts. The three methods below are pass-throughs so callers
  // still see one survival HUD.
  const result = createSurvivalResult(root, targets);
  // The start-line board is its own module too, same pattern as the two above.
  const startBoard = createSurvivalStartBoard(boardEl);

  return {
    setBoard: startBoard.set,
    setBoostBar(x, yCenter, frac, show) {
      boostEl.classList.toggle('hidden', !show);
      if (!show) return;
      // yCenter is the cube's screen centre; the bar hangs half its height above it.
      boostEl.style.transform = `translate3d(${x}px, ${yCenter - BOOST_BAR_H / 2}px, 0)`;
      boostFill.style.height = (frac * 100).toFixed(1) + '%';
    },
    endRun() {
      // THE PANIC IS A WARNING, and the thing it warns about has happened. It is
      // painted from update(), update() only runs while a run is live, so the red
      // simply stayed where the last frame left it - at full melt, over the medal
      // celebration and the result screen both, which is the one moment the game
      // is asking to be read rather than reacted to.
      // The bar and the distance are NOT cleared: those are the run's final
      // numbers and still true. Only the alarm stops.
      panic.update(0);
      root.classList.remove('melting');
    },
    update(s) {
      distEl.textContent = String(Math.round(s.metres));
      const left = (1 - s.melt) * 100;
      iceFill.style.height = left.toFixed(1) + '%';
      // Curved, so the first sliver of melt does not already look alarming -
      // the warmth should arrive as the column shortens, not the moment it
      // leaves full.
      const warmth = Math.pow(s.melt, 1.4);
      iceFill.style.background =
        `linear-gradient(to top, ${mix(ICE_STOPS[0], FIRE_STOPS[0], warmth)}, ` +
        `${mix(ICE_STOPS[1], FIRE_STOPS[1], warmth)})`;
      // The bar says how much; the number under it says how much precisely.
      rateEl.textContent = Math.round(left) + '%';
      const lap = `Lap ${lapReached(s.lap)}`;
      if (lapEl.textContent !== lap) lapEl.textContent = lap;
      // Past two thirds gone the bar starts breathing. warn/hot went with the
      // flake counter - they only ever coloured that number.
      root.classList.toggle('melting', s.melt > 0.62);
      panic.update(s.melt);
    },
    showResult: result.show,
    setNextTrack: result.setNextTrack,
    hide: result.hide,
    setStanding: result.setStanding,
    setResultBoard: result.setBoard,
  };
}
