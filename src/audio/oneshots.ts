// One-shot event sounds: the sampled half of the game's audio - button clicks,
// the wall hit, the gate, a snowflake, the leaderboard scrolling. Decoded once
// at boot and cached, played on their own AudioContext.
//
// Split from sfx.ts, which synthesises the scrape and glide under the cube from
// oscillators and filters. The two share nothing but the mute switch: one is a
// live instrument driven per frame by the physics, the other is a table of files
// and a play() - and together they were a 226-line file with a divider comment
// in the middle of it, which is the shape the size limit exists to catch.
import { sfxIsMuted } from './sfx';

const ONE_SHOT_GAIN = 0.7; // volume of the event sounds (0..1)

// Semantic name -> file. Drop a new .ogg in public/music and add it here.
// Relative paths (no leading slash) so they resolve against index.html on the
// CrazyGames subpath, not the domain root.
const SOUND_URLS = {
  button: 'music/drop_004.mp3', // any button press
  wall: 'music/impactSoft_medium_002.ogg', // hitting a wall (once per hit)
  // Crossing the start/finish gate, in BOTH modes - a lap banked in time trial,
  // a lap and a refill in survival. One sound for one event, so the gate means
  // the same thing whichever mode you are in.
  gate: 'music/confirmation_002.mp3',
  pickup: 'music/select_006.ogg', // survival: a snowflake collected
  melted: 'music/melted.mp3', // survival: the run is over, the Melted screen
  // Both are ~2.7s designed clips, far longer than the moments they mark, so they
  // are ALWAYS played through playSoundFor with a fade - never playSound, which
  // would overrun the animation and end on the sample's own tail.
  boost: 'music/boost.mp3', // survival: a drift boost fires (sized to the contrail)
  freeze: 'music/freeze.mp3', // survival: a full refreeze on crossing the line
  // A lap that did not beat the stored best. It plays UNDER the gate sound
  // rather than instead of it: crossing the line is one event and what the lap
  // was worth is another, so they are two sounds and not a fork in one.
  lapFail: 'music/error_004.mp3',
  // The leaderboard's rows travelling, under both climb animations and a rival
  // pick. Played through playSoundFor, because it is 1.01s against animations of
  // 0.7s and 1.5s - on its own it would either overrun or stop halfway.
  scroll: 'music/scroll_002.ogg',
} as const;
export type SoundName = keyof typeof SOUND_URLS;

let oneShotCtx: AudioContext | null = null;
const buffers = new Map<SoundName, AudioBuffer>();

function ensureCtx(): AudioContext {
  if (!oneShotCtx) oneShotCtx = new AudioContext();
  return oneShotCtx;
}

// Decode every sound up front (so the first play has no delay) and wire the
// global button-click sound. Safe to call on any page; only acts once.
let installed = false;
export function installEventSfx(): void {
  if (installed) return;
  installed = true;
  const ctx = ensureCtx();
  for (const name of Object.keys(SOUND_URLS) as SoundName[]) {
    void fetch(SOUND_URLS[name])
      .then((r) => r.arrayBuffer())
      .then((b) => ctx.decodeAudioData(b))
      .then((buf) => buffers.set(name, buf))
      .catch(() => {}); // a missing/undecodable file just stays silent
  }
  // Browsers start the context suspended; resume on the first gesture.
  const unlock = () => {
    if (ctx.state === 'suspended') void ctx.resume();
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
  // Any button press plays the drop sound. pointerdown (not click) so it fires
  // before a button that navigates away - e.g. a track tile - unloads the page.
  document.addEventListener('pointerdown', (e) => {
    if (e.target instanceof Element && e.target.closest('button')) playSound('button');
  });
}

// Play a one-shot now (a fresh source each time, so rapid repeats overlap).
export function playSound(name: SoundName): void {
  if (sfxIsMuted()) return;
  const ctx = ensureCtx();
  if (ctx.state === 'suspended') void ctx.resume();
  const buffer = buffers.get(name);
  if (!buffer) return; // not decoded yet (or failed to) - skip rather than stutter
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const gain = ctx.createGain();
  gain.gain.value = ONE_SHOT_GAIN;
  src.connect(gain).connect(ctx.destination);
  src.start();
}

// A TICK REPEATED IS A RATCHET; A TICK LOOPED IS A TONE. This used to set
// `loop = true`, which was fine while the scroll sample was a second long and
// catastrophic the moment it became a 12ms click: looping that plays a waveform
// at 1/0.012 = 83Hz, and the leaderboard scrolled to a foghorn.
//
// So it does not loop. It SCHEDULES the sample again every `gap`, which is the
// sample's own length or MIN_TICK_S, whichever is longer. One rule covers both
// cases: a long sample (boost, 2.74s) is scheduled once and cut, exactly as
// before, while a short one becomes a train of clicks at a rate the ear reads as
// travel rather than as pitch.
const MIN_TICK_S = 0.07; // ~14 ticks a second - a wheel passing detents
const RELEASE_S = 0.06; // fade at the cut, so a sample stopped mid-body cannot click

function tickGap(buffer: AudioBuffer): number {
  return Math.max(buffer.duration, MIN_TICK_S);
}

/** Play `name` for `ms`: repeated if the sample is shorter, cut if it is longer.
 *  For sound that accompanies an ANIMATION of known length - the leaderboard
 *  climbs, the boost whoosh. `releaseS` sets how long the fade at the cut is: the
 *  default is a click-guard, but a long clip cut well short of its end (boost,
 *  freeze) wants a longer fade so the trim reads as an ending, not a chop. */
export function playSoundFor(name: SoundName, ms: number, releaseS = RELEASE_S): void {
  if (sfxIsMuted()) return;
  const ctx = ensureCtx();
  if (ctx.state === 'suspended') void ctx.resume();
  const buffer = buffers.get(name);
  if (!buffer) return;
  const gain = ctx.createGain();
  gain.gain.value = ONE_SHOT_GAIN;
  gain.connect(ctx.destination);
  const now = ctx.currentTime;
  const end = now + Math.max(0, ms) / 1000;
  const gap = tickGap(buffer);
  for (let at = now; at < end; at += gap) {
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(gain);
    src.start(at);
    src.stop(Math.min(end, at + buffer.duration));
  }
  // Never let the fade start before the sound does - a short cue keeps its punch.
  const release = Math.min(releaseS, Math.max(0, ms) / 1000);
  gain.gain.setValueAtTime(ONE_SHOT_GAIN, end - release);
  gain.gain.linearRampToValueAtTime(0, end);
}

