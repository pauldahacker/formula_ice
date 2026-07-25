// Gapless looping menu theme. Web Audio (AudioBufferSourceNode loop=true) so the
// single track restarts sample-accurately with no seam - unlike an <audio> tag,
// which stutters at the loop point. Starts on the first user gesture (browsers
// block audio until then); the home page reload on track-select tears it down.

import { musicMutedPref } from './audioprefs';

export type MenuMusic = { dispose(): void };

export function createMenuMusic(url = 'music/menu2.mp3', volume = 0.5): MenuMusic {
  const ctx = new AudioContext();
  const gain = ctx.createGain();
  // Respect the mute choice made in-game (there's no menu-side toggle).
  gain.gain.value = musicMutedPref.get() ? 0 : volume;
  gain.connect(ctx.destination);

  let source: AudioBufferSourceNode | null = null;
  let started = false;

  // Decode up front so playback can begin the instant the user first interacts.
  const bufferPromise = fetch(url)
    .then((r) => r.arrayBuffer())
    .then((b) => ctx.decodeAudioData(b));

  function start(buffer: AudioBuffer) {
    if (started) return;
    started = true;
    source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true; // gapless, no delay at the seam
    source.connect(gain);
    if (ctx.state === 'suspended') void ctx.resume();
    source.start();
  }

  function onGesture() {
    window.removeEventListener('pointerdown', onGesture);
    window.removeEventListener('keydown', onGesture);
    void bufferPromise.then(start).catch(() => {}); // a missing/undecodable file stays silent
  }
  window.addEventListener('pointerdown', onGesture);
  window.addEventListener('keydown', onGesture);

  return {
    dispose() {
      window.removeEventListener('pointerdown', onGesture);
      window.removeEventListener('keydown', onGesture);
      try {
        source?.stop();
      } catch {
        // already stopped
      }
      source?.disconnect();
      void ctx.close();
    },
  };
}
