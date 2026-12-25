// The home/landing page: the road of stages or tracks in a band, the cube and its skins
// above it (ui/stagecards.ts), time trial's leaderboard panel, the settings button, and
// the 3D flythrough behind it all. THE TRACK TILES LEFT THIS PAGE on 2026-12-17 (Paul:
// "time trial should adopt the same menu now"): ui/tracktile.ts still draws the "next
// track" tile in a race, and what a tile said here is the band's to say (ui/trackroad.ts).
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
import type { TrackDef } from '../data/tracks';
import { createStageCards } from './stagecards';
import { createTrackPreview } from './trackpreview';
import { createStageBoard } from './stageboard';
import { menuMode, ENDLESS_OPEN, GRAND_PRIX_OPEN } from '../data/mode';
import { createEndlessBoard } from './endlessmenu';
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
      stages.attach(menuBg);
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

  // Switching mode re-shows the road in the other mode: the flythrough becomes the other
  // world on the spot, and the board appears or clears with it.
  home.append(...createModeToggle(() => {
    if (pendingBgTrack) showBgTrack(pendingBgTrack);
    preview.repaint();
    stages.repaint();
  }));
  // Grand Prix rank on menus too small for the panel (CSS decides when it shows).
  const chip = document.createElement('div');
  const paintChip = () => {
    chip.className = `gp-rank-chip tier-${TIERS[rankOf(loadLadder())].name.toLowerCase()}`;
    chip.innerHTML = rankChipHtml();
  };
  paintChip();
  home.appendChild(chip);

  // The board of the track in view, time trial only. Its own module, trackpreview.ts.
  const preview = createTrackPreview((url) => showBgTrack(url));
  const overlay = preview.el;
  const showOverlay = preview.show;

  // The road in view decides the picture behind the menu and the panel on the right: time
  // trial's board, or Grand Prix's stage panel (ui/stageboard.ts). The stylesheet shows one.
  const stageBoard = GRAND_PRIX_OPEN ? createStageBoard() : null;
  const endlessBoard = ENDLESS_OPEN ? createEndlessBoard() : null;
  const stages = createStageCards((url, at) => {
    const track = tracks.find((t) => t.url === url);
    const mode = menuMode();
    if (mode === 'trial' && track) return showOverlay(track);
    showBgTrack(url);
    if (mode === 'endless') endlessBoard?.paint();
    else stageBoard?.show(at);
  });
  // A time-trial veteran's first visit: Grand Prix starts them at the rank their pace
  // earned (net/gpboard.ts adoptSeed), and everything here that reads the ladder - the
  // chip, which tracks are open, the rank panel - is painted again with it.
  if (GRAND_PRIX_OPEN) void adoptSeed().then((adopted) => {
    if (!adopted) return;
    paintChip();
    preview.repaint();
    stages.repaint();
  });
  // The board panel (time trial) and the road with the cube.
  const content = document.createElement('div');
  content.className = 'home-content';
  content.append(overlay, ...(stageBoard ? [stageBoard.el] : []), ...(endlessBoard ? [endlessBoard.el] : []), stages.el);
  home.appendChild(content);

  // Required by CrazyGames: an in-game privacy notice, since we store a guest id. Under the settings button (Paul, 2026-12-25);
  // the title that stood in the other corner is the loading screen now (core/loading.html).
  home.appendChild(createPrivacyLink());

  document.body.appendChild(home);
}

