// ENDLESS: HIGH SPEED PAYS (Paul, 2026-12-22: "remove melting if too slow in general actually, just add high speed, which
// is reached at 67 km/h maybe, and gives more cash. maybe we can do around 1 coin per km if not done at high speed, but
// have 1 coin per 200 meters at high speed? and add it as a metric in the end-screen 'High Speed' which is the
// accumulation of all time spent at high speed"). It replaced a minimum speed under which the cube melted, which he asked
// for, drove in three tunings and took out: going slow is no longer punished, going fast is paid.
// HIGH_SPEED is in the speed gauge's own unit, the game's metres a second (the gauge shows no unit; the game's top speed
// is 80 and the run's ceiling climbs to 128): a cube at full throttle is over it from the fourth second, a hit at 80 puts
// it under (60) for a moment, and a cube riding a wall sits under it (sim/glide.ts settles near 47 of 80).
// COINS COME FROM THE SCORE AGAIN, AND ROAD DRIVEN UNDER HIGH SPEED PAYS A FIFTH (sim/endlessperks.ts `coinParts`). For a
// day the road paid by the metre instead ("1 coin per km ... 1 coin per 200 meters at high speed"), which cut a run's
// income to about a third; he: "no i'd like the income more like before, but with high speed taken into account". So a
// run driven at high speed pays exactly what it did, a coin per 200 points, and the points the road scored UNDER high
// speed count for SLOW_SHARE: his own ratio, a kilometre against 200 metres. Pure, tested.
import { DRIFT_BOOST_MAX_S, DRIFT_BOOST_PER_WORK, MAX_SPEED } from '../core/constants';

export const HIGH_SPEED = 67;
export const SLOW_SHARE = 0.2;
/** Seconds of sliding that buy the longest boost: a drift's points stop there (sim/endless.ts). */
export const DRIFT_FULL_S = DRIFT_BOOST_MAX_S / DRIFT_BOOST_PER_WORK;

export type Fast = { /** Seconds at high speed. */ fastS: number; /** Metres of road gained at high speed. */ fastMetres: number; /** Points the road scored at high speed, and under it. */ fastWon: number; slowWon: number };

/** One step: `gained` metres of road at `speed`, each worth `rate` points. Returns the points, and counts them at high speed or under it. */
export function stepFast(f: Fast, speed: number, gained: number, rate: number, dt: number): number {
  const points = gained * rate;
  if (speed < HIGH_SPEED) { f.slowWon += points; return points; }
  f.fastS += dt;
  f.fastMetres += gained;
  f.fastWon += points;
  return points;
}

// A DRIFT PAYS FOR THE NEW ROAD IT COVERS, AND HOW FAST (Paul, 2026-12-24: "i can just go very slowly and chain drifts. i
// could even just spin in circles... until i get tons of points"; 162 drifts, at a crawl). It paid for the time spent
// sliding, wherever that was: a minute of circles on the spot was 17,000 points, more than a minute flat out, and refilled
// the health. Now a sliding metre counts only if it is road gained, times its speed over the game's top speed: at 80 the
// longest drift pays in full, at 25 a tenth of it, circles and backwards nothing.
/** The game's top speed as 1, and no more than that above it: what a close call is scaled by too. */
export const speedShare = (speed: number): number => Math.min(1, speed / MAX_SPEED);
export type Slide = { road: number; work: number };
/** One step of a held drift: `work` is the seconds it has really slid so far (sim/player.ts `driftWork`). */
export function stepSlide(d: Slide, gained: number, speed: number, work: number): void {
  if (work > d.work) d.road += gained * speedShare(speed);
  d.work = work;
}
/** What a drift let go is worth, 0 to 1: 1 is the slide that buys the longest boost, at top speed. */
export const slidePays = (d: Slide): number => Math.min(1, d.road / (DRIFT_FULL_S * MAX_SPEED));
/** How much of its health, its combo and its hold on the combo a drift gives, 0 to 1: all of them from about 57 up, so driving as anyone drives is as it was. */
export const slideCounts = (d: Slide): number => (d.work > 0 ? Math.min(1, (2 * d.road) / (d.work * MAX_SPEED)) : 0);
