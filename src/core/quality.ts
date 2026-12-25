// HOW MUCH PICTURE THIS MACHINE CAN DRAW, DECIDED ONCE, BEFORE IT IS SEEN. CrazyGames requires smooth play on a 4GB
// Chromebook and we can't know the hardware, so it is measured, not sniffed: behind the loading screen the real scene is
// drawn a few times and timed (core/main.ts `cost`), one tier is chosen, and NOTHING CHANGES IT UNTIL THE NEXT PAGE.
//
// It used to be a ladder climbed up and down while playing, on how far apart frames came. Paul, 2026-12-23: "the game
// constantly goes from low to high quality, with black flashes. i want a seemless experience, no abrupt changes in
// graphics". Reproduced: five changes in 25 seconds, each with a black frame (resizing a canvas empties it, and it was
// resized after the draw). Do not bring it back, however careful: a change of sharpness in the middle of a run is seen.
// Frames' spacing was the wrong thing to ask, too: a browser saving battery draws 30 a second whatever the page does, and
// that read as a slow machine. What a frame COSTS says the same on a low battery and a full one, nearly.
//
// Degrade by RESOLUTION first and drop the glow only as a last resort. When it goes, only the glow goes and the rest of
// the chain stays (render/finish.ts): the old raw-render fallback changed the whole colour pipeline and the sky flipped
// to a different, much darker palette.

// A PHONE'S LADDER STARTS HIGHER (Paul, 2026-12-25, playing on his iPhone: "the graphics are so low on my phone"). One picture
// pixel was drawn for each PAGE pixel, whatever the screen, and a phone packs three real ones, each way, into one of those:
// his was a 650 pixel wide picture blown up to 2,000. At two to one a phone held sideways still draws less than a laptop does.

// How much a thing may cost to draw, for what is laid out before anything is measured. 0 = everything, 1 = no edge smoothing,
// 2 = a smaller render, 3 = smaller still and no glow.
export type QualityTier = 0 | 1 | 2 | 3;
/** What can be chosen, sharpest first. `scale`: picture pixels to a page pixel. */
export type Look = { tier: QualityTier; scale: number; smooth?: boolean; glow?: boolean };

const BASE: Look[] = [{ tier: 1, scale: 1 }, { tier: 2, scale: 0.8 }, { tier: 3, scale: 0.65, glow: false }];
/** The looks of this screen: the first is always the second with its edges smoothed. */
export function looksFor(touch: boolean, density: number): Look[] {
  const most = touch ? Math.min(2, density) : 1;
  const sharp: Look[] = [most, 1.5].filter((s, i) => s > 1.2 && (i === 0 || s < most)).map((scale) => ({ tier: 1, scale }));
  const plain = [...sharp, ...BASE];
  return [{ ...plain[0], tier: 0, smooth: true }, ...plain];
}
const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
export const LOOKS = looksFor(touch, globalThis.devicePixelRatio ?? 1);

// Milliseconds a frame may cost, drawn and waited for. A 60Hz screen gives 16.7; the game's own step, the page and the
// heavier spots of a track need the rest. The smoothing must leave far more: it is a finish, never worth a stutter.
const ROOM = 11, ROOM_SMOOTH = 8;
const TOUCH_MORE = 2; // on a phone waiting for the picture is itself dear, and in play nothing waits for it. A first guess: ?picture=show tells
const GAIN = 0.85; // a lower look must cost at least this much less, or it is not the picture that is slow
const STAY = 1.25, RISE = 0.85; // last time's is kept on a near thing: two visits in a row should look the same

// What was chosen last time, a place in LOOKS. Storage wrapped like every pref: private mode just means no memory.
const LOOK_KEY = touch ? 'webcube.picture' : 'webcube.quality'; // not the old 'webcube.qualityTier': what the ladder settled on is not to be trusted
function storedLook(): number | null {
  try {
    const v = Number(localStorage.getItem(LOOK_KEY) ?? NaN); // nothing kept is not a 0
    return Number.isInteger(v) && v >= 0 && v < LOOKS.length ? v : null;
  } catch {
    return null;
  }
}

// The tier this device is thought to be before the scene exists to be measured: what one-shot boot decisions (prop
// density, render/scatter.ts) read. Last time's, else a guess: only the clearly weak, a low-core or low-memory TOUCH
// device, starts low. deviceMemory is Chrome-only; undefined comparisons are false, the right default.
export function deviceTier(): QualityTier {
  const kept = storedLook();
  return kept === null ? priorTier() : LOOKS[kept].tier;
}
function priorTier(): QualityTier {
  const memory = (navigator as { deviceMemory?: number }).deviceMemory;
  const weak = memory !== undefined ? memory <= 4 : navigator.hardwareConcurrency !== undefined && navigator.hardwareConcurrency <= 4;
  return touch && weak ? 2 : 1;
}

/** The look for this visit, a place in `looks`. `cost`: milliseconds a frame takes at one, asked for as few as it takes. */
export function chooseLook(cost: (look: number) => number, kept: number | null, looks: Look[] = LOOKS, more = 0): number {
  const known = new Map<number, number>();
  const ask = (i: number) => known.get(i) ?? (known.set(i, cost(i)), known.get(i)!);
  const fits = (i: number, most: number) => ask(i) <= (most + more) * (kept === null || i > kept ? 1 : i === kept ? STAY : RISE);
  let at = 1;
  while (at < looks.length - 1 && !fits(at, ROOM)) at++;
  if (at === 1) return ask(1) < ROOM_SMOOTH + more && fits(0, ROOM_SMOOTH) ? 0 : 1;
  // Where a smaller picture is hardly cheaper it is the processor that is slow, and a blurred one would not help it: back up to
  // the sharpest that costs about the same. Never past one for one: what is sharper than that has to fit.
  for (let i = looks.findIndex((l) => l.scale === 1 && !l.smooth); i < at; i++) if (ask(i) * (i === kept ? 0.8 : GAIN) <= ask(at)) return i;
  return at;
}

/** Chooses and remembers. `changed`: whether it is another than last time's. */
export function settleQuality(cost: (look: number) => number): { look: number; name: string; changed: boolean } {
  const kept = storedLook(), look = chooseLook(cost, kept, LOOKS, touch ? TOUCH_MORE : 0);
  try {
    localStorage.setItem(LOOK_KEY, String(look));
    localStorage.removeItem('webcube.frameCap'); // the ladder's, kept for a day
  } catch {
    // storage unavailable - it is measured again next time either way
  }
  return { look, name: touch ? `quality_phone_${look}` : `quality_tier_${look}`, changed: look !== kept };
}
