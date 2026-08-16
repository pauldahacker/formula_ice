// The survival readout. Its own DOM, deliberately.
//
// ui.ts is one 1,900-line closure and every element in it is wired into the
// time-trial board, the hint machine and the callout queue. Adding survival's
// readout in there means touching that closure; building it here means survival
// can be deleted by removing two files. For a prototype that is the right trade.
import type { SurvivalState } from '../sim/survival';
import type { SurvivalBest } from '../data/survivalrecords';

export type SurvivalHud = {
  update(s: SurvivalState): void;
  showResult(s: SurvivalState, best: SurvivalBest, isBest: boolean, onRetry: () => void): void;
  hide(): void;
};

export function createSurvivalHud(): SurvivalHud {
  const root = document.createElement('div');
  root.className = 'sv';
  root.innerHTML =
    // Distance is the score, so it gets the big number where the lap clock used
    // to be.
    `<div class="sv-dist"><b>0</b><span>metres</span></div>` +
    // Flakes left, where the gap to Professor Ice used to sit. It is the only
    // thing on screen you can act on directly: it says how many refills are
    // still out there on this lap.
    `<div class="sv-gap"><b>2</b><span>flakes left</span></div>` +
    // The ladder has to be visible or the run just feels arbitrarily unfair.
    `<div class="sv-lap"><b>LAP 1</b><span class="sv-pace"></span></div>` +
    // Melting is constant, so the ice left is the thing being managed.
    `<div class="sv-ice"><div class="sv-ice-fill"></div><span class="sv-rate"></span></div>` +
    // Laps read as levels, so the result leads with the lap and puts the
    // distance under it as the tiebreak it is.
    `<div class="sv-result"><h2>Melted</h2><p class="sv-result-lap"></p><p></p>` +
    `<button class="ice-btn pause-action sv-retry">Try again</button></div>`;
  document.body.appendChild(root);

  const distEl = root.querySelector('.sv-dist b') as HTMLElement;
  const flakeEl = root.querySelector('.sv-gap b') as HTMLElement;
  const flakeLabel = root.querySelector('.sv-gap span') as HTMLElement;
  const iceFill = root.querySelector('.sv-ice-fill') as HTMLElement;
  const rateEl = root.querySelector('.sv-rate') as HTMLElement;
  const lapEl = root.querySelector('.sv-lap b') as HTMLElement;
  const paceEl = root.querySelector('.sv-pace') as HTMLElement;
  const resultEl = root.querySelector('.sv-result') as HTMLElement;
  const resultLap = resultEl.querySelector('.sv-result-lap') as HTMLElement;
  const resultP = resultEl.querySelector('p:not(.sv-result-lap)') as HTMLElement;
  const retryEl = root.querySelector('.sv-retry') as HTMLButtonElement;

  return {
    update(s) {
      distEl.textContent = String(Math.round(s.metres));
      flakeEl.textContent = String(s.flakesLeft);
      flakeLabel.textContent = s.flakesLeft === 1 ? 'flake left' : 'flakes left';
      // The warning is about the CUBE now, not about a gap to anyone: past two
      // thirds gone, the readout starts asking for a flake.
      root.classList.toggle('warn', s.melt > 0.62 && s.melt <= 0.82);
      root.classList.toggle('hot', s.melt > 0.82);
      const left = (1 - s.melt) * 100;
      iceFill.style.height = left.toFixed(1) + '%';
      // The bar says how much; the number under it says how much precisely. The
      // melt SPEED lives with the lap instead, because that is the ladder rather
      // than the resource - printing it in both places just read as two meters.
      rateEl.textContent = Math.round(left) + '%';
      root.classList.toggle('melting', s.melt > 0.62);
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
      retryEl.onclick = onRetry;
      retryEl.focus();
    },
    hide() {
      resultEl.classList.remove('on');
    },
  };
}
