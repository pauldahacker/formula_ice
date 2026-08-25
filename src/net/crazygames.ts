// CrazyGames SDK v3 seam. Every call is a no-op when the SDK is absent (local
// dev, itch, or a blocked script tag), so the game can never break on it.
import { setGameplay } from './playtime';

type CgGame = {
  loadingStart(): void;
  loadingStop(): void;
  gameplayStart(): void;
  gameplayStop(): void;
  happytime?(): void;
  settings?: CgSettings;
  addSettingsChangeListener?(cb: (s: CgSettings) => void): void;
};
type CgSettings = { muteAudio?: boolean };
type CgAdCallbacks = { adStarted?(): void; adFinished?(): void; adError?(error: unknown): void };
type CgAd = { requestAd(type: 'midgame' | 'rewarded', callbacks: CgAdCallbacks): void };
type CgSdk = { init(): Promise<void>; game: CgGame; ad?: CgAd };

// Replaced at build time (vite.config.ts): false in the Y8 build, which drops the
// SDK script tag. Constant-folding it here takes the CrazyGames lookup out of the
// bundle entirely, so a build shipped to a rival portal carries no trace of the
// SDK it was rejected for - not even a string to grep for.
declare const __CG_SDK__: boolean;

function sdk(): CgSdk | null {
  if (!__CG_SDK__) return null;
  return (globalThis as any).CrazyGames?.SDK ?? null;
}

// Nothing downstream awaits this: a slow or failed init must not delay the game.
// Memoised so the audio watcher below can wait on the same init the game kicked off.
let ready: Promise<void> | null = null;
let initialised = false;
export function initCrazyGames(): Promise<void> {
  ready ??= (async () => {
    try {
      await sdk()?.init();
    } catch {
      /* not on CrazyGames, or the SDK failed to load */
    }
    initialised = true;
  })();
  return ready;
}

// CrazyGames mutes games from its own chrome, and their docs require that to beat
// the in-game toggles - so this is an override the callers OR into their own state.
let cgMuted = false;
export const crazyGamesMuted = (): boolean => cgMuted;

export async function watchCrazyGamesAudio(onChange: () => void): Promise<void> {
  await initCrazyGames();
  try {
    const game = sdk()?.game;
    if (!game?.addSettingsChangeListener) return;
    const apply = (s: CgSettings | undefined) => {
      cgMuted = !!s?.muteAudio;
      onChange();
    };
    apply(game.settings);
    game.addSettingsChangeListener(apply);
  } catch {
    /* older SDK without the settings API */
  }
}

type CgEvent = 'loadingStart' | 'loadingStop' | 'gameplayStart' | 'gameplayStop';

// The SDK ignores calls made before init resolves, and loadingStart is fired a few
// ms after boot - so anything raised that early is queued rather than lost. Once
// init has landed the call is synchronous: gameplayStop runs on the way to a page
// navigation, and a deferred one would not survive it.
function call(fn: CgEvent): void {
  const fire = () => {
    try {
      sdk()?.game[fn]();
    } catch {
      /* ignore */
    }
  };
  if (initialised) fire();
  else void initCrazyGames().then(fire);
}

export const cgLoadingStart = () => call('loadingStart');
export const cgLoadingStop = () => call('loadingStop');
// Wrapped rather than called separately, so our own playtime clock can never
// drift from the start/stop pairs CrazyGames is measuring.
export const cgGameplayStart = () => {
  setGameplay(true);
  call('gameplayStart');
};
export const cgGameplayStop = () => {
  setGameplay(false);
  call('gameplayStop');
};

// A "player is having a good moment" signal - CrazyGames uses it for their own
// celebration effects and rate-limits it on their side, so callers just say it
// when it's true (medal won, trainer beaten, new best).
export const cgHappytime = () => {
  try {
    sdk()?.game.happytime?.();
  } catch {
    /* ignore */
  }
};

// Fewest milliseconds between midgame ads. Survival runs can end every ~30s,
// and an ad on every death would make the retry loop - the thing the mode
// exists for - feel like an ad loop with a game attached. Two minutes keeps it
// to roughly once per handful of runs; CrazyGames' own SDK also caps frequency
// on their side, so this is our floor, not theirs.
const AD_MIN_GAP_MS = 120_000;
// Seeded at boot, not zero: the gap then also covers the first minutes of the
// session, so a newcomer's first death - the moment they decide whether to
// retry at all - is never an ad break.
let lastAdAt = Date.now();

// Show a midgame ad if one is due, then continue. onDone ALWAYS fires exactly
// once - synchronously when there is no SDK, no ad inventory, an adblocker, or
// the cooldown hasn't elapsed - so the caller can put the next screen behind it
// unconditionally. The caller must have called cgGameplayStop() already (the
// SDK requires gameplay to be stopped and our call sites are all inside a
// frozen run); gameplay restarts wherever the caller's flow resumes it.
export function cgMidgameAd(onDone: () => void): void {
  const ad = sdk()?.ad;
  if (!ad || Date.now() - lastAdAt < AD_MIN_GAP_MS) {
    onDone();
    return;
  }
  let done = false;
  const finish = () => {
    // adError after adStarted, or a double adFinished, must not re-run the
    // caller's continuation.
    if (done) return;
    done = true;
    onDone();
  };
  try {
    ad.requestAd('midgame', {
      adStarted: () => {
        lastAdAt = Date.now();
      },
      adFinished: finish,
      adError: finish,
    });
  } catch {
    finish();
  }
}
