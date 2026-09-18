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

// How long to wait for an ad to START before carrying on without one. The SDK
// preloads breaks, so a real ad begins well inside this.
const START_WAIT_MS = 3000;
// And the most a started break may hold the game, should the SDK never report back.
const BREAK_MAX_MS = 90000;

export function y8Break(type: 'start' | 'next', name: string): Promise<void> {
  const sdk = ON ? (window as unknown as { y8?: { sdk?: () => Y8Sdk } }).y8?.sdk?.() : undefined;
  if (!sdk) return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    let started = false;
    const paused: AudioContext[] = [];
    const finish = () => {
      if (done) return;
      done = true;
      for (const c of paused) void c.resume();
      resolve();
    };
    window.setTimeout(() => !started && finish(), START_WAIT_MS);
    window.setTimeout(finish, BREAK_MAX_MS);
    try {
      void Promise.resolve(
        sdk.showAd({
          type,
          name,
          beforeAd: () => {
            started = true;
            for (const c of contexts) {
              if (c.state !== 'running') continue;
              paused.push(c);
              void c.suspend();
            }
          },
          adBreakDone: finish,
        })
      ).catch(finish); // "Ads not initialized" and friends: no ad, carry on
    } catch {
      finish();
    }
  });
}
