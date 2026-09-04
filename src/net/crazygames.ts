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
type CgSdk = { init(): Promise<void>; game: CgGame };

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
//
// Balanced by construction: the SDK only ever hears TRANSITIONS. Several exits
// stack a stop on a state that is already stopped - home or next-track from a
// pause panel, or from the melted screen after freezeForWin - and a repeated
// gameplayStop is a warning in the SDK console and a mark in their QA. Here it
// is a no-op, and the first start of a page is the one CrazyGames' loader waits
// for (main.ts), so nothing is lost by swallowing the duplicates.
let gameplayOn = false;
export const cgGameplayStart = () => {
  if (gameplayOn) return;
  gameplayOn = true;
  setGameplay(true);
  call('gameplayStart');
};
export const cgGameplayStop = () => {
  if (!gameplayOn) return;
  gameplayOn = false;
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

// NO ADS, by choice (Paul, 2026-08-25). A midgame-ad seam lived here briefly -
// requestAd('midgame') behind a 2-minute cooldown, wired between the survival
// death and its result screen - and was removed before ever shipping: the game
// goes out ad-free for now. If it comes back, the contract that mattered was:
// onDone fires exactly once on every path (no SDK, adblock, error, cooldown),
// gameplayStop must already hold when the ad is requested, and the cooldown is
// seeded at boot so a newcomer's first death is never an ad break.
