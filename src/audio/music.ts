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

// The race track. Both modes play telio1 for now: a survival loop of its own
// was tried (2026-09-07) and pulled before shipping because it sampled a
// commercial recording. The plumbing stays for a licensed or original track:
// a MusicTrack is a ready URL (a mode's mp3-only file cannot go through
// audioUrl's opus/mp3 pair) plus an optional `gain` - a trim to the level the
// chain below was tuned for, telio1's -21.3 dBFS RMS. Measure a new file with
// a Web Audio RMS pass before setting it; the last candidate needed x0.60.
export type MusicTrack = { name: string; url: string; gain?: number };
export const TRIAL_TRACK: MusicTrack = { name: 'telio1', url: audioUrl('music/telio1') };

// First and last instants of a buffer with any channel above the floor (0.003
// is about -50 dBFS). Falls back to the whole buffer if it is somehow silent.
function audibleSpan(buffer: AudioBuffer): [number, number] {
  const FLOOR = 0.003;
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
  const loud = (i: number) => channels.some((d) => Math.abs(d[i]) > FLOOR);
  let start = 0;
  let end = buffer.length;
  while (start < end && !loud(start)) start++;
  while (end > start && !loud(end - 1)) end--;
  if (end - start < buffer.sampleRate) return [0, buffer.duration];
  return [start / buffer.sampleRate, end / buffer.sampleRate];
}

export function createMusicPlayer(track: MusicTrack = TRIAL_TRACK, volume = 2.5): MusicPlayer {
  const ctx = new AudioContext();
  const level = volume * (track.gain ?? 1);
  const gain = ctx.createGain();
  gain.gain.value = level;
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
    // Held locally: `source` is shared, and a second play() that lands while this one is
    // awaiting the context's resume replaces it - then both calls started the SAME node
    // ("Cannot call start more than once", seen on itch 2026-10-11 as a js_error).
    const src = ctx.createBufferSource();
    source = src;
    src.buffer = buffer;
    // A lone track loops on itself (gapless); a real playlist advances instead.
    src.loop = playlist.length === 1;
    // Loop the AUDIBLE span, not the file: mp3 encoders pad both ends with
    // silence (icetango decodes with a silent tail), and looping file-end to
    // file-start puts that padding into every pass as a dropout at the seam.
    // Trim to the first and last samples above a -50 dBFS floor.
    if (src.loop) {
      const [loopStart, loopEnd] = audibleSpan(buffer);
      src.loopStart = loopStart;
      src.loopEnd = loopEnd;
    }
    src.connect(comp);
    src.onended = () => playIndex(current + 1);
    if (ctx.state === 'suspended') await ctx.resume();
    if (source !== src) return; // superseded while the context resumed: the newer one plays
    src.start();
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
  playlist.push({ name: track.name, load: () => fetch(track.url).then((r) => r.arrayBuffer()) });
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
      gain.gain.value = m ? 0 : level;
    },
  };
}
