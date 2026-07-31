import { loadRecord } from './records';
import { loadMap } from './map';
import { buildTrack } from './track';
import { playerName, currentUserId } from './net/identity';
import { fetchLeaderboard, fetchMyStanding, fetchTimeDistribution } from './net/leaderboard';
import { computeTargets, medalFor, MEDAL_ORDER } from './medals';
import type { LeaderboardEntry } from './net/leaderboard';
import { playSound } from './sfx';
import { createSettings } from './settings';
import { iconPause, iconPlay, iconRestart, iconHome, iconSettings } from './icons';
import { createMenuBackground } from './menubg';
import { createMenuMusic } from './menumusic';
import { createPrivacyLink } from './legal';
import { projectTrack } from './trackmap';
import type { TrackProjection } from './trackmap';
import { defaultTrack, openTrack } from './tracks';
import type { TrackDef } from './tracks';

// The home/landing page (track select) and the in-game back-to-menu button.
// Picking a track loads the game at ?track=<url> - a fresh scene per track.

function formatMs(ms: number): string {
  const total = Math.max(0, ms);
  const m = Math.floor(total / 60000);
  const s = Math.floor((total % 60000) / 1000);
  const millis = Math.floor(total % 1000);
  return `${m}:${s.toString().padStart(2, '0')}.${millis.toString().padStart(3, '0')}`;
}

// Built once per track, reused across hovers.
const previewCache = new Map<string, { proj: TrackProjection; start: { x: number; z: number } }>();

async function getPreview(url: string): Promise<{ proj: TrackProjection; start: { x: number; z: number } }> {
  const cached = previewCache.get(url);
  if (cached) return cached;
  const map = await loadMap(url);
  // fitBox: every tile draws into the same square viewBox, so the maps come out
  // the same size instead of each one letterboxing by its own aspect ratio.
  const entry = {
    proj: projectTrack(buildTrack(map.track, map.closedLoop), 300, 300, 16, true),
    start: { x: map.start.x, z: map.start.z },
  };
  previewCache.set(url, entry);
  return entry;
}

function previewSvg(proj: TrackProjection, start: { x: number; z: number }): string {
  const s = proj.to(start.x, start.z);
  return (
    `<svg viewBox="0 0 ${proj.w.toFixed(1)} ${proj.h.toFixed(1)}" class="tov-map-svg">` +
    `<path d="${proj.ribbonD}" class="tov-road"/>` +
    `<path d="${proj.pathD}" class="tov-center"/>` +
    `<circle cx="${s.x.toFixed(1)}" cy="${s.y.toFixed(1)}" r="4" class="tov-start"/>` +
    `</svg>`
  );
}

function rowHtml(rank: number, name: string, timeMs: number, isMe: boolean): string {
  return (
    `<div class="tov-row${isMe ? ' me' : ''}"><span class="tov-rank">${rank}</span>` +
    `<span class="tov-name">${escapeHtml(name)}</span>` +
    `<span class="tov-time">${formatMs(timeMs)}</span></div>`
  );
}

// Top 10, and - when the player ranks below it - a gap then their own gold row.
function rowsHtml(rows: LeaderboardEntry[], mine?: { rank: number; timeMs: number; name: string } | null): string {
  if (rows.length === 0) return '<div class="tov-empty">No times yet</div>';
  const me = currentUserId();
  const inTop = rows.some((r) => r.userId === me);
  let html = rows.map((r, i) => rowHtml(i + 1, r.name, r.timeMs, r.userId === me)).join('');
  if (!inTop && mine) {
    html += '<div class="tov-gap">···</div>' + rowHtml(mine.rank, mine.name, mine.timeMs, true);
  }
  return html;
}

function escapeHtml(s: string): string {
  const div = document.createElement('div');
  div.textContent = s;
  return div.innerHTML;
}

export function renderHome(tracks: TrackDef[]): void {
  // Full-page 3D flythrough of the hovered track, behind the menu.
  const menuBg = createMenuBackground();
  // Looping menu theme (autostarts where allowed, else on first interaction).
  const menuMusic = createMenuMusic();

  // Top-left: settings alone. The music/SFX mutes moved inside it - three icons
  // over the title read as a toolbar, and only one of them was ever a decision.
  const bar = document.createElement('div');
  bar.className = 'top-bar';
  const settings = createSettings({ onMusicMuted: (muted) => menuMusic.setMuted(muted) });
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

  // No PLAY button and no name field. First-time visitors are sent straight to a
  // track and never see this page, so everyone here is a returning player: the
  // tiles already carry their PB, rank and medals, which beats a button that
  // opens the same track with less information. The name lives in the pause menu.
  const subtitle = document.createElement('p');
  subtitle.className = 'home-subtitle';
  subtitle.textContent = 'Pick a track';
  home.appendChild(subtitle);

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
    menuBg.showTrack(track.url); // swap the 3D background to this track

    lbEl.innerHTML = `<div class="tov-title">${escapeHtml(track.name)}</div><div class="tov-empty">Loading…</div>`;
    // Enough rows to fill the panel at any window height (20 still left a gap at
    // 1080p, where the tile grid is taller); .tov-rows scrolls the rest. Plus,
    // if the player has a time but ranks below the page, their own row.
    const record = loadRecord(track.url);
    void Promise.all([
      fetchLeaderboard(track.url, track.version ?? 1, 50),
      record ? fetchMyStanding(track.url, track.version ?? 1, record.timeMs) : Promise.resolve(null),
    ])
      .then(([rows, standing]) => {
        if (token !== hoverToken) return;
        const mine = record && standing ? { rank: standing.rank, timeMs: record.timeMs, name: playerName() } : null;
        lbEl.innerHTML =
          `<div class="tov-title">${escapeHtml(track.name)}</div>` +
          `<div class="tov-rows">${rowsHtml(rows, mine)}</div>`;
      })
      .catch(() => {});
  }

  const list = document.createElement('div');
  list.className = 'track-list';
  for (const track of tracks) {
    const record = loadRecord(track.url);
    const item = document.createElement('button');
    item.className = track.url === lastPlayed.url ? 'ice-btn track-item current' : 'ice-btn track-item';
    // The circuit itself is the tile's icon: the four maps read as clearly
    // different shapes at this size, which a text label never manages.
    const mapEl = document.createElement('div');
    mapEl.className = 'track-thumb';
    item.appendChild(mapEl);
    void getPreview(track.url)
      .then((pv) => (mapEl.innerHTML = previewSvg(pv.proj, pv.start)))
      .catch(() => {});
    const name = document.createElement('span');
    name.className = 'track-name';
    name.textContent = track.name;
    const best = document.createElement('span');
    best.className = 'track-best';
    best.textContent = record ? formatMs(record.timeMs) : '—';
    item.append(name, best);
    // Derived medal strip: targets come from the live board (medals.ts), the
    // earned state from the local PB. Hidden until data resolves / offline.
    const medalsEl = document.createElement('div');
    medalsEl.className = 'track-medals';
    item.appendChild(medalsEl);
    void fetchTimeDistribution(track.url, track.version ?? 1).then((times) => {
      const targets = computeTargets(times, track.authorTimeMs, track.medals);
      if (!targets) return;
      const earned = record ? medalFor(record.timeMs, targets) : null;
      const earnedRank = earned === null ? -1 : MEDAL_ORDER.indexOf(earned);
      medalsEl.innerHTML = MEDAL_ORDER.filter((t) => targets[t])
        .map(
          (t) =>
            `<span class="medal ${t}${MEDAL_ORDER.indexOf(t) <= earnedRank ? ' earned' : ''}"` +
            ` title="${t}: ${formatMs(targets[t]!)}"></span>`
        )
        .join('');
    });
    // Rank out of the field, for a track the player has a time on. The row is
    // always present, even empty: tiles must be the same height whether or not
    // they carry a rank, or the ones that do push their medals off the tile.
    const rank = document.createElement('span');
    rank.className = 'track-rank';
    best.append(rank);
    if (record) {
      void fetchMyStanding(track.url, track.version ?? 1, record.timeMs).then((s) => {
        if (s) rank.textContent = `#${s.rank} / ${s.total}`;
      });
    }
    item.addEventListener('click', () => openTrack(track.url));
    item.addEventListener('pointerenter', (e) => {
      if (e.pointerType === 'mouse' || e.pointerType === 'pen') playSound('hover');
    });
    item.addEventListener('mouseenter', () => showOverlay(track));
    list.appendChild(item);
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

// In-game top-left controls. While driving only the pause button is up; pausing
// slides out the rest (restart, settings, home) so a lap is never framed by a
// row of icons. The mutes live in the settings panel now - paused, the choice is
// between three actions, not five toggles. Returns a handle so Space (which also
// toggles pause) can keep the icon in sync.
export type TopBarHandlers = {
  onPause: () => void;
  onRestart: () => void;
  onSettings: () => void;
  onHome: () => void;
};
export type TopBar = {
  setPaused(paused: boolean): void;
};

export function createTopBar(h: TopBarHandlers): TopBar {
  const bar = document.createElement('div');
  bar.className = 'top-bar';

  // `.blur()` after each click so Space (pause) doesn't re-trigger it while driving.
  // `icon` is trusted inline SVG from icons.ts, never user input.
  function makeButton(className: string, icon: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.className = className;
    btn.innerHTML = icon;
    btn.addEventListener('click', () => {
      onClick();
      btn.blur();
    });
    return btn;
  }

  const pauseBtn = makeButton('ice-btn pause-btn', iconPause, h.onPause);
  pauseBtn.setAttribute('aria-label', 'Pause');
  // Collapsed to zero width while driving; .open reveals it. Grouped in one
  // wrapper so the whole set slides as a single object rather than four.
  const extra = document.createElement('div');
  extra.className = 'top-bar-extra';
  const restartBtn = makeButton('ice-btn pause-btn', iconRestart, h.onRestart);
  restartBtn.setAttribute('aria-label', 'Restart');
  const settingsBtn = makeButton('ice-btn pause-btn', iconSettings, h.onSettings);
  settingsBtn.setAttribute('aria-label', 'Settings');
  const homeBtn = makeButton('ice-btn pause-btn', iconHome, h.onHome);
  homeBtn.setAttribute('aria-label', 'Back to track select');
  extra.append(restartBtn, settingsBtn, homeBtn);
  extra.inert = true; // starts collapsed, so keep it out of the tab order
  bar.append(pauseBtn, extra);
  document.body.appendChild(bar);

  return {
    setPaused(paused: boolean) {
      pauseBtn.innerHTML = paused ? iconPlay : iconPause;
      pauseBtn.setAttribute('aria-label', paused ? 'Resume' : 'Pause');
      extra.classList.toggle('open', paused);
      // Hidden from the tab order too while collapsed - the icons are visually
      // gone, so focus must not still land on them mid-lap.
      extra.inert = !paused;
    },
  };
}

// Navigate back to the home/landing page (track select).
export function goHome(): void {
  location.href = location.pathname;
}
