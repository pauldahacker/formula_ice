// The survival readout. Its own DOM, deliberately.
//
// ui.ts is one 1,900-line closure and every element in it is wired into the
// time-trial board, the hint machine and the callout queue. Adding survival's
// readout in there means touching that closure; building it here means survival
// can be deleted by removing two files. For a prototype that is the right trade.
import type { SurvivalState } from '../sim/survival';

export type SurvivalHud = {
  update(s: SurvivalState): void;
  showResult(s: SurvivalState, best: number, isBest: boolean, onRetry: () => void): void;
  hide(): void;
};

export function createSurvivalHud(): SurvivalHud {
  const root = document.createElement('div');
  root.className = 'sv';
  root.innerHTML =
    // Distance is the score, so it gets the big number where the lap clock used
    // to be. The melt bar that lived on the left is gone: it was a second,
    // unlabelled meter competing with the gap, and the cube itself now shows melt.
    `<div class="sv-dist"><b>0</b><span>metres</span></div>` +
    `<div class="sv-gap"><b>SAFE</b><span></span></div>` +
    // The ladder has to be visible or the run just feels arbitrarily unfair.
    `<div class="sv-lap"><b>LAP 1</b><span class="sv-pace"></span></div>` +
    // Melting is now constant, so it needs a readout you can act on: a ring that
    // drains, and a rate telling you whether chasing him is helping.
    `<div class="sv-ice"><div class="sv-ice-fill"></div><span class="sv-rate"></span></div>` +
    `<div class="sv-result"><h2>Melted</h2><p></p>` +
    `<button class="ice-btn pause-action sv-retry">Try again</button></div>`;
  document.body.appendChild(root);

  const distEl = root.querySelector('.sv-dist b') as HTMLElement;
  const gapEl = root.querySelector('.sv-gap b') as HTMLElement;
  const subEl = root.querySelector('.sv-gap span') as HTMLElement;
  const iceFill = root.querySelector('.sv-ice-fill') as HTMLElement;
  const rateEl = root.querySelector('.sv-rate') as HTMLElement;
  const lapEl = root.querySelector('.sv-lap b') as HTMLElement;
  const paceEl = root.querySelector('.sv-pace') as HTMLElement;
  const resultEl = root.querySelector('.sv-result') as HTMLElement;
  const resultP = resultEl.querySelector('p') as HTMLElement;
  const retryEl = root.querySelector('.sv-retry') as HTMLButtonElement;

  return {
    update(s) {
      distEl.textContent = String(Math.round(s.metres));
      // Only name the number when it is bad news; "on pace" is all you need to
      // know while you are fine.
      // The rule is binary, so the readout is too: in front of him or not. The
      // seconds are secondary and sit underneath, for players who want to know
      // HOW far - the word is what you read at speed.
      gapEl.textContent = s.safe ? 'SAFE' : 'MELTING';
      subEl.textContent = s.safe
        ? (-s.lagSec).toFixed(1) + 's ahead'
        : s.lagSec.toFixed(1) + 's behind';
      root.classList.toggle('warn', !s.safe && s.lagSec <= 3);
      root.classList.toggle('hot', !s.safe && s.lagSec > 3);
      // How much cube is left, and how fast it is going.
      iceFill.style.height = ((1 - s.melt) * 100).toFixed(1) + '%';
      rateEl.textContent = s.meltRate.toFixed(1) + '\u00d7';
      root.classList.toggle('melting', s.meltRate > 1.4);
      lapEl.textContent = 'LAP ' + (s.lap + 1);
      paceEl.textContent = 'his pace ' + s.paceScale.toFixed(2) + '\u00d7';
    },
    showResult(s, best, isBest, onRetry) {
      resultP.textContent = isBest
        ? `${Math.round(s.metres)} metres — new best · ${s.lap} laps`
        : `${Math.round(s.metres)} metres · ${s.lap} laps · best ${best}`;
      resultEl.classList.toggle('best', isBest);
      resultEl.classList.add('on');
      retryEl.onclick = onRetry;
      retryEl.focus();
    },
    hide() {
      resultEl.classList.remove('on');
    },
  };
}
