// Opus where the browser can decode it, mp3 everywhere else. Safari only learned
// Ogg Opus in 17.5 and this runs on whatever phone CrazyGames sends, where a
// silent menu would be worse than the extra megabyte. Both files ship; only one
// is ever fetched.
let opus: boolean | null = null;

export function audioUrl(base: string): string {
  if (opus === null) {
    try {
      opus = new Audio().canPlayType('audio/ogg; codecs=opus') !== '';
    } catch {
      opus = false;
    }
  }
  return `${base}.${opus ? 'opus' : 'mp3'}`;
}
