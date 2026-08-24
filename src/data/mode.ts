// Which set of rules the game is playing by. One place, so nothing has to guess.
//
// Survival IS scored - its own leaderboard (survival_scores), medals and local
// bests. What keeps time trial safe is not that survival is inert but that it is
// a PARALLEL stack (survivalboard.ts, submit-survival, survivalmedals/records)
// that never shares a time-trial write path. `isTrial()` guards the trial paths.

export type Mode = 'trial' | 'survival';

const KEY = 'webcube.mode';

// SURVIVAL IS THE FRONT DOOR for anyone who has not chosen, since 2026-08-24.
// CrazyGames removed the game from Basic Launch on one metric - average play
// time, benchmarked at ten minutes - and the two modes answer that metric
// differently. A time trial ends when the medal is taken. A survival run is
// about half a minute behind a retry that resets IN PLACE (survivalretry.ts:
// any key, no reload), so its session length is however long the player keeps
// pressing, and twenty retries is ten minutes. Defaulting to trial put that loop
// behind a home-page toggle that the 44% of players on touch never reach at all
// - firstVisitTrack() sends a first-time touch visitor straight to a track.
const DEFAULT_MODE: Mode = 'survival';

export function currentMode(): Mode {
  try {
    // ?mode= wins over the stored choice, so a link can always open a specific
    // mode without disturbing what the player picked on the home page.
    const param = new URLSearchParams(location.search).get('mode');
    if (param === 'survival' || param === 'trial') return param;
    // Read the stored value rather than testing it for one mode. `=== 'survival'`
    // collapsed "chose trial" and "has never chosen" into the same answer, which
    // is invisible while trial is the default and wrong the moment it is not:
    // it would have handed the default back to every new player.
    const stored = localStorage.getItem(KEY);
    if (stored === 'survival' || stored === 'trial') return stored;
    return DEFAULT_MODE;
  } catch {
    return DEFAULT_MODE; // storage blocked - there is no choice to honour
  }
}

export function setMode(mode: Mode): void {
  try {
    localStorage.setItem(KEY, mode);
  } catch {
    // the choice just won't be remembered
  }
  // ...and take the URL param with it. ?mode= outranks storage in currentMode()
  // above, which is what lets a link open a specific mode - but it also meant
  // that on such a link the toggle wrote the choice and currentMode() went on
  // returning the URL's answer, so the control did nothing visible and read as
  // broken. Rewriting rather than navigating: this is the same page, and a reload
  // here would throw away the menu the player is standing on.
  try {
    const url = new URL(location.href);
    if (url.searchParams.get('mode') === null) return;
    url.searchParams.set('mode', mode);
    history.replaceState(null, '', url);
  } catch {
    // Cosmetic only - storage above is what the next page load reads.
  }
}

// Kept for callers that want the positive form.
export function isTrial(): boolean {
  return currentMode() === 'trial';
}
