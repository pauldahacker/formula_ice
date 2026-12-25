// THE WORLDS OF THE ENDLESS ROAD (sim/endlessworlds.ts says which one the run is in; Paul, 2026-12-21: "lots of color
// and vibe changes, maybe addition of aurora-like fog, clouds that look like a flowing liquid, immersive things"). A
// world is a sky (the dome's own keyframe: render/aurora.ts), and what this mode adds to it: the three colours of the
// SEA under the road (render/roadsea.ts), the two of the VEILS of light hanging in the air (render/roadveil.ts), how
// far every liquid's colour is TURNED round the wheel, and how close the MIST stands. `setWorld` blends two of them
// into the one keyframe the game reads (render/roadsky.ts: the journey's day) and into `worldNow`, which the shaders read.
// NOTHING HERE MAY BE PALE OR BLACK: fog is the colour everything far away turns and past 0.7 the bloom makes a lamp of
// it (the first morning was white from edge to edge); and the blades are black glass, so no world is darker than the
// night the road already had. Seen in stills only.
import * as THREE from 'three';
import type { SkyKeyframe } from './aurora';

export type World = SkyKeyframe & { name: string; sea: [number, number, number]; veil: [number, number]; veils: number; turn: number; mist: number };

const base = { midStrength: 0.8, sunElevation: 0.2, sunStrength: 0, ground: 0xffffff, ambientIntensity: 0.6 };
export const ROAD_WORLDS: World[] = [
  { ...base, name: 'morning', horizon: 0x8fb0de, mid: 0x5a9af0, midStrength: 0.6, zenith: 0x1f4fc0, curtain: { low: 0xdfeaff, mid: 0xc8dcff, high: 0xa9c4f5 }, boost: 0.2,
    sunColor: 0xfff4dc, sunElevation: 0.4, sunStrength: 0.8, fog: 0x8fb0de, background: 0x5a92e0, ambient: 0xdfe8ff, ambientIntensity: 0.56, sun: 0xd8d0c0,
    sea: [0x2f5fb8, 0x86a8dc, 0xd8e6f8], veil: [0xcfe2ff, 0x9fc0ff], veils: 0.25, turn: 0, mist: 0 },
  { ...base, name: 'coral dusk', horizon: 0xff9e7a, mid: 0xd66bb0, midStrength: 1, zenith: 0x3a2a7a, curtain: { low: 0xffc08a, mid: 0xf28ab8, high: 0x8a5fd0 }, boost: 0.9,
    sunColor: 0xffd0a0, sunElevation: 0.05, sunStrength: 1, fog: 0xff9e7a, background: 0x8a4a80, ambient: 0xffb090, ambientIntensity: 0.66, sun: 0xff9a70,
    sea: [0x6a2a78, 0xe8705c, 0xffc890], veil: [0xffb070, 0xf070b8], veils: 0.5, turn: 0.1, mist: 0.1 },
  { ...base, name: 'aurora night', horizon: 0x1c2a6a, mid: 0x2a3f9a, midStrength: 0.6, zenith: 0x070a22, curtain: { low: 0x3dffb0, mid: 0x40c8ff, high: 0x9a6bff }, boost: 1.5,
    sunColor: 0xffd0a0, sunElevation: 0, fog: 0x1c2a6a, background: 0x0a1030, ambient: 0x8fa8ff, ambientIntensity: 0.55, sun: 0x6f8cff,
    sea: [0x081238, 0x1c3a8a, 0x3dffb0], veil: [0x3dffb0, 0x9a6bff], veils: 1, turn: 0.45, mist: 0 },
  { ...base, name: 'acid lagoon', horizon: 0x35b89a, mid: 0x1f93a8, midStrength: 0.7, zenith: 0x06323f, curtain: { low: 0xd6ff6a, mid: 0x6affc0, high: 0x35b8ff }, boost: 0.8,
    sunColor: 0xeaffb0, sunElevation: 0.25, sunStrength: 0.5, fog: 0x35b89a, background: 0x127a80, ambient: 0xc8ffe8, sun: 0xd0f0a0,
    sea: [0x083f52, 0x1fb89a, 0xff5ac8], veil: [0xd6ff6a, 0xff5ac8], veils: 0.6, turn: 0.3, mist: 0.3 },
  { ...base, name: 'molten gold', horizon: 0xd9892e, mid: 0xb8452e, midStrength: 0.9, zenith: 0x2a0a22, curtain: { low: 0xffd27a, mid: 0xff8a4a, high: 0xb03a6a }, boost: 0.9,
    sunColor: 0xffe0a0, sunElevation: 0.12, sunStrength: 0.9, fog: 0xd9892e, background: 0x7a2a1a, ambient: 0xffc890, ambientIntensity: 0.62, sun: 0xffa050,
    sea: [0x561408, 0xd85a14, 0xffd27a], veil: [0xffc23d, 0xff6a3d], veils: 0.4, turn: 0.58, mist: 0.15 },
  { ...base, name: 'violet nebula', horizon: 0x7a3fd0, mid: 0xc04aa8, zenith: 0x10062e, curtain: { low: 0xff7ad6, mid: 0x9a6bff, high: 0x40c8ff }, boost: 1.2,
    sunColor: 0xffd0ff, sunElevation: 0, fog: 0x6a3ac0, background: 0x24104a, ambient: 0xc8a8ff, sun: 0xa07aff,
    sea: [0x180a38, 0x6a2ab0, 0x40e0ff], veil: [0xff7ad6, 0x40c8ff], veils: 0.9, turn: 0.75, mist: 0 },
  { ...base, name: 'candy', horizon: 0xe08aa8, mid: 0xa890e8, midStrength: 0.9, zenith: 0x2a7a9a, curtain: { low: 0xfff0a0, mid: 0xffa8d0, high: 0x90e8d0 }, boost: 0.7,
    sunColor: 0xfff0c0, sunElevation: 0.3, sunStrength: 0.6, fog: 0xe08aa8, background: 0x9a6ab0, ambient: 0xffd8e8, sun: 0xffd0b0,
    sea: [0xa8508a, 0xf0a0c0, 0x90f0d8], veil: [0xfff0a0, 0x90e8d0], veils: 0.5, turn: 0.9, mist: 0.25 },
];

/** What the shaders of this world read: where the run stands, and the blended colours and strengths. */
export const worldNow = {
  a: { value: 0 }, b: { value: 0 }, mix: { value: 0 },
  sea: [0, 1, 2].map(() => ({ value: new THREE.Color() })), veil: [0, 1].map(() => ({ value: new THREE.Color() })),
  veils: { value: 0 }, turn: { value: 0 }, mist: { value: 0 },
};

const ca = new THREE.Color(), cb = new THREE.Color();
const blend = (a: number, b: number, t: number, out = ca) => out.setHex(a).lerp(cb.setHex(b), t);
const HEX: (keyof SkyKeyframe)[] = ['horizon', 'mid', 'zenith', 'sunColor', 'fog', 'background', 'ambient', 'sun', 'ground'];
const NUM: (keyof SkyKeyframe)[] = ['midStrength', 'boost', 'sunElevation', 'sunStrength', 'ambientIntensity'];

/** Blends worlds `a` and `b` by `mix` into `into` (the keyframe the game reads) and into `worldNow`. */
export function setWorld(into: SkyKeyframe, a: number, b: number, mix: number): void {
  const A = ROAD_WORLDS[a % ROAD_WORLDS.length], B = ROAD_WORLDS[b % ROAD_WORLDS.length], num = into as unknown as Record<string, number>;
  for (const k of HEX) num[k] = blend(A[k] as number, B[k] as number, mix).getHex();
  for (const k of NUM) num[k] = (A[k] as number) + ((B[k] as number) - (A[k] as number)) * mix;
  for (const k of ['low', 'mid', 'high'] as const) into.curtain[k] = blend(A.curtain[k], B.curtain[k], mix).getHex();
  worldNow.a.value = a; worldNow.b.value = b; worldNow.mix.value = mix;
  worldNow.sea.forEach((u, i) => blend(A.sea[i], B.sea[i], mix, u.value));
  worldNow.veil.forEach((u, i) => blend(A.veil[i], B.veil[i], mix, u.value));
  worldNow.veils.value = A.veils + (B.veils - A.veils) * mix;
  worldNow.mist.value = A.mist + (B.mist - A.mist) * mix;
  // The turn goes the short way round the wheel, so the liquids pass through the colours between on the way.
  const d = ((B.turn - A.turn + 1.5) % 1) - 0.5;
  worldNow.turn.value = (A.turn + d * mix) * Math.PI * 2;
}
