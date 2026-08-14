import { loadRecord } from '../data/records';
import { playerName, currentUserId } from '../net/identity';
import { fetchFieldSize, fetchLeaderboardPage, fetchMyStanding, fetchTimeDistribution } from '../net/leaderboard';
import { computeTargets, medalFor, MEDAL_ORDER } from '../data/medals';
import type { MedalTargets, MedalTier } from '../data/medals';
import { loadTrainer } from '../data/trainer';
import type { Trainer } from '../data/trainer';
import type { LeaderboardEntry } from '../net/leaderboard';
import { playSound, setSfxMuted } from '../audio/sfx';
import { createSettings } from './settings';
import { iconPause, iconRestart, iconHome, iconSettings } from './icons';
import type { MenuBackground } from '../render/menubg';
import { afterLoad } from '../core/afterload';
import { createMenuMusic } from '../audio/menumusic';
import { musicMutedPref, sfxMutedPref } from '../audio/audioprefs';
import { crazyGamesMuted, watchCrazyGamesAudio } from '../net/crazygames';
import { createPrivacyLink } from './legal';
import { projectTrack } from './trackmap';
import type { TrackProjection } from './trackmap';
import { defaultTrack, openTrack } from '../data/trackselect';
import type { TrackDef } from '../data/tracks';

// The home/landing page (track select) and the in-game back-to-menu button.
// Picking a track loads the game at ?track=<url> - a fresh scene per track.

function formatMs(ms: number): string {
  const total = Math.max(0, ms);
  const m = Math.floor(total / 60000);
  const s = Math.floor((total % 60000) / 1000);
  const millis = Math.floor(total % 1000);
  return `${m}:${s.toString().padStart(2, '0')}.${millis.toString().padStart(3, '0')}`;
}

// Times on the medal chips, compacted the way the pause panel's strip compacts
// them (formatTarget in ui.ts): four chips share the panel's width, which is
// 230px on a small embed, and "0:15.600" does not fit where "15.600" does. A
// minute or more keeps its minutes - those tracks exist.
function formatChip(ms: number): string {
  const full = formatMs(ms);
  return full.startsWith('0:') ? full.slice(2) : full;
}

// Built once per track, reused across hovers.
const previewCache = new Map<string, { proj: TrackProjection; start: { x: number; z: number } }>();

// Ditto for the trainer: the asset carries a whole ghost recording (20-40KB) and
// the menu wants two fields off it, so hovering a tile twice must not refetch.
const trainerCache = new Map<string, Promise<Trainer | null>>();

function trainerFor(url: string): Promise<Trainer | null> {
  let pending = trainerCache.get(url);
  if (!pending) {
    pending = loadTrainer(url).catch(() => null);
    trainerCache.set(url, pending);
  }
  return pending;
}

async function getPreview(url: string): Promise<{ proj: TrackProjection; start: { x: number; z: number } }> {
  const cached = previewCache.get(url);
  if (cached) return cached;
  // Imported here rather than at the top: buildMap reaches three.js through
  // track.ts, and that is ~150 kB gzipped the landing page must not download just
  // to draw five SVG thumbnails. Already async, so nothing else has to change.
  const { loadMap, buildMap } = await import('../sim/map');
  const map = await loadMap(url);
  // fitBox: every tile draws into the same square viewBox, so the maps come out
  // the same size instead of each one letterboxing by its own aspect ratio.
  const entry = {
    proj: projectTrack(buildMap(map), 300, 300, 16, true),
    start: { x: map.start.x, z: map.start.z },
  };
  previewCache.set(url, entry);
  return entry;
}

// The tile thumbnail, drawn as pixels rather than as vectors so the circuits sit
// in the same visual language as the pixel-art icons and the rest of the UI.
//
// A canvas, because there is no vector way to get real pixels: `shape-rendering:
// crispEdges` only drops antialiasing at the FINAL resolution, which yields a
// slightly jagged curve rather than blocks. Drawing the road small and letting
// CSS scale it up with image-rendering: pixelated is nearest-neighbour upscaling,
// which is what gives the blocks their hard edges.
//
// The path data goes straight into Path2D - no SVG round-trip through a data URL,
// which would also have meant inlining the road's colours, since an <img> is its
// own document and the stylesheet here cannot reach inside it.

// CSS pixels per drawn pixel. The resolution is derived from this and the box the
// thumbnail actually occupies, rather than being a fixed number, because a fixed
// number does not mean a fixed BLOCK SIZE: at 24 square the same canvas upscaled
// 1.75x on a landing tile and 2.73x in the pause panel, and more again in a small
// embed, so the drawing looked cleanly pixelated in one place and coarse and
// smeared in another. Deriving it keeps a block the same size everywhere.
const THUMB_BLOCK = 2;
// Floor and ceiling on that. Below ~16 a tangled circuit stops being readable at
// all; above ~40 there is no visible pixelation left to pay for.
const THUMB_MIN = 16;
const THUMB_MAX = 40;
// Matches .track-thumb .tov-road in style.css. Duplicated rather than read back
// off the DOM: a getComputedStyle per tile to fetch one constant is not worth the
// layout it would force.
const THUMB_INK = '#0c2c3a';

// Draws the circuit into `mapEl` and keeps it drawn at the right resolution.
//
// Re-drawn on resize rather than once, because the box is not knowable up front:
// the pause panel's tile is built while the panel is still display:none (zero
// box), tiles change size across breakpoints, and rotating a phone changes them
// again. A ResizeObserver covers all three - including the 0 -> visible step,
// which is what makes the pause tile appear at all.
function drawPreview(mapEl: HTMLElement, proj: TrackProjection): void {
  const canvas = document.createElement('canvas');
  mapEl.replaceChildren(canvas);

  const paint = () => {
    const box = mapEl.getBoundingClientRect();
    const side = Math.min(box.width, box.height);
    if (side < 1) return; // not laid out yet, or hidden - nothing to size against
    const px = Math.max(THUMB_MIN, Math.min(THUMB_MAX, Math.round(side / THUMB_BLOCK)));
    if (canvas.width === px) return; // same resolution: nothing to redraw
    canvas.width = px;
    canvas.height = px;
    const ctx = canvas.getContext('2d');
    if (!ctx) return; // no 2d context: an empty square beats a broken tile
    // Projection space is proj.w x proj.h; squeeze it into the pixel grid, so
    // every length below is in projection units and scales with it.
    ctx.setTransform(px / proj.w, 0, 0, px / proj.h, 0, 0);
    ctx.strokeStyle = THUMB_INK;
    // Round joins for the same reason the SVG used them: a hairpin drawn with
    // mitres grows a spike.
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.lineWidth = 22;
    ctx.stroke(new Path2D(proj.ribbonD));

    // Then throw the antialiasing away. This is what makes it PIXEL art rather
    // than a small blurry drawing: canvas antialiases a stroke by definition, so
    // every edge in that little bitmap is a ramp of half-transparent pixels, and
    // blowing it up with image-rendering: pixelated faithfully enlarges the ramp
    // - soft pixels become big soft blocks, which is exactly the mush this was
    // supposed to avoid. Rounding each pixel to fully on or fully off first gives
    // the hard staircase the icons have.
    //
    // Half coverage is the cut: a pixel the stroke covers more than half of
    // belongs to the road. Cheap at this size - the biggest thumb here is 40x40,
    // so 1,600 pixels, once per resize rather than per frame.
    const img = ctx.getImageData(0, 0, px, px);
    const data = img.data;
    for (let i = 3; i < data.length; i += 4) data[i] = data[i] >= 128 ? 255 : 0;
    ctx.putImageData(img, 0, 0);
  };

  paint();
  new ResizeObserver(paint).observe(mapEl);
}

// `tier` is only ever passed for the player's own row - see the tier-colour
// rules in style.css for why the colour doesn't run down the whole column.
function rowHtml(
  rank: number,
  name: string,
  timeMs: number,
  isMe: boolean,
  tier: MedalTier | null = null
): string {
  return (
    `<div class="tov-row${isMe ? ' me' : ''}"><span class="tov-rank">${rank}</span>` +
    `<span class="tov-name">${escapeHtml(name)}</span>` +
    `<span class="tov-time${tier ? ` tier-${tier}` : ''}">${formatMs(timeMs)}</span></div>`
  );
}

// What there is to chase on this track, under the board when there is one and in
// place of it when there isn't. Everything here resolves offline, which is the
// point: an empty panel is the same hollowness that leaves a first-time player
// with nothing to aim at. Professor Ice leads while they are still the target;
// once the player has beaten the trainer that row is just clutter, so it goes.
function ladderHtml(
  targets: MedalTargets | null,
  bestMs: number | null,
  trainer: { name: string; timeMs: number } | null,
  status: string | null,
  footer: boolean
): string {
  // Under a board, medals only: the board is already showing who to chase, and a
  // panel two tiles tall cannot hold ten legible rows plus five more underneath.
  // With no board, Professor Ice stands in as the one opponent there is.
  //
  // Hardest first, top to bottom: ice, gold, silver, bronze, then Professor Ice.
  // The board above this runs fastest-at-top, and the ladder used to run the
  // other way, so the panel held two columns of times reading in opposite
  // directions. Reversed, every time in the panel gets faster as the eye moves
  // up - and the trainer, whose time is slower than bronze by construction,
  // belongs at the bottom of that column rather than the top.
  const showTrainer = !footer && trainer !== null && (bestMs === null || bestMs >= trainer.timeMs);
  const note = status ? `<div class="tov-note">${status}</div>` : '';
  // Nothing authored to chase yet: the note alone, and nothing at all under a
  // board that's already showing times.
  if (!targets && !showTrainer) return note;
  const earned = targets && bestMs !== null ? medalFor(bestMs, targets) : null;
  const earnedRank = earned === null ? -1 : MEDAL_ORDER.indexOf(earned);

  // Under a board, the tiers go in one horizontal strip instead of four stacked
  // rows. Four rows cost 85px of a panel whose whole inner height is 261px at the
  // smallest size that still shows it - which is why the board could not fit its
  // ten rows AND the player's own row underneath them. The strip costs about 30px
  // and says the same thing: the chip carries the tier (its colour is the key the
  // rows above already use) and the time is what you are actually reading.
  // Slowest to fastest, left to right - the same order and the same object as the
  // pause panel's medal strip, so the two read as one component.
  if (footer && targets) {
    const chips = MEDAL_ORDER.filter((t) => targets[t])
      .map((t) => {
        const won = MEDAL_ORDER.indexOf(t) <= earnedRank;
        return (
          `<span class="tov-chip${won ? ' won' : ''}">` +
          `<span class="medal ${t}${won ? ' earned' : ''}"></span>` +
          `<span class="tov-chip-time">${formatChip(targets[t]!)}</span></span>`
        );
      })
      .join('');
    return `<div class="tov-ladder tov-footer tov-strip">${chips}</div>`;
  }

  const goals = targets
    ? // filter() already copied the array, so reversing it can't disturb the
      // canonical MEDAL_ORDER that every other medal strip reads.
      MEDAL_ORDER.filter((t) => targets[t])
        .reverse()
        .map(
          (t) =>
            `<div class="tov-row tov-goal${MEDAL_ORDER.indexOf(t) <= earnedRank ? ' won' : ''}">` +
            `<span class="medal ${t}${MEDAL_ORDER.indexOf(t) <= earnedRank ? ' earned' : ''}"></span>` +
            `<span class="tov-name">${t}</span>` +
            `<span class="tov-time">${formatMs(targets[t]!)}</span></div>`
        )
        .join('')
    : '';
  const gate = showTrainer
    ? `<div class="tov-row tov-goal tov-trainer"><span class="medal trainer"></span>` +
      `<span class="tov-name">${escapeHtml(trainer!.name)}</span>` +
      `<span class="tov-time">${formatMs(trainer!.timeMs)}</span></div>`
    : '';
  return `<div class="tov-ladder${footer ? ' tov-footer' : ''}">${goals}${gate}${note}</div>`;
}

// The top ten, and nothing else. Your own row (mineHtml) and the medal strip are
// both pinned outside the scroll box, so this list is free to scroll without
// taking either of them with it.
function rowsHtml(rows: LeaderboardEntry[], targets: MedalTargets | null): string {
  const me = currentUserId();
  // The strip is right under this list, so the colour has its key on screen.
  const tierFor = (ms: number) => (targets ? medalFor(ms, targets) : null);
  return rows
    .map((r, i) => {
      const isMe = r.userId === me;
      return rowHtml(i + 1, r.name, r.timeMs, isMe, isMe ? tierFor(r.timeMs) : null);
    })
    .join('');
}

// The player's own row, when they rank below the ten above it. Pinned outside the
// scroll box like the medal strip, and for the same reason: it is the one row in
// this panel that is about the person reading it, and on a short panel it was the
// first thing the ten rows pushed out of sight. The ··· stays as the marker that
// the ranks jump here rather than continuing.
function mineHtml(
  rows: LeaderboardEntry[],
  mine: { rank: number; timeMs: number; name: string } | null,
  targets: MedalTargets | null
): string {
  if (!mine) return '';
  const me = currentUserId();
  if (rows.some((r) => r.userId === me)) return ''; // already up there, in the top ten
  const tier = targets ? medalFor(mine.timeMs, targets) : null;
  return (
    `<div class="tov-mine"><div class="tov-gap">···</div>` +
    `${rowHtml(mine.rank, mine.name, mine.timeMs, true, tier)}</div>`
  );
}

function escapeHtml(s: string): string {
  const div = document.createElement('div');
  div.textContent = s;
  return div.innerHTML;
}

// One track tile: the circuit's own shape, its name, your best time and rank on
// it, and the medal ladder. Lives here rather than inside renderHome because the
// pause panel offers the next map with the same tile - a player picking a track
// from the menu and a player being offered one mid-session are answering the same
// question, and a second implementation of it would drift the first time either
// grew a field.
//
// `current` is the landing page's "you were last here" marker; `onHover` is its
// preview-panel swap. The pause panel wants neither, and passes `onPick` to do
// its own bookkeeping before the navigation.
export function createTrackTile(
  track: TrackDef,
  opts: { current?: boolean; onPick?: () => void; onHover?: () => void } = {}
): HTMLButtonElement {
  const record = loadRecord(track.url);
  const item = document.createElement('button');
  item.className = opts.current ? 'ice-btn track-item current' : 'ice-btn track-item';
  // The circuit itself is the tile's icon: the maps read as clearly different
  // shapes at this size, which a text label never manages.
  const mapEl = document.createElement('div');
  mapEl.className = 'track-thumb';
  item.appendChild(mapEl);
  // After load, like the background: the thumbnail is what pulls three.js in,
  // and a tile is clickable by its name long before its shape is drawn.
  void afterLoad()
    .then(() => getPreview(track.url))
    .then((pv) => drawPreview(mapEl, pv.proj))
    .catch(() => {});
  const name = document.createElement('span');
  name.className = 'track-name';
  name.textContent = track.name;
  const best = document.createElement('span');
  best.className = 'track-best';
  best.textContent = record ? formatMs(record.timeMs) : '—';
  item.append(name, best);
  // Medal strip: targets from the authored ladder or the live board (medals.ts),
  // the earned state from the local PB. Hidden until data resolves / offline.
  const medalsEl = document.createElement('div');
  medalsEl.className = 'track-medals';
  item.appendChild(medalsEl);
  const drawMedals = (targets: MedalTargets | null) => {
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
  };
  // One tile per track, so the board fetch that computeTargets would discard is
  // paid five times over on the landing page - and it pages now. An authored
  // ladder needs no network at all, so it draws in the same frame as the tile.
  if (track.medals) {
    drawMedals(computeTargets([], track.authorTimeMs, track.medals));
  } else {
    void fetchTimeDistribution(track.url, track.version ?? 1).then((times) =>
      drawMedals(computeTargets(times, track.authorTimeMs, track.medals))
    );
  }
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
  } else {
    // No time, so no rank - but the row above is reserved either way, and blank is
    // a waste of the one line on the tile that could say something about the track
    // rather than about the player. The em dash says they are not on the board; it
    // does not say that 5,229 other people are, which is the part that makes an
    // unraced track look worth racing.
    //
    // The same number the rank line carries as its denominator once they do have a
    // time, so the row keeps meaning the same thing across a first lap - it just
    // stops being about the crowd and starts being about them. Reusing that row
    // rather than adding one is not only tidier: a fourth line on a 105px tile
    // (three columns on a 375px phone) comes straight out of .track-thumb, and
    // measured, it took the drawing from 20px to 5px.
    //
    // Deferred like the thumbnail and the medals - one count query per tile, none
    // of it racing the paint.
    void afterLoad()
      .then(() => fetchFieldSize(track.url, track.version ?? 1))
      .then((n) => {
        // Blank rather than "0 players" on an empty or unreachable board: an empty
        // board is not a selling point, and offline is not a fact about the track.
        if (!n) return;
        // Compact above a thousand - the full "5,229 players" wraps inside a 105px
        // tile, and a wrap here costs the drawing exactly as a fourth line would.
        const count = n >= 1000 ? `${(n / 1000).toFixed(1)}k` : `${n}`;
        rank.textContent = `${count} player${n === 1 ? '' : 's'}`;
      })
      .catch(() => {});
  }
  item.addEventListener('click', () => (opts.onPick ? opts.onPick() : openTrack(track.url)));
  item.addEventListener('pointerenter', (e) => {
    if (e.pointerType === 'mouse' || e.pointerType === 'pen') playSound('hover');
  });
  if (opts.onHover) item.addEventListener('mouseenter', opts.onHover);
  return item;
}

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
    if (menuBg) menuBg.showTrack(url);
    else pendingBgTrack = url;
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

// In-game top-left controls. While driving only the pause button is up; pausing
// slides out the rest (restart, settings, home) so a lap is never framed by a
// row of icons. The mutes live in the settings panel now - paused, the choice is
// between three actions, not five toggles. Returns a handle so the pause KEYS
// (Esc / P) can keep the icon in sync.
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

  // `.blur()` after each click so Space or Enter (both drift keys) don't re-fire
  // the button they left focused the moment the player reaches for a handbrake.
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

  const pauseBtn = makeButton('ice-btn pause-btn top-bar-pause', iconPause, h.onPause);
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
      // The pause button steps aside while paused rather than turning into a
      // resume button. The pause panel carries its own Continue now, sized and
      // labelled and sitting where the eye already is at the end of reading the
      // board - against which a 52px icon back in the corner is a second way to
      // do the same thing that a player has to notice first. Driving is
      // unchanged: the corner is the pause button and nothing else.
      pauseBtn.classList.toggle('stowed', paused);
      // Out of the tab order with it, or Tab still lands on an invisible button.
      pauseBtn.inert = paused;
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
