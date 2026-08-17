// The survival readout. Its own DOM, deliberately.
//
// ui.ts is one 1,900-line closure and every element in it is wired into the
// time-trial board, the hint machine and the callout queue. Adding survival's
// readout in there means touching that closure; building it here means survival
// can be deleted by removing two files. For a prototype that is the right trade.
import type { SurvivalState } from '../sim/survival';
import type { SurvivalBest } from '../data/survivalrecords';
import { createPanic } from './survivalpanic';

export type SurvivalHud = {
  update(s: SurvivalState): void;
  showResult(s: SurvivalState, best: SurvivalBest, isBest: boolean, onRetry: () => void): void;
  hide(): void;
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
const FIRE_STOPS = [[255, 58, 18], [255, 176, 122]];

function mix(a: number[], b: number[], t: number): string {
  const c = a.map((v, i) => Math.round(v + (b[i] - v) * t));
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}

export function createSurvivalHud(): SurvivalHud {
  const root = document.createElement('div');
  root.className = 'sv';
  root.innerHTML =
    // Distance is the score, so it gets the big number where the lap clock used
    // to be.
    `<div class="sv-dist"><b>0</b><span>metres</span></div>` +
    // No flake counter. It sat where the gap to Professor Ice used to, and it
    // was answering a question the road already answers - the flakes are
    // visible objects up ahead, so a number saying how many are left is a
    // second, worse copy of something you can just look at.
    //
    // The ladder has to be visible or the run just feels arbitrarily unfair.
    `<div class="sv-lap"><b>LAP 1</b><span class="sv-pace"></span></div>` +
    // Melting is constant, so the ice left is the thing being managed. A thick
    // named column up the left edge: draining downward reads as the cube
    // shrinking, which draining sideways never did.
    `<div class="sv-ice"><span class="sv-ice-name">Size</span>` +
    `<div class="sv-ice-track"><div class="sv-ice-fill"></div></div>` +
    `<span class="sv-rate"></span></div>` +
    // The last-moments red. Fades in over the final quarter of the cube rather
    // than snapping on at a threshold: a wash that ARRIVES is a warning you can
    // act on, one that appears is a jump scare you can only flinch at.
    `<div class="sv-panic"></div>` +
    // Laps read as levels, so the result leads with the lap and puts the
    // distance under it as the tiebreak it is.
    `<div class="sv-result"><h2>Melted</h2><p class="sv-result-lap"></p><p></p>` +
    `<button class="ice-btn pause-action sv-retry">Try again</button></div>`;
  document.body.appendChild(root);

  const distEl = root.querySelector('.sv-dist b') as HTMLElement;
  const iceFill = root.querySelector('.sv-ice-fill') as HTMLElement;
  const panicEl = root.querySelector('.sv-panic') as HTMLElement;
  const rateEl = root.querySelector('.sv-rate') as HTMLElement;
  const lapEl = root.querySelector('.sv-lap b') as HTMLElement;
  const paceEl = root.querySelector('.sv-pace') as HTMLElement;
  const resultEl = root.querySelector('.sv-result') as HTMLElement;
  const resultLap = resultEl.querySelector('.sv-result-lap') as HTMLElement;
  const resultP = resultEl.querySelector('p:not(.sv-result-lap)') as HTMLElement;
  const retryEl = root.querySelector('.sv-retry') as HTMLButtonElement;
  const panic = createPanic(root, panicEl);

  // Any key, any tap. A survival run is half a minute, so the restart loop IS
  // the mode and a button is one more target to find before you can play again.
  //
  // ARMED LATE AND DEAF TO AUTO-REPEAT, both for the same reason: you were
  // almost certainly still holding the accelerator at the moment you melted.
  // Held keys arrive as repeats, which are ignored, so the screen you just
  // earned survives long enough to be read and a FRESH press skips it.
  const RETRY_ARM_MS = 600;
  let armAt = 0;
  let pending: (() => void) | null = null;

  function fire(e?: Event) {
    if (e instanceof KeyboardEvent && e.repeat) return;
    if (performance.now() < armAt) return;
    const go = pending;
    disarm();
    go?.();
  }

  function disarm() {
    pending = null;
    removeEventListener('keydown', fire);
    removeEventListener('pointerdown', fire);
  }

  return {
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
      // The bar says how much; the number under it says how much precisely. The
      // melt SPEED lives with the lap instead, because that is the ladder rather
      // than the resource - printing it in both places just read as two meters.
      rateEl.textContent = Math.round(left) + '%';
      // Past two thirds gone the bar starts breathing. warn/hot went with the
      // flake counter - they only ever coloured that number.
      root.classList.toggle('melting', s.melt > 0.62);
      panic.update(s.melt);
      lapEl.textContent = 'LAP ' + (s.lap + 1);
      paceEl.textContent = 'melt ' + s.meltRate.toFixed(2) + '×';
    },
    showResult(s, best, isBest, onRetry) {
      resultLap.textContent = `Lap ${s.lap + 1}`;
      const metres = Math.round(s.metres);
      resultP.textContent = isBest
        ? `${metres} metres — new best`
        : `${metres} metres · best lap ${best.laps + 1}, ${best.metres} m`;
      resultEl.classList.toggle('best', isBest);
      resultEl.classList.add('on');
      pending = onRetry;
      armAt = performance.now() + RETRY_ARM_MS;
      addEventListener('keydown', fire);
      addEventListener('pointerdown', fire);
      // The button goes through the same latch, so the pointerdown that presses
      // it cannot also restart - one of the two finds `pending` already spent.
      retryEl.onclick = () => fire();
      retryEl.focus();
    },
    hide() {
      disarm();
      resultEl.classList.remove('on');
    },
  };
}
