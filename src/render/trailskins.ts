// THE TRAILS of the locker (sim/locker.ts; Paul, 2026-12-21, asked for the section and named none: these three are mine).
// A trail is the ribbon the cube leaves on the road (render/effects.ts), painted point by point: a point is laid every
// half metre, so `n` is distance. Brighter and longer-lived while drifting, as the plain trail is. No three here: the
// menu shows a trail as a swatch of the same colours (ui/locker.ts).
import type { ItemId } from '../sim/locker';

type Rgb = { r: number; g: number; b: number };
export type TrailPaint = (n: number, sliding: boolean) => { color: Rgb; opacity: number; life: number };
const rgb = (hex: number): Rgb => ({ r: ((hex >> 16) & 255) / 255, g: ((hex >> 8) & 255) / 255, b: (hex & 255) / 255 });
const mix = (a: Rgb, b: Rgb, t: number): Rgb => ({ r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t });

// [the colours it runs through, metres for one pass through them, opacity gliding and drifting]
const TRAILS: Partial<Record<ItemId, { stops: number[]; every: number; glide: number; drift: number }>> = {
  rainbow: { stops: [0xff5a6e, 0xffb13d, 0xf4e04d, 0x5bd67a, 0x4aa8ff, 0xa06bff], every: 18, glide: 0.6, drift: 0.8 },
  fairydust: { stops: [0xff8fd0, 0xffe27a, 0xfff6fb, 0xffa8dc], every: 7, glide: 0.55, drift: 0.8 },
  wake: { stops: [0x1f9bb5, 0x7fe3e8, 0xe8fbff, 0x2bb0c4], every: 10, glide: 0.55, drift: 0.75 },
  yarn: { stops: [0xff9dbd, 0xfff0d8, 0x8fd9c8, 0xfff0d8], every: 4, glide: 0.6, drift: 0.8 }, // the cat's: short bands, a striped ribbon
  fire: { stops: [0xff3b1f, 0xff8a1f, 0xffd23a, 0xff6a1f], every: 6, glide: 0.6, drift: 0.85 }, // the dragon's
};
const LIFE = 2.6; // seconds a point lasts: the plain trail's 2.0 and a little, so a bought one is seen

/** The painter for a worn trail, or null for the plain one. */
export function trailPaint(id: ItemId | undefined): TrailPaint | null {
  const t = id && TRAILS[id];
  if (!t) return null;
  const stops = t.stops.map(rgb);
  return (n, sliding) => {
    const at = (((n * 0.5) / t.every) % 1) * stops.length, i = Math.floor(at);
    return { color: mix(stops[i], stops[(i + 1) % stops.length], at - i), opacity: sliding ? t.drift : t.glide, life: LIFE };
  };
}
/** The same colours as a CSS gradient, for the locker's square. */
export const trailSwatch = (id: ItemId): string => {
  const t = TRAILS[id];
  return t ? `linear-gradient(100deg, ${[...t.stops, t.stops[0]].map((c) => '#' + c.toString(16).padStart(6, '0')).join(', ')})` : 'none';
};
