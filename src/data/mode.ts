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
    if (param === 'endless') return 'survival'; // the menu's third mode rides on survival (menuMode, below)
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

// THE MENU HAS THREE MODES (Paul, 2026-12-22: "add a section in the home menu for endless mode, add a third toggle
// before 'Grand Prix', endless should be the first mode newcomers visit i feel, so should appear first"). Endless is
// survival underneath (core/endlessrun.ts), so the game's `Mode` stays two and the MENU asks this instead. The same
// key and the same ?mode= carry it: 'endless' reads as survival to currentMode() above.
// ENDLESS_OPEN IS THE ONE SWITCH, AND IT IS ON IN EVERY BUILD since 2026-12-22 (Paul: "yes start on that", to shipping
// the mode with analytics; it was `import.meta.env.DEV`). Off, the toggle, the menu's section, the ice bar under the
// cube, the first-visit drop and the mode itself (core/main.ts) are all gone together. Where it is open, endless is what
// someone who has never chosen sees. vite.config.ts repeats it (DROP_TO_ENDLESS): a build file cannot import this one.
export type MenuMode = 'endless' | Mode;
export const ENDLESS_OPEN: boolean = true;
// GRAND PRIX IS LEFT OUT OF ITCH'S BUILD (Paul, 2026-12-24: "a version of this to itch, perhaps only endless + time trial"):
// `npm run zip:itch` (vite.config.ts NO_GP=1). There its toggle, its page and its packs do not exist; a browser that had
// chosen it lands on endless. Everywhere else, the dev server and the tests included, it is there.
declare const __GRAND_PRIX__: boolean;
export const GRAND_PRIX_OPEN: boolean = typeof __GRAND_PRIX__ === 'undefined' || __GRAND_PRIX__;
export const menuModes = (endless: boolean, grandPrix: boolean): MenuMode[] => [...(endless ? ['endless' as const] : []), ...(grandPrix ? ['survival' as const] : []), 'trial'];
export const MENU_MODES: MenuMode[] = menuModes(ENDLESS_OPEN, GRAND_PRIX_OPEN);
const isMenuMode = (v: string | null): v is MenuMode => v !== null && (MENU_MODES as string[]).includes(v);

export function menuMode(): MenuMode {
  try {
    const param = new URLSearchParams(location.search).get('mode');
    if (isMenuMode(param)) return param;
    const stored = localStorage.getItem(KEY);
    if (isMenuMode(stored)) return stored;
  } catch {
    // storage blocked: the default
  }
  return MENU_MODES[0] === 'endless' ? 'endless' : DEFAULT_MODE;
}
/** Where an endless run is played: the generated road, on the game page, by FILE name (itch serves no folders). */
export const endlessPath = (): string => location.pathname.replace(/[^/]*$/, '') + 'index.html?track=maps/track2.json&mode=survival&endless=road';
/** Where a FIRST VISIT is dropped: an endless run where the mode is open (Paul 2026-12-22: "should bring me to a endless mode game"), else the page handed in (Grand Prix's first race). */
export const firstRunPath = (race: string): string => (ENDLESS_OPEN ? endlessPath() : race);

export function setMode(mode: MenuMode): void {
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
