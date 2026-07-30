import { loadRecord } from './records';
import { loadMap } from './map';
import { buildTrack } from './track';
import { playerName, currentUserId } from './net/identity';
import { fetchLeaderboard, fetchMyStanding, fetchTimeDistribution } from './net/leaderboard';
import { computeTargets, medalFor, MEDAL_ORDER } from './medals';
import type { LeaderboardEntry } from './net/leaderboard';
import { playSound, setSfxMuted } from './sfx';
import { musicMutedPref, sfxMutedPref } from './audioprefs';
import { autoAccelPref, keyBindingsPref, DEFAULT_BINDINGS, keyLabel } from './controlprefs';
import type { KeyBindings } from './controlprefs';
import { applyKeyBindings, setKeyAutoAccel } from './input';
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

// The home settings panel: auto-accelerate toggle plus key rebinding. Touch
// devices skip it entirely (always auto-accelerate, no keyboard).
function createSettingsOverlay(): HTMLElement {
  const overlay = document.createElement('div');
  overlay.className = 'settings hidden';
  const panel = document.createElement('div');
  panel.className = 'settings-panel';
  overlay.appendChild(panel);
  // Clicking the dimmed backdrop (not the panel) closes it.
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) overlay.classList.add('hidden');
  });

  const title = document.createElement('h2');
  title.className = 'settings-title';
  title.textContent = 'Settings';
  panel.appendChild(title);

  const autoRow = document.createElement('div');
  autoRow.className = 'settings-row';
  const autoLabel = document.createElement('span');
  autoLabel.textContent = 'Auto-accelerate';
  const autoBtn = document.createElement('button');
  autoBtn.className = 'pause-btn key-btn';
  const paintAuto = () => (autoBtn.textContent = autoAccelPref.get() ? 'On' : 'Off');
  autoBtn.addEventListener('click', () => {
    autoAccelPref.set(!autoAccelPref.get());
    setKeyAutoAccel(autoAccelPref.get());
    paintAuto();
  });
  paintAuto();
  autoRow.append(autoLabel, autoBtn);
  panel.appendChild(autoRow);

  // One row per action; clicking a key button captures the next keypress.
  // Binding a key already used by another action swaps the two bindings.
  const ACTIONS: [keyof KeyBindings, string][] = [
    ['forward', 'Accelerate'],
    ['back', 'Brake / Reverse'],
    ['left', 'Steer left'],
    ['right', 'Steer right'],
    ['drift', 'Drift'],
  ];
  const keyButtons = new Map<keyof KeyBindings, HTMLButtonElement>();
  const paintKeys = () => {
    const b = keyBindingsPref.get();
    for (const [action, btn] of keyButtons) btn.textContent = keyLabel(b[action]);
  };
  for (const [action, label] of ACTIONS) {
    const row = document.createElement('div');
    row.className = 'settings-row';
    const labelEl = document.createElement('span');
    labelEl.textContent = label;
    const btn = document.createElement('button');
    btn.className = 'pause-btn key-btn';
    keyButtons.set(action, btn);
    btn.addEventListener('click', () => {
      btn.textContent = 'press a key';
      btn.classList.add('listening');
      const capture = (e: KeyboardEvent) => {
        e.preventDefault();
        e.stopPropagation();
        window.removeEventListener('keydown', capture, true);
        btn.classList.remove('listening');
        // Stored as e.code (physical position) so bindings survive layouts.
        if (e.code !== 'Escape') {
          const b = keyBindingsPref.get();
          for (const other of Object.keys(b) as (keyof KeyBindings)[]) {
            if (other !== action && b[other] === e.code) b[other] = b[action];
          }
          b[action] = e.code;
          keyBindingsPref.set(b);
          applyKeyBindings(b);
        }
        paintKeys();
      };
      window.addEventListener('keydown', capture, true);
    });
    row.append(labelEl, btn);
    panel.appendChild(row);
  }
  paintKeys();

  const footer = document.createElement('div');
  footer.className = 'settings-footer';
  const resetBtn = document.createElement('button');
  resetBtn.className = 'pause-action';
  resetBtn.textContent = 'Reset keys';
  resetBtn.addEventListener('click', () => {
    keyBindingsPref.set({ ...DEFAULT_BINDINGS });
    applyKeyBindings(keyBindingsPref.get());
    paintKeys();
  });
  const closeBtn = document.createElement('button');
  closeBtn.className = 'pause-action';
  closeBtn.textContent = 'Close';
  closeBtn.addEventListener('click', () => overlay.classList.add('hidden'));
  footer.append(resetBtn, closeBtn);
  panel.appendChild(footer);

  document.body.appendChild(overlay);
  return overlay;
}

export function renderHome(tracks: TrackDef[]): void {
  // Full-page 3D flythrough of the hovered track, behind the menu.
  const menuBg = createMenuBackground();
  // Looping menu theme (autostarts where allowed, else on first interaction).
  const menuMusic = createMenuMusic();

  // Top-left: the same music/SFX mutes as in-game, plus settings on PC.
  const bar = document.createElement('div');
  bar.className = 'top-bar';
  const musicBtn = document.createElement('button');
  musicBtn.className = 'pause-btn audio-btn';
  musicBtn.textContent = '♪';
  const paintMusic = () => {
    musicBtn.classList.toggle('muted', musicMutedPref.get());
    musicBtn.setAttribute('aria-label', musicMutedPref.get() ? 'Unmute music' : 'Mute music');
  };
  musicBtn.addEventListener('click', () => {
    musicMutedPref.set(!musicMutedPref.get());
    menuMusic.setMuted(musicMutedPref.get());
    paintMusic();
  });
  paintMusic();
  const sfxBtn = document.createElement('button');
  sfxBtn.className = 'pause-btn audio-btn';
  sfxBtn.textContent = '🔊';
  const paintSfx = () => {
    sfxBtn.classList.toggle('muted', sfxMutedPref.get());
    sfxBtn.setAttribute('aria-label', sfxMutedPref.get() ? 'Unmute sound effects' : 'Mute sound effects');
  };
  sfxBtn.addEventListener('click', () => {
    sfxMutedPref.set(!sfxMutedPref.get());
    setSfxMuted(sfxMutedPref.get());
    paintSfx();
  });
  paintSfx();
  bar.append(musicBtn, sfxBtn);
  if (!window.matchMedia('(pointer: coarse)').matches) {
    const settingsOverlay = createSettingsOverlay();
    const settingsBtn = document.createElement('button');
    settingsBtn.className = 'pause-btn audio-btn';
    settingsBtn.textContent = '⚙';
    settingsBtn.setAttribute('aria-label', 'Settings');
    settingsBtn.addEventListener('click', () => settingsOverlay.classList.remove('hidden'));
    bar.appendChild(settingsBtn);
  }
  document.body.appendChild(bar);

  const home = document.createElement('div');
  home.className = 'home';

  const title = document.createElement('h1');
  title.className = 'home-title';
  title.textContent = 'formula ice';
  home.appendChild(title);

  // The one thing a first-time visitor should see: a way in. No name field here -
  // a text input on the landing page reads as a signup gate (it lives in the
  // pause menu instead, and is offered after the first personal best).
  const playBtn = document.createElement('button');
  playBtn.className = 'home-play';
  playBtn.textContent = 'PLAY';
  playBtn.addEventListener('click', () => openTrack(defaultTrack().url));
  home.appendChild(playBtn);

  const subtitle = document.createElement('p');
  subtitle.className = 'home-subtitle';
  subtitle.textContent = 'or pick a track';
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
