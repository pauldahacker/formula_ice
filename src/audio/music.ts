// In-game music: a single track looped GAPLESSLY via the Web Audio API (an
// AudioBufferSourceNode with loop=true restarts sample-accurately, unlike an
// <audio> element which stutters at the seam). No visible UI - the top-bar Music
// button mutes/unmutes it; playback begins when the race starts (main.ts).

import { audioUrl } from './audiofmt';

export type MusicPlayer = {
  start(): void; // begin playback (called at race start); resumes if it was paused
  setPaused(paused: boolean): void;
  setMuted(muted: boolean): void;
};

// Dev-only: drop audio files onto the page to audition them against gameplay.
const ALLOW_AUDITION = false;

export function createMusicPlayer(volume = 2.5): MusicPlayer {
  const ctx = new AudioContext();
  const gain = ctx.createGain();
  gain.gain.value = volume;
  gain.connect(ctx.destination);

  // The track peaks at -0.13 dBFS but averages -21 dBFS, so raw gain clipped the
  // transients long before the body got loud. Compress first, then make up level.
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -24;
  comp.knee.value = 20;
  comp.ratio.value = 3;
  comp.attack.value = 0.005;
  comp.release.value = 0.25;
  comp.connect(gain);

  type Track = { name: string; load: () => Promise<ArrayBuffer>; buffer?: AudioBuffer };
  const playlist: Track[] = [];
  let current = -1;
  let hasUserTracks = false;
  let source: AudioBufferSourceNode | null = null;
  let started = false;

  function stopSource() {
    if (source) {
      source.onended = null; // so stopping doesn't fire the auto-advance
      try {
        source.stop();
      } catch {
        // already stopped
      }
      source.disconnect();
      source = null;
    }
  }

  async function decode(track: Track): Promise<AudioBuffer> {
    if (!track.buffer) track.buffer = await ctx.decodeAudioData(await track.load());
    return track.buffer;
  }

  async function playIndex(i: number) {
    if (playlist.length === 0) return;
    current = ((i % playlist.length) + playlist.length) % playlist.length;
    const track = playlist[current];
    const buffer = await decode(track);
    // A newer play() may have superseded this one while decoding.
    if (playlist[current] !== track) return;

    stopSource();
    source = ctx.createBufferSource();
    source.buffer = buffer;
    // A lone track loops on itself (gapless); a real playlist advances instead.
    source.loop = playlist.length === 1;
    source.connect(comp);
    source.onended = () => playIndex(current + 1);
    if (ctx.state === 'suspended') await ctx.resume();
    source.start();
    started = true;
  }

  function addFiles(files: FileList | File[]) {
    const audioFiles = Array.from(files).filter((f) => f.type.startsWith('audio/'));
    if (audioFiles.length === 0) return;
    // The first upload replaces the built-in default with the user's tracks.
    const replacingDefault = !hasUserTracks;
    if (replacingDefault) {
      playlist.length = 0;
      hasUserTracks = true;
    }
    const firstNew = playlist.length;
    for (const f of audioFiles) playlist.push({ name: f.name, load: () => f.arrayBuffer() });
    if (replacingDefault || current === -1) void playIndex(firstNew);
  }

  if (ALLOW_AUDITION) {
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      if (e.dataTransfer?.files) addFiles(e.dataTransfer.files);
    });
  }

  // Built-in default track: queued but not played until the race starts.
  playlist.push({ name: 'telio1', load: () => fetch(audioUrl('music/telio1')).then((r) => r.arrayBuffer()) });
  current = 0;

  return {
    start() {
      if (!started) void playIndex(current === -1 ? 0 : current);
      else if (ctx.state === 'suspended') void ctx.resume();
    },
    setPaused(paused: boolean) {
      if (!started) return;
      if (paused) void ctx.suspend();
      else void ctx.resume();
    },
    // Mute silences via the gain node so the track keeps playing underneath and
    // unmuting picks up in place (independent of pause).
    setMuted(m: boolean) {
      gain.gain.value = m ? 0 : volume;
    },
  };
}
