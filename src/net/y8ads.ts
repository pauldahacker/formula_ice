// Y8's ad breaks, for the Y8 build only (vite.config.ts injects their SDK and
// passes the game id). Every other build - CrazyGames, itch, dev - resolves
// immediately and shows nothing, so the no-ads rule still holds there.
//
// Y8 QA asked for ads "after user interactions, such as clicking the Play,
// Next, or Retry buttons" (2026-09-16). Call y8Break from those click handlers
// and continue in .then(): the promise settles when the break is over, whether
// an ad played, was frequency-capped by the SDK (it allows one every ~180s), or
// never came. Keyboard shortcuts (R to restart) deliberately do not call it.
//
// Audio: AdSense requires the game to be silent while an ad plays. The game
// makes several AudioContexts (music, menu music, effects, one-shots), so on
// this build the constructor is wrapped to track them, and all running ones are
// suspended for the break and resumed after.
// Loaded only when a break really plays: analytics touches the DOM on import, and
// this module is also loaded headless by the tests.
const track = (event: string, name: string, ms?: number) =>
  void import('./analytics').then((a) => a.trackEvent(event, name, ms)).catch(() => {});

declare const __BUILD_FLAVOR__: string;

type Y8Sdk = {
  showAd(o: { type: string; name: string; beforeAd?: () => void; afterAd?: () => void; adBreakDone?: () => void }): Promise<void>;
};

const ON = typeof __BUILD_FLAVOR__ === 'string' && __BUILD_FLAVOR__ === 'y8';
const contexts = new Set<AudioContext>();

if (ON && typeof window !== 'undefined' && typeof window.AudioContext === 'function') {
  const Native = window.AudioContext;
  class Tracked extends Native {
    constructor(options?: AudioContextOptions) {
      super(options);
      contexts.add(this);
    }
  }
  window.AudioContext = Tracked;
}

// WHEN, NOT ONLY WHERE (Paul, 2026-09-21: "the ad placement isn't great"). Every
// button Y8 named called a break, and their SDK only caps how OFTEN (about one in
// three minutes), not WHICH press gets it. So a newcomer's first ad landed on the
// first thing they pressed after their first race - "Race again", the one decision
// the whole end screen exists to win - and in the climb it sat between a miss and
// the retry, which is the loop. The places are now chosen:
//   never on "Try again" (the same pack again is meant to be instant);
//   on "Next race" / "Race again" only once MIN_RACES.again races have been run
//   since the last ad, and on "Next track" - a page change anyway - after
//   MIN_RACES.track;
//   on endless's Retry and Restart buttons once MIN_RACES.endless runs have ended (2026-12-25): a newcomer's first few are instant;
//   the menu's Play tile as before: it is the button Y8 asked for by name, and a
//   first-time visitor never sees it.
// Counted in sessionStorage, because "Next track" is a new page in the same visit.
// Still ads after Play, Next and Retry, which is what monetization on Y8 asks for.
export const MIN_RACES = { again: 3, track: 2, endless: 3 };
const SINCE_KEY = 'y8.racesSinceAd';
const since = (): number => {
  try {
    return Number(sessionStorage.getItem(SINCE_KEY) ?? 0) || 0;
  } catch {
    return 0;
  }
};
const setSince = (n: number): void => {
  try {
    sessionStorage.setItem(SINCE_KEY, String(n));
  } catch {
    // no storage: every press reads zero races, so no ad - the safe side
  }
};
/** A race was run to its end (a finish or a melt). */
export const y8NoteRace = (): void => setSince(since() + 1);
/** Has enough racing gone by for a break here? Always false off the Y8 build. */
export const y8Due = (races: number): boolean => ON && since() >= races;

// How long to wait for an ad to START before carrying on without one. The SDK
// preloads breaks, so a real ad begins well inside this.
const START_WAIT_MS = 3000;
// And the most a started break may hold the game, should the SDK never report back.
const BREAK_MAX_MS = 90000;

// AN AD CAN COME LATE (2026-12-25, read in Y8's SDK: with one of its two providers a break is fetched at the press, not
// before). The game has gone on by then, so the run is paused under it (main.ts, `ad-late` / `ad-gone`), and the sound comes
// back when the ad is over whether or not the press was still waiting: it used to stay off for good.
export function y8Break(type: 'start' | 'next', name: string): Promise<void> {
  const sdk = ON ? (window as unknown as { y8?: { sdk?: () => Y8Sdk } }).y8?.sdk?.() : undefined;
  if (!sdk) return Promise.resolve();
  return new Promise((resolve) => {
    let waiting = true;
    let late = false;
    let startedAt = -1; // -1: no ad on screen
    let silenced: AudioContext[] = [];
    const goOn = () => {
      waiting = false;
      resolve();
    };
    const finish = () => {
      if (startedAt >= 0) {
        // ad_end: time_ms is how long the ad was up; its slug is the break's name.
        track('ad_end', name, Math.round(performance.now() - startedAt));
        startedAt = -1;
        for (const c of silenced) void c.resume();
        silenced = [];
        if (late) document.dispatchEvent(new CustomEvent('ad-gone'));
      }
      goOn();
    };
    window.setTimeout(() => startedAt < 0 && goOn(), START_WAIT_MS);
    try {
      void Promise.resolve(
        sdk.showAd({
          type,
          name,
          beforeAd: () => {
            startedAt = performance.now();
            window.setTimeout(finish, BREAK_MAX_MS);
            track('ad_start', name);
            setSince(0); // an ad really played: the count starts again
            late = !waiting;
            if (late) document.dispatchEvent(new CustomEvent('ad-late'));
            silenced = [...contexts].filter((c) => c.state === 'running');
            for (const c of silenced) void c.suspend();
          },
          adBreakDone: finish,
        })
      ).catch(finish); // "Ads not initialized" and friends: no ad, carry on
    } catch {
      finish();
    }
  });
}
