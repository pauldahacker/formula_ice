// CrazyGames SDK v3 seam. Every call is a no-op when the SDK is absent (local
// dev, itch, or a blocked script tag), so the game can never break on it.
type CgGame = {
  loadingStart(): void;
  loadingStop(): void;
  gameplayStart(): void;
  gameplayStop(): void;
  settings?: CgSettings;
  addSettingsChangeListener?(cb: (s: CgSettings) => void): void;
};
type CgSettings = { muteAudio?: boolean };
type CgSdk = { init(): Promise<void>; game: CgGame };

function sdk(): CgSdk | null {
  return (globalThis as any).CrazyGames?.SDK ?? null;
}

// Nothing downstream awaits this: a slow or failed init must not delay the game.
// Memoised so the audio watcher below can wait on the same init the game kicked off.
let ready: Promise<void> | null = null;
export function initCrazyGames(): Promise<void> {
  ready ??= (async () => {
    try {
      await sdk()?.init();
    } catch {
      /* not on CrazyGames, or the SDK failed to load */
    }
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

function call(fn: CgEvent): void {
  try {
    sdk()?.game[fn]();
  } catch {
    /* ignore */
  }
}

export const cgLoadingStart = () => call('loadingStart');
export const cgLoadingStop = () => call('loadingStop');
export const cgGameplayStart = () => call('gameplayStart');
export const cgGameplayStop = () => call('gameplayStop');
