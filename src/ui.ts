import { MAX_SPEED } from './constants';
import { autoAccelPref, keyBindingsPref, keyLabel } from './controlprefs';
import type { MedalTier } from './medals';
import { submitName } from './net/leaderboard';
import type { LeaderboardRow } from './net/leaderboard';
import { playerName, setPlayerName, isAutoGuestName } from './net/identity';

// The two floating name tags: 'player' over the yellow (own-best) ghost,
// 'rival' over the pink (leaderboard rival) ghost.
export type GhostTagId = 'player' | 'rival';

export type GameUI = {
  setTime(ms: number): void;
  showResult(ms: number, isNewBest: boolean): void;
  hideResult(): void;
  showPause(): void;
  hidePause(): void;
  setLeaderboard(rows: LeaderboardRow[]): void;
  setGhostTag(which: GhostTagId, screenX: number, screenY: number, name: string): void;
  hideGhostTag(which: GhostTagId): void;
  flashLapDelta(deltaMs: number | null, medal?: MedalTier | null): void;
  flashChase(text: string, kind: 'rival' | 'own'): void;
  // One-shot after the first PB; silent once shown or once a name is chosen.
  promptName(): void;
  setSpeed(unitsPerSecond: number): void;
  showControls(): void;
  hideControls(): void;
};

export function createUI(onRestart: () => void, onMenu: () => void, onResume: () => void): GameUI {
  const root = document.getElementById('app');
  if (!root) throw new Error('#app root element not found');

  const timerEl = document.createElement('div');
  timerEl.className = 'timer';
  // Rubik Maps has no tabular digits, so each glyph sits in a fixed-width cell
  // to keep the readout from wobbling as digits tick over.
  const timerCells: HTMLSpanElement[] = [];
  for (const ch of formatTime(0)) {
    const cell = document.createElement('span');
    if (/\d/.test(ch)) cell.className = 'timer-cell';
    cell.textContent = ch;
    timerCells.push(cell);
    timerEl.appendChild(cell);
  }
  root.appendChild(timerEl);


  // Standings under the timer: the players just above you plus your own row.
  const leaderboardEl = document.createElement('div');
  leaderboardEl.className = 'leaderboard hidden';
  root.appendChild(leaderboardEl);

  // Kept so a rename can redraw without refetching; the own row always takes its
  // name from playerName() at render time rather than from the stored row.
  let lastRows: LeaderboardRow[] = [];

  function renderLeaderboard() {
    if (lastRows.length === 0) {
      leaderboardEl.classList.add('hidden');
      return;
    }
    leaderboardEl.innerHTML = lastRows
      .map(
        (r) =>
          `<div class="lb-row${r.isUser ? ' me' : ''}${r.isRival ? ' rival' : ''}${r.isTrainer ? ' trainer' : ''}">` +
          `<span class="lb-rank">${r.rank ?? '—'}</span>` +
          `<span class="lb-name">${escapeHtml(r.isUser ? playerName() : r.name)}</span>` +
          `<span class="lb-time">${r.timeMs === null ? '--:--.---' : formatTime(r.timeMs)}</span>` +
          `</div>`
      )
      .join('');
    leaderboardEl.classList.remove('hidden');
  }

  // Floating name tags positioned each frame over their ghosts (main.ts).
  const ghostTagPlayer = document.createElement('div');
  ghostTagPlayer.className = 'ghost-tag player hidden';
  const ghostTagRival = document.createElement('div');
  ghostTagRival.className = 'ghost-tag rival hidden';
  root.append(ghostTagPlayer, ghostTagRival);
  const ghostTag = { player: ghostTagPlayer, rival: ghostTagRival };

  // Lap-finish banner: the time delta vs the previous PB, green/red, auto-fades.
  const bannerEl = document.createElement('div');
  bannerEl.className = 'lap-banner';
  root.appendChild(bannerEl);
  let bannerTimer = 0;

  // One-shot goal callout at race start ("catch the pink ghost — name").
  const chaseEl = document.createElement('div');
  chaseEl.className = 'chase-hint';
  root.appendChild(chaseEl);
  let chaseTimer = 0;

  // Controls hint - shown while idle, hidden once the player starts driving.
  // Touch devices get the thumb-zone hint; everyone else the keyboard keys.
  const isTouch = window.matchMedia('(pointer: coarse)').matches;
  const controlsEl = document.createElement('div');
  controlsEl.className = 'controls-hint';
  // Keyboard keys come from the (rebindable) settings; codes render as labels.
  const kb = keyBindingsPref.get();
  const keyHtml = (k: string) => `<span class="key">${keyLabel(k)}</span>`;
  controlsEl.innerHTML = isTouch
    ? `<span class="controls-label">you accelerate automatically</span>` +
      `<span class="controls-label">drag left side to steer · pull down to brake</span>` +
      `<span class="controls-label">hold right side to drift</span>`
    : `<span class="controls-label">to move</span>` +
      `<div class="controls-row">${keyHtml(kb.forward)}</div>` +
      `<div class="controls-row">${keyHtml(kb.left)}${keyHtml(kb.back)}${keyHtml(kb.right)}</div>` +
      `<span class="controls-label">to drift</span>` +
      `<div class="controls-row">` +
      `${keyHtml(kb.drift)}<span class="controls-label">/</span>${keyHtml('Enter')}</div>`;
  // PC only: with auto-accelerate enabled (home settings), the forward key
  // above is optional and the hint should say why.
  const autoNoteEl = document.createElement('span');
  autoNoteEl.className = 'controls-label';
  autoNoteEl.textContent = 'auto-accelerate on';
  autoNoteEl.style.display = autoAccelPref.get() ? '' : 'none';
  if (!isTouch) controlsEl.appendChild(autoNoteEl);

  // Auto-accelerate changes racing lines (no lift-off coasting), so while it's
  // on it must never be invisible - a persistent chip, not just the idle hint.
  const autoChip = document.createElement('div');
  autoChip.className = 'auto-chip';
  autoChip.textContent = 'auto-accelerate on';
  autoChip.style.display = !isTouch && autoAccelPref.get() ? '' : 'none';
  root.appendChild(autoChip);
  root.appendChild(controlsEl);

  // Speed gauge: a 3/4 ring (gap at the bottom) that fills white with
  // speed/MAX_SPEED over a gray track, with the number in the transparent hole.
  // Both arc paths use pathLength=100 so the fill is just a dasharray percent.
  const arc = 'M 28.79 71.21 A 30 30 0 1 1 71.21 71.21';
  const speedEl = document.createElement('div');
  speedEl.className = 'speed';
  speedEl.innerHTML =
    `<svg class="speed-gauge" viewBox="0 0 100 100">` +
    `<path class="speed-track" d="${arc}" pathLength="100" />` +
    `<path class="speed-fill" d="${arc}" pathLength="100" />` +
    `</svg><div class="speed-value">0</div>`;
  root.appendChild(speedEl);
  const speedFill = speedEl.querySelector('.speed-fill') as SVGPathElement;
  const speedValue = speedEl.querySelector('.speed-value') as HTMLDivElement;

  const resultEl = document.createElement('div');
  resultEl.className = 'result hidden';

  const resultTime = document.createElement('p');
  resultEl.appendChild(resultTime);

  const restartBtn = document.createElement('button');
  restartBtn.textContent = 'Restart';
  restartBtn.addEventListener('click', onRestart);
  resultEl.appendChild(restartBtn);

  root.appendChild(resultEl);

  const pauseEl = document.createElement('div');
  pauseEl.className = 'pause hidden';

  const pauseText = document.createElement('p');
  pauseText.textContent = 'Paused';
  pauseEl.appendChild(pauseText);

  // Name editor lives here rather than on the landing page, where a text field
  // reads as a signup gate. Persists on change (blur/Enter) and reflects back
  // the normalized value; left empty you still race as Guest-#####.
  const nameInput = document.createElement('input');
  nameInput.className = 'pause-name-input';
  nameInput.type = 'text';
  nameInput.maxLength = 24;
  nameInput.spellcheck = false;
  nameInput.placeholder = 'Nickname';
  const paintName = () => {
    const name = playerName();
    nameInput.value = isAutoGuestName(name) ? '' : name;
  };
  nameInput.addEventListener('change', () => {
    setPlayerName(nameInput.value);
    paintName();
    void submitName(playerName()); // no-ops offline
    // The standings hold the name they were fetched with, so redraw them here -
    // otherwise a rename only appeared after a trip back to the menu.
    renderLeaderboard();
  });
  paintName();
  pauseEl.appendChild(nameInput);

  // Resume / Restart / Menu, stacked and same-sized. Menu lives here (not in
  // the corner) - reachable only via pause.
  const pauseResumeBtn = document.createElement('button');
  pauseResumeBtn.className = 'pause-action pause-resume-btn';
  pauseResumeBtn.textContent = 'Resume';
  pauseResumeBtn.addEventListener('click', onResume);
  pauseEl.appendChild(pauseResumeBtn);

  const pauseRestartBtn = document.createElement('button');
  pauseRestartBtn.className = 'pause-action pause-restart-btn';
  pauseRestartBtn.textContent = 'Restart';
  pauseRestartBtn.addEventListener('click', onRestart);
  pauseEl.appendChild(pauseRestartBtn);

  const pauseMenuBtn = document.createElement('button');
  pauseMenuBtn.className = 'pause-action pause-menu-btn';
  pauseMenuBtn.textContent = 'Menu';
  pauseMenuBtn.addEventListener('click', onMenu);
  pauseEl.appendChild(pauseMenuBtn);

  root.appendChild(pauseEl);

  // One-shot invitation after the first PB. It never steals focus - typing into
  // a field mid-lap would eat the driving keys - the button pauses first.
  const namePromptEl = document.createElement('div');
  namePromptEl.className = 'name-prompt';
  const namePromptText = document.createElement('span');
  namePromptText.textContent = 'your time is on the board — name it?';
  const namePromptBtn = document.createElement('button');
  namePromptBtn.className = 'pause-action';
  namePromptBtn.textContent = 'Set name';
  namePromptBtn.addEventListener('click', () => {
    namePromptEl.classList.remove('show');
    onResume(); // really a pause toggle: we're running, so this pauses
    nameInput.focus();
  });
  namePromptEl.append(namePromptText, namePromptBtn);
  root.appendChild(namePromptEl);
  let namePrompted = false;

  return {
    setTime(ms: number) {
      const text = formatTime(ms);
      for (let i = 0; i < timerCells.length; i++) timerCells[i].textContent = text[i];
    },
    showResult(ms: number, isNewBest: boolean) {
      resultTime.textContent = isNewBest
        ? `Finished in ${formatTime(ms)} — new best!`
        : `Finished in ${formatTime(ms)}`;
      resultEl.classList.remove('hidden');
    },
    hideResult() {
      resultEl.classList.add('hidden');
    },
    showPause() {
      pauseEl.classList.remove('hidden');
    },
    hidePause() {
      pauseEl.classList.add('hidden');
    },
    setLeaderboard(rows: LeaderboardRow[]) {
      lastRows = rows;
      renderLeaderboard();
    },
    setGhostTag(which: GhostTagId, screenX: number, screenY: number, name: string) {
      const el = ghostTag[which];
      el.textContent = name;
      el.style.transform = `translate(-50%, -100%) translate(${screenX}px, ${screenY}px)`;
      el.classList.remove('hidden');
    },
    hideGhostTag(which: GhostTagId) {
      ghostTag[which].classList.add('hidden');
    },
    flashLapDelta(deltaMs: number | null, medal: MedalTier | null = null) {
      clearTimeout(bannerTimer);
      // No banner on a medal-less first lap - there's no PB to compare against.
      if (deltaMs === null && medal === null) {
        bannerEl.classList.remove('show');
        return;
      }
      const faster = deltaMs !== null && deltaMs < 0;
      const deltaHtml =
        deltaMs === null ? '' : `<span>${faster ? '-' : '+'}${formatTime(Math.abs(deltaMs))}</span>`;
      const medalHtml = medal ? `<span class="medal-line ${medal}">${medal} medal!</span>` : '';
      bannerEl.innerHTML = deltaHtml + medalHtml;
      bannerEl.className = `lap-banner ${deltaMs === null || faster ? 'faster' : 'slower'} show`;
      bannerTimer = window.setTimeout(() => bannerEl.classList.remove('show'), 2500);
    },
    flashChase(text: string, kind: 'rival' | 'own') {
      clearTimeout(chaseTimer);
      chaseEl.textContent = text;
      chaseEl.className = `chase-hint ${kind} show`;
      chaseTimer = window.setTimeout(() => chaseEl.classList.remove('show'), 3500);
    },
    setSpeed(unitsPerSecond: number) {
      const frac = Math.min(Math.max(unitsPerSecond / MAX_SPEED, 0), 1);
      speedFill.style.strokeDasharray = `${frac * 100} 100`;
      speedValue.textContent = `${Math.round(unitsPerSecond)}`;
    },
    promptName() {
      if (namePrompted || !isAutoGuestName(playerName())) return;
      namePrompted = true;
      namePromptEl.classList.add('show');
      window.setTimeout(() => namePromptEl.classList.remove('show'), 8000);
    },
    showControls() {
      controlsEl.classList.remove('hidden');
    },
    hideControls() {
      controlsEl.classList.add('hidden');
    },
  };
}

// Names come from other players, so escape before going through innerHTML.
function escapeHtml(s: string): string {
  const div = document.createElement('div');
  div.textContent = s;
  return div.innerHTML;
}

function formatTime(ms: number): string {
  const minutes = Math.floor(ms / 60000);
  const seconds = Math.floor((ms % 60000) / 1000);
  const millis = Math.floor(ms % 1000);
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}
