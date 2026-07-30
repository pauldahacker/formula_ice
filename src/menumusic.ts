// Gapless looping menu theme. Web Audio (AudioBufferSourceNode loop=true) so the
// single track restarts sample-accurately with no seam - unlike an <audio> tag,
// which stutters at the loop point. Playback is attempted immediately (works
// where autoplay is granted) and otherwise begins on the first user gesture;
// the home page reload on track-select tears it down.

import { musicMutedPref } from './audioprefs';

export type MenuMusic = { setMuted(on: boolean): void; dispose(): void };

export function createMenuMusic(url = 'music/menuLoop.mp3', volume = 0.5): MenuMusic {
  const ctx = new AudioContext();
  const gain = ctx.createGain();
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

  // Start immediately: contexts that grant autoplay (embed iframes with
  // allow=autoplay, returning visitors) get music with no gesture at all.
  // Everywhere else the context stays suspended and the source just waits -
  // the first gesture of any kind resumes it.
  void bufferPromise
    .then((b) => {
      start(b);
      void ctx.resume().catch(() => {});
    })
    .catch(() => {}); // a missing/undecodable file stays silent

  function onGesture() {
    if (ctx.state !== 'suspended') {
      window.removeEventListener('pointerdown', onGesture);
      window.removeEventListener('keydown', onGesture);
      return;
    }
    void ctx.resume().catch(() => {});
  }
  window.addEventListener('pointerdown', onGesture);
  window.addEventListener('keydown', onGesture);

  return {
    setMuted(on: boolean) {
      gain.gain.value = on ? 0 : volume;
    },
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
