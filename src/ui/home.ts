// The home/landing page: the track grid, the leaderboard overlay beside it, the
// settings button, and the 3D flythrough behind it all.
//
// Desktop-first by measurement: firstVisitTrack sends a first-time TOUCH visitor
// straight onto a track instead of here (data/trackselect.ts).
import { fetchLeaderboardPage, fetchMyStanding } from '../net/leaderboard';
import { computeTargets } from '../data/medals';
import { setSfxMuted } from '../audio/sfx';
import { createSettings } from './settings';
import { createModeToggle } from './modetoggle';
import { iconSettings } from './icons';
import type { MenuBackground } from '../render/menubg';
import { afterLoad } from '../core/afterload';
import { createMenuMusic } from '../audio/menumusic';
import { musicMutedPref, sfxMutedPref } from '../audio/audioprefs';
import { crazyGamesMuted, watchCrazyGamesAudio } from '../net/crazygames';
import { createPrivacyLink } from './legal';
import { defaultTrack } from '../data/trackselect';
import type { TrackDef } from '../data/tracks';
import { createTrackTile } from './tracktile';
import { trainerFor, ladderHtml, rowsHtml, mineHtml } from './boardhtml';
import { escapeHtml } from './format';
import { loadRecord } from '../data/records';
import { playerName } from '../net/identity';

export function renderHome(tracks: TrackDef[]): void {
  // The touch controls are appended to <body> by input.ts at import time, which
  // runs BEFORE this does - so a `.home ~ .drift-pad` sibling rule would never
  // match, and the controls would sit on top of the menu. A body class doesn't
  // care what order anything was appended in.
  document.body.classList.add('on-home');
  // Full-page 3D flythrough of the hovered track, behind the menu. Decoration, so
  // it loads after the page does - the tiles are clickable without a renderer.
  // Whatever track was hovered while it was still arriving is applied on landing.
  let menuBg: MenuBackground | null = null;
  let pendingBgTrack: string | null = null;
  const showBgTrack = (url: string) => {
    pendingBgTrack = url; // remembered, so a mode switch can rebuild this one
    if (menuBg) menuBg.showTrack(url);
  };
  void afterLoad()
    .then(() => import('../render/menubg'))
    .then(({ createMenuBackground }) => {
      menuBg = createMenuBackground();
      if (pendingBgTrack) menuBg.showTrack(pendingBgTrack);
    })
    .catch(() => {}); // no background is survivable; a broken menu is not
  // Looping menu theme (autostarts where allowed, else on first interaction).
  const menuMusic = createMenuMusic();

  // Top-left: settings alone. The music/SFX mutes moved inside it - three icons
  // over the title read as a toolbar, and only one of them was ever a decision.
  const bar = document.createElement('div');
  bar.className = 'top-bar';
  // Same override as in-game, and it has to cover the click sounds too: the home
  // page returns from init() before the in-game applyMute exists, so this is the
  // only thing muting SFX here.
  const applyMute = () => {
    menuMusic.setMuted(crazyGamesMuted() || musicMutedPref.get());
    setSfxMuted(crazyGamesMuted() || sfxMutedPref.get());
  };
  void watchCrazyGamesAudio(applyMute);
  const settings = createSettings({ onMusicMuted: applyMute, onSfxMuted: applyMute });
  const settingsBtn = document.createElement('button');
  settingsBtn.className = 'ice-btn pause-btn';
  settingsBtn.innerHTML = iconSettings;
  settingsBtn.setAttribute('aria-label', 'Settings');
  settingsBtn.addEventListener('click', () => settings.open());
  bar.appendChild(settingsBtn);
  document.body.appendChild(bar);

  const home = document.createElement('div');
  home.className = 'home';

  const title = document.createElement('h1');
  title.className = 'home-title';
  title.textContent = 'formula ice';
  home.appendChild(title);

  // No PLAY button and no name field: a tile carries its own PB, rank and medals,
  // which beats a button that opens one of them with less information, and the
  // name lives in the pause menu. Worth revisiting now that first-time visitors
  // land here too - to them every tile reads the same, with no PB to tell them
  // apart and no ranks earned yet.
  const subtitle = document.createElement('p');
  subtitle.className = 'home-subtitle';
  home.appendChild(subtitle);

  // Switching mode re-shows whatever is hovered, so the flythrough behind the
  // menu becomes the other world on the spot rather than at the next hover.
  home.append(...createModeToggle(() => {
    if (pendingBgTrack) showBgTrack(pendingBgTrack);
  }));

  // Where they left off, so the eye lands on it without a redundant shortcut.
  const lastPlayed = defaultTrack();

  // Reserved preview panel to the right of the tiles: map preview (left) beside
  // the track's top-10 leaderboard (right). Always visible - it shows the first
  // track by default and swaps to whichever tile is hovered.
  const overlay = document.createElement('div');
  overlay.className = 'track-overlay';
  const lbEl = document.createElement('div');
  lbEl.className = 'track-overlay-lb';
  // Just the board now - each tile carries its own map, so a second copy of the
  // same drawing beside them was showing the player what they were already
  // looking at.
  overlay.append(lbEl);

  // A token guards against a slower fetch from a previous hover overwriting a
  // newer one.
  let hoverToken = 0;
  function showOverlay(track: TrackDef) {
    const token = ++hoverToken;
    showBgTrack(track.url); // swap the 3D background to this track

    lbEl.innerHTML = `<div class="tov-title">${escapeHtml(track.name)}</div><div class="tov-empty">Loading…</div>`;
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
          `<div class="tov-title">${escapeHtml(track.name)}</div>` +
          (rows.length === 0
            ? ''
            : `<div class="tov-rows" style="--lb-rank-w:${digits}ch">${rowsHtml(rows, targets)}</div>` +
              `<div class="tov-pinned" style="--lb-rank-w:${digits}ch">${mineHtml(rows, mine, targets)}</div>`) +
          ladder;
      })
      .catch(() => {});
  }

  const list = document.createElement('div');
  list.className = 'track-list';
  for (const track of tracks) {
    list.appendChild(
      createTrackTile(track, {
        current: track.url === lastPlayed.url,
        onHover: () => showOverlay(track),
      })
    );
  }
  // Tiles on the left, the reserved preview panel on the right.
  const content = document.createElement('div');
  content.className = 'home-content';
  content.append(list, overlay);
  home.appendChild(content);

  // Default to the first track so the panel is never empty; hover swaps it and
  // it keeps the last one shown after the pointer leaves.
  if (tracks.length > 0) showOverlay(tracks[0]);

  // Required by CrazyGames: an in-game privacy notice, since we store a guest id.
  home.appendChild(createPrivacyLink());

  document.body.appendChild(home);
}

