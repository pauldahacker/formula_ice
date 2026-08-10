import { MAX_SPEED } from './constants';
import { autoAccelPref, hasDriftedPref, hasPausedPref, keyBindingsPref, keyLabel, liftHintSeenPref } from './controlprefs';
import { MEDAL_ORDER, medalFor } from './medals';
import type { MedalTargets, MedalTier } from './medals';
import { submitName } from './net/leaderboard';
import type { LeaderboardRow } from './net/leaderboard';
import { playerName, setPlayerName, isAutoGuestName } from './net/identity';

// The mid-lap lessons the controls plate can carry, one at a time. Named rather
// than boolean so answering one can never cancel another - see dismissHint.
export type HintName = 'drift' | 'pause' | 'lift';
const HINT_PHASES = ['phase-drift', 'phase-pause', 'phase-lift'];

// The two floating name tags: 'player' over the yellow (own-best) ghost,
// 'rival' over the pink (leaderboard rival) ghost.
export type GhostTagId = 'player' | 'rival';

export type GameUI = {
  setTime(ms: number): void;
  showResult(ms: number, isNewBest: boolean): void;
  hideResult(): void;
  showPause(): void;
  hidePause(): void;
  // `locked` greys the field the same way the pre-race board does, for a player
  // who hasn't finished a lap yet.
  setLeaderboard(rows: LeaderboardRow[], locked?: boolean): void;
  // The whole field, in the HUD board's own corner, while the cube waits at the
  // line. Rows carrying a stored lap are clickable - picking one makes that
  // player the pink ghost. Cleared by setLeaderboard, which the first input calls.
  // `locked` greys the field for a player who hasn't finished a lap: they can
  // see who they'd be joining, but the rows don't respond and the line above them
  // names the goal instead of the gesture.
  // `keepScroll` for a redraw the player caused themselves (picking a rival):
  // the board stays where they had scrolled to instead of snapping to their row.
  setPreRaceBoard(
    rows: LeaderboardRow[],
    onPick: (row: LeaderboardRow) => void,
    locked?: boolean,
    keepScroll?: boolean
  ): void;
  // Hand the corner back to the two-row HUD (the race has started).
  endPreRaceBoard(): void;
  // The full, scrollable board shown while paused (empty array hides it). Rows
  // carrying a stored lap are clickable when onPick is given, same as pre-race.
  setPauseLeaderboard(
    rows: LeaderboardRow[],
    onPick?: (row: LeaderboardRow) => void,
    keepScroll?: boolean
  ): void;
  // Medal ladder above the pause board; null targets hide the strip entirely.
  setPauseMedals(targets: MedalTargets | null, bestMs: number | null): void;
  setGhostTag(which: GhostTagId, screenX: number, screenY: number, name: string): void;
  hideGhostTag(which: GhostTagId): void;
  flashLapDelta(deltaMs: number | null, medal?: MedalTier | null): void;
  // The places a new PB was worth, joining the banner flashLapDelta just put up.
  // Called a fetch after it, since only the board knows where the time landed.
  // `from` null means "just say where it landed" - a first lap with no climb to
  // draw. Nothing is drawn for a PB that gained no places: the delta said it all.
  flashRankGain(from: number | null, to: number): void;
  flashChase(text: string, kind: 'rival' | 'own'): void;
  // The way on to another track, in the pause panel. Named rather than "menu":
  // the board above it is what makes a player wonder where else they'd rank.
  setNextTrack(name: string, onGo: () => void): void;
  setSpeed(unitsPerSecond: number): void;
  showControls(): void;
  hideControls(): void;
  // The drift lesson, once the lap is under way: touch shades and names the drift
  // half immediately; PC cuts the plate down to the drift keys, on a delay, and
  // only for a player who has never drifted.
  flashDriftHint(): void;
  // The pause lesson, fired once the player has driven for a while. PC only, and
  // one-shot for good: pause is where the full board, the rival picker and the way
  // to another track live, so never finding it hides all three.
  flashPauseHint(): void;
  // The lift-off lesson: coasting turns the nose in harder. Shown once to every
  // keyboard player - unlike drift, having done it by accident teaches nothing.
  // Never under auto-accelerate, which puts the coast state out of reach entirely.
  flashLiftHint(): void;
  // Drop a mid-lap lesson because it was answered - and only that one. Answering
  // a lesson that isn't live is a no-op. Leaves the start screen's plate alone.
  dismissHint(which: HintName): void;
};

// Resume/restart/home are the top bar's. Nothing outside the pause panel needs to
// pause any more - the name prompt was the last caller that did.
export function createUI(onRestart: () => void): GameUI {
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
  let pausePick: ((row: LeaderboardRow) => void) | null = null;
  // Medal targets for this track, handed over with the pause medal strip. Kept so
  // the pause board can colour the player's own time by the tier it earned.
  let pauseTargets: MedalTargets | null = null;

  // `compact` drops an all-zero minutes field. The in-race HUD is a glance, not
  // a table, and on a landscape phone that "00:" was a third of the time column
  // - width the name needed far more.
  // `offset` is the index of rows[0] within the whole field. The boards render a
  // window rather than the field (see createRowWindow), and data-i has to stay
  // the ABSOLUTE index or every click would pick whoever happened to be that far
  // down the currently-rendered slice.
  function rowsHtml(
    rows: LeaderboardRow[],
    compact = false,
    pickable = false,
    tiered = false,
    offset = 0
  ): string {
    const time = (ms: number) => (compact ? formatTarget(ms) : formatTime(ms));
    return rows
      .map((r, n) => {
        const i = offset + n;
        const canRace = pickable && !!r.userId && r.timeMs !== null;
        // The player's own time in its medal's colour - and only theirs. Every
        // row tinted would put four more meanings on the channel that already
        // says "you" and "your rival", and a settled board's top ten is one flat
        // block of the same tier anyway (style.css carries the rest of the why).
        const tier =
          tiered && r.isUser && r.timeMs !== null && pauseTargets
            ? medalFor(r.timeMs, pauseTargets)
            : null;
        return (
          `<div class="lb-row${r.isUser ? ' me' : ''}${r.isRival ? ' rival' : ''}${r.isTrainer ? ' trainer' : ''}` +
          `${canRace ? ' pickable' : ''}" data-i="${i}"${canRace ? ' title="Race this ghost"' : ''}>` +
          `<span class="lb-rank">${r.rank ?? '—'}</span>` +
          `<span class="lb-name">${escapeHtml(r.isUser ? playerName() : r.name)}</span>` +
          `<span class="lb-time${tier ? ` tier-${tier}` : ''}">` +
          `${r.timeMs === null ? (compact ? '--.---' : '--:--.---') : time(r.timeMs)}</span>` +
          `</div>`
        );
      })
      .join('');
  }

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
  type RowWindow = {
    setRows(rows: LeaderboardRow[]): void;
    scrollToIndex(i: number, place: 'centre' | 'bottom'): void;
    repaint(): void;
    rowHeight(): number;
  };

  function createRowWindow(
    scroller: HTMLElement,
    html: (rows: LeaderboardRow[], offset: number) => string
  ): RowWindow {
    const inner = document.createElement('div');
    scroller.replaceChildren(inner);
    let all: LeaderboardRow[] = [];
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

    scroller.addEventListener('scroll', () => paint(), { passive: true });

    return {
      setRows(rows) {
        all = rows;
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
    };
  }

  // The rank column is a fixed width per breakpoint, which was right while a
  // board was a top-N: three digits covered everything. The field is now the
  // whole track and Try Not To Drift is past 2800, so a four-digit rank ran
  // straight into the name beside it. Sized from the widest rank actually on this
  // board, in ch against tabular digits, so every row lines up and the column
  // costs nothing on a track with 40 players.
  function setRankWidth(board: HTMLElement, rows: LeaderboardRow[]): void {
    let widest = 0;
    for (const r of rows) if (r.rank && r.rank > widest) widest = r.rank;
    const digits = Math.max(2, String(widest).length);
    board.style.setProperty('--lb-rank-w', `${digits}ch`);
  }

  // True while the player hasn't finished a lap, so the HUD greys its field the
  // same way the pre-race board does rather than looking like a different board.
  let lockedBoard = false;

  // The corner board's line, mid-lap. Never an instruction: the rows aren't
  // clickable while driving, so it names the target instead - the goal on the
  // first lap, the rival after it. Silent with no rival to name, and on touch,
  // where the two-row HUD has no height to spare beside the timer.
  function hudNote(): string {
    if (isTouch) return '';
    if (lockedBoard) return `<div class="lb-note">Finish a lap to enter</div>`;
    const rival = lastRows.find((r) => r.isRival);
    return rival ? `<div class="lb-note">Try to beat ${escapeHtml(rival.name)}</div>` : '';
  }

  function renderLeaderboard() {
    if (lastRows.length === 0) {
      leaderboardEl.classList.add('hidden');
      return;
    }
    leaderboardEl.innerHTML = hudNote() + rowsHtml(lastRows, true);
    // The HUD window is nine rows, but they're the nine around the player, so on
    // a big field they are four-digit ranks in the narrowest board the game has.
    setRankWidth(leaderboardEl, lastRows);
    leaderboardEl.classList.toggle('locked', lockedBoard);
    leaderboardEl.classList.remove('hidden');
  }

  // Pre-race, the same board grows down its own corner into the whole field and
  // its rows become clickable. Deliberately NOT a new panel in the middle of the
  // screen: this corner already holds standings, so nothing new lands on the
  // cube or the start gate, and the first input shrinks it back to two rows.
  // The board's own width, read rather than hardcoded: style.css sizes it per
  // breakpoint (184 / 220 / 240 / 330), and the grown board deliberately keeps
  // whatever the two-row HUD has, so a constant here would be wrong at three of
  // those four. Computed style works even while the panel is hidden.
  function boardWidth(): number {
    return parseFloat(getComputedStyle(leaderboardEl).width) || 240;
  }
  let pickHandler: ((row: LeaderboardRow) => void) | null = null;
  let preRaceRows: LeaderboardRow[] = [];
  // The grown board's row window, rebuilt with the board's chrome.
  let preRaceWindow: RowWindow | null = null;
  // True only while the grown board owns the corner, so the HUD's own refreshes
  // keep their rows to themselves until the race starts.
  let preRaceMode = false;

  // The player's row parked at the bottom of the visible window, the way the
  // pause board lands on it - the rows worth reading are the ones just above.
  // By index, not by element: the player's row is usually outside the rendered
  // window, so there is nothing in the DOM to measure an offset from.
  function jumpToOwnRow() {
    preRaceWindow?.scrollToIndex(
      preRaceRows.findIndex((r) => r.isUser),
      'bottom'
    );
  }

  leaderboardEl.addEventListener('click', (e) => {
    if (!pickHandler) return;
    const target = e.target as HTMLElement;
    const jump = target.closest('.lb-jump') as HTMLElement | null;
    if (jump) {
      if (jump.dataset.jump === 'top') {
        const scroller = leaderboardEl.querySelector('.lb-scroll') as HTMLElement | null;
        if (scroller) scroller.scrollTop = 0;
        // Repaint here rather than waiting on the scroll event: that arrives a
        // frame later, and the jump would land on rank 1 while the rows on
        // screen were still whatever the player had scrolled to.
        preRaceWindow?.repaint();
      } else jumpToOwnRow();
      return;
    }
    const rowEl = target.closest('.lb-row');
    if (!rowEl) return;
    const row = preRaceRows[Number((rowEl as HTMLElement).dataset.i)];
    if (row?.userId && row.timeMs !== null) pickHandler(row);
  });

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
  // What the banner said before the rank line was appended, so flashRankGain can
  // add to it without re-deriving the time and medal it is joining.
  let bannerHtml = '';

  // One-shot goal callout at race start ("catch the pink ghost — name").
  const chaseEl = document.createElement('div');
  chaseEl.className = 'chase-hint';
  root.appendChild(chaseEl);

  // How long the drift hint stays up once the lap is under way. It's a cap, not a
  // duration: main.ts drops the hint the moment drift is actually held.
  // Four seconds was not enough to read it, understand it and act on it while
  // also steering for the first time, and it expired on players mid-thought.
  const DRIFT_HINT_MS = 9000;
  // PC only, and the reason it waits: at the lights the goal callout ("catch the
  // pink ghost") owns the screen, and the player read the full key plate seconds
  // ago on the start screen - a third thing arriving there is noise. Someone
  // still not drifting this far into a lap is the person the hint was written
  // for, and by then they are usually in a wall. Touch shows immediately instead:
  // its lesson is WHERE the control is, and half the screen being a button is not
  // something a start screen can teach.
  const DRIFT_HINT_DELAY_MS = 4500;
  // The pause lesson, PC only - touch has a pause button in the top bar and no
  // key to name, and its plate carries no pause row to show. Shorter than the
  // drift cap: two keys with no timing to them, read in a glance, and unlike drift
  // it is sitting over a road the player is already driving competently.
  const PAUSE_HINT_MS = 7000;
  // The lift-off lesson. Longest cap of the three: the other two name a control
  // and are done, this one asks the player to change how they drive a corner, and
  // it wants to still be there for the corner they try it on.
  const LIFT_HINT_MS = 11000;
  // One plate, so one timer: a phase starting always cancels whatever the last
  // one had pending. Nothing can arrive over the top of another lesson.
  let hintTimer = 0;
  // WHICH lesson that timer belongs to, from the moment it is armed until it is
  // hidden again. Without this the only question the code could answer was "is a
  // hint pending", so answering one lesson silently cancelled another.
  let liveHint: HintName | null = null;

  // Arm a mid-lap lesson: hide the plate, wait out whatever else the moment is
  // already saying, then show the plate cut down to this phase and take it away
  // again after `capMs`. delayMs 0 shows it straight away (touch drift).
  function armHint(phase: HintName, delayMs: number, capMs: number) {
    clearTimeout(hintTimer);
    liveHint = phase;
    const show = () => {
      controlsEl.classList.remove('hidden', 'phase-steer', ...HINT_PHASES);
      controlsEl.classList.add(`phase-${phase}`);
      hintTimer = window.setTimeout(() => {
        controlsEl.classList.add('hidden');
        liveHint = null;
      }, capMs);
    };
    if (delayMs === 0) {
      show();
      return;
    }
    controlsEl.classList.add('hidden');
    hintTimer = window.setTimeout(show, delayMs);
  }

  // Controls hint - shown while idle, hidden once the player starts driving.
  // Touch devices get the thumb-zone hint; everyone else the keyboard keys.
  const isTouch = window.matchMedia('(pointer: coarse)').matches;
  const controlsEl = document.createElement('div');
  controlsEl.className = 'controls-hint phase-steer';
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
    ? `<span class="touch-steer">Use joystick<br>to steer</span>` +
      `<span class="touch-drift">Hold this side<br>to drift</span>`
    : `<div class="controls-groups">` +
      // Named halves: mid-lap the plate keeps only the drift column (flashDriftHint).
      `<div class="controls-group move">` +
      `<span class="controls-label">to move</span>` +
      `<div class="controls-row">${keyHtml(kb.forward)}</div>` +
      `<div class="controls-row">${keyHtml(kb.left)}${keyHtml(kb.back)}${keyHtml(kb.right)}</div>` +
      `</div>` +
      `<div class="controls-group drift">` +
      `<span class="controls-label">to drift</span>` +
      `<div class="controls-row">` +
      // The bound key (Space by default) then Shift, which is the one players
      // arrive with from other racers. Enter drifts too but stays unadvertised:
      // three glyphs made this row wider than the WASD block beside it.
      `${keyHtml(kb.drift)}<span class="controls-label">/</span>${keyHtml('ShiftLeft')}</div>` +
      `</div>` +
      `</div>` +
      `<div class="controls-row controls-pause">` +
      `${keyHtml('Escape')}<span class="controls-label">/</span>${keyHtml('KeyP')}` +
      `<span class="controls-label">to pause</span></div>` +
      // Never part of the start screen: it is a technique, not a control, and the
      // plate is already teaching three of those. Hidden until phase-lift wants it.
      `<div class="controls-row controls-lift">` +
      `<span class="controls-label">release</span>${keyHtml(kb.forward)}` +
      `<span class="controls-label">for more control</span></div>`;
  // PC only: with auto-accelerate enabled (home settings), the forward key
  // above is optional and the hint should say why.
  // Visibility by class, not by inline display: the mid-lap drift plate has to be
  // able to hide this too (it annotates the move keys, which are gone by then, and
  // the persistent auto-chip below already carries the state), and an inline
  // display would outrank the stylesheet rule that does it.
  const autoNoteEl = document.createElement('span');
  autoNoteEl.className = autoAccelPref.get() ? 'controls-label auto-note' : 'controls-label auto-note hidden';
  autoNoteEl.textContent = 'auto-accelerate on';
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
    // The window re-renders from pauseRows, which carries the new name.
    pauseWindow?.repaint();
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
  // The same line the pre-race board carries. It does push the rows down a
  // little, which the no-heading rule below was avoiding - but the pause board is
  // the one place a player browses the whole field at rest, and until it said so
  // there was nothing anywhere telling them the rows do anything when clicked.
  const pauseNote = document.createElement('div');
  pauseNote.className = 'lb-note';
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
  // Same gesture as the pre-race board: a row with a stored lap becomes the pink
  // ghost. The jump buttons live in pauseNav, so they never reach this.
  pauseBoardRows.addEventListener('click', (e) => {
    if (!pausePick) return;
    const rowEl = (e.target as HTMLElement).closest('.lb-row') as HTMLElement | null;
    if (!rowEl) return;
    const row = pauseRows[Number(rowEl.dataset.i)];
    if (row?.userId && row.timeMs !== null) pausePick(row);
  });

  pauseBoard.append(pauseNote, pauseBoardRows, pauseNav);
  pauseEl.appendChild(pauseBoard);

  // Last in the panel on purpose: you read where you stand, and the way out is
  // underneath it. Above the board it would compete with the name field, and at
  // the top it would read as "leave" rather than "what next".
  const nextTrackBtn = document.createElement('button');
  nextTrackBtn.className = 'ice-btn pause-next-track hidden';
  pauseEl.appendChild(nextTrackBtn);

  // A ten-position window over the whole field, which scrolls behind it.
  const VISIBLE_ROWS = 10;
  // The pause board's row window, rebuilt each time the board is filled.
  let pauseWindow: RowWindow | null = null;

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
    const h = pauseWindow?.rowHeight() ?? 0;
    if (h <= 0) return;
    // A gap at the bottom, so the last thing in the column - the next-track
    // button - doesn't end flush against the edge of a short embed. Without it
    // the sums balance exactly and the button looks half cut off.
    const room = window.innerHeight - pauseChromeHeight() - 16;
    // Floored at two rows: below that the board says nothing, and .pause scrolls.
    pauseBoardRows.style.maxHeight = `${Math.max(h * 2, Math.min(h * VISIBLE_ROWS, room))}px`;
    // The height just applied changes which rows the window covers.
    pauseWindow?.repaint();
  }

  // By index rather than by element: the player's row is usually outside the
  // rendered window, so there is nothing in the DOM to measure an offset from.
  // Instant, not smooth: it's a jump, and it must land the same way for players
  // who have reduced motion enabled.
  function scrollToOwnRow() {
    pauseWindow?.scrollToIndex(
      pauseRows.findIndex((r) => r.isUser),
      'centre'
    );
  }

  jumpTopBtn.addEventListener('click', () => {
    pauseBoardRows.scrollTop = 0;
    pauseWindow?.repaint();
  });
  jumpMeBtn.addEventListener('click', () => scrollToOwnRow());

  root.appendChild(pauseEl);

  // The mid-lap name and next-track prompts used to live here. Both are now the
  // pause panel's job - it already carries the nickname field and the next-track
  // button - and the pause hint is what points a player at it. Two fewer things
  // competing for the lap boundary, which could fire four callouts in one frame.
  // Callout scheduling. Crossing the line can fire four of these inside one
  // frame - the delta, a new medal, the next goal and the name prompt - and on a
  // phone that was three stacked panels covering the cube you were still
  // driving. On touch they take turns in a single slot near the timer; a desktop
  // has the room, so there they keep their own rows and overlap as before.
  const calloutTimers = new Map<HTMLElement, number>();
  const calloutQueue: { el: HTMLElement; ms: number }[] = [];
  let calloutShowing: HTMLElement | null = null;
  let queueTimer = 0;
  function flashCallout(el: HTMLElement, ms: number) {
    if (!isTouch) {
      clearTimeout(calloutTimers.get(el));
      el.classList.add('show');
      calloutTimers.set(el, window.setTimeout(() => el.classList.remove('show'), ms));
      return;
    }
    dropCallout(el); // a re-fired message moves to the back rather than queueing twice
    calloutQueue.push({ el, ms });
    if (!calloutShowing) startNextCallout();
  }

  // Keep a message that is ALREADY up for a while longer, without moving it: a
  // second line arriving on a banner mid-read needs time to be read, but
  // re-flashing would restart a desktop fade or send a touch message to the back
  // of the queue. Only ever extends - a later, shorter call can't cut it short.
  function extendCallout(el: HTMLElement, extraMs: number) {
    if (isTouch) {
      const queued = calloutQueue.find((c) => c.el === el);
      if (queued) queued.ms += extraMs;
      else if (calloutShowing === el) {
        clearTimeout(calloutTimers.get(el));
        calloutTimers.set(el, window.setTimeout(() => dropCallout(el), extraMs));
      }
      return;
    }
    clearTimeout(calloutTimers.get(el));
    calloutTimers.set(el, window.setTimeout(() => el.classList.remove('show'), extraMs));
  }

  // 1st, 2nd, 3rd, 4th - and 11th/12th/13th, which break the last-digit rule.
  function ordinal(n: number): string {
    const tens = n % 100;
    const suffix =
      tens >= 11 && tens <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th';
    return `${n.toLocaleString('en-US')}${suffix}`;
  }

  // The number climbing the board, which is the whole point of the line: seeing
  // 1,309th tick down to 842nd is the reward, where being told "842nd" is just a
  // fact. Eased out so it moves fast and settles, and capped in duration so a
  // 900-place jump doesn't outlast the banner carrying it. Honours reduced
  // motion by landing on the final number immediately.
  function countRank(el: HTMLElement | null, from: number | null, to: number) {
    if (!el) return;
    // Nothing to count through: a placement with no climb behind it is already
    // showing its final number, and inventing a start to slide from would be
    // animating a rank the player never held.
    if (from === null || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      el.textContent = ordinal(to);
      return;
    }
    const ms = Math.min(1100, 400 + Math.abs(from - to) * 1.2);
    const t0 = performance.now();
    const step = () => {
      const p = Math.min(1, (performance.now() - t0) / ms);
      const eased = 1 - Math.pow(1 - p, 3);
      el.textContent = ordinal(Math.round(from + (to - from) * eased));
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  // The one place the slot is handed on, and it cancels any pending hand-off
  // first - so a message pulled and re-queued in the same tick can't leave two
  // timers racing to advance the queue.
  function startNextCallout(delayMs = 0) {
    clearTimeout(queueTimer);
    if (delayMs > 0) {
      queueTimer = window.setTimeout(() => startNextCallout(), delayMs);
      return;
    }
    const next = calloutQueue.shift();
    calloutShowing = next ? next.el : null;
    if (!next) return;
    next.el.classList.add('show');
    queueTimer = window.setTimeout(() => {
      next.el.classList.remove('show');
      calloutShowing = null;
      // A beat of empty slot between two messages, or the second reads as the
      // first one having changed its mind.
      startNextCallout(220);
    }, next.ms);
  }

  // Pull a callout whether it's queued, showing or (on desktop) just running out.
  function dropCallout(el: HTMLElement) {
    clearTimeout(calloutTimers.get(el));
    calloutTimers.delete(el);
    const queued = calloutQueue.findIndex((c) => c.el === el);
    if (queued >= 0) calloutQueue.splice(queued, 1);
    el.classList.remove('show');
    if (calloutShowing === el) {
      calloutShowing = null;
      startNextCallout(220);
    }
  }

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
    setLeaderboard(rows: LeaderboardRow[], locked = false) {
      lastRows = rows;
      lockedBoard = locked;
      // While the pre-race board is up, the two HUD rows are only being kept
      // current UNDERNEATH it. Rendering here would tear the board down, which
      // is what a background refresh (reconcileBest lands a round-trip after
      // load) was doing about a second after it appeared.
      if (preRaceMode) return;
      renderLeaderboard();
    },
    endPreRaceBoard() {
      preRaceMode = false;
      pickHandler = null;
      preRaceRows = [];
      leaderboardEl.classList.remove('full', 'locked');
      renderLeaderboard();
    },
    setPreRaceBoard(
      rows: LeaderboardRow[],
      onPick: (row: LeaderboardRow) => void,
      locked = false,
      keepScroll = false
    ) {
      // Only grow if the corner is genuinely free. On a KEYBOARD screen the hint
      // is a centred ~600px panel, so on a narrow window a full-height board
      // lands straight on top of it - measured rather than guessed at a
      // breakpoint, because the panel's width comes from its own content.
      // On touch the hint is a transparent full-screen layer with its labels
      // down by the joystick, so its box spans the whole viewport and this test
      // rejected every time - which is why a phone never got a board to pick
      // from. There is nothing up in that corner to collide with there.
      const hintRight =
        isTouch || controlsEl.classList.contains('hidden')
          ? 0
          : controlsEl.getBoundingClientRect().right;
      const boardLeft = root.clientWidth - boardWidth() - 16;
      if (rows.length === 0 || boardLeft < hintRight + 16) {
        preRaceMode = false;
        pickHandler = null;
        preRaceRows = [];
        leaderboardEl.classList.remove('full');
        renderLeaderboard();
        return;
      }
      preRaceMode = true;
      preRaceRows = rows;
      pickHandler = onPick;
      // Where the player had scrolled to, so a redraw doesn't yank them back.
      // Picking the fastest name on a long board redraws it, and jumping to your
      // own row afterwards hid the very row you just turned pink.
      const wasAt = keepScroll
        ? (leaderboardEl.querySelector('.lb-scroll') as HTMLElement | null)?.scrollTop ?? null
        : null;
      leaderboardEl.classList.remove('hidden');
      leaderboardEl.classList.add('full');
      leaderboardEl.classList.toggle('locked', locked);
      // Chrome only - the rows are the row window's, below. The widest rank on
      // the board sizes its column: past 999 a fixed one ran the number straight
      // into the name beside it.
      leaderboardEl.innerHTML =
        // One line, and which line depends on where the player stands: the goal
        // while the board is still closed to them, the gesture once it isn't.
        // Teaching a control they don't have yet only reads as a broken one.
        `<div class="lb-note">${
          locked ? 'Finish a lap to enter' : `${isTouch ? 'Tap' : 'Click'} any user to chase them`
        }</div>` +
        `<div class="lb-scroll"></div>` +
        `<div class="lb-nav">` +
        `<button class="ice-btn lb-jump" data-jump="top">⤒ Top</button>` +
        // Short form on touch: the board is 184px wide there, and "Your time" clipped.
        `<button class="ice-btn lb-jump" data-jump="me">⤓ ${isTouch ? 'You' : 'Your time'}</button>` +
        `</div>`;
      const scroller = leaderboardEl.querySelector('.lb-scroll') as HTMLElement;
      setRankWidth(leaderboardEl, rows);
      preRaceWindow = createRowWindow(scroller, (slice, offset) =>
        rowsHtml(slice, true, !locked, false, offset)
      );
      preRaceWindow.setRows(rows);
      // Exactly as many rows as the corner board it grows out of, so the lights
      // going out doesn't swap one board for a differently-sized one. The whole
      // field is still in there to scroll; only the window matches. Measured from
      // a real row, and again once the webfonts land, since they grow every row.
      const sizeToHudRows = () => {
        const h = preRaceWindow?.rowHeight() ?? 0;
        if (h <= 0) return;
        const want = h * Math.max(2, lastRows.length || VISIBLE_ROWS);
        // Everything above and below the rows - the line, the jump buttons, the
        // board's padding - measured rather than assumed, then whatever is left
        // between the board's top and the bottom of the window. Floored at two
        // rows: shorter than that the board says nothing at all.
        const box = leaderboardEl.getBoundingClientRect();
        const chrome = box.height - scroller.getBoundingClientRect().height;
        const room = window.innerHeight - box.top - chrome - 16;
        scroller.style.height = `${Math.max(h * 2, Math.min(want, room))}px`;
        // The row height the fonts settled on changes which rows the window
        // covers, so re-measure and repaint against the height just applied.
        preRaceWindow?.repaint();
      };
      sizeToHudRows();
      void document.fonts?.ready.then(sizeToHudRows);
      if (wasAt !== null) {
        scroller.scrollTop = wasAt;
        preRaceWindow.repaint();
      } else jumpToOwnRow();
    },
    setPauseLeaderboard(rows: LeaderboardRow[], onPick?: (row: LeaderboardRow) => void, keepScroll = false) {
      pauseRows = rows;
      pausePick = onPick ?? null;
      pauseBoard.classList.toggle('hidden', rows.length === 0);
      if (rows.length === 0) return;
      const wasAt = keepScroll ? pauseBoardRows.scrollTop : null;
      pauseNote.textContent = `${isTouch ? 'Tap' : 'Click'} any user to chase them`;
      // Only when the rows actually answer a click. Without a pick handler the
      // line would be advertising a control that isn't there.
      pauseNote.classList.toggle('hidden', !pausePick);
      setRankWidth(pauseBoard, rows);
      pauseWindow = createRowWindow(pauseBoardRows, (slice, offset) =>
        rowsHtml(slice, false, !!pausePick, true, offset)
      );
      pauseWindow.setRows(rows);
      const settle = () => {
        sizeToVisibleRows();
        // Same rule as the pre-race board: opening lands on your row, a redraw
        // leaves the player where they were.
        if (wasAt !== null) {
          pauseBoardRows.scrollTop = wasAt;
          pauseWindow?.repaint();
        } else scrollToOwnRow();
      };
      // Two frames to lay the rows out and resolve the window height, then again
      // once the webfonts land - they grow every row, which would otherwise size
      // and centre the window against a much shorter list.
      requestAnimationFrame(() => requestAnimationFrame(settle));
      void document.fonts?.ready.then(settle);
    },
    setPauseMedals(targets: MedalTargets | null, bestMs: number | null) {
      // Set before the early return: the board below reads these to colour the
      // own time, and it must fall back to plain text when there's no ladder.
      pauseTargets = targets;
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
      // No banner on a medal-less first lap - there's no PB to compare against.
      if (deltaMs === null && medal === null) {
        dropCallout(bannerEl);
        return;
      }
      const faster = deltaMs !== null && deltaMs < 0;
      const deltaHtml =
        deltaMs === null ? '' : `<span>${faster ? '-' : '+'}${formatTime(Math.abs(deltaMs))}</span>`;
      const medalHtml = medal ? `<span class="medal-line ${medal}">${medal} medal!</span>` : '';
      bannerEl.innerHTML = deltaHtml + medalHtml;
      bannerHtml = bannerEl.innerHTML;
      bannerEl.className = `lap-banner ${deltaMs === null || faster ? 'faster' : 'slower'}`;
      flashCallout(bannerEl, 2500);
    },
    flashRankGain(from: number | null, to: number) {
      const passed = from === null ? 0 : from - to;
      // A null `from` is a first lap with no climb to draw - landed last, or the
      // first time on an empty board. The position is still worth saying: it is
      // the thing that makes the next lap worth driving. Everything else with
      // nothing gained is a lap that already told its story through the delta.
      if (from !== null && passed <= 0) return;
      // Appended to whatever the banner is already saying, so the time, the medal
      // and the places won read as one result rather than three notifications.
      bannerEl.innerHTML =
        bannerHtml +
        `<span class="rank-line">` +
        `<b class="rank-now">${ordinal(from ?? to)}</b>` +
        (passed > 0
          ? `<i class="rank-up">▲ ${passed.toLocaleString('en-US')}</i>`
          : `<i class="rank-in">on the board</i>`) +
        `</span>`;
      // Already on screen: leave the slot alone and let the line appear on the
      // banner the player is reading. Re-firing here would drop it to the back of
      // the touch queue, so the reward for the lap would arrive after whatever
      // else was waiting - or, on desktop, restart a fade already half done.
      const showing = bannerEl.classList.contains('show');
      if (!showing) flashCallout(bannerEl, 2600);
      else extendCallout(bannerEl, 1600);
      countRank(bannerEl.querySelector('.rank-now') as HTMLElement, from, to);
    },
    flashChase(text: string, kind: 'rival' | 'own') {
      chaseEl.textContent = text;
      chaseEl.className = `chase-hint ${kind}`;
      // Picking a rival fires this line while the keyboard hint is still up, and
      // that hint is an opaque-enough plate later in the DOM - centred, the line
      // was simply painted over. It hangs below the plate instead, measured
      // rather than guessed at a breakpoint because the panel's height comes from
      // its own content. Touch has no plate (bare labels down by the joystick),
      // and there its box spans the whole viewport, so it keeps the centred row.
      const hintBottom =
        isTouch || controlsEl.classList.contains('hidden')
          ? 0
          : controlsEl.getBoundingClientRect().bottom;
      chaseEl.classList.toggle('under-hint', hintBottom > 0);
      chaseEl.style.top = hintBottom > 0 ? `${hintBottom + 16}px` : '';
      // Shorter on touch: it's second in a queue there, so its dwell is time the
      // name prompt behind it is still waiting to be seen.
      flashCallout(chaseEl, isTouch ? 2800 : 3500);
    },
    setSpeed(unitsPerSecond: number) {
      const frac = Math.min(Math.max(unitsPerSecond / MAX_SPEED, 0), 1);
      speedFill.style.strokeDasharray = `${frac * 100} 100`;
      speedValue.textContent = `${Math.round(unitsPerSecond)}`;
    },
    setNextTrack(name: string, onGo: () => void) {
      // "Next: X", not "Next track: X →": Stalinist One is a wide face, and the
      // longest name (Try Not To Drift 2) wrapped the button onto two lines.
      nextTrackBtn.textContent = `Next: ${name}`;
      nextTrackBtn.onclick = onGo;
      nextTrackBtn.classList.remove('hidden');
    },
    showControls() {
      clearTimeout(hintTimer);
      liveHint = null;
      controlsEl.classList.remove('hidden', ...HINT_PHASES);
      controlsEl.classList.add('phase-steer');
    },
    hideControls() {
      clearTimeout(hintTimer);
      liveHint = null;
      controlsEl.classList.add('hidden');
      controlsEl.classList.remove('phase-steer', ...HINT_PHASES);
    },
    // Pull a lesson because it was ANSWERED - and only that lesson. It used to
    // clear the timer whatever was on it, which was quietly fatal: lift-off is
    // detected on every frame the throttle is off, so the first time a player
    // eased into a corner it cancelled whichever hint was still counting down.
    // Both the lap-1 drift hint and the lap-2 pause hint arm on a 4.5s delay, and
    // nobody drives 4.5s without lifting, so in practice neither ever appeared.
    // Also deliberately not hideControls: that would blank the start screen's own
    // plate for anyone who paused before setting off, and leave it blank on resume.
    dismissHint(which: HintName) {
      if (liveHint !== which) return;
      clearTimeout(hintTimer);
      liveHint = null;
      controlsEl.classList.add('hidden');
      controlsEl.classList.remove(...HINT_PHASES);
    },
    flashLiftHint() {
      // Not on touch, per the ask - and it would be wrong there anyway: the stick
      // has its own coast plateau and the labels sit on the controls, not on keys.
      //
      // Suppressed under auto-accelerate for a harder reason than clutter. With it
      // on, input.ts forces forward to 1 whenever no key is held, so `forward <= 0`
      // is unreachable and lifting off does literally nothing. The advice would be
      // false, and the player would be told to try something that cannot work.
      //
      // Not gated on having lifted before, unlike the drift hint on drifting: a
      // player who has drifted has plainly found drift, but coming off the
      // throttle happens by accident constantly - braking, crashing, letting go -
      // and none of it teaches that coasting turns the nose in. Everyone gets it
      // once. Marked on arming rather than on showing: 4.5s later is soon enough
      // that losing the lesson to a player who quits inside that window is a
      // better trade than risking it twice.
      if (isTouch || autoAccelPref.get() || liftHintSeenPref.get()) return;
      liftHintSeenPref.set(true);
      // No arming delay, unlike drift. Drift is armed by the lights, where the
      // goal callout already owns the screen; these two are armed by a stopwatch
      // that has no reason to coincide with anything, and the plate sits at the
      // top of the screen while the lap banner sits at 40% - so there is nothing
      // to wait out, and waiting would only push the lesson further from the
      // moment it was timed for.
      armHint('lift', 0, LIFT_HINT_MS);
    },
    flashPauseHint() {
      // Touch has a pause button in the top bar, and its plate is two bare labels
      // with no pause row to reveal - there is no key to name and nothing to show.
      if (isTouch || hasPausedPref.get()) return;
      armHint('pause', 0, PAUSE_HINT_MS);
    },
    flashDriftHint() {
      clearTimeout(hintTimer);
      liveHint = null;
      // Already knows the mechanic (any track, any session): nothing left to
      // teach, so the plate just goes rather than replaying the lesson.
      if (hasDriftedPref.get()) {
        controlsEl.classList.add('hidden');
        controlsEl.classList.remove('phase-steer', ...HINT_PHASES);
        return;
      }
      // PC used to get NOTHING here - the plate was hidden outright at the lights
      // and drift was never mentioned again. That left the one control a newcomer
      // cannot infer advertised only on a screen they had already dismissed:
      // without it the cube understeers straight into the wall on the first real
      // corner, which reads as a game that doesn't turn rather than as a mechanic
      // not yet found. So keep the plate, cut down to the outstanding lesson, and
      // arm it on a delay. Drifting cancels it, so a player who finds it alone
      // never sees it.
      //
      // Touch shows the same lesson immediately (delay 0): the steering label goes,
      // the drift half darkens and names itself. Before the start that shading sat
      // over the leaderboard and made a scrollable, tappable board look like an
      // inert backdrop - so it only ever appears here, with the cube moving.
      armHint('drift', isTouch ? 0 : DRIFT_HINT_DELAY_MS, DRIFT_HINT_MS);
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
