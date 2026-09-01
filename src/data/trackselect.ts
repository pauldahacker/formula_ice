// Choosing WHICH track to open: the URL param, the remembered last track, the
// first-visit drop, and the handoff to the next one. Split from the registry in
// tracks.ts, which is data - a list of maps and their medal ladders - where this
// is policy, and the policy carries most of the measurement behind it.
//
// Everything here reads or writes LAST_KEY, which is the one piece of state that
// decides whether a visitor is a newcomer.
import { TRACKS } from './tracks';
import type { TrackDef } from './tracks';
import { currentMode } from './mode';

// The chosen track from the ?track= URL param (set by the home page), or null
// when absent/invalid - in which case main shows the home/landing page.
export function selectedTrack(): TrackDef | null {
  const param = new URLSearchParams(location.search).get('track');
  return TRACKS.find((t) => t.url === param) ?? null;
}

const LAST_KEY = 'webcube.lastTrack';

// What the home page's PLAY button opens: where the player last raced, or the
// first track for a newcomer.
export function defaultTrack(): TrackDef {
  let url: string | null = null;
  try {
    url = localStorage.getItem(LAST_KEY);
  } catch {
    // storage unavailable - fall through to the first track
  }
  return TRACKS.find((t) => t.url === url) ?? TRACKS[0];
}

// Where a brand-new visitor starts: straight on a track, not on the menu.
//
// Measured over 2026-08-07..10, 757 players - 11.4% of everyone who arrived - saw
// the home page and never opened a track. That is not a load problem (the menu is
// up in 0.27s median, 1.37s p90 on desktop); it is a door standing in front of the
// game, and CrazyGames scores gameplay conversion on reaching gameplay. Desktop
// sat at 70.14% against the 75% needed for the next point, and that 11.4% is the
// largest identifiable thing between arriving and playing.
//
// The menu was made the front door so a newcomer would discover there are six
// tracks, medal ladders and boards at all. That reason is gone: the pause hint now
// teaches where pause is, and pause carries the full board and the next-track
// button. The picker is one keypress away instead of in the way.
//
// Returning visitors still get the menu - they have already been sold the game,
// and choosing where to race is what they came for.
//
// TOUCH ONLY, again, since 2026-08-26. It went every-device on 2026-08-24, and
// the two review rejections bracket exactly that change: a CrazyGames reviewer
// is a desktop first-time visitor, and this function was handing them a brown
// survival start line as the game's first frame instead of the ice title page -
// the strongest production value the game has, and the screen the ACCEPTED
// version opened on. A reviewer's first thirty seconds are worth more than the
// conversion point the every-device version chased.
// The conversion argument stays where it was measured: on touch, where the menu
// is genuinely in the way and where the 44% of players live. Desktop's 70.14%
// vs the 75% bar is real, but a desktop menu reads as a choice, not an
// obstacle - and a delisted game converts nobody. The preload condition in
// vite.config.ts mirrors this function and has to keep mirroring it.
export function firstVisitTrack(): TrackDef | null {
  if (!window.matchMedia('(pointer: coarse)').matches) return null;
  let seen: string | null;
  try {
    seen = localStorage.getItem(LAST_KEY);
  } catch {
    // No storage (private mode) means no way to record that they have been sent
    // once, and an unrecorded redirect would fire again the moment they pressed
    // Home - a loop out of the menu they were trying to reach. Menu instead.
    return null;
  }
  if (seen !== null) return null;
  const track = TRACKS[0];
  try {
    // Marks them as seen BEFORE they play, so Home takes them to the menu rather
    // than back into the track they were just dropped into.
    localStorage.setItem(LAST_KEY, track.url);
  } catch {
    return null;
  }
  // Rewrite the address rather than navigate to it: a redirect would be a second
  // page load charged to the same visit, on the exact metric this exists to move.
  // replaceState keeps the URL honest for a refresh or a share without one.
  try {
    history.replaceState(null, '', location.pathname + '?track=' + encodeURIComponent(track.url));
  } catch {
    // Cosmetic only - the game runs from the returned track either way.
  }
  return track;
}

// The track after this one, wrapping at the end. 87% of players only ever drive
// the track they landed on, so "what's next" has to be a named place rather than
// a trip back to a menu they have no reason to open.
export function nextTrack(current: TrackDef): TrackDef {
  const i = TRACKS.findIndex((t) => t.url === current.url);
  return TRACKS[(i + 1) % TRACKS.length];
}

// The mode rides along explicitly. It used to be dropped, so a deep-linked
// ?mode=survival home (stored preference: trial) sent every tile click to a
// TIME TRIAL race - the page you leave and the page you land on must agree.
export function openTrack(url: string): void {
  try {
    localStorage.setItem(LAST_KEY, url);
  } catch {
    // the choice just won't be remembered
  }
  location.href = location.pathname + '?track=' + encodeURIComponent(url) + '&mode=' + currentMode();
}
