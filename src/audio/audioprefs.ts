// Persisted mute preferences, shared by the in-game toggle buttons, the menu
// theme, and the SFX system - so muting sticks across page reloads (the menu and
// game are separate page loads). Every access is wrapped: storage can be
// unavailable (private mode) without crashing audio.
const MUSIC_KEY = 'webcube.musicMuted';
const SFX_KEY = 'webcube.sfxMuted';

function read(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}
function write(key: string, on: boolean): void {
  try {
    localStorage.setItem(key, on ? '1' : '0');
  } catch {
    // storage unavailable - the preference just won't persist
  }
}

export const musicMutedPref = { get: () => read(MUSIC_KEY), set: (on: boolean) => write(MUSIC_KEY, on) };
export const sfxMutedPref = { get: () => read(SFX_KEY), set: (on: boolean) => write(SFX_KEY, on) };
