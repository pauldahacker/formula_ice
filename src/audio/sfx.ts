// Procedural driving SFX: an icy scrape (from slip) and a low glide rumble (from
// speed), synthesized live so they swell with the driving - no files to ship or license.

// Just the state the SFX read; PlayerState satisfies this structurally.
type SfxInput = { vx: number; vz: number; heading: number; isSliding: boolean };

// Master SFX mute (driving scrape/glide + all one-shots), toggled from the HUD.
let sfxMuted = false;
export function setSfxMuted(muted: boolean): void {
  sfxMuted = muted;
}

// --- Scrape: the mid hiss of a slide ---------------------------------------
const SCRAPE_BASE_FREQ = 1000; // bandpass center at low speed (Hz) - the scrape's pitch
const SCRAPE_FREQ_PER_SPEED = 40; // center freq added per unit of speed
const SCRAPE_MAX_FREQ = 2000;
const SCRAPE_Q = 0.25; // filter resonance - higher = more tonal/whistly, lower = airier hiss
const SCRAPE_MAX_GAIN = 0.15; // loudest the scrape ever gets
const SLIP_FULL_DEG = 20; // slip angle (deg) at which the scrape reaches full volume

// --- Glide: the low rumble of regular movement -----------------------------
// Lowpassed so it sits UNDER the scrape's mid band instead of muddying it.
const GLIDE_BASE_FREQ = 200; // lowpass cutoff at low speed (Hz) - keep it low and soft
const GLIDE_FREQ_PER_SPEED = 8; // cutoff opens slightly with speed for a touch of air
const GLIDE_MAX_FREQ = 900;
const GLIDE_MAX_GAIN = 0.15; // subtle - it's a bed, not a lead
const GLIDE_FULL_SPEED = 45; // speed at which the glide reaches full volume
const GLIDE_MIN_SPEED = 2; // below this the cube is basically parked - silence

const SMOOTHING = 0.05; // seconds for any gain/pitch to chase its target - stops clicks

export type Sfx = {
  update(state: SfxInput): void;
  setPaused(paused: boolean): void;
};

export function createSfx(): Sfx {
  const ctx = new AudioContext();

  // One shared 2s white-noise buffer feeds both voices (each gets its own source).
  const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

  // A looping noise source -> filter -> gain chain; gain starts silent.
  function makeVoice(filterType: BiquadFilterType, freq: number, q: number) {
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = freq;
    filter.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    source.connect(filter).connect(gain).connect(ctx.destination);
    source.start();
    return { filter, gain };
  }

  const scrape = makeVoice('bandpass', SCRAPE_BASE_FREQ, SCRAPE_Q);
  const glide = makeVoice('lowpass', GLIDE_BASE_FREQ, 0.7);

  let paused = false;

  // Browsers start the context suspended until a user gesture; driving is itself
  // a keypress, so resuming on the first gesture means sound is ready in time.
  function unlock() {
    if (ctx.state === 'suspended') void ctx.resume();
    window.removeEventListener('keydown', unlock);
    window.removeEventListener('pointerdown', unlock);
  }
  window.addEventListener('keydown', unlock);
  window.addEventListener('pointerdown', unlock);

  return {
    update(state: SfxInput) {
      const now = ctx.currentTime;

      // Slip: how far velocity points away from the heading (same basis as the sim).
      const fx = -Math.sin(state.heading);
      const fz = -Math.cos(state.heading);
      const rx = Math.cos(state.heading);
      const rz = -Math.sin(state.heading);
      const vForward = state.vx * fx + state.vz * fz;
      const vLateral = state.vx * rx + state.vz * rz;
      const slipDeg = Math.atan2(Math.abs(vLateral), Math.abs(vForward)) * (180 / Math.PI);
      const speed = Math.hypot(state.vx, state.vz);

      // Scrape: only a real slide sounds; volume tracks slip depth, pitch tracks speed.
      const slide = state.isSliding ? Math.min(slipDeg / SLIP_FULL_DEG, 1) : 0;
      const scrapeGain = paused || sfxMuted ? 0 : slide * SCRAPE_MAX_GAIN;
      const scrapeFreq = Math.min(SCRAPE_BASE_FREQ + speed * SCRAPE_FREQ_PER_SPEED, SCRAPE_MAX_FREQ);
      scrape.gain.gain.setTargetAtTime(scrapeGain, now, SMOOTHING);
      scrape.filter.frequency.setTargetAtTime(scrapeFreq, now, SMOOTHING);

      // Glide: present whenever the cube is actually moving; volume/pitch track speed.
      const roll = speed <= GLIDE_MIN_SPEED ? 0 : Math.min(speed / GLIDE_FULL_SPEED, 1);
      const glideGain = paused || sfxMuted ? 0 : roll * GLIDE_MAX_GAIN;
      const glideFreq = Math.min(GLIDE_BASE_FREQ + speed * GLIDE_FREQ_PER_SPEED, GLIDE_MAX_FREQ);
      glide.gain.gain.setTargetAtTime(glideGain, now, SMOOTHING);
      glide.filter.frequency.setTargetAtTime(glideFreq, now, SMOOTHING);
    },
    setPaused(p: boolean) {
      paused = p;
    },
  };
}

// ---------------------------------------------------------------------------
// One-shot event sounds: pre-recorded .ogg files (button clicks, wall hits, lap
// results), decoded once and cached, played on their own AudioContext.
// ---------------------------------------------------------------------------

const ONE_SHOT_GAIN = 0.7; // volume of the event sounds (0..1)

// Semantic name -> file. Drop a new .ogg in public/music and add it here.
// Relative paths (no leading slash) so they resolve against index.html on the
// CrazyGames subpath, not the domain root.
const SOUND_URLS = {
  button: 'music/drop_004.mp3', // any button press
  hover: 'music/bong_001.mp3', // any button hover
  wall: 'music/impactGlass_medium_004.mp3', // hitting a wall (once per hit)
  newBest: 'music/confirmation_002.mp3', // finished a lap beating the previous best
  lapFail: 'music/error_004.mp3', // finished a lap without beating it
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
  // Hover sounds should only fire when the pointer enters a button, not when it
  // moves between descendants inside the same button.
  document.addEventListener('pointerover', (e) => {
    if (e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
    if (!(e.target instanceof Element)) return;
    const button = e.target.closest('button');
    if (!button) return;
    if (e.relatedTarget instanceof Node && button.contains(e.relatedTarget)) return;
    playSound('hover');
  });
}

// Play a one-shot now (a fresh source each time, so rapid repeats overlap).
export function playSound(name: SoundName): void {
  if (sfxMuted) return;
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
