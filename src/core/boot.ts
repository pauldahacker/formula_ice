// Everything that happens before it is known WHICH PAGE this is: URL flags, the
// dev-only capture modes, the shared audio/input restore, and the home-vs-track
// decision itself.
//
// Split from main.ts because none of it touches the game's state - it runs to
// completion before three.js is imported, and returning null here is what keeps
// the landing page free of a ~150 kB parse that a player looking at six tiles
// should never pay for.
import { initCrazyGames } from '../net/crazygames';
import '../net/y8ads'; // first: on the Y8 build it tracks AudioContexts from the start
import { trackEvent } from '../net/analytics';
import { hasDriftedPref, hasPausedPref, liftHintSeenPref, visitHintsFired, autoAccelPref } from '../data/controlprefs';
import { sfxMutedPref } from '../audio/audioprefs';
import { setSfxMuted } from '../audio/sfx';
import { installEventSfx } from '../audio/oneshots';
import { setKeyAutoAccel } from '../input/input';
import { renderHome } from '../ui/menu';
import { TRACKS } from '../data/tracks';
import { selectedTrack, firstVisitTrack, bootTrack, devNewcomer } from '../data/trackselect';
import { meltRaceField } from '../sim/meltrace';
import { racePath } from '../data/racemode';
import { firstRunPath } from '../data/mode';
import { isUnlocked } from '../data/unlocks';
import type { TrackDef } from '../data/tracks';
import { hideLoading, keepLoading, loadingAt } from './loading';
import { watchSafeArea } from '../ui/safearea';
import { offerFullWindow } from '../ui/fullwindow';

watchSafeArea();

// The track to build the 3D game for, or null when this page is finished with -
// the home page, or one of the dev capture modes, both of which return having
// already rendered whatever they were going to render.
// Replaced at build time (vite.config.ts): 'crazygames', 'y8' or 'itch'.
// Under `vite dev` it is 'crazygames' (the define applies there too), so the dev server behaves
// as that build does - including keeping the menu for a desktop first visit. The typeof guard is for tests.
declare const __BUILD_FLAVOR__: string;

// This page takes `to` as its address without loading again. Only the game's own page can: false for another one's.
function becomes(to: string): boolean {
  if (/[^/]*$/.exec(to.split('?')[0])?.[0] !== 'index.html' || meltRaceField()) return false;
  try {
    history.replaceState(null, '', to);
    return selectedTrack() !== null;
  } catch {
    return false; // a frame that may not touch its address
  }
}

export async function bootPage(): Promise<TrackDef | null> {
  // One line, so which portal's zip a page came from is never a guess: the
  // three builds differ only in which SDK they carry, and from the outside
  // they look identical.
  console.info(`[formula ice] build: ${typeof __BUILD_FLAVOR__ === 'string' ? __BUILD_FLAVOR__ : 'dev'}`);
  loadingAt(0.45, 3); // the first of the code is here, the rest is on its way
  const params = new URLSearchParams(location.search);
  void initCrazyGames(); // never awaited: a slow SDK must not delay the game

  // ?cube=1 renders the hero cube alone as a downloadable PNG (store covers).
  // Dev-only, so it's tree-shaken out of the published build.
  if (import.meta.env.DEV && params.has('cube')) {
    const { renderCubeShot } = await import('../dev/cubeshot');
    renderCubeShot(params);
    hideLoading();
    return null;
  }

  // ?photo=1 strips every overlay for capturing store covers / preview video:
  // in-game it leaves the bare 3D scene, on the home page the clean flythrough.
  if (params.has('photo')) {
    document.body.classList.add('photo-mode');
  }

  // ?hints=reset clears the "already learned" flags behind the in-game lessons.
  // Dev-only, so it never ships. They are one-shot for life by design, which is
  // right for a player and useless for testing: once you have drifted or paused
  // once, on any track, no amount of replaying shows you the hint again, and the
  // only way back was editing localStorage by hand.
  if (import.meta.env.DEV && params.get('hints') === 'reset') {
    for (const pref of [hasDriftedPref, hasPausedPref, liftHintSeenPref]) pref.set(false);
    // The visit clock too, or a tab that has already driven past the thresholds
    // fires the lift and pause lessons in the first frame and the sequence can
    // never be watched in order.
    visitHintsFired.clear();
  }

  // Button-click and event sounds work on both the home page and in-game.
  installEventSfx();
  setSfxMuted(sfxMutedPref.get()); // restore the SFX mute choice (home + game)
  setKeyAutoAccel(autoAccelPref.get()); // restore the PC auto-accelerate choice

  // Which of the two pages this is. The 3D game is only built once a track is
  // settled on (?track=<url>, or the first-visit drop below); otherwise it is the
  // home/landing page and this returns before three.js is ever imported.
  // A first-time visitor is dropped straight onto a track; everyone else gets the
  // menu. 11.4% of arrivals were reaching the home page and leaving without ever
  // opening a track, and gameplay conversion is scored on reaching gameplay - see
  // firstVisitTrack for the measurements and for why the menu no longer has to be
  // the front door.
  // A ?track= link to a map the player has not unlocked opens the menu instead,
  // where the tile says what it costs (unlocks.ts). Links from before the locks
  // existed still work for anyone who holds a medal on the map.
  // ...on the MENU's page. Grand Prix's page has its own lock and has already applied it
  // (trackselect.ts bootTrack has what happened when the medal chain was asked there too).
  if (import.meta.env.DEV) devNewcomer(); // ?ladder=reset: a newcomer, so the drop below fires
  const chosen = bootTrack(selectedTrack(), meltRaceField() !== null, isUnlocked);
  // A FIRST-TIME VISITOR STARTS IN A RUN (trackselect.ts has who, and why not the menu): an endless one where that mode is open,
  // on this very page, so the address changes and the boot goes on. It was a second page load, and the loading word blinked out
  // between the two (2026-12-25). Grand Prix's first race is another page: there this one hands over and builds nothing.
  const first = chosen ? null : firstVisitTrack();
  if (first) {
    trackEvent('first_visit_drop', undefined);
    const to = firstRunPath(racePath(first.url));
    if (!becomes(to)) {
      keepLoading();
      location.replace(to); // replace(), so Back does not land on a page whose only act was to leave
      return null;
    }
  }
  const track = chosen ?? (first && selectedTrack());
  offerFullWindow();
  if (!track) {
    // Returning visitors only now. They have already been sold the game; picking
    // where to race is what they opened it for.
    trackEvent('view_home');
    renderHome(TRACKS);
    hideLoading();
    // Paired with view_home above: the gap between the two is the menu build,
    // and the ratio of the two is who waited through it.
    trackEvent('ready');
    return null;
  }
  return track;
}
