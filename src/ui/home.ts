// The home/landing page: the track grid, the leaderboard overlay beside it, the
// settings button, and the 3D flythrough behind it all.
//
// Returning visitors only: firstVisitTrack sends every first-time visitor
// straight onto a track instead of here (data/trackselect.ts).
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
import { createTrackPreview } from './trackpreview';
import { displayName } from '../data/tracks';
import { unlockedCount, nextToMedal } from '../data/unlocks';
import { currentMode } from '../data/mode';
import { raceOpenCount } from '../data/racemode';
import { rankChipHtml } from './ratingpanel';
import { TIERS, rankOf } from '../sim/raceladder';
import { loadLadder } from '../data/racemode';
import { adoptSeed } from '../net/gpboard';

export function renderHome(tracks: TrackDef[]): void {
  // input.ts appends the touch controls to <body> at import time, BEFORE this
  // runs - so a `.home ~ .drift-pad` sibling rule would never match and they
  // would sit on top of the menu. A body class ignores append order.
  document.body.classList.add('on-home');
  // Full-page 3D flythrough of the hovered track, behind the menu. Decoration, so
  // it loads after the page does - the tiles are clickable without a renderer,
  // and whatever was hovered while it arrived is applied on landing.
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
  // which beats a button opening one of them with less information, and the name
  // lives in the pause menu. Worth revisiting now first-time visitors land here:
  // to them every tile reads the same, no PB to tell them apart, no ranks yet.
  // The progression, said once: how much of the world is open. It doubles as
  // the place a locked tile answers when clicked (below) - the condition shows
  // here for a few seconds, then the count comes back.
  const subtitle = document.createElement('p');
  subtitle.className = 'home-subtitle';
  home.appendChild(subtitle);
  let hintTimer = 0;
  const paintProgress = () => {
    const n = currentMode() === 'survival' ? raceOpenCount() : unlockedCount();
    subtitle.textContent = n >= tracks.length ? 'every track unlocked' : `${n} of ${tracks.length} tracks unlocked`;
    subtitle.classList.remove('hint');
  };
  paintProgress();

  // Switching mode re-shows whatever is hovered: the flythrough becomes the
  // other world on the spot, and the board appears or clears with it.
  //
  // AND REBUILDS THE TILES. Each one reads the mode once, when it is built - the
  // record it prints, the ladder under it and the ink its circuit is drawn in all
  // come from whichever mode was live at that moment. Without this the toggle
  // recoloured them and left them showing the other mode's numbers: a lap time on
  // a survival tile, metres on a time-trial one.
  home.append(...createModeToggle(() => {
    if (pendingBgTrack) showBgTrack(pendingBgTrack);
    paintProgress(); // the two modes unlock on different chains
    buildTiles();
    preview.repaint();
  }));
  // Grand Prix rank on menus too small for the panel (CSS decides when it shows).
  const chip = document.createElement('div');
  const paintChip = () => {
    chip.className = `gp-rank-chip tier-${TIERS[rankOf(loadLadder())].name.toLowerCase()}`;
    chip.innerHTML = rankChipHtml();
  };
  paintChip();
  home.appendChild(chip);

  // Where they left off, so the eye lands on it without a redundant shortcut.
  const lastPlayed = defaultTrack();

  // The hovered track's board, in the panel beside the grid. Its own module -
  // see trackpreview.ts.
  const preview = createTrackPreview((url) => showBgTrack(url));
  const overlay = preview.el;
  const showOverlay = preview.show;

  const list = document.createElement('div');
  list.className = 'track-list';
  list.addEventListener('track-locked', (e) => {
    const { track, away, race } = (
      e as CustomEvent<{ track: TrackDef; gate: TrackDef; away: number; race: { races: number; away: number } | null }>
    ).detail;
    if (race) {
      subtitle.textContent = `Finish ${race.away} more race${race.away === 1 ? '' : 's'} to unlock ${displayName(track)}`;
      subtitle.classList.add('hint');
      clearTimeout(hintTimer);
      hintTimer = window.setTimeout(paintProgress, 3500);
      return;
    }
    // One medal away names the gate; further away names where the chain starts,
    // which is the same track the gate would be for the next map along.
    const first = displayName(nextToMedal());
    subtitle.textContent =
      away <= 1
        ? `Win a medal on ${first} to unlock ${displayName(track)}`
        : `${displayName(track)} is ${away} medals away: win one on ${first} first`;
    subtitle.classList.add('hint');
    clearTimeout(hintTimer);
    hintTimer = window.setTimeout(paintProgress, 3500);
  });
  // Torn down and rebuilt rather than repainted in place: a tile is a closure
  // over its mode's record and ladder, and there is no seam to hand it new ones
  // through. Six tiles is nothing to rebuild, and the thumbnails come from a
  // module-level cache (trackthumb.ts) so the circuits are not re-projected.
  function buildTiles() {
    list.replaceChildren(
      ...tracks.map((track) =>
        createTrackTile(track, {
          current: track.url === lastPlayed.url,
          onHover: () => showOverlay(track),
        })
      )
    );
  }
  buildTiles();
  // A time-trial veteran's first visit: Grand Prix starts them at the rank their pace
  // earned (net/gpboard.ts adoptSeed), and everything here that reads the ladder - the
  // chip, which tracks are open, the rank panel - is painted again with it.
  void adoptSeed().then((adopted) => {
    if (!adopted) return;
    paintChip();
    paintProgress();
    buildTiles();
    preview.repaint();
  });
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

