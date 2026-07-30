// CrazyGames SDK v3 seam. Every call is a no-op when the SDK is absent (local
// dev, itch, or a blocked script tag), so the game can never break on it.
type CgGame = {
  loadingStart(): void;
  loadingStop(): void;
  gameplayStart(): void;
  gameplayStop(): void;
};
type CgSdk = { init(): Promise<void>; game: CgGame };

function sdk(): CgSdk | null {
  return (globalThis as any).CrazyGames?.SDK ?? null;
}

// Nothing downstream awaits this: a slow or failed init must not delay the game.
export async function initCrazyGames(): Promise<void> {
  try {
    await sdk()?.init();
  } catch {
    /* not on CrazyGames, or the SDK failed to load */
  }
}

function call(fn: keyof CgGame): void {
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
