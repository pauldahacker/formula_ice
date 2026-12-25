// lint-exempt:size createUI is one closure over 106 locals; see the block above.
import { formatTime, formatTarget, escapeHtml } from './format';
import { MAX_SPEED } from '../core/constants';
import { autoAccelPref, hasDriftedPref, hasPausedPref, keyBindingsPref, keyLabel, liftHintSeenPref } from '../data/controlprefs';
import { MEDAL_ORDER, medalFor } from '../data/medals';
import { isUnlocked } from '../data/unlocks';
import type { MedalTargets, MedalTier } from '../data/medals';
import { survivalMedalFor, nextSurvivalTarget } from '../data/survivalmedals';
import type { SurvivalTargets } from '../data/survivalmedals';
import { submitName } from '../net/leaderboard';
import type { LeaderboardRow } from '../net/leaderboard';
import { playerName, setPlayerName, isAutoGuestName } from '../net/identity';
import { playSound, playSoundFor } from '../audio/oneshots';
import { iconArrowRight, iconArrowUp, iconHome, iconPlay, iconRestart } from './icons';
import { createTrackTile } from './menu';
import { createRowWindow, VISIBLE_ROWS } from './rowwindow';
import type { RowWindow } from './rowwindow';
import type { TrackDef } from '../data/tracks';
import { TRAINER_NAME } from '../data/trainer';

// ---------------------------------------------------------------------------
// WHY THIS FILE IS STILL ~1900 LINES, ON PURPOSE
//
// Every other oversized file in src/ turned out to be several jobs sharing a
// namespace, and split cleanly. This one did not, and the difference was
// measured rather than guessed: createUI declares 106 locals, and the pause
// panel alone - about 1,000 lines of it - reads 69 of them that are declared
// outside it and never redeclared inside. It reaches into the leaderboard
// renderer (renderLeaderboard, createRowWindow, lastRows, boardWidth,
// setRankWidth, jumpToOwnRow), the hint state machine (armHint, clearPlate,
// liveHint, pendingHint, hintClearAt) and the callout queue.
//
// Extracting it therefore means one of two things: threading a 69-field context
// object, which is strictly worse than the closure it replaces, or a real
// component redesign with defined interfaces. The second is the right answer
// eventually - but it is days of work on the ONE surface with no test coverage,
// because all of it is visual and npm test cannot see any of it.
//
// So: left whole, deliberately. If you do redesign it, the seam to cut on is
// the leaderboard renderer - it is what the pause panel, the pre-race board and
// the two-row HUD all share, and pulling THAT out first shrinks the coupling
// before anything else is moved.
// ---------------------------------------------------------------------------

// The mid-lap lessons the controls plate can carry, one at a time. Named rather
// than boolean so answering one can never cancel another - see dismissHint.
export type HintName = 'drift' | 'pause' | 'lift' | 'go';
const HINT_PHASES = ['phase-drift', 'phase-pause', 'phase-lift', 'phase-go'];

// The two floating name tags: 'player' over the yellow (own-best) ghost,
// 'rival' over the pink (leaderboard rival) ghost.
export type GhostTagId = 'player' | 'rival';

export type GameUI = {
  setTime(ms: number): void;
  showResult(ms: number, isNewBest: boolean): void;
  hideResult(): void;
  // The gate opening: freeze, name the medal, and point at the board it unlocks.
  // Calls back when it has finished, which is main.ts's cue to open the pause
  // panel - the celebration says what you can now do, the panel is where you do it.
  // `climb` is where the player stood when the session began and where they stand
  // now; null, or a climb of zero, simply shows no line. A PROMISE is accepted
  // because the landing rank is usually a fetch behind the moment the medal is
  // won, and the celebration must start at that moment - the reel simply joins
  // when the number arrives (or never, on null).
  // `opts.skipAfterMs` is when a tap or key starts ending it early; 0 means from
  // the first frame. Defaults to TRAINER_WIN_SKIP_MS.
  celebrateTrainerWin(
    tier: MedalTier,
    climb: { from: number; to: number } | null | Promise<{ from: number; to: number } | null>,
    opts: { skipAfterMs?: number },
    onDone: () => void
  ): void;
  // Run a pointer demonstrating a click on one of the board's rows. The
  // trainer-win hand-off turns it on; the next ordinary pause turns it off.
  // Nothing else in the panel changes - see the note on the implementation.
  spotlightBoard(on: boolean): void;
  showPause(): void;
  /** Names the map above the Paused heading - mode-aware, from main. */
  setPauseTrack(name: string): void;
  hidePause(): void;
  // `locked` greys the field the same way the pre-race board does, for a player
  // who hasn't finished a lap yet.
  setLeaderboard(rows: LeaderboardRow[], locked?: boolean): void;
  /** The corner badge's numbers: the player's rank and the field size. Either
   *  null hides it. Trial only - survival never calls it. */
  setRank(rank: number | null, total: number | null): void;
  // Bring the corner board up for `ms`, then hide it again. The lap result is
  // what it is for; main.ts sizes the window from the delta it just showed.
  revealBoard(ms: number): void;
  // Hide it for the lap about to be driven (called at the lights).
  hideBoardForLap(): void;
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
  /** Survival's ladder in the same strip: lap targets, and the best lap reached. */
  setPauseSurvivalMedals(targets: SurvivalTargets | null, bestLap: number | null): void;
  /** Survival's board in the pause panel: the whole field, scrolled and jumped
   *  exactly like the time-trial one. A renderer rather than a row type because
   *  survival's rows are not this board's rows - no time, no rival, nothing
   *  clickable - so ui.ts windows them without ever reading them. `ownIndex` is
   *  the player's row, where "Your distance" jumps. Empty rows hide the board. */
  setPauseSurvivalBoard<T>(rows: T[], html: (slice: T[], offset: number) => string, ownIndex: number): void;
  /** Survival's lap, in the centre column under the callouts. */
  setSurvivalLap(text: string): void;
  setGhostTag(which: GhostTagId, screenX: number, screenY: number, name: string): void;
  hideGhostTag(which: GhostTagId): void;
  /** A lap just done: its time, the gap to the best before it, and a medal if it won one. Any of them may be missing. */
  flashLapDelta(deltaMs: number | null, medal?: MedalTier | null, lapMs?: number | null): void;
  /** A line in the lap banner's place and style, e.g. "Last lap!" in a melt race. */
  flashLapText(text: string): void;
  // The places a new PB was worth, joining the banner flashLapDelta just put up.
  // Called a fetch after it, since only the board knows where the time landed.
  // `from` null means "just say where it landed" - a first lap with no climb to
  // draw. Nothing is drawn for a PB that gained no places: the delta said it all.
  flashRankGain(from: number | null, to: number): void;
  // "You're on the leaderboard" + a way to be named, right under the banner. Once
  // per page load, and silent for anyone who already has a name.
  promptName(): void;
  flashChase(text: string, kind: 'rival' | 'own'): void;
  /** The chase line, held until dismissChase answers it - for the one lesson
   *  with a completable goal ("grab the snowflakes"): a timed flash was gone
   *  before a first-timer had stopped learning to steer. */
  stickyChase(text: string, kind: 'rival' | 'own'): void;
  dismissChase(): void;
  // The way on to another track, in the pause panel. Named rather than "menu":
  // the board above it is what makes a player wonder where else they'd rank.
  setNextTrack(track: TrackDef, onGo: () => void): void;
  /** `top`: the speed that fills the ring. The game's own top speed, but for endless, whose ceiling climbs. */
  setSpeed(unitsPerSecond: number, top?: number): void;
  showControls(): void;
  hideControls(): void;
  // The drift lesson, once the lap is under way: touch shades and names the drift
  // half immediately; PC cuts the plate down to the drift keys, on a delay, and
  // only for a player who has never drifted.
  /** `force` shows it even for a player who has drifted before - survival's own
   *  one-shot lesson, which has its own pref (see controlprefs). */
  flashDriftHint(force?: boolean): void;
  // The pause lesson, fired once the player has driven for a while. PC only, and
  // one-shot for good: pause is where the full board, the rival picker and the way
  // to another track live, so never finding it hides all three.
  flashPauseHint(): void;
  // The lift-off lesson: coasting turns the nose in harder. Shown once to every
  // keyboard player - unlike drift, having done it by accident teaches nothing.
  // Never under auto-accelerate, which puts the coast state out of reach entirely.
  flashLiftHint(): void;
  // "Press W to accelerate", in the start plate's own keys: the clock is running and
  // the throttle has not been touched (Paul, 2026-11-27). Up at once and held until
  // dismissHint('go') answers it; a lesson it displaces comes back afterwards.
  flashGoHint(): void;
  /** "Wrong way!", held for as long as the cube travels against the road (sim/wrongway.ts). */
  setWrongWay(on: boolean): void;
  // Drop a mid-lap lesson because it was answered - and only that one. Answering
  // a lesson that isn't live is a no-op. Leaves the start screen's plate alone.
  dismissHint(which: HintName): void;
};

// `onTogglePause` serves the two places inside the UI that move the pause state
// themselves: the name prompt, which has to pause before it can hand the
// keyboard to a text field, and the pause panel's own Continue button. Restart
// and home are still the top bar's.
// lint-exempt:fn One closure over 106 locals; the pause panel alone reads 69 of
// them. See the block at the top of this file for the measurement and for the
// seam to cut on first if it is ever redesigned.
// `onHome` is the pause panel's square.
export function createUI(onRestart: () => void, onTogglePause: () => void, onHome: () => void): GameUI {
  const root = document.getElementById('app');
  if (!root) throw new Error('#app root element not found');

  // Declared up here rather than beside the controls hint that first needed it:
  // half the surfaces below now branch on it, including the callout stack, and a
  // pure media query has nothing to wait for.
  const isTouch = window.matchMedia('(pointer: coarse)').matches;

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
  if (!isTouch) {
    // Paul, 2026-12-24: "written in small, under the time display". In time trial alone, as the timer is.
    const line = document.createElement('div');
    line.className = 'timer-pause';
    line.textContent = 'Press P to pause';
    timerEl.appendChild(line);
  }
  root.appendChild(timerEl);


  // Standings under the timer: the players just above you plus your own row.
  // The rank badge: "57/6023" big in the top-right corner while driving, in
  // the board's own dirt face, half-transparent, its three pieces stepping
  // diagonally down like a hand-written fraction (Paul). It stands in for the
  // board, which hides itself mid-lap: the one number a racer wants without
  // reading a table is where they stand, and this puts it in the corner the
  // eye already knows the standings live in. Hidden whenever the board itself
  // is up, so the two never share the corner.
  const rankBadgeEl = document.createElement('div');
  rankBadgeEl.className = 'rank-badge hidden';
  rankBadgeEl.innerHTML =
    `<span class="rb-label">world ranking</span>` +
    `<span class="rb-nums"><span class="rb-rank"></span><span class="rb-slash">/</span><span class="rb-total"></span></span>`;
  root.appendChild(rankBadgeEl);
  const rbRankEl = rankBadgeEl.querySelector('.rb-rank') as HTMLElement;
  const rbTotalEl = rankBadgeEl.querySelector('.rb-total') as HTMLElement;
  let badgeRank: number | null = null;
  let badgeTotal: number | null = null;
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
          `<span class="lb-rank">${r.rank ?? '-'}</span>` +
          `<span class="lb-name">${escapeHtml(r.isUser ? playerName() : r.name)}</span>` +
          `<span class="lb-time${tier ? ` tier-${tier}` : ''}">` +
          `${r.timeMs === null ? (compact ? '--.---' : '--:--.---') : time(r.timeMs)}</span>` +
          `</div>`
        );
      })
      .join('');
  }

  // The scroll window and its per-row tick live in rowwindow.ts now, shared with
  // survival's start-line board - the seam the header block above names.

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
    // Touch normally has no room for a line here - the two-row HUD sits beside a
    // 48px timer. The locked state is the exception, and has to be: a greyed board
    // with no explanation is just a broken board, and on touch this is the ONLY
    // place the reason can appear, because a first-time player never gets the full
    // pre-race panel that carries it (showPreRaceBoard bails before their first
    // time). The extra line is 14px, and the callout stack below is positioned to
    // clear the taller of the two states.
    if (isTouch) return lockedBoard ? `<div class="lb-note">Beat ${TRAINER_NAME}</div>` : '';
    // Names the gate rather than describing it. "Finish a lap to enter" was true
    // when any time opened the board; the door is Professor Ice now, and he is
    // the pink cube already on track - so the line points at something the player
    // can see rather than at an abstraction.
    if (lockedBoard) return `<div class="lb-note">Beat ${TRAINER_NAME} to enter</div>`;
    const rival = lastRows.find((r) => r.isRival);
    return rival ? `<div class="lb-note">Try to beat ${escapeHtml(rival.name)}</div>` : '';
  }

  // The corner board is a LAP RESULT now, not a permanent fixture. It used to sit
  // in the corner for the whole lap, which made it wallpaper: nine rows that do
  // not change while you drive, in the one part of the screen a player glances at
  // when something has happened. Shown only at a crossing, for a beat, it is
  // information again - and the rest of the lap is the road.
  //
  // Zero means "not being held", which is the state during a lap and before the
  // first one. Pre-race is its own mode and ignores all of this: that board is
  // the full-height clickable one, and it is deliberately up while parked.
  let boardHoldUntil = 0;
  let boardHideTimer = 0;
  // Whether the pause panel is up. Everything that puts a message on screen checks
  // this and waits rather than firing into a stopped game.
  let uiPaused = false;
  // Whether the medal celebration is up. Same suppression as uiPaused, but its
  // own flag: the celebration runs BEFORE showPause turns uiPaused on, and on
  // the survival path it hands off to the result screen, which is not a pause.
  // Without it, the rank line and the name ask - which land a fetch after the
  // crossing that started the celebration - printed behind the win screen.
  let celebrating = false;
  // Driving, as opposed to parked on the line. Only the driving state hides the
  // board: parked, it is what the player is reading before they set off, and the
  // pre-race mode below turns it into the full clickable field.
  let racing = false;

  // The badge shows exactly when the board does not: driving, board away, and
  // a rank to show. Repainted from every board decision so the corner always
  // holds one of the two.
  function paintRankBadge() {
    const boardUp = !leaderboardEl.classList.contains('hidden');
    const show = racing && !preRaceMode && !boardUp && badgeRank !== null && badgeTotal !== null;
    if (show) {
      rbRankEl.textContent = `#${badgeRank}`; // a position, not a count
      rbTotalEl.textContent = String(Math.max(badgeTotal!, badgeRank!));
    }
    rankBadgeEl.classList.toggle('hidden', !show);
  }

  function renderLeaderboard() {
    renderLeaderboardRows();
    paintRankBadge();
  }

  function renderLeaderboardRows() {
    if (lastRows.length === 0) {
      leaderboardEl.classList.add('hidden');
      return;
    }
    // Mid-lap, with nothing being held: away it goes. Not while parked, where the
    // board is what the player is reading before they set off.
    if (!preRaceMode && racing && boardHoldUntil <= Date.now()) {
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
    if (row?.userId && row.timeMs !== null) {
      // Same sound as the climb: the board is about to redraw around a different
      // name, and it is the one gesture where the player moves the list rather
      // than earning their way up it. One shot, not playSoundFor - a redraw has
      // no duration to match.
      playSound('scroll');
      pickHandler(row);
    }
  });

  // Floating name tags positioned each frame over their ghosts (main.ts).
  const ghostTagPlayer = document.createElement('div');
  ghostTagPlayer.className = 'ghost-tag player hidden';
  const ghostTagRival = document.createElement('div');
  ghostTagRival.className = 'ghost-tag rival hidden';
  root.append(ghostTagPlayer, ghostTagRival);
  const ghostTag = { player: ghostTagPlayer, rival: ghostTagRival };

  // Every message that floats over the middle of the screen lives in this one
  // column, stacked rather than each pinned to its own percentage of the height.
  // They used to be positioned independently - the banner centred on 40%, the
  // goal line on 50% - which only held while both stayed short. A lap boundary
  // fires both at once, and once the banner grew its rank line and the goal line
  // wrapped to two lines, the 10% of height between the two anchors stopped being
  // enough: below ~535px tall they touched, and on a 560x470 window they sat 70px
  // deep inside each other. A column cannot overlap itself at any size, so this is
  // the fix for the whole class rather than a nudge to two magic numbers.
  const calloutsEl = document.createElement('div');
  calloutsEl.className = 'callouts';
  root.appendChild(calloutsEl);

  // Lap-finish banner: the time delta vs the previous PB, green/red, auto-fades.
  const bannerEl = document.createElement('div');
  bannerEl.className = 'lap-banner';
  calloutsEl.appendChild(bannerEl);

  // Survival's lap, LAST in the callout column so it sits under whatever the
  // column is currently saying. Permanent rather than a callout: the messages
  // above it arrive and leave, this is a readout and has to be there for the
  // whole run - and being the last child is what keeps "grab the snowflakes to
  // refreeze" from ever printing over it, which is what a fixed offset could not
  // promise against a message that grows a second line.
  // Built here even in time trial (one empty div) rather than behind a flag: the
  // column's order is the guarantee, and an element inserted later would have to
  // re-establish it.
  const svLapEl = document.createElement('div');
  svLapEl.className = 'sv-lap-banner';
  calloutsEl.appendChild(svLapEl);
  // Long enough to read at speed, short enough that it is gone before the next
  // thing needs the column. The lap-delta plate the survival banner is modelled
  // on holds for about this long.
  const SV_LAP_MS = 2200;
  let svLapTimer = 0;
  // What the banner said before the rank line was appended, so flashRankGain can
  // add to it without re-deriving the time and medal it is joining.
  let bannerHtml = '';

  // "You're on the board - name yourself", directly under the banner carrying the
  // time and the rank it is talking about. Measured before it came back: of 5,014
  // players only 340 - 6.78% - ever chose a name, because the nickname field lives
  // inside the pause panel and nothing anywhere said so. A leaderboard 93% full of
  // Guest-40150 is not somewhere anyone comes back to defend a place.
  //
  // It never steals focus: typing into a field mid-lap would eat the driving keys,
  // so the button pauses first and the pause panel's own field takes it from there.
  // On touch there is no button - every pixel is a control surface and a tap target
  // in a thumb zone is a mis-tap waiting to pause someone mid-corner - so it points
  // at pause instead.
  const namePromptEl = document.createElement('div');
  namePromptEl.className = 'name-prompt';
  const namePromptText = document.createElement('span');
  // NOT "you're on the leaderboard" - the rank line directly above it has just
  // said exactly that, with the actual position. This only has to make the ask.
  namePromptText.textContent = isTouch ? 'Pause to set a name' : 'Add your name to the board';
  namePromptEl.appendChild(namePromptText);
  if (!isTouch) {
    const namePromptBtn = document.createElement('button');
    namePromptBtn.className = 'ice-btn pause-action';
    namePromptBtn.textContent = 'Set name';
    namePromptBtn.addEventListener('click', () => {
      dropCallout(namePromptEl);
      onTogglePause(); // we're running, so this pauses
      nameInput.focus();
    });
    namePromptEl.appendChild(namePromptBtn);
  }
  calloutsEl.appendChild(namePromptEl);
  let namePrompted = false;


  // One-shot goal callout at race start ("catch the pink ghost: name"). Third in
  // the column, so it reads under the lap result it follows.
  const chaseEl = document.createElement('div');
  chaseEl.className = 'chase-hint';
  calloutsEl.appendChild(chaseEl);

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
  // Quiet plate between two lessons. Their triggers are independent, so nothing
  // stops them landing seconds apart, and two lessons back to back read as one
  // long instruction nobody finishes.
  const HINT_MIN_GAP_MS = 8000;
  // Quiet screen between two CALLOUTS - the lap banner, the rank climb, the name
  // ask, the next-map offer, the goal line.
  //
  // This was 220ms on touch and 250ms on desktop, which is a fade, not a gap. A
  // first lap fires four or five of these in a row, and back to back at a fifth of
  // a second they read as one long scroll of text rather than as separate things
  // that each want a decision - the "bombardment" a first-time player meets at the
  // exact moment they are also being asked to keep driving. 1.4s is long enough
  // that the screen is visibly empty between two messages, which is what makes the
  // next one register as new.
  //
  // Costs nothing on a lap that has one message, which is every lap after the
  // second: the gap is only ever paid BETWEEN messages.
  const CALLOUT_GAP_MS = 1400;
  // How long the medal screen holds before handing over to the pause panel. The
  // spin runs 1.5s and the rays turn for the whole of it, so most of this is the
  // medal simply sitting there earned with the rays sweeping behind it.
  //
  // A long hold is only safe because it can be skipped - see TRAINER_WIN_SKIP_MS.
  // Without that, five seconds of animation on every medal would be five seconds
  // of the game holding the controls hostage on the tenth one.
  // The climb reel's CSS animation, mirrored so the sound can match it:
  // `tw-reel-climb 1.5s ... 1.9s` in style.css. If either moves there, it moves
  // here - a scroll that starts before the rows do is worse than none.
  const REEL_DELAY_MS = 1900;
  const REEL_RUN_MS = 1500;

  const TRAINER_WIN_MS = 5200;
  // When a tap or a key starts ending it early. Not from zero: the first two
  // seconds are the spin and the impact, which are the part worth seeing, and a
  // player whose thumb is still on the screen from the lap they just finished
  // would skip the whole thing before it registered. After that it is theirs to
  // cut short.
  const TRAINER_WIN_SKIP_MS = 2000;
  // Both remaining lessons are armed BY a lap crossing, which is the single
  // busiest moment on screen: the delta banner, a medal, the rank climb and the
  // name prompt all belong to it, and the last two arrive behind a fetch. armHint
  // already refuses to show over a live callout, but the fetch means the stack can
  // still be EMPTY at the instant the lesson asks - so it would slip in, and the
  // rank line would then shove it off the screen. Three seconds is enough for the
  // round trip to land and register as busy.
  const LAP_HINT_DELAY_MS = 3000;
  // When the lesson currently on screen frees the plate. Zero until the first one
  // shows, so nothing delays the drift lesson at the lights.
  let hintClearAt = 0;
  // Two timers, because a lesson on screen and a lesson waiting to arrive are
  // different things. One timer meant arming a DELAYED hint cancelled the hide of
  // the one currently up and blanked the plate immediately, cutting a line off
  // mid-sentence the moment anything queued behind it. The queued one must wait
  // its turn without taking the screen away from the one still being read.
  let showTimer = 0;
  let hideTimer = 0;
  // On screen now, versus armed and waiting. dismissHint has to be able to cancel
  // either: a player who drifts during the drift lesson's 4.5s arming delay has
  // answered it just as much as one who drifts while it is up.
  let liveHint: HintName | null = null;
  let pendingHint: HintName | null = null;
  // The cap the live lesson was given, and when it went up, so an interrupted one
  // can be judged: re-run in full if it barely started, dropped if it had its say.
  let liveHintCap = 0;
  let liveHintShownAt = 0;
  // Lessons that have already been given a second run. One replay is a rescue; two
  // is a lesson that will not go away - and with a lap landing every 15-30s an
  // unbounded re-queue meant "release W" was on screen more or less permanently.
  const replayed = new Set<HintName>();
  // The lesson "press W" took the plate from, owed its run once that is answered.
  let displaced: { phase: HintName; cap: number } | null = null;

  function clearPlate() {
    controlsEl.classList.add('hidden');
    controlsEl.classList.remove(...HINT_PHASES);
    liveHint = null;
  }

  // Is a lap's own message on screen, or about to be? Touch has the queue to ask;
  // desktop overlaps rows, so it asks the clear-time instead. The sticky chase
  // line counts on both: it lives outside the scheduler, and a lesson that could
  // not see it printed the drift plate straight over "grab the snowflakes to
  // refreeze" (Paul). armHint re-checks, so the lesson lands after the grab.
  function calloutsBusy(): boolean {
    if (stickyUp) return true;
    return isTouch ? calloutShowing !== null || calloutQueue.length > 0 : calloutsClearAt > Date.now();
  }

  // Arm a mid-lap lesson. It waits for three things, whichever is longest: the
  // caller's own "not before", the quiet gap owed to the previous lesson, and the
  // lap's own callouts being finished. That last one is why it re-checks rather
  // than computing once - callouts arrive in bursts, and a lesson that measured the
  // screen before the burst finished would land in the middle of it.
  function armHint(phase: HintName, delayMs: number, capMs: number) {
    clearTimeout(showTimer);
    pendingHint = phase;

    const show = () => {
      clearTimeout(hideTimer);
      pendingHint = null;
      liveHint = phase;
      liveHintCap = capMs;
      liveHintShownAt = Date.now();
      controlsEl.classList.remove('hidden', 'phase-steer', ...HINT_PHASES);
      controlsEl.classList.add(`phase-${phase}`);
      hintClearAt = Date.now() + capMs;
      hideTimer = window.setTimeout(() => {
        controlsEl.classList.add('hidden');
        liveHint = null;
      }, capMs);
    };

    const attempt = () => {
      // Held, not cancelled: the lesson is still owed, it just cannot be taught to
      // someone looking at the pause panel - or at the medal celebration.
      // "Press W" outranks every lesson: nothing else can be learned standing still.
      if (uiPaused || celebrating || liveHint === 'go') {
        showTimer = window.setTimeout(attempt, 400);
        return;
      }
      const gap = hintClearAt + HINT_MIN_GAP_MS - Date.now();
      if (gap > 0) {
        showTimer = window.setTimeout(attempt, gap);
        return;
      }
      if (calloutsBusy()) {
        // Desktop knows exactly when the rows clear; touch only knows the queue is
        // not empty, so it looks again shortly.
        const wait = isTouch ? 300 : Math.max(250, calloutsClearAt - Date.now() + 250);
        showTimer = window.setTimeout(attempt, wait);
        return;
      }
      show();
    };

    // Only blank the plate if nothing is using it. Something already up keeps the
    // screen and its own hide timer until its cap runs out.
    if (liveHint === null) controlsEl.classList.add('hidden');
    if (delayMs > 0) showTimer = window.setTimeout(attempt, delayMs);
    else attempt();
  }

  // A lap message has taken the screen while a lesson was on it. The lesson does
  // not get hidden and resumed - half a sentence before the interruption and half
  // after is worse than either - it is pulled and re-queued to run again in full
  // once the callouts are done.
  function calloutsTookOver() {
    if (liveHint === null || liveHint === 'go') return; // "press W" holds the plate through any callout
    const phase = liveHint;
    const cap = liveHintCap;
    const shownFor = Date.now() - liveHintShownAt;
    clearTimeout(hideTimer);
    clearPlate();
    // Let it go if it already had most of its run - it was read - or if it has
    // been rescued once already. Otherwise a track where laps land every 20s keeps
    // restarting the same lesson for the whole session.
    if (shownFor >= cap / 2 || replayed.has(phase)) return;
    replayed.add(phase);
    // It never had its turn, so it owes no quiet gap to itself.
    hintClearAt = 0;
    armHint(phase, 0, cap);
  }

  // Controls hint - shown while idle, hidden once the player starts driving.
  // Touch devices get the thumb-zone hint; everyone else the keyboard keys.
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
  // Two labels on touch, not three. The lift-off line was cut: the stick's coast
  // plateau sits behind a deadzone that WIDENS with steering angle
  // (STICK_LIFT_TURN_GUARD, input.ts), so at full lock it needs ~43px of downward
  // pull while already at horizontal lock - outside a thumb's arc. The plate was
  // advertising the technique exactly where it is least reachable, on the screen
  // where 6 in 10 players leave before the first minute. The deadzone itself is
  // left alone: it is what fixed the arc-pivot braking, and widening the plateau
  // to make the hint true again risks that regression.
  controlsEl.innerHTML = isTouch
    ? `<span class="touch-steer">Use joystick<br>to steer</span>` +
      `<span class="touch-drift">Hold this side<br>to drift</span>` +
      `<span class="touch-go">Push the joystick<br>to drive</span>`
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
      // P alone. Escape used to be offered alongside it, but the game is played
      // in an iframe on every portal it ships to, and there the fullscreen button
      // belongs to the portal - so Escape is how the browser leaves fullscreen,
      // and no page can take that back. Naming a key that yanks the player out of
      // fullscreen instead of pausing is worse than naming one key.
      `<div class="controls-row controls-pause">` +
      `${keyHtml('KeyP')}` +
      `<span class="controls-label">to pause</span></div>` +
      // Never part of the start screen: it is a technique, not a control, and the
      // plate is already teaching three of those. Hidden until phase-lift wants it.
      `<div class="controls-row controls-lift">` +
      `<span class="controls-label">release</span>${keyHtml(kb.forward)}` +
      `<span class="controls-label">for more control</span></div>` +
      // The clock is running and the throttle is untouched: the one key that matters.
      `<div class="controls-row controls-go">` +
      `<span class="controls-label">press</span>${keyHtml(kb.forward)}` +
      `<span class="controls-label">to accelerate</span></div>`;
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

  // "Wrong way!": its own sign, not a callout - it is a state, held while true.
  const wrongWayEl = document.createElement('div');
  wrongWayEl.className = 'wrong-way hidden';
  wrongWayEl.textContent = 'Wrong way!';
  root.appendChild(wrongWayEl);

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
  restartBtn.addEventListener('click', () => onRestart()); // no click-event leaking into the rolling flag
  resultEl.appendChild(restartBtn);

  root.appendChild(resultEl);

  // The moment the gate opens. Its own layer rather than a state of the pause
  // panel: this has to land while the road is still on screen and the lap the
  // player just drove is still what they are looking at, and the pause panel is a
  // full-screen sheet that would wipe that away. It plays, then hands over to the
  // panel (main.ts opens it in the callback), which is where the offer it is
  // pointing at actually lives.
  const winEl = document.createElement('div');
  winEl.className = 'trainer-win hidden';
  // The medal itself, the same drawing as on every tile, strip and board, spun in like a coin. It was a CSS cube in the
  // tier's colour, from when a medal was a square, and outlived the squares by a week (Paul, 2026-12-25). The tier is
  // named over it and nothing else is said: a reward that also gives instructions stops being a reward.
  winEl.innerHTML =
    `<div class="tw-inner">` +
    // Above the medal, not under it: the tier is the headline and the medal is the
    // picture of it, so it reads title-then-object rather than object-then-caption.
    `<span class="tw-tier"></span>` +
    `<div class="tw-stage">` +
    // One element, not a ring of them: the rays are a repeating conic gradient,
    // so the alternation is exact by construction and rotating the whole sheet is
    // one transform rather than N.
    `<div class="tw-rays"></div>` +
    `<div class="tw-flash"></div>` +
    `<span class="tw-medal"></span>` +
    `</div>` +
    `<span class="tw-climb"><i class="tw-arrow"></i><span class="tw-reel-win">` +
    `<span class="tw-reel"></span></span></span>` +
    `</div>`;
  root.appendChild(winEl);
  let winTimer = 0;
  let skipTimer = 0;
  let reelTimer = 0;

  const pauseEl = document.createElement('div');
  pauseEl.className = 'pause hidden';

  // Which track this pause belongs to, above the state word (Paul): the panel
  // is where players compare times and pick rivals, and none of that means
  // anything without knowing which map it is about. Filled by setPauseTrack.
  const pauseTrackEl = document.createElement('p');
  pauseTrackEl.className = 'pause-track hidden';
  pauseEl.appendChild(pauseTrackEl);
  const pauseText = document.createElement('p');
  pauseText.textContent = 'Paused';
  pauseEl.appendChild(pauseText);

  // The pointer that shows what to do with the board. A ring that travels to a row
  // and presses, once, on a loop - the gesture rather than a sentence about it.
  // Lives in the panel so it can be positioned over whichever row is chosen.
  const pausePointer = document.createElement('div');
  pausePointer.className = 'pause-pointer hidden';
  pausePointer.innerHTML = `<i class="pp-dot"></i><i class="pp-ring"></i>`;
  pauseEl.appendChild(pausePointer);
  let pointerTimer = 0;

  // Put the pointer over a row worth chasing: someone AHEAD of the player, which
  // is the only kind of pick that makes sense as a demonstration - a pointer aimed
  // at a slower player would be teaching the gesture on the wrong target.
  //
  // Two rows up rather than the one directly above, so it is visibly a choice
  // among several rather than "the game picked your rival for you". Falls back to
  // the top of the board when the player is already near it, and gives up quietly
  // if there are no rows - an empty board has nothing to demonstrate on.
  function hidePointer() {
    clearTimeout(pointerTimer);
    pausePointer.classList.add('hidden');
  }

  function aimPointer() {
    const rows = [...pauseBoardRows.querySelectorAll<HTMLElement>('.lb-row')];
    if (rows.length === 0) {
      pausePointer.classList.add('hidden');
      return;
    }
    const mine = rows.findIndex((r) => r.classList.contains('me'));
    const target = rows[mine > 1 ? mine - 2 : Math.min(rows.length - 1, mine < 0 ? 0 : 0)];
    const box = target.getBoundingClientRect();
    // The element the pointer's absolute coordinates are actually resolved
    // against, asked for rather than assumed. Assuming pauseEl put it 34px high:
    // an absolutely positioned box is placed against its containing block's
    // PADDING box, while getBoundingClientRect returns the border box, and the
    // panel has both padding and a border. offsetParent is the browser's own
    // answer to "relative to what", so it cannot drift if the panel is restyled.
    const host = (pausePointer.offsetParent as HTMLElement | null) ?? pauseEl;
    const panel = host.getBoundingClientRect();
    const hostStyle = getComputedStyle(host);
    const padTop = parseFloat(hostStyle.borderTopWidth) + parseFloat(hostStyle.paddingTop) * 0;
    const padLeft = parseFloat(hostStyle.borderLeftWidth);
    // A row can be scrolled out of the window the board shows; pointing at
    // something off-screen is worse than not pointing at all.
    const view = pauseBoardRows.getBoundingClientRect();
    if (box.bottom < view.top || box.top > view.bottom) {
      pausePointer.classList.add('hidden');
      return;
    }
    // Right of centre, where a finger or cursor would actually land on a row -
    // dead centre puts the ring over the name it is meant to be pointing at.
    pausePointer.style.left = `${box.left - panel.left - padLeft + box.width * 0.68}px`;
    pausePointer.style.top = `${box.top - panel.top - padTop + box.height / 2}px`;
    pausePointer.classList.remove('hidden');
  }

  // Name editor lives here rather than on the landing page, where a text field
  // reads as a signup gate. Persists on change (blur/Enter) and reflects back
  // the normalized value; left empty you still race as Guest-#####.
  const nameInput = document.createElement('input');
  nameInput.className = 'pause-name-input';
  nameInput.type = 'text';
  nameInput.maxLength = 24;
  nameInput.spellcheck = false;
  nameInput.placeholder = 'Nickname';
  // Labels the phone keyboard's return key "Done" instead of "return" or "Go",
  // so the way out is named before it is pressed.
  nameInput.enterKeyHint = 'done';
  // No autofill dropdown over a 280px field in the middle of a pause panel.
  nameInput.autocomplete = 'off';
  const paintName = () => {
    const name = playerName();
    nameInput.value = isAutoGuestName(name) ? '' : name;
  };
  // Saving is its own function rather than just the `change` handler, because
  // there are three ways out of this field now and only one of them is `change`.
  // Enter and the Done button both blur, and blur only fires `change` when the
  // browser considers the field user-edited - so hanging the save off that event
  // alone meant a Done tap could dismiss the keyboard and quietly discard the
  // name, which is worse than the keyboard that would not go away.
  //
  // Idempotent, so the blur that follows Enter or Done firing `change` a second
  // time costs nothing. That matters more than it looks: without the equality
  // check, clearing the field and committing twice would call setPlayerName('')
  // twice, and each one drops the stored name and lets playerName() mint a FRESH
  // Guest-#####. The player would end up under a different guest id than the row
  // they had just been looking at.
  function commitName() {
    const typed = nameInput.value.trim();
    const current = playerName();
    // What the field would be showing for the stored name - empty for an
    // auto-issued guest, which is the one value that is not a name.
    const shown = isAutoGuestName(current) ? '' : current;
    if (typed === shown) return;
    setPlayerName(typed);
    paintName();
    void submitName(playerName()); // no-ops offline
    // Both boards hold the name they were fetched with, so redraw them here -
    // otherwise a rename only appeared after a trip back to the menu.
    renderLeaderboard();
    // The window re-renders from pauseRows, which carries the new name.
    pauseWindow?.repaint();
  }
  nameInput.addEventListener('change', commitName);
  // Enter has to blur, not just commit. The `change` handler above fires on
  // Enter, so the name was already being saved - but focus stayed in the field,
  // which on a phone means the keyboard stays up over the panel with no way down
  // except tapping a gap that the layout does not really have. Blurring is what
  // dismisses it; `change` then fires from the blur if the value actually moved.
  nameInput.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault(); // no implicit form submission / page reload
    commitName();
    nameInput.blur();
  });
  // A row rather than the bare input, so the Done button below sits beside the
  // field instead of under it. The row takes the width the input used to have and
  // the input flexes inside it, so every breakpoint already tuned for this panel
  // keeps working and nothing below it moves.
  const nameRow = document.createElement('div');
  nameRow.className = 'pause-name-row';
  nameRow.appendChild(nameInput);
  // Touch only. A keyboard player presses Enter and has no keyboard covering
  // half the screen to get rid of; on a phone the return key is not a reliable
  // way out on its own, and there was nothing visible to aim at at all.
  if (isTouch) {
    const nameDone = document.createElement('button');
    nameDone.className = 'ice-btn pause-name-done';
    nameDone.type = 'button';
    nameDone.textContent = 'Done';
    // pointerdown, not click: the field is still focused at this point, and on
    // iOS the keyboard collapsing on blur reflows the page out from under a tap
    // that has not finished, so a click listener can miss entirely.
    nameDone.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      commitName();
      nameInput.blur();
    });
    nameRow.appendChild(nameDone);
  }
  paintName();
  pauseEl.appendChild(nameRow);

  // Medal ladder above the board: every tier's target time, and which of them
  // this player's best already clears. Resume/restart/home all live in the
  // top-left bar now, so the overlay itself carries only information.
  //
  // Appended to the board's own column further down, not to the panel: the strip
  // is sized to the board's width so it reads as the board's header, and once the
  // next-map tile pushed the board off the panel's centre line a strip centred on
  // the PANEL stopped sitting over the thing it heads.
  const pauseMedals = document.createElement('div');
  pauseMedals.className = 'pause-medals hidden';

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
  // Artwork arrows rather than the ⤒ / ⤓ glyphs these carried: those are typeset
  // characters and rendered at whatever weight each platform's fallback font
  // happened to have, next to labels in the game's own pixel face.
  const jumpTopBtn = document.createElement('button');
  jumpTopBtn.className = 'ice-btn pause-board-jump';
  jumpTopBtn.innerHTML = `${iconArrowUp}<span>Top</span>`;
  const jumpMeBtn = document.createElement('button');
  jumpMeBtn.className = 'ice-btn pause-board-jump';
  jumpMeBtn.innerHTML = `${iconArrowRight}<span>Your time</span>`;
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
    if (row?.userId && row.timeMs !== null) {
      playSound('scroll'); // as on the pre-race board above
      pausePick(row);
      // The pointer was demonstrating this exact gesture. Once it has been
      // performed it is describing something the player has just done, which is
      // the moment a demonstration stops teaching and starts nagging.
      //
      // On the successful branch only: a tap on the header, on a row with no
      // stored lap, or on the gap between rows has not picked anything, and
      // taking the pointer away then would remove the hint precisely when it is
      // still needed.
      hidePointer();
    }
  });

  pauseBoard.append(pauseNote, pauseBoardRows, pauseNav);

  // The standings and the way on to the next map, side by side. The tile is
  // centred against them rather than sitting underneath: under the board it was
  // the last thing in a tall column and so the first to fall off a short screen,
  // and it read as a footnote to the leaderboard. Beside it, it is the other half
  // of the panel - here is where you stand, here is where you could go next.
  //
  // A two-by-two grid rather than a row of columns: the medal strip shares the
  // board's column, so the two keep one width and one centre line and the strip
  // goes on reading as the board's header, while the tile is placed on the
  // BOARD's row alone. In a plain flex row the tile would centre against strip
  // and board together, which is a visibly different place from the middle of
  // the standings it is supposed to sit beside.
  const pauseMiddle = document.createElement('div');
  pauseMiddle.className = 'pause-middle';
  pauseMiddle.append(pauseMedals, pauseBoard);
  pauseEl.appendChild(pauseMiddle);

  // The way back into the race, directly above the way out of it. The top bar
  // already resumes, but it's a small icon in the corner and the panel it opens
  // fills the screen - by the time you've read the board your eye is in the
  // middle of the column, not back at the button you came from. Naming the key
  // does the job the controls plate can't, since the plate is long gone by the
  // time anyone first pauses. No key named on touch: there is no P there, and
  // the top bar carries the button.
  // THE MENU BUTTON STANDS TO THEIR LEFT, a square as tall as the two together
  // (Paul 2026-12-23: "put at the same level... taking the height of both continue
  // and restart button, square box as it is"). It was in the corner, beside settings.
  // Mid-run retry, both modes: a botched lap should cost seconds, not a trip
  // to the menu. Whether it restarts at the line or rolling is the settings
  // toggle; survival always stands.
  const pauseRestartBtn = document.createElement('button');
  pauseRestartBtn.className = 'ice-btn pause-continue';
  // Names its key like Continue names P; touch has no R to name.
  pauseRestartBtn.innerHTML = `${iconRestart}<span>${isTouch ? 'Restart' : 'Restart (R)'}</span>`;
  pauseRestartBtn.addEventListener('click', () => {
    pauseRestartBtn.blur();
    onRestart();
  });
  const continueBtn = document.createElement('button');
  continueBtn.className = 'ice-btn pause-continue';
  // The play glyph in front of the label, matching the top bar's resume button -
  // the two do the same thing, so they should look like they do.
  continueBtn.innerHTML = `${iconPlay}<span>${isTouch ? 'Continue' : 'Continue (P)'}</span>`;
  continueBtn.addEventListener('click', () => {
    // Hand focus back before resuming. Left on the button, Enter would re-fire
    // it and pause again the moment the player reached for anything - and Space
    // is the handbrake, which is not a key you want re-opening a menu mid-drift.
    continueBtn.blur();
    onTogglePause(); // we're paused, so this resumes
  });
  // Continue first, Restart under it (Paul): the way back in is the loud
  // default, the retry sits beneath it.
  const pauseHomeBtn = document.createElement('button');
  pauseHomeBtn.className = 'ice-btn pause-home';
  pauseHomeBtn.innerHTML = iconHome;
  pauseHomeBtn.title = 'Menu';
  pauseHomeBtn.setAttribute('aria-label', 'Menu');
  pauseHomeBtn.addEventListener('click', () => onHome());
  const pauseActs = document.createElement('div');
  pauseActs.className = 'pause-acts';
  pauseActs.append(pauseHomeBtn, continueBtn, pauseRestartBtn);
  pauseEl.appendChild(pauseActs);

  // Filled by setNextTrack with a real track tile - the same one the landing
  // page builds (createTrackTile), so the map, name, best and medals all read
  // exactly as they do there. Beside the board (a spell on the actions row was
  // reverted), in a slot of its own so the tile can be swapped freely.
  const nextTrackSlot = document.createElement('div');
  nextTrackSlot.className = 'pause-next-track hidden';
  pauseMiddle.appendChild(nextTrackSlot);

  // The pause board's row window, rebuilt each time the board is filled.
  let pauseWindow: RowWindow | null = null;
  // The row the pause board's own-row jump lands on. An index of its own rather
  // than a search of pauseRows, because the survival board's rows are not
  // pauseRows - ui.ts never sees them as data, only as rendered slices.
  let pauseOwnIndex = -1;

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
      // The middle row holds the standings and the next-map tile side by side, so
      // what it costs is its height with the rows collapsed to nothing: the medal
      // strip and the board's frame, or the tile, whichever of the two columns is
      // taller. Subtracting the rows outright was right while the board was alone
      // and wrong the moment a taller tile drove the height - the rows would not
      // have been what shrank, so the room they appear to free does not exist. A
      // hidden tile measures zero, which collapses this back to the column.
      used +=
        el === pauseMiddle
          ? Math.max(
              el.getBoundingClientRect().height - pauseBoardRows.getBoundingClientRect().height,
              nextTrackSlot.getBoundingClientRect().height
            )
          : el.getBoundingClientRect().height;
    }
    return used;
  }

  function sizeToVisibleRows() {
    const h = pauseWindow?.rowHeight() ?? 0;
    if (h <= 0) return;
    // A gap at the bottom, so the last thing in the column - the Continue button
    // - doesn't end flush against the edge of a short embed. Without it the sums
    // balance exactly and the button looks half cut off.
    // The panel's own height, not the window's. They are the same everywhere
    // except iOS Safari, where window.innerHeight reports the large viewport -
    // toolbars hidden - while the panel is capped to the visible one by 100dvh
    // (style.css). Budgeting against the window there handed the board ~83pt of
    // screen that lives behind Safari's bottom bar, and the column's last item
    // went with it. clientHeight includes the padding that pauseChromeHeight
    // also counts, so the two agree; the window is only a fallback for the
    // moment before layout when clientHeight is still 0.
    const panelH = pauseEl.clientHeight || window.innerHeight;
    const room = panelH - pauseChromeHeight() - 16;
    // Floored at two rows: below that the board says nothing, and .pause scrolls.
    pauseBoardRows.style.maxHeight = `${Math.max(h * 2, Math.min(h * VISIBLE_ROWS, room))}px`;
    // The height just applied changes which rows the window covers.
    pauseWindow?.repaint();
  }

  // The board is the piece that yields when the panel runs out of room, but it
  // was only ever measured at the moment the panel opened. Rotate a phone or
  // drag a desktop window while paused and it kept a height sized for the old
  // screen - which on a short one left the two buttons under the fold. rAF-
  // throttled because a desktop resize fires continuously through the drag, and
  // skipped entirely while the panel is closed, when there is nothing to size.
  let resizePending = false;
  const onViewportChange = () => {
    if (resizePending || pauseEl.classList.contains('hidden')) return;
    resizePending = true;
    requestAnimationFrame(() => {
      resizePending = false;
      sizeToVisibleRows();
    });
  };
  window.addEventListener('resize', onViewportChange);
  // iOS Safari shows and hides its toolbars without ever firing a window resize -
  // the layout viewport has not changed, only how much of it you can see. That is
  // exactly the change this needs to hear about, and visualViewport is the only
  // thing that reports it.
  window.visualViewport?.addEventListener('resize', onViewportChange);

  // By index rather than by element: the player's row is usually outside the
  // rendered window, so there is nothing in the DOM to measure an offset from.
  // Instant, not smooth: it's a jump, and it must land the same way for players
  // who have reduced motion enabled.
  function scrollToOwnRow() {
    pauseWindow?.scrollToIndex(pauseOwnIndex, 'centre');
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
  // Desktop has no queue - rows overlap by design - so a caller that genuinely has
  // to come AFTER the others needs to know when the last one clears. Touch answers
  // the same question with calloutShowing/calloutQueue.
  let calloutsClearAt = 0;
  let calloutUpTimer = 0;
  // The open-ended chase line ("grab the snowflakes...") is up. Its own flag
  // because it has no clear-time: it clears when the player grabs a flake.
  let stickyUp = false;

  // Desktop has no queue to hang the "a message is up" flag off, so it is derived
  // from the latest clear-time instead. The plate reads this to get out of the way.
  function markCalloutsUp() {
    document.body.classList.add('callout-up');
    calloutsTookOver();
    clearTimeout(calloutUpTimer);
    calloutUpTimer = window.setTimeout(
      // The sticky line holds the class past any flash's clear-time: it is
      // still on screen, and the plate yielding to it is the whole point.
      () => { if (!stickyUp) document.body.classList.remove('callout-up'); },
      Math.max(0, calloutsClearAt - Date.now())
    );
  }
  function flashCallout(el: HTMLElement, ms: number) {
    // A callout fired WHILE paused is dropped, on both input kinds. These are lap
    // results - a delta, a rank, the goal line - and one held until the player
    // resumes is a result about a lap they have stopped thinking about.
    //
    // Not the same rule as the lessons: armHint holds and retries, because a
    // lesson is owed until it has been taught and nothing about it goes stale.
    // Anything already QUEUED when the pause began still runs, from hidePause -
    // it was going to be seen a moment later and the pause is not a reason to
    // bin it. The celebration drops rather than defers for the same reason the
    // pause does: what fires during it is about a lap the win screen is already
    // celebrating.
    if (uiPaused || celebrating) return;
    if (!isTouch) {
      clearTimeout(calloutTimers.get(el));
      el.classList.add('show');
      calloutsClearAt = Math.max(calloutsClearAt, Date.now() + ms);
      markCalloutsUp();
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
    calloutsClearAt = Math.max(calloutsClearAt, Date.now() + extraMs);
    markCalloutsUp();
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
    // The other climb in time trial, and the one players actually see most: the
    // reel only appears on a medal win, this fires on every lap that gains a
    // place. Sounded for its own length, which is already computed above.
    playSoundFor('scroll', ms);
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
    // Same rule as the lessons: the queue stalls rather than draining into a
    // paused game - or into the celebration - and picks up again from hidePause.
    if (uiPaused || celebrating) {
      queueTimer = window.setTimeout(() => startNextCallout(), 400);
      return;
    }
    const next = calloutQueue.shift();
    calloutShowing = next ? next.el : null;
    // A phone shows one message at a time. armHint's own wait covers the lesson
    // that has not started yet; this covers the one already on screen when a lap
    // lands. Without it the lift line and a lap banner shared the same few
    // hundred pixels of a landscape phone.
    document.body.classList.toggle('callout-up', !!next);
    if (next) calloutsTookOver();
    if (!next) return;
    next.el.classList.add('show');
    queueTimer = window.setTimeout(() => {
      next.el.classList.remove('show');
      calloutShowing = null;
      // An empty slot between two messages, or the second reads as the first one
      // having changed its mind rather than as a new thing to read.
      startNextCallout(CALLOUT_GAP_MS);
    }, next.ms);
  }

  // Pull a callout whether it's queued, showing or (on desktop) just running out.
  function dropCallout(el: HTMLElement) {
    if (calloutShowing === el) document.body.classList.remove('callout-up');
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

  // One strip, two ladders. The markup, the earned-up-to rule and the tier
  // classes are identical for a lap ladder and a time one - only what a chip says
  // underneath it differs - so the two setters below share this and cannot drift
  // into disagreeing about what "earned" looks like.
  function drawMedalStrip(
    targets: { [k in MedalTier]?: number } | null,
    earned: MedalTier | null,
    label: (tier: MedalTier) => string,
    goal: string | null
  ) {
    pauseMedals.classList.toggle('hidden', targets === null);
    if (!targets) return;
    // Everything up to the earned tier counts as won, matching the home tiles.
    const earnedRank = earned === null ? -1 : MEDAL_ORDER.indexOf(earned);
    pauseMedals.innerHTML = MEDAL_ORDER.filter((t) => targets[t] !== undefined)
      .map((t) => {
        const won = MEDAL_ORDER.indexOf(t) <= earnedRank;
        return (
          `<div class="pause-medal${won ? ' earned' : ''}">` +
          `<span class="medal ${t}${won ? ' earned' : ''}"></span>` +
          `<span class="pause-medal-time">${label(t)}</span>` +
          `</div>`
        );
      })
      .join('');
    // Survival's next goal, in words, under the strip. Time trial says nothing here (Paul, 2026-12-25).
    if (goal) pauseMedals.insertAdjacentHTML('beforeend', `<div class="pause-goal">${goal}</div>`);
  }

  return {
    setTime(ms: number) {
      const text = formatTime(ms);
      for (let i = 0; i < timerCells.length; i++) timerCells[i].textContent = text[i];
    },
    showResult(ms: number, isNewBest: boolean) {
      resultTime.textContent = isNewBest
        ? `Finished in ${formatTime(ms)}, new best!`
        : `Finished in ${formatTime(ms)}`;
      resultEl.classList.remove('hidden');
    },
    hideResult() {
      resultEl.classList.add('hidden');
    },
    celebrateTrainerWin(
      tier: MedalTier,
      climb: { from: number; to: number } | null | Promise<{ from: number; to: number } | null>,
      opts: { skipAfterMs?: number },
      onDone: () => void
    ) {
      clearTimeout(winTimer);
      // The celebration owns the screen. Set before the drops below, so the
      // queue they advance stalls instead of showing the next message. What the
      // crossing already put up - the delta banner, the goal line, the name ask
      // - is all news the win screen carries better, and a live lesson goes
      // through the same take-over the callouts use, so an unread one is
      // re-queued for after the panel rather than lost.
      celebrating = true;
      dropCallout(bannerEl);
      dropCallout(chaseEl);
      dropCallout(namePromptEl);
      calloutsTookOver();
      const medal = winEl.querySelector('.tw-medal') as HTMLElement;
      const rays = winEl.querySelector('.tw-rays') as HTMLElement;
      // The rays alternate the tier's colour with pale ice, so a gold win throws
      // gold-and-frost and an ice win is frost on frost.
      rays.className = `tw-rays ${tier}`;
      const tierEl = winEl.querySelector('.tw-tier') as HTMLElement;
      // The tier class carries the colour, from the same rules the ladder and the
      // track tiles use, and `.medal.earned` is the drawing itself.
      medal.className = `tw-medal medal ${tier} earned`;
      tierEl.textContent = `${tier[0].toUpperCase()}${tier.slice(1)} Medal!`;
      // Tinted to the medal it names, from the same tier class the medal and the
      // rays carry.
      tierEl.className = `tw-tier ${tier}`;
      // What the session has been worth on the board, under the medal it earned.
      // Hidden until installReel below decides otherwise - a player who has not
      // moved gets no line rather than an arrow between two identical numbers,
      // which would read as the game reporting that nothing happened.
      const climbEl = winEl.querySelector('.tw-climb') as HTMLElement;
      const reel = winEl.querySelector('.tw-reel') as HTMLElement;
      climbEl.classList.add('hidden');
      // Hand the wash its duration, so the colour drains exactly as the panel
      // takes over rather than on a number copied into the stylesheet.
      winEl.style.setProperty('--hold', `${TRAINER_WIN_MS}ms`);
      winEl.classList.remove('hidden');
      // Restart the animations from zero even if this somehow re-fires.
      void winEl.offsetWidth;
      winEl.classList.add('show');

      // One path out, whether it is the timer or the player that takes it, so the
      // two can never both run and open the pause panel twice.
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(winTimer);
        clearTimeout(skipTimer);
        clearTimeout(reelTimer);
        winEl.classList.remove('show', 'skippable');
        winEl.removeEventListener('pointerdown', finish);
        window.removeEventListener('keydown', finish);
        // Matches the fade-out, so the panel opens onto a clear screen.
        winTimer = window.setTimeout(() => {
          winEl.classList.add('hidden');
          // Cleared here rather than in onDone's hands: the pause path raises
          // uiPaused inside onDone in the same tick, so nothing can slip in
          // between, and the survival path hands to its result screen.
          celebrating = false;
          onDone();
        }, 320);
      };

      // The reel, from a value or a promise. The landing rank is usually a
      // fetch behind the crossing that earned the medal - and the celebration
      // fires AT the crossing - so waiting was never an option and the line
      // just failed to appear for exactly the player it is most for: a
      // first-timer entering the board from last place. Installed late instead:
      // .tw-climb is display:none until here, and un-hiding restarts its CSS
      // animations from zero, so a late reel plays its full name-then-climb
      // beat measured from when it appeared. The scroll sound is scheduled at
      // the same moment, which is what keeps the two in step (REEL_DELAY_MS
      // mirrors the stylesheet's animation delay - see the constant).
      const installReel = (c: { from: number; to: number } | null) => {
        // A win with no places gained shows no reel; after finish there is no
        // screen left to install it on.
        if (done || c === null || c.from <= c.to) return;
        // A REEL of positions that scrolls up to the new one, rather than two
        // numbers with an arrow between them. The climb is the thing being
        // celebrated, and a printed pair states it where this one performs it -
        // the positions visibly stream past and slow to a stop, which is what
        // makes 340 places feel like 340 places.
        //
        // Sampled rather than complete: a climb of several hundred would be
        // several hundred nodes, and at reel speed nobody reads more than the
        // first and last anyway. Sixteen steps is enough to blur convincingly.
        const STEPS = 16;
        const stops = Array.from({ length: STEPS }, (_, i) => {
          // Eased towards the destination so the numbers bunch up at the end -
          // the reel decelerates in VALUE as well as in position, which is what
          // stops the last few frames looking like a jump cut.
          const p = (i + 1) / STEPS;
          const eased = 1 - Math.pow(1 - p, 3);
          return Math.round(c.from + (c.to - c.from) * eased);
        });
        // Ends on the exact destination whatever the easing rounded to.
        stops[stops.length - 1] = c.to;
        reel.innerHTML = [c.from, ...stops].map((n) => `<b>${ordinal(n)}</b>`).join('');
        // Parked at the top on the starting position; the animation below pulls it
        // up by every row but the last.
        reel.style.setProperty('--stops', String(stops.length));
        reel.style.transform = 'translateY(0)';
        climbEl.classList.remove('hidden');
        reelTimer = window.setTimeout(() => {
          if (!done) playSoundFor('scroll', REEL_RUN_MS);
        }, REEL_DELAY_MS);
      };
      if (climb instanceof Promise) {
        void climb.then(installReel).catch(() => {
          /* no rank arrived - the celebration simply keeps no climb line */
        });
      } else installReel(climb);

      winTimer = window.setTimeout(finish, TRAINER_WIN_MS);
      // The overlay is pointer-events: none until it is skippable, so a tap in the
      // first two seconds falls through to the game underneath exactly as it did
      // before this screen existed.
      const skipAfter = opts.skipAfterMs ?? TRAINER_WIN_SKIP_MS;
      const armSkip = () => {
        winEl.classList.add('skippable');
        winEl.addEventListener('pointerdown', finish);
        window.addEventListener('keydown', finish);
      };
      // Immediately when the caller says so, rather than a zero-length timeout:
      // on the pause path the player has just asked for the panel, and a frame in
      // which their click does nothing is a frame too many.
      if (skipAfter <= 0) armSkip();
      else skipTimer = window.setTimeout(armSkip, skipAfter);
    },
    // Show a pointer demonstrating a click on the board. Nothing else changes.
    //
    // This dimmed the rest of the panel at first, and that was wrong twice over: it
    // framed picking a rival as a step to complete rather than one of several
    // things on offer, and an 18% next-track tile beside a lit board read as a
    // missing button rather than a quiet one. The pointer alone is enough - it
    // points without demoting everything it is not pointing at.
    //
    // Cleared on the next ordinary pause: it belongs to the moment the gate
    // opened, not to the pause screen forever.
    spotlightBoard(on: boolean) {
      if (!on) {
        hidePointer();
        return;
      }
      clearTimeout(pointerTimer);
      pausePointer.classList.remove('hidden');
      // Placed after a frame: the panel has only just been shown, and a row's
      // position is not real until it has been laid out.
      pointerTimer = window.setTimeout(() => aimPointer(), 60);
    },
    setPauseTrack(name: string) {
      pauseTrackEl.textContent = name;
      pauseTrackEl.classList.toggle('hidden', name === '');
    },
    showPause() {
      pauseEl.classList.remove('hidden');
      // Re-read on every open: the field used to be the only door to a rename,
      // so painting it once at creation was enough. The survival result screen
      // carries its own ask now (survivalnameask.ts), and a name set there left
      // this field showing the placeholder over a player who has one.
      paintName();
      // Nothing new arrives on screen while the game is stopped. A lesson or a
      // lap message landing over the pause panel is the game talking over itself:
      // the player has deliberately stepped out, and the plate they were reading
      // is not even visible any more. Anything queued waits and resumes on the way
      // back out, so nothing is lost - it is deferred, not dropped.
      uiPaused = true;
    },
    hidePause() {
      pauseEl.classList.add('hidden');
      uiPaused = false;
      // Whatever was held now gets its turn, a beat after the road comes back
      // rather than in the same frame as it.
      if (calloutQueue.length && !calloutShowing) startNextCallout(CALLOUT_GAP_MS);
    },
      // Show the corner board for a moment, then put it away again. See
    // boardHoldUntil for why it is away at all.
    revealBoard(ms: number) {
      clearTimeout(boardHideTimer);
      boardHoldUntil = Date.now() + ms;
      renderLeaderboard();
      boardHideTimer = window.setTimeout(() => {
        boardHoldUntil = 0;
        renderLeaderboard();
      }, ms);
    },
    // Put it away for the lap ahead - called at the lights.
    hideBoardForLap() {
      racing = true;
      clearTimeout(boardHideTimer);
      boardHoldUntil = 0;
      renderLeaderboard();
    },
    setRank(rank: number | null, total: number | null) {
      badgeRank = rank;
      badgeTotal = total;
      paintRankBadge();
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
          locked
            // Short on touch: this board is 184px wide there, and the full
            // sentence clipped - the same reason "Your time" is "You" below.
            ? isTouch
              ? `Beat ${TRAINER_NAME}`
              : `Beat ${TRAINER_NAME} to enter the board`
            : `${isTouch ? 'Tap' : 'Click'} any user to chase them`
        }</div>` +
        `<div class="lb-scroll"></div>` +
        `<div class="lb-nav">` +
        `<button class="ice-btn lb-jump" data-jump="top">${iconArrowUp}<span>Top</span></button>` +
        // Short form on touch: the board is 184px wide there, and "Your time" clipped.
        `<button class="ice-btn lb-jump" data-jump="me">${iconArrowRight}` +
        `<span>${isTouch ? 'You' : 'Your time'}</span></button>` +
        `</div>`;
      const scroller = leaderboardEl.querySelector('.lb-scroll') as HTMLElement;
      setRankWidth(leaderboardEl, rows);
      // This scroller is rebuilt by the innerHTML above, so the old listeners
      // die with the node - destroyed anyway so the window can't hold the
      // detached scroller (and its rows) alive through a closure.
      preRaceWindow?.destroy();
      preRaceWindow = createRowWindow(scroller, (slice: LeaderboardRow[], offset: number) =>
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
      pauseNav.classList.remove('hidden'); // survival hides them - see below
      pauseRows = rows;
      pausePick = onPick ?? null;
      pauseBoard.classList.toggle('hidden', rows.length === 0);
      if (rows.length === 0) return;
      const wasAt = keepScroll ? pauseBoardRows.scrollTop : null;
      pauseNote.textContent = `${isTouch ? 'Tap' : 'Click'} any user to chase them`;
      // Only when the rows actually answer a click. Without a pick handler the
      // line would be advertising a control that isn't there.
      pauseNote.classList.toggle('hidden', !pausePick);
      // Restored on every fill: the survival board borrows this button for
      // distances, and the label has to say what the jump actually lands on.
      (jumpMeBtn.querySelector('span') as HTMLElement).textContent = 'Your time';
      pauseOwnIndex = rows.findIndex((r) => r.isUser);
      setRankWidth(pauseBoard, rows);
      // pauseBoardRows persists across opens - drop the old window's listeners.
      pauseWindow?.destroy();
      pauseWindow = createRowWindow(pauseBoardRows, (slice: LeaderboardRow[], offset: number) =>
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
    setSurvivalLap(text: string) {
      // Called every physics step, so the CHANGE is what this has to find: the
      // banner announces a new lap and then goes, and rewriting the same text
      // would re-lay-out the column - and restart the timer - sixty times a
      // second, which is a banner that never leaves.
      if (svLapEl.textContent === text) return;
      svLapEl.textContent = text;
      svLapEl.classList.add('show');
      clearTimeout(svLapTimer);
      svLapTimer = window.setTimeout(() => svLapEl.classList.remove('show'), SV_LAP_MS);
    },
    setPauseSurvivalBoard<T>(rows: T[], html: (slice: T[], offset: number) => string, ownIndex: number) {
      pauseBoard.classList.toggle('hidden', rows.length === 0);
      if (rows.length === 0) return;
      // No note and no pick handler: the line under the heading offers to chase
      // a player, and there is nobody to chase in a mode with no ghosts.
      pauseNote.classList.add('hidden');
      pausePick = null;
      pauseRows = [];
      // The board is the whole field now, so the jump buttons page something
      // again - they were hidden while this was a static top ten.
      pauseNav.classList.remove('hidden');
      (jumpMeBtn.querySelector('span') as HTMLElement).textContent = 'Your distance';
      pauseOwnIndex = ownIndex;
      // The widest rank on the field is its size; survival rows never carry a
      // wider one, and ui.ts only ever sees them rendered.
      pauseBoard.style.setProperty('--lb-rank-w', `${Math.max(2, String(rows.length).length)}ch`);
      // Same element every open - see the time-trial fill above.
      pauseWindow?.destroy();
      pauseWindow = createRowWindow(pauseBoardRows, html);
      pauseWindow.setRows(rows);
      const settle = () => {
        sizeToVisibleRows();
        scrollToOwnRow();
      };
      // Same two-stage settle as the time-trial fill above, for the same fonts.
      requestAnimationFrame(() => requestAnimationFrame(settle));
      void document.fonts?.ready.then(settle);
    },
    setPauseMedals(targets: MedalTargets | null, bestMs: number | null) {
      // Set before the early return: the board below reads these to colour the
      // own time, and it must fall back to plain text when there's no ladder.
      pauseTargets = targets;
      const earned = targets && bestMs !== null ? medalFor(bestMs, targets) : null;
      drawMedalStrip(targets, earned, (t) => formatTarget(targets![t]!), null);
    },
    setPauseSurvivalMedals(targets: SurvivalTargets | null, bestLap: number | null) {
      // pauseTargets stays untouched: it exists to colour the player's own time on
      // the board, and survival has no board and no time to colour.
      const earned = targets && bestLap !== null ? survivalMedalFor(bestLap, targets) : null;
      const next = targets ? nextSurvivalTarget(bestLap, targets) : null;
      // No run yet = standing on lap 1, so the count is from there, as the result
      // screen counts from the lap a run reached.
      const laps = next ? next.lap - (bestLap ?? 1) : 0;
      drawMedalStrip(
        targets,
        earned,
        (t) => `Lap ${targets![t]}`,
        next ? `${laps} lap${laps === 1 ? '' : 's'} to <b class="medal-line ${next.tier}">${next.tier}</b>` : null
      );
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
    flashLapDelta(deltaMs: number | null, medal: MedalTier | null = null, lapMs: number | null = null) {
      // THE LAP'S TIME, THE DIFFERENCE, THE MEDAL IF ANY, AND NOTHING ELSE (Paul, 2026-12-25). It carried the next
      // medal and the gap to it ("gold: 0.83s away"), here and in the pause panel: he took both out, do not bring them back.
      if (deltaMs === null && medal === null && lapMs === null) {
        dropCallout(bannerEl);
        return;
      }
      const faster = deltaMs !== null && deltaMs < 0;
      const deltaHtml =
        deltaMs === null ? '' : `<span>${faster ? '-' : '+'}${formatTime(Math.abs(deltaMs))}</span>`;
      const medalHtml = medal ? `<span class="medal-line ${medal}">${medal} medal!</span>` : '';
      const timeHtml = lapMs === null ? '' : `<span class="lap-time">${formatTime(lapMs)}</span>`;
      bannerEl.innerHTML = timeHtml + deltaHtml + medalHtml;
      bannerHtml = bannerEl.innerHTML;
      bannerEl.className = `lap-banner ${deltaMs === null || faster ? 'faster' : 'slower'}`;
      flashCallout(bannerEl, 2500);
    },
    flashLapText(text: string) {
      bannerEl.innerHTML = `<span>${escapeHtml(text)}</span>`;
      bannerHtml = bannerEl.innerHTML;
      bannerEl.className = 'lap-banner faster';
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
    promptName() {
      if (namePrompted || !isAutoGuestName(playerName())) return;
      namePrompted = true;
      // Touch queues it behind the lap's own messages for free. Desktop overlaps
      // rows instead, which put the time, the rank, the goal line and this ask on
      // screen together - four things at a lap boundary is a wall, and the one
      // asking for a decision is the one that loses. So it waits for the others to
      // clear and then has the middle of the screen to itself.
      const ms = isTouch ? 5500 : 8000;
      if (isTouch) {
        flashCallout(namePromptEl, ms);
        return;
      }
      const wait = Math.max(0, calloutsClearAt - Date.now() + CALLOUT_GAP_MS);
      // Book the slot now, not when the timeout fires. Until this line the prompt
      // was invisible to calloutsBusy() for its whole wait, so a lesson armed by
      // the same lap crossing could find the screen "clear" in the gap between the
      // rank line clearing and this arriving - show, and then be shoved off by it.
      // Claiming the window up front is what makes the lesson land AFTER the ask.
      calloutsClearAt = Math.max(calloutsClearAt, Date.now() + wait + ms);
      window.setTimeout(() => flashCallout(namePromptEl, ms), wait);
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
      // No dodging round the controls plate any more. This used to measure the
      // plate and push the whole stack below it - which put the stack under the
      // horizon, on the road, and worse, the inline top it wrote was never
      // cleared: a lesson that was up for two seconds left every later message of
      // the session hanging 388px down the screen, including the name prompt.
      // The plate yields to callouts instead (body.callout-up), on every device,
      // so the stack keeps the position it was designed for and nothing has to be
      // measured at all.
      // Shorter on touch: it's second in a queue there, so its dwell is time the
      // name prompt behind it is still waiting to be seen.
      flashCallout(chaseEl, isTouch ? 2800 : 3500);
    },
    stickyChase(text: string, kind: 'rival' | 'own') {
      // OUTSIDE the callout scheduler, deliberately: an open-ended dwell would
      // jam the touch queue. Shown directly - the column stacks siblings, so
      // queued messages land under it. But it is NOT invisible to the hint
      // machine any more: letting lessons coexist with it was tried and the
      // drift plate printed straight over this line (Paul). stickyUp makes
      // calloutsBusy() hold every lesson until the grab dismisses this, and
      // callout-up makes the plate yield meanwhile; calloutsTookOver pulls a
      // lesson already up (touch arms drift at delay 0) and re-queues it.
      chaseEl.textContent = text;
      chaseEl.className = `chase-hint ${kind} show`;
      stickyUp = true;
      document.body.classList.add('callout-up');
      calloutsTookOver();
    },
    dismissChase() {
      // Covers both lives of the element: dropCallout clears a queued or
      // showing flash, the class strip clears a sticky one.
      dropCallout(chaseEl);
      chaseEl.classList.remove('show');
      stickyUp = false;
      // The class stays if a flash callout still owns the window.
      if (calloutsClearAt <= Date.now()) document.body.classList.remove('callout-up');
    },
    setSpeed(unitsPerSecond: number, top = MAX_SPEED) {
      const frac = Math.min(Math.max(unitsPerSecond / top, 0), 1);
      speedFill.style.strokeDasharray = `${frac * 100} 100`;
      speedValue.textContent = `${Math.round(unitsPerSecond)}`;
    },
    setNextTrack(track: TrackDef, onGo: () => void) {
      // The landing page's own tile, not a button with the track's name on it:
      // it draws the circuit, so the offer shows what you would be driving
      // instead of asking you to recognise a name. onGo rather than the tile's
      // default navigation - main.ts logs the switch and stops gameplay first.
      // Captioned, because the tile alone does not say what it is FOR: beside
      // a leaderboard it reads as information about THIS track otherwise.
      const caption = document.createElement('span');
      caption.className = 'pause-next-label';
      // The caption carries the lock (unlocks.ts): the tile itself is dimmed and
      // padlocked, but beside a board that reads as decoration, and the words are
      // what say it can be earned. main.ts offers again once the lap is saved.
      caption.textContent = isUnlocked(track) ? 'Next track' : 'Win a medal to unlock';
      nextTrackSlot.replaceChildren(caption, createTrackTile(track, { onPick: onGo }));
      nextTrackSlot.classList.remove('hidden');
      // The tile is a new box beside the board, so the board's share of the panel
      // has changed - but only re-measure if the panel is actually open. This is
      // normally called mid-lap, with the panel display:none, where every child
      // measures zero: the board would be handed the whole window and the row
      // window repainted against a height that isn't real, which emptied it. The
      // next open re-measures anyway, via setPauseLeaderboard.
      if (!pauseEl.classList.contains('hidden')) sizeToVisibleRows();
    },
    showControls() {
      // Back on the line: the board stops being a result and goes back to being
      // the thing you read before setting off. restartRace and the initial park
      // both come through here.
      racing = false;
      clearTimeout(boardHideTimer);
      boardHoldUntil = 0;
      renderLeaderboard();
      clearTimeout(showTimer);
      clearTimeout(hideTimer);
      liveHint = pendingHint = displaced = null;
      controlsEl.classList.remove('hidden', ...HINT_PHASES);
      controlsEl.classList.add('phase-steer');
    },
    hideControls() {
      clearTimeout(showTimer);
      clearTimeout(hideTimer);
      liveHint = pendingHint = displaced = null;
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
      // Armed but not yet shown: just cancel the arrival, and leave the plate as it
      // is - it may be carrying a different lesson that was not answered.
      if (pendingHint === which) {
        clearTimeout(showTimer);
        pendingHint = null;
        return;
      }
      if (liveHint !== which) return;
      clearTimeout(hideTimer);
      // Answered early, so the gap to the next lesson counts from now rather than
      // from a cap that never ran out.
      hintClearAt = Date.now();
      clearPlate();
      // What "press W" interrupted gets its run now, owing no gap: it never had one.
      if (which === 'go' && displaced) {
        const d = displaced;
        displaced = null;
        hintClearAt = 0;
        armHint(d.phase, 0, d.cap);
      }
    },
    flashGoHint() {
      if (liveHint === 'go') return;
      clearTimeout(hideTimer);
      displaced = liveHint ? { phase: liveHint, cap: liveHintCap } : null;
      liveHint = 'go';
      liveHintShownAt = Date.now();
      controlsEl.classList.remove('hidden', 'phase-steer', ...HINT_PHASES);
      controlsEl.classList.add('phase-go');
    },
    setWrongWay(on: boolean) {
      wrongWayEl.classList.toggle('hidden', !on);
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
      if (liftHintSeenPref.get()) return;
      // Auto-accelerate is a keyboard preference: it pins forward to 1 when no key
      // is held, which puts the coast state out of reach and would make this false
      // advice. The touch stick has its own plateau and is unaffected.
      if (!isTouch && autoAccelPref.get()) return;
      liftHintSeenPref.set(true);
      // Held behind the crossing that armed it. This lesson lands on the lap where
      // a player is most likely to have just improved, so it is the one most often
      // queued behind a rank climb and a name prompt - and it is also the longest
      // of the three to read, so being cut in half by a banner costs the most.
      armHint('lift', LAP_HINT_DELAY_MS, LIFT_HINT_MS);
    },
    flashPauseHint() {
      // Touch has a pause button in the top bar, and its plate is two bare labels
      // with no pause row to reveal - there is no key to name and nothing to show.
      if (isTouch || hasPausedPref.get()) return;
      armHint('pause', LAP_HINT_DELAY_MS, PAUSE_HINT_MS);
    },
    flashDriftHint(force = false) {
      // Fired at the lights, so the start screen's plate is what is on the way out
      // - nothing else can be mid-lesson yet.
      clearTimeout(showTimer);
      clearTimeout(hideTimer);
      liveHint = pendingHint = null;
      // Already knows the mechanic (any track, any session): nothing left to
      // teach, so the plate just goes rather than replaying the lesson.
      if (hasDriftedPref.get() && !force) {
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


