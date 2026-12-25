// WHAT AN ENDLESS RUN SOUNDS LIKE (Paul, 2026-12-22, with nine clips he chose): "air-ambience for air time, sword-blade-
// slicing-flesh one to be used for every object hit, and all others with violent-sword-slice should be used as the final
// blow (alternating between each other). if the cube falls from a jump and loses life, use the slow-swoosh as the cube is
// put back on track, if it dies, just play the slow-swoosh as the cube falls in the abyss... Make sure there are no
// overlapping sounds that would sound weird played together". The clips and their levels: audio/oneshots.ts.
// ONE SOUND PER MOMENT, so:
// - a hit is the slice ALONE (it was the wall's knock and the refreeze clip cut short, while no clip of ice shipped);
// - the hit that ends the run is a blow INSTEAD of the slice, and the "melted" jingle no longer follows it;
// - the air is HELD from the lip (after the wall's knock, which is the lip's kick) until the cube is down or lost, however
//   long slow motion makes that; it replaced the boost's whoosh there;
// - a missed jump is the swoosh and NOTHING ELSE (no slice: nothing cut it; no blow when it was the last ice). It starts
//   WHEN THE CUBE IS LOST, a third of a second before it is put back or the run ends, and 0.75s into the clip, which
//   opens on silence and peaks 0.4s later: so the peak is the cube arriving back on the pad, or going under.
// What can still sound together: a drift's whoosh already running when the cube leaves a lip (it cannot be stopped).
import { playSound, holdSound, loadSounds } from './oneshots';

const BLOWS = ['blow1', 'blow2', 'blow3'] as const;
// A LINE OF COINS CLIMBS: each ping a step up a five-note scale, back to the first note once STREAK_S has gone by without one.
const STEPS = [1, 9 / 8, 5 / 4, 3 / 2, 5 / 3], STREAK_S = 0.6;

export type EndlessCues = {
  /** A blade went through the cube; `last`: it was the end of the run. */
  hit(last: boolean): void;
  /** Off a lip, and back down. */
  leave(): void;
  land(): void;
  /** Missed a landing: falling, a moment before it is put back or lost for good. */
  fall(): void;
  /** A coin off the road (sim/endlesscoins.ts). */
  coin(): void;
  /** The secret's jellyfish (core/endlesssecret.ts): into it, off it, and down on the start line. */
  sink(): void;
  fling(): void;
  home(): void;
  /** A new run: nothing held is left sounding. */
  quiet(): void;
};

export function createEndlessCues(): EndlessCues {
  loadSounds();
  let step = 0, pinged = 0;
  let blows = 0, air: ((fadeS?: number) => void) | null = null, boing: (() => void) | undefined;
  const still = (fadeS?: number) => { air?.(fadeS); air = null; };
  return {
    hit(last) {
      if (last) still(0.05);
      playSound(last ? BLOWS[blows++ % BLOWS.length] : 'slice');
    },
    leave() {
      still(0.05);
      playSound('wall');
      air = holdSound('air');
    },
    land: () => still(0.15),
    fall() {
      still(0.25);
      playSound('swoosh');
    },
    coin() {
      const now = performance.now();
      step = now - pinged < STREAK_S * 1000 ? Math.min(step + 1, STEPS.length - 1) : 0;
      pinged = now;
      playSound('ping', STEPS[step]);
    },
    sink() {
      still(0.2);
      playSound('swoosh');
    },
    // HIS CLIP, THEN THE AIR OF A JUMP (Paul, 2026-12-25; it was the drift's whoosh, "which sounds weird"). The boing is loud for
    // a second and gone in 1.7; the air comes up under it over that second, so one hands over to the other in a flight of 1.6.
    fling() {
      still(0.05);
      boing = playSound('boing');
      air = holdSound('air', 1);
    },
    home() {
      still(0.15);
      playSound('wall');
    },
    quiet: () => (still(0.05), boing?.(), (boing = undefined)),
  };
}
