import { MAX_SPEED } from './constants';
import { autoAccelPref, keyBindingsPref, keyLabel } from './controlprefs';
import { MEDAL_ORDER, medalFor } from './medals';
import type { MedalTargets, MedalTier } from './medals';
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
  // The full, scrollable board shown while paused (empty array hides it).
  setPauseLeaderboard(rows: LeaderboardRow[]): void;
  // Medal ladder above the pause board; null targets hide the strip entirely.
  setPauseMedals(targets: MedalTargets | null, bestMs: number | null): void;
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

// `onTogglePause` is only for the name prompt, which has to pause before it can
// hand the keyboard to a text field. Resume/restart/home are the top bar's now.
export function createUI(onRestart: () => void, onTogglePause: () => void): GameUI {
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
  let pauseRows: LeaderboardRow[] = [];

  // `compact` drops an all-zero minutes field. The in-race HUD is a glance, not
  // a table, and on a landscape phone that "00:" was a third of the time column
  // - width the name needed far more.
  function rowsHtml(rows: LeaderboardRow[], compact = false): string {
    const time = (ms: number) => (compact ? formatTarget(ms) : formatTime(ms));
    return rows
      .map(
        (r) =>
          `<div class="lb-row${r.isUser ? ' me' : ''}${r.isRival ? ' rival' : ''}${r.isTrainer ? ' trainer' : ''}">` +
          `<span class="lb-rank">${r.rank ?? '—'}</span>` +
          `<span class="lb-name">${escapeHtml(r.isUser ? playerName() : r.name)}</span>` +
          `<span class="lb-time">${r.timeMs === null ? (compact ? '--.---' : '--:--.---') : time(r.timeMs)}</span>` +
          `</div>`
      )
      .join('');
  }

  function renderLeaderboard() {
    if (lastRows.length === 0) {
      leaderboardEl.classList.add('hidden');
      return;
    }
    leaderboardEl.innerHTML = rowsHtml(lastRows, true);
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
  // Move and drift sit side by side rather than stacked - stacked, the column ran
  // most of the screen's height and read as a wall. The pause line goes here too:
  // it's the only place Space is ever advertised, and nobody found it otherwise.
  // Touch: two short labels sitting ON the controls they name - the left one
  // just above the parked joystick, the right one in the middle of the drift
  // half. Pointing at the control teaches faster than describing it, and the
  // icons and sub-lines this replaced were more to read, not less.
  controlsEl.innerHTML = isTouch
    ? `<span class="touch-steer">Use joystick to steer</span>` +
      `<span class="touch-drift">Hold this side to drift</span>`
    : `<div class="controls-groups">` +
      `<div class="controls-group">` +
      `<span class="controls-label">to move</span>` +
      `<div class="controls-row">${keyHtml(kb.forward)}</div>` +
      `<div class="controls-row">${keyHtml(kb.left)}${keyHtml(kb.back)}${keyHtml(kb.right)}</div>` +
      `</div>` +
      `<div class="controls-group">` +
      `<span class="controls-label">to drift</span>` +
      `<div class="controls-row">` +
      `${keyHtml(kb.drift)}<span class="controls-label">/</span>${keyHtml('Enter')}</div>` +
      `</div>` +
      `</div>` +
      `<div class="controls-row controls-pause">` +
      `${keyHtml('Space')}<span class="controls-label">to pause</span></div>`;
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
  restartBtn.className = 'ice-btn';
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
    // Both boards hold the name they were fetched with, so redraw them here -
    // otherwise a rename only appeared after a trip back to the menu.
    renderLeaderboard();
    if (pauseRows.length > 0) pauseBoardRows.innerHTML = rowsHtml(pauseRows);
  });
  paintName();
  pauseEl.appendChild(nameInput);

  // Medal ladder above the board: every tier's target time, and which of them
  // this player's best already clears. Resume/restart/home all live in the
  // top-left bar now, so the overlay itself carries only information.
  const pauseMedals = document.createElement('div');
  pauseMedals.className = 'pause-medals hidden';
  pauseEl.appendChild(pauseMedals);

  // Full board, browsable only while paused - the in-race HUD is two rows.
  // Opens scrolled to the player's own row.
  const pauseBoard = document.createElement('div');
  pauseBoard.className = 'pause-board hidden';
  const pauseBoardRows = document.createElement('div');
  pauseBoardRows.className = 'pause-board-rows';
  const pauseNav = document.createElement('div');
  pauseNav.className = 'pause-board-nav';
  const jumpTopBtn = document.createElement('button');
  jumpTopBtn.className = 'ice-btn pause-board-jump';
  jumpTopBtn.textContent = '⤒ Top';
  const jumpMeBtn = document.createElement('button');
  jumpMeBtn.className = 'ice-btn pause-board-jump';
  jumpMeBtn.textContent = '⤓ Your time';
  pauseNav.append(jumpTopBtn, jumpMeBtn);
  // No heading: it would push the rows down and make pausing look like the
  // standings jumped. The rows must land exactly where the HUD's were.
  pauseBoard.append(pauseBoardRows, pauseNav);
  pauseEl.appendChild(pauseBoard);

  // A ten-position window over the whole field, which scrolls behind it.
  const VISIBLE_ROWS = 10;
  const ownRow = () => pauseBoardRows.querySelector('.lb-row.me') as HTMLElement | null;

  // Sized from a real row rather than a hard-coded pixel height, so the window
  // stays exactly ten rows at any font size or browser zoom.
  // Also capped to a share of the viewport: ten rows is taller than a landscape
  // phone, and the overflowing board pushed the name field off the top and had
  // its own bottom clipped. Desktop is unaffected - ten rows wins there.
  // Everything in the pause column except the rows themselves - heading, name
  // field, medal strip, the board's own padding and nav, the gaps and the
  // overlay padding. Measured rather than assumed: a guessed constant was wrong
  // by 22px and clipped the board on a short phone, and the media queries hide
  // different pieces at different sizes, so no single number can be right.
  function pauseChromeHeight(): number {
    const style = getComputedStyle(pauseEl);
    const gap = parseFloat(style.rowGap) || 0;
    const shown = [...pauseEl.children].filter(
      (el) => getComputedStyle(el as HTMLElement).display !== 'none'
    ) as HTMLElement[];
    let used = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
    used += gap * Math.max(0, shown.length - 1);
    for (const el of shown) {
      // The board contributes only its frame; its rows are what we're sizing.
      used +=
        el === pauseBoard
          ? el.getBoundingClientRect().height - pauseBoardRows.getBoundingClientRect().height
          : el.getBoundingClientRect().height;
    }
    return used;
  }

  function sizeToVisibleRows() {
    const first = pauseBoardRows.querySelector('.lb-row') as HTMLElement | null;
    const h = first?.getBoundingClientRect().height ?? 0;
    if (h <= 0) return;
    const room = window.innerHeight - pauseChromeHeight();
    // Floored at two rows: below that the board says nothing, and .pause scrolls.
    pauseBoardRows.style.maxHeight = `${Math.max(h * 2, Math.min(h * VISIBLE_ROWS, room))}px`;
  }

  // Measured from bounding rects, not offsetTop: the rows are not the offset
  // parent, so offsets would be relative to the panel and centre the wrong row.
  // Instant, not smooth: it's a jump, and it must land the same way for players
  // who have reduced motion enabled.
  function scrollToOwnRow() {
    const el = ownRow();
    if (!el) return;
    const box = pauseBoardRows.getBoundingClientRect();
    const row = el.getBoundingClientRect();
    pauseBoardRows.scrollTop += row.top - box.top - box.height / 2 + row.height / 2;
  }

  jumpTopBtn.addEventListener('click', () => (pauseBoardRows.scrollTop = 0));
  jumpMeBtn.addEventListener('click', () => scrollToOwnRow());

  root.appendChild(pauseEl);

  // One-shot invitation after the first PB. It never steals focus - typing into
  // a field mid-lap would eat the driving keys - the button pauses first.
  //
  // On touch there is no button at all: every pixel of the screen is a control
  // surface, so a tap target placed in a thumb zone is a mis-tap waiting to
  // pause someone mid-lap. It becomes a plain message in the lap-message slot,
  // pointing at the pause menu where the field already lives.
  const namePromptEl = document.createElement('div');
  namePromptEl.className = isTouch ? 'name-prompt touch-note' : 'name-prompt';
  const namePromptText = document.createElement('span');
  namePromptText.textContent = isTouch
    ? 'your time is on the board — add your name in pause'
    : 'your time is on the board — name it?';
  namePromptEl.appendChild(namePromptText);
  if (!isTouch) {
    const namePromptBtn = document.createElement('button');
    namePromptBtn.className = 'ice-btn pause-action';
    namePromptBtn.textContent = 'Set name';
    namePromptBtn.addEventListener('click', () => {
      namePromptEl.classList.remove('show');
      onTogglePause(); // we're running, so this pauses
      nameInput.focus();
    });
    namePromptEl.appendChild(namePromptBtn);
  }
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
    setPauseLeaderboard(rows: LeaderboardRow[]) {
      pauseRows = rows;
      pauseBoard.classList.toggle('hidden', rows.length === 0);
      if (rows.length === 0) return;
      pauseBoardRows.innerHTML = rowsHtml(rows);
      const settle = () => {
        sizeToVisibleRows();
        scrollToOwnRow();
      };
      // Two frames to lay the rows out and resolve the window height, then again
      // once the webfonts land - they grow every row, which would otherwise size
      // and centre the window against a much shorter list.
      requestAnimationFrame(() => requestAnimationFrame(settle));
      void document.fonts?.ready.then(settle);
    },
    setPauseMedals(targets: MedalTargets | null, bestMs: number | null) {
      pauseMedals.classList.toggle('hidden', targets === null);
      if (!targets) return;
      // Everything up to the earned tier counts as won, matching the home tiles.
      const earned = bestMs === null ? null : medalFor(bestMs, targets);
      const earnedRank = earned === null ? -1 : MEDAL_ORDER.indexOf(earned);
      pauseMedals.innerHTML = MEDAL_ORDER.filter((t) => targets[t])
        .map((t) => {
          const won = MEDAL_ORDER.indexOf(t) <= earnedRank;
          return (
            `<div class="pause-medal${won ? ' earned' : ''}">` +
            `<span class="medal ${t}${won ? ' earned' : ''}"></span>` +
            `<span class="pause-medal-time">${formatTarget(targets[t]!)}</span>` +
            `</div>`
          );
        })
        .join('');
    },
    setGhostTag(which: GhostTagId, screenX: number, screenY: number, name: string) {
      const el = ghostTag[which];
      // Same name most frames - rewriting it would re-lay-out the tag every one.
      if (el.textContent !== name) el.textContent = name;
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

// Medal targets drop an empty minutes field: four chips have to fit the board's
// width, and "13.500" is unambiguous for a lap time. Falls back to the full
// clock on a track long enough to pass a minute.
function formatTarget(ms: number): string {
  const full = formatTime(ms);
  return full.startsWith('00:') ? full.slice(3) : full;
}

function formatTime(ms: number): string {
  const minutes = Math.floor(ms / 60000);
  const seconds = Math.floor((ms % 60000) / 1000);
  const millis = Math.floor(ms % 1000);
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}
