import { loadRecord } from './records';
import { loadMap } from './map';
import { buildTrack } from './track';
import { playerName, setPlayerName, currentUserId } from './net/identity';
import { submitName, fetchLeaderboard, fetchMyStanding } from './net/leaderboard';
import type { LeaderboardEntry } from './net/leaderboard';
import { playSound } from './sfx';
import { createMenuBackground } from './menubg';
import { createMenuMusic } from './menumusic';
import { createPrivacyLink } from './legal';
import { projectTrack } from './trackmap';
import type { TrackProjection } from './trackmap';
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
  const entry = { proj: projectTrack(buildTrack(map.track, map.closedLoop), 300, 300, 12), start: { x: map.start.x, z: map.start.z } };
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
  // Looping menu theme (starts on the first interaction).
  createMenuMusic();

  const home = document.createElement('div');
  home.className = 'home';

  const title = document.createElement('h1');
  title.className = 'home-title';
  title.textContent = 'formula ice';
  home.appendChild(title);

  // Username editor: persists on change (blur/Enter); the input reflects back
  // the normalized value (trimmed/clamped, or a fresh Guest-##### if cleared).
  const player = document.createElement('div');
  player.className = 'home-player';
  const playerLabel = document.createElement('label');
  playerLabel.className = 'home-player-label';
  playerLabel.textContent = 'Racing as';
  const nameInput = document.createElement('input');
  nameInput.className = 'home-player-input';
  nameInput.type = 'text';
  nameInput.maxLength = 24;
  nameInput.spellcheck = false;
  nameInput.value = playerName();
  nameInput.addEventListener('change', () => {
    setPlayerName(nameInput.value);
    nameInput.value = playerName();
    // Propagate to every board at once (no-ops offline / before deploy).
    void submitName(playerName());
  });
  playerLabel.appendChild(nameInput);
  player.appendChild(playerLabel);
  home.appendChild(player);

  const subtitle = document.createElement('p');
  subtitle.className = 'home-subtitle';
  subtitle.textContent = 'Select a track';
  home.appendChild(subtitle);

  // Reserved preview panel to the right of the tiles: map preview (left) beside
  // the track's top-10 leaderboard (right). Always visible - it shows the first
  // track by default and swaps to whichever tile is hovered.
  const overlay = document.createElement('div');
  overlay.className = 'track-overlay';
  const lbEl = document.createElement('div');
  lbEl.className = 'track-overlay-lb';
  const mapEl = document.createElement('div');
  mapEl.className = 'track-overlay-map';
  // Map preview on the left, leaderboard on the right.
  overlay.append(mapEl, lbEl);

  // A token guards against a slower fetch from a previous hover overwriting a
  // newer one.
  let hoverToken = 0;
  function showOverlay(track: TrackDef) {
    const token = ++hoverToken;
    menuBg.showTrack(track.url); // swap the 3D background to this track

    lbEl.innerHTML = `<div class="tov-title">${escapeHtml(track.name)}</div><div class="tov-empty">Loading…</div>`;
    mapEl.innerHTML = '';
    void getPreview(track.url)
      .then((pv) => { if (token === hoverToken) mapEl.innerHTML = previewSvg(pv.proj, pv.start); })
      .catch(() => {});
    // Top 10 plus, if the player has a time but ranks below it, their own row.
    const record = loadRecord(track.url);
    void Promise.all([
      fetchLeaderboard(track.url, track.version ?? 1, 10),
      record ? fetchMyStanding(track.url, track.version ?? 1, record.timeMs) : Promise.resolve(null),
    ])
      .then(([rows, standing]) => {
        if (token !== hoverToken) return;
        const mine = record && standing ? { rank: standing.rank, timeMs: record.timeMs, name: playerName() } : null;
        lbEl.innerHTML = `<div class="tov-title">${escapeHtml(track.name)}</div>` + rowsHtml(rows, mine);
      })
      .catch(() => {});
  }

  const list = document.createElement('div');
  list.className = 'track-list';
  for (const track of tracks) {
    const record = loadRecord(track.url);
    const item = document.createElement('button');
    item.className = 'track-item';
    const name = document.createElement('span');
    name.className = 'track-name';
    name.textContent = track.name;
    const best = document.createElement('span');
    best.className = 'track-best';
    best.textContent = record ? formatMs(record.timeMs) : '—';
    item.append(name, best);
    // For a track the player has a time on, show their rank out of the field
    // (fetched from the board; stays hidden offline or before it resolves).
    if (record) {
      const rank = document.createElement('span');
      rank.className = 'track-rank';
      best.append(rank);
      void fetchMyStanding(track.url, track.version ?? 1, record.timeMs).then((s) => {
        if (s) rank.textContent = `#${s.rank} / ${s.total}`;
      });
    }
    item.addEventListener('click', () => {
      location.href = location.pathname + '?track=' + encodeURIComponent(track.url);
    });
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

// In-game top-left controls: pause/resume, plus music and SFX mute toggles (same
// ice style as the pause button). Returns handles to keep each icon in sync with
// its state (e.g. Space also toggles pause; mute state is restored on load).
export type TopBarHandlers = { onPause: () => void; onToggleMusic: () => void; onToggleSfx: () => void };
export type TopBar = {
  setPaused(paused: boolean): void;
  setMusicMuted(muted: boolean): void;
  setSfxMuted(muted: boolean): void;
};

export function createTopBar(h: TopBarHandlers, initial: { musicMuted: boolean; sfxMuted: boolean }): TopBar {
  const bar = document.createElement('div');
  bar.className = 'top-bar';

  // `.blur()` after each click so Space (pause) doesn't re-trigger it while driving.
  function makeButton(className: string, label: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.className = className;
    btn.textContent = label;
    btn.addEventListener('click', () => {
      onClick();
      btn.blur();
    });
    return btn;
  }

  const pauseBtn = makeButton('pause-btn', '❙❙', h.onPause);
  pauseBtn.setAttribute('aria-label', 'Pause');
  const musicBtn = makeButton('pause-btn audio-btn', '♪', h.onToggleMusic);
  const sfxBtn = makeButton('pause-btn audio-btn', '🔊', h.onToggleSfx);
  bar.append(pauseBtn, musicBtn, sfxBtn);
  document.body.appendChild(bar);

  function setMusicMuted(muted: boolean) {
    musicBtn.classList.toggle('muted', muted);
    musicBtn.setAttribute('aria-label', muted ? 'Unmute music' : 'Mute music');
  }
  function setSfxMuted(muted: boolean) {
    sfxBtn.classList.toggle('muted', muted);
    sfxBtn.setAttribute('aria-label', muted ? 'Unmute sound effects' : 'Mute sound effects');
  }
  setMusicMuted(initial.musicMuted);
  setSfxMuted(initial.sfxMuted);

  return {
    setPaused(paused: boolean) {
      pauseBtn.textContent = paused ? '▶' : '❙❙';
      pauseBtn.setAttribute('aria-label', paused ? 'Resume' : 'Pause');
    },
    setMusicMuted,
    setSfxMuted,
  };
}

// Navigate back to the home/landing page (track select).
export function goHome(): void {
  location.href = location.pathname;
}
