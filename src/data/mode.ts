// Which set of rules the game is playing by. One place, so nothing has to guess.
//
// PROTOTYPE. Survival exists to be FELT, not to be scored: it writes no lap
// times, no personal bests, no leaderboard rows and no medals. Time trial is
// untouched by it - every write path in main.ts is guarded on `isTrial()`, so
// the worst a broken survival run can do is end itself.

export type Mode = 'trial' | 'survival';

const KEY = 'webcube.mode';

// ?mode= wins over the stored choice, so a link can always open a specific mode
// without disturbing what the player picked on the home page.
export function currentMode(): Mode {
  try {
    const param = new URLSearchParams(location.search).get('mode');
    if (param === 'survival' || param === 'trial') return param;
    return localStorage.getItem(KEY) === 'survival' ? 'survival' : 'trial';
  } catch {
    return 'trial'; // storage blocked - the scored mode is the safe default
  }
}

export function setMode(mode: Mode): void {
  try {
    localStorage.setItem(KEY, mode);
  } catch {
    // the choice just won't be remembered
  }
}

// Kept for callers that want the positive form.
export function isTrial(): boolean {
  return currentMode() === 'trial';
}
