// The preview panel beside the track grid: the hovered track's top ten, its
// ladder, and the player's own row pinned under them.
//
// Split from home.ts, which lays the page out. This is one panel with one job and
// its own async plumbing - a fetch token guarding against an older hover landing
// after a newer one, an offline ladder, a rank column sized from the widest row -
// none of which the page around it has any reason to see.
import { fetchLeaderboardPage, fetchMyStanding } from '../net/leaderboard';
import { fetchSurvivalPage, fetchSurvivalStanding } from '../net/survivalboard';
import { loadSurvivalBest } from '../data/survivalrecords';
import { computeTargets } from '../data/medals';
import { currentMode } from '../data/mode';
import { createRatingPanel } from './ratingpanel';
import { displayName } from '../data/tracks';
import type { TrackDef } from '../data/tracks';
import { trainerFor, ladderHtml, rowsHtml, mineHtml } from './boardhtml';
import { survivalRowsHtml, survivalMineHtml, survivalLadderHtml } from './survivalboardhtml';
import { escapeHtml } from './format';
import { loadRecord } from '../data/records';
import { playerName } from '../net/identity';

export type TrackPreview = {
  /** The panel itself, for the caller to place. */
  el: HTMLElement;
  /** Show a track's board, and tell the caller to swap the flythrough to it. */
  show(track: TrackDef): void;
  /** Redraw whatever is showing - the mode toggle changes whether there IS a
   *  board at all, so the panel has to be asked again rather than left as it was. */
  repaint(): void;
};

/** `onHover` is handed the url of whatever the panel is now showing, so the page
 *  behind it can follow. */
const SURVIVAL_BOARD: boolean = false;

export function createTrackPreview(onHover: (url: string) => void): TrackPreview {
  let hovered: TrackDef | null = null; // re-shown on a mode switch
  // Preview panel right of the tiles: the hovered track's top ten, hidden in
  // survival (see showOverlay).
  const overlay = document.createElement('div');
  overlay.className = 'track-overlay';
  const lbEl = document.createElement('div');
  lbEl.className = 'track-overlay-lb';
  const rating = createRatingPanel(); // Grand Prix's side of the slot
  // Just the board - each tile already carries its own map.
  overlay.append(lbEl);

  // The token guards an older hover's slower fetch from overwriting a newer one.
  let hoverToken = 0;
  function show(track: TrackDef) {
    const token = ++hoverToken;
    hovered = track;
    onHover(track.url); // swap the 3D background to this track
    overlay.classList.remove('hidden');
    // Grand Prix's side is two framed panels (ratingpanel.ts), so the slot gives up its own frame.
    lbEl.classList.toggle('split', currentMode() === 'survival');
    // Grand Prix (still 'survival' underneath) has no board: it shows the
    // player's rating and title (ui/ratingpanel.ts). Survival's board stays
    // built, reachable only if that slot is ever survival again.
    if (currentMode() === 'survival') {
      if (lbEl.firstChild !== rating.el) lbEl.replaceChildren(rating.el);
      rating.show(track);
      return;
    }
    if (SURVIVAL_BOARD) {
      showSurvival(track, token);
      return;
    }

    lbEl.innerHTML = `<div class="tov-title">${escapeHtml(displayName(track))}</div><div class="tov-empty">Loading…</div>`;
    // A top ten, and the player's own row under it if they rank below it. Fifty
    // rows filled the panel by sheer length: the board became a wall of mostly
    // anonymous guests, and nobody reads past the tenth line on a menu. The rows
    // now grow to fill the panel's height instead (see .tov-rows).
    const record = loadRecord(track.url);
    // The ladder is what shows when the board comes back empty, so every part of
    // it is resolved offline: the targets from the track's own authored ladder
    // (no board percentiles - those come from the server that just failed us),
    // and the trainer from the baked asset.
    void Promise.all([
      fetchLeaderboardPage(track.url, track.version ?? 1, 10),
      record ? fetchMyStanding(track.url, track.version ?? 1, record.timeMs) : Promise.resolve(null),
      trainerFor(track.url),
    ])
      .then(([board, standing, trainer]) => {
        if (token !== hoverToken) return;
        const rows = board.entries;
        const mine = record && standing ? { rank: standing.rank, timeMs: record.timeMs, name: playerName() } : null;
        const targets = computeTargets([], track.authorTimeMs, track.medals);
        // Only says "offline" when the server genuinely didn't answer. A track
        // nobody has driven yet returns an empty board over a perfectly good
        // connection, and telling that player to check their internet sends them
        // looking for a fault that isn't there.
        const status =
          rows.length > 0 ? null : board.reachable ? 'No times yet - set the first' : 'Connect to see the leaderboard';
        const ladder = ladderHtml(targets, record?.timeMs ?? null, trainer, status, rows.length > 0);
        // The rank column is fixed at a width that fits the top ten, which is all
        // this board used to show. The player's own row is appended under it when
        // they rank below, and once a field passed a thousand names that rank ran
        // into the name beside it. Sized here from the only row that can be wide,
        // and set on the container so every row keeps the same column.
        const digits = Math.max(2, String(mine?.rank ?? 10).length);
        // Ladder OUTSIDE .tov-rows, as a sibling. It used to be the last child of
        // the scroll box, which meant the medals were only visible when the rows
        // happened to leave room: ten rows have a min-height each, so on any panel
        // short enough for them to reach it the box scrolled and the ladder - the
        // one part of this that says what you are aiming at - sat below the fold.
        // Out here the rows scroll under a fixed footer instead.
        lbEl.innerHTML =
          `<div class="tov-title">${escapeHtml(displayName(track))}</div>` +
          (rows.length === 0
            ? ''
            : `<div class="tov-rows" style="--lb-rank-w:${digits}ch">${rowsHtml(rows, targets)}</div>` +
              `<div class="tov-pinned" style="--lb-rank-w:${digits}ch">${mineHtml(rows, mine, targets)}</div>`) +
          ladder;
      })
      .catch(() => {});
  }

  // Survival's board, furthest first. The same panel and the same three columns -
  // only the number is metres and the ladder under it counts laps.
  //
  // No trainer row and no rival mark, which is most of why this is not the
  // function above: Professor Ice has no survival run to splice in, and the
  // player one place ahead of you is not someone a survival run can chase - there
  // is no ghost to race, only a distance to beat.
  function showSurvival(track: TrackDef, token: number) {
    lbEl.innerHTML = `<div class="tov-title">${escapeHtml(displayName(track))}</div><div class="tov-empty">Loading…</div>`;
    const best = loadSurvivalBest(track.url);
    const version = track.version ?? 1;
    void Promise.all([
      fetchSurvivalPage(track.url, version, 10),
      best.metres > 0 ? fetchSurvivalStanding(track.url, version, best.metres) : Promise.resolve(null),
    ])
      .then(([board, standing]) => {
        if (token !== hoverToken) return;
        const rows = board.entries;
        const targets = track.survivalMedals ?? null;
        const mine =
          best.metres > 0 && standing
            ? { rank: standing.rank, metres: best.metres, laps: best.laps, name: playerName() }
            : null;
        // Same distinction the time-trial panel draws: a track nobody has
        // survived yet answers over a perfectly good connection, and telling that
        // player to check their internet sends them after a fault that is not
        // there.
        const status =
          rows.length > 0 ? null : board.reachable ? 'No runs yet - set the first' : 'Connect to see the leaderboard';
        const digits = Math.max(2, String(mine?.rank ?? 10).length);
        lbEl.innerHTML =
          `<div class="tov-title">${escapeHtml(displayName(track))}</div>` +
          (rows.length === 0
            ? `<div class="tov-empty">${status}</div>`
            : `<div class="tov-rows" style="--lb-rank-w:${digits}ch">${survivalRowsHtml(rows, targets)}</div>` +
              `<div class="tov-pinned" style="--lb-rank-w:${digits}ch">${survivalMineHtml(rows, mine, targets)}</div>`) +
          survivalLadderHtml(targets, best.metres > 0 ? best.laps : null);
      })
      .catch(() => {});
  }

  return {
    el: overlay,
    show,
    repaint() {
      if (hovered) show(hovered);
    },
  };
}
