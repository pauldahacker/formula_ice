// The red closing in as the cube goes.
//
// Its own file because it is a whole effect - a curve, a creeping gradient and a
// quickening pulse - and survivalhud.ts is a readout. Nothing here reads the
// game: it is handed one number, how melted the cube is, and paints.

// How far the panic has progressed, as the points it passes through: melt on
// the left, dread on the right. Interpolated between these, so the numbers ARE
// the specification rather than an exponent that approximates one - move a
// number and the whole effect re-aims.
const CURVE: [number, number][] = [
  [0, 0],
  [0.2, 0.22],
  [0.5, 0.55],
  [1, 1],
];

// What that progress DOES, at nothing and at everything. The clear middle is
// the load-bearing one: it starts wider than the screen (so a full cube shows no
// red at all) and closes to a small window, which is what turns the effect from
// a tint into something arriving - the last thing still readable is the cube.
// The edge never quite reaches opaque: at 1.0 the corners become a wall you
// cannot see the road through, and on a track that folds back on itself that is
// a fairness problem rather than tension.
const CLEAR = [1.05, 0.12]; // fraction of the half-diagonal still clear
const EDGE_ALPHA = 0.96;
const MID_ALPHA = 0.44;

// The pulse: nothing until a quarter of the cube is gone, then a breath that
// gets quicker as it shrinks. Seconds per cycle, slowest to fastest.
//
// THE FAST END IS A SAFETY LIMIT, not a taste one. 0.55s is a hair under two
// cycles a second, and the accessibility guidance for a large red area is to
// stay well clear of three flashes a second - red carries its own stricter
// threshold precisely because full-screen red flicker is the classic
// photosensitive trigger. Two is already a hard thing to sit behind. Do not
// chase intensity by lowering this; the depth and the gradient are where
// intensity is free.
const BEAT_FROM = 0.25;
const BEAT_SLOW = 1.6;
const BEAT_FAST = 0.55;
// How far the layer dips at the bottom of each breath.
const DIM = 0.55;

function dreadAt(melt: number): number {
  for (let i = 1; i < CURVE.length; i++) {
    const [m0, d0] = CURVE[i - 1];
    const [m1, d1] = CURVE[i];
    if (melt <= m1) return d0 + ((d1 - d0) * (melt - m0)) / (m1 - m0);
  }
  return 1;
}

export type SurvivalPanic = { update(melt: number): void };

/** `root` is the .sv element; the beat class goes on it, the paint on the layer. */
export function createPanic(root: HTMLElement, layer: HTMLElement): SurvivalPanic {
  layer.style.setProperty('--panic-dim', String(DIM));
  let lastBeat = '';

  return {
    update(rawMelt) {
      const melt = Math.max(0, Math.min(1, rawMelt));
      const dread = dreadAt(melt);
      const clear = CLEAR[0] + (CLEAR[1] - CLEAR[0]) * dread;
      layer.style.setProperty('--panic-inner', (clear * 100).toFixed(1) + '%');
      // The soft stop sits just over half way out from the clear edge, so the
      // red has a long feathered ramp rather than a ring you can point at.
      layer.style.setProperty('--panic-mid', ((clear + (1 - clear) * 0.55) * 100).toFixed(1) + '%');
      layer.style.setProperty('--panic-a1', (MID_ALPHA * dread).toFixed(3));
      layer.style.setProperty('--panic-a2', (EDGE_ALPHA * dread).toFixed(3));

      root.classList.toggle('beating', melt > BEAT_FROM);
      // Quantised to hundredths and written only when it actually changes:
      // rewriting animation-duration every frame restarts the animation in some
      // engines, which reads as a stutter rather than as a quickening.
      const rush = Math.min(1, Math.max(0, (melt - BEAT_FROM) / (1 - BEAT_FROM)));
      const beat = (BEAT_SLOW + (BEAT_FAST - BEAT_SLOW) * rush).toFixed(2) + 's';
      if (beat !== lastBeat) {
        lastBeat = beat;
        layer.style.setProperty('--panic-beat', beat);
      }
    },
  };
}
