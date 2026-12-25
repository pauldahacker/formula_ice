// ENDLESS, THE FIRST STEP (Paul, 2026-12-19): a prototype of the one question the mode
// stands on - is dodging on ice fun? - before any long road was generated (core/main.ts).
//
// ICE IS HEALTH, AND THE OBSTACLES ARE BLADES (Paul, 2026-12-19: a cube cut in the middle by
// a block twice its size made no sense, "sharp arrowheads facing the cube, so that the cut
// makes sense"). Every obstacle is a wedge, its TIP toward whoever comes down the road, and
// the tip is where the cube is cut. The blade never breaks.
//
// THREE HITS, ONE PRICE (Paul, 2026-12-19: "the chipping away being proportional kind of ruins
// the game now, its too easy"; a sliver off the edge was nearly free, and a scraped flank the
// cheap way through). Tip or flank, anywhere on the face, a hit costs a third of the cube it
// started with (HITS), and the third ends the run. `ice` is the share of the starting cube
// that is left; the cube re-forms smaller (edge = cube root of ice). Walls cost no ice.
// THE BLADE GOES THROUGH, AND TAKES A SLAB (Paul, 2026-12-21: "the small impact is a bit
// unsatisfying, perhaps we could try having it less derouting? Maybe it would make more sense
// if the split was done cleanly... cutting the cube in a slab, which then flips on the side").
// A hit used to shove the cube sideways and the blade's flanks then moved it aside: that is
// gone. The cube keeps its line, slowed, and loses a slab off the side the blade was on: `cut`
// is that slab as a share of the cube's width, which is the share of its ice the hit took (a
// third of a whole cube, half of one already cut once). The blade cannot cut again until the
// cube is clear of it (`lock`).
// CLOSE CALLS AND DRIFTS GIVE ICE BACK, a little (CLOSE_ICE, DRIFT_ICE_PER_S). First only
// close calls did ("but not drifting"); with the walls no longer safe he found it "a bit hard
// now, can we try adding back regeneration with successful drifts?" A snowflake gave a fifth
// of the cube every 240m and nobody could die, so the mode has none. The ice is a level, not
// a count: a hit takes its third from whatever is there, and nothing left ends the run.
//
// THE SCORE IS TRAFFIC RACER'S (Paul, 2026-12-19: "points should add up with speed, distance, like traffic racer too"; for an afternoon only near misses and drifts paid). A metre pays
// its speed over PACE_SPEED (one point at 30 m/s, two at 60); a close call pays CLOSE_POINTS by its speed
// and a drift that bought boost up to DRIFT_POINTS, by the new road it covered and how fast (sim/highspeed.ts); all of it
// times a multiplier that close calls and drifts build, that lapses if nothing renews it,
// and that a hit resets. Every number here is a first guess.
import type { BuiltTrack } from './tracktypes';
import { layoutObstacles } from './endlessrows';
import { rideWall } from './glide';
import { NO_BOOSTS, type Boosts } from './endlessperks';
import { boostEarned } from './player';
import { stepFast, speedShare, stepSlide, slidePays, slideCounts } from './highspeed';

export const HITS = 3; // a hit costs one of this many shares of the starting cube
export const CLOSE_ICE = 0.04; // what a close call gives back, of the starting cube (0.03 until 2026-12-21): never past a full bar
export const DRIFT_ICE_PER_S = 0.05; // and a drift that paid, per second of boost it bought: 4% for the longest
const SLOW = 0.7; // speed lost per share of the cube lost: a hit takes a third, so 23% of the speed
export const PACE_SPEED = 30; // m/s at which a metre is worth one point
const LEVEL_M = 3; // an arrowhead this far above or below is on another level of the road (a bridge, a spiral)
const CLOSE_M = 1.2; // a pass with less air than this beside the cube is a close call (1.0 until 2026-12-21: "nearly perfect, just a tad bit too hard")...
const CLOSE_SPEED = 40; // ...when moving at least this fast, m/s: half the game's top speed (15 until Paul, 2026-12-24: a crawl past a blade gave full health and combo)
const CLEAR_M = 2.35; // past a row's line by this much the cube is clear of its longest blade (1.6m of it behind the line, 0.75m of cube)
const CHAIN_S = 6; // the multiplier lapses this long after the last thing that built it
const MULT_CLOSE = 0.5, MULT_DRIFT = 0.25, MULT_MAX = 5;
export const CLOSE_POINTS = 400; // a close call at the game's top speed or over, before the multiplier; less the slower (100 at any speed until 2026-12-24: half a second of driving, and a coin off the road paid more. Paul: "good gameplay should be more rewarded")
export const DRIFT_POINTS = 200; // the longest drift that counts (1.23s of sliding, the one that buys the longest boost), at top speed, on new road (123 for the time alone until 2026-12-24)

/** Three sizes of arrowhead: a spike, a head, a broad head. */
export type Kind = 0 | 1 | 2;
/** Half width and half length of each, metres: the widest is 1.1m against a 1m cube. */
export const SIZES: Record<Kind, [number, number]> = { 0: [0.45, 0.9], 1: [0.75, 1.25], 2: [1.1, 1.6] };
/** `(x, z)` is its middle, `(tx, tz)` the way the road goes there: the tip is at the middle MINUS hl of that, the base hw either side at plus hl. */
export type Obstacle = { x: number; y: number; z: number; tx: number; tz: number; hw: number; hl: number; kind: Kind; /** Stands against a wall: 1 the one on the track's `right`, which is (-tz, tx) here. */ wall?: number; /** The track sample its row stands on. */ row: number; alive: boolean; passed: boolean; /** The side of its row the cube was last clear of it on: 1 past it, -1 before. */ lon: number; /** The least air beside it on the way through, m. */ air?: number; /** Hit and still being passed: it cannot cut again until the cube is clear of it. */ lock?: boolean; /** For the drawing: how the road tilts there, radians. */ pitch?: number; bank?: number };
type Point = [number, number];

/** Two convex shapes touch: no line along any of their edges runs between them. */
export function touching(a: Point[], b: Point[]): boolean {
  for (const shape of [a, b]) {
    for (let i = 0; i < shape.length; i++) {
      const [x0, z0] = shape[i], [x1, z1] = shape[(i + 1) % shape.length];
      const ux = z1 - z0, uz = x0 - x1; // across this edge
      let aLo = Infinity, aHi = -Infinity, bLo = Infinity, bHi = -Infinity;
      for (const [x, z] of a) { const d = x * ux + z * uz; aLo = Math.min(aLo, d); aHi = Math.max(aHi, d); }
      for (const [x, z] of b) { const d = x * ux + z * uz; bLo = Math.min(bLo, d); bHi = Math.max(bHi, d); }
      if (aHi <= bLo || bHi <= aLo) return false;
    }
  }
  return true;
}

/** A cube of half-edge `half` at a heading, and an arrowhead, as their corners. */
export const squareOf = (x: number, z: number, fx: number, fz: number, half: number): Point[] =>
  [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([f, r]) => [x + (fx * f - fz * r) * half, z + (fz * f + fx * r) * half]);
export const wedgeOf = (o: Obstacle): Point[] => [
  [o.x - o.tx * o.hl, o.z - o.tz * o.hl],
  [o.x + o.tx * o.hl - o.tz * o.hw, o.z + o.tz * o.hl + o.tx * o.hw],
  [o.x + o.tx * o.hl + o.tz * o.hw, o.z + o.tz * o.hl - o.tx * o.hw],
];

/** A hit: `side` is the cube's side that was lost (1 its right); `flank`: the tip missed the face and a flank did it. */
export type EndlessEvent = { kind: 'hit'; lost: number; /** The slab that left, as a share of the cube's width: the share of its ice the hit took. */ cut: number; side: number; flank: boolean; at: Obstacle } | { kind: 'close'; points: number; /** Ice it gave back: 0 on a full bar. */ ice: number; at: Obstacle } | { kind: 'drift'; points: number; ice: number };
export type EndlessState = { /** What the coins picked up off the road are worth (sim/endlesscoins.ts), and how many. */ picked: number; grabbed: number; ice: number; score: number; mult: number; closeCalls: number; drifts: number; hits: number; over: boolean; /** Points won by close calls, and by drifts: what a cash bonus pays on. */ closeWon: number; driftWon: number; /** At high speed (sim/highspeed.ts): seconds, metres of road, and the points that road scored; `slowWon`: what the road scored under it. */ fastS: number; fastMetres: number; fastWon: number; slowWon: number };
export type Endless = {
  state: EndlessState;
  obstacles: Obstacle[];
  /** The cube's edge now, as a share of the starting one. */
  edge(): number;
  /** How many cubes' worth of ice the bar holds: 1 with no upgrade. */
  bar(): number;
  lay(track: BuiltTrack, lapDistance: ArrayLike<number>, lapMetres: number, lap: number, avoid?: { x: number; z: number }[]): void;
  /** Stands a layout made elsewhere (the endless road lays its own, across the seam: core/roadloop.ts). */
  put(list: Obstacle[]): void;
  award(points: number, by: number): number; // pays `points` at the multiplier and builds it by `by`, from outside the rules (a landing: core/endlessjump.ts)
  /** One physics step. `metres` is the run's distance so far; `behind`, new road covered the wrong way, which a drift counts too; a hit slows the player it is handed. */
  step(p: { x: number; y?: number; z: number; heading: number; vx: number; vz: number; boost: number; touchingWall?: boolean; wasDrifting?: boolean; driftHeld?: number; driftWork?: number }, metres: number, dt: number, behind?: number): EndlessEvent[];
  reset(boosts?: Boosts): void;
};

export function createEndless(): Endless {
  let b: Boosts = NO_BOOSTS; // the ice bar bought and what is worn (sim/endlessperks.ts): the bar holds b.bar cubes' worth, and a hit still costs a third of ONE
  const fresh = (): EndlessState => ({ ice: b.bar, score: 0, mult: 1, closeCalls: 0, drifts: 0, hits: 0, over: false, closeWon: 0, driftWon: 0, fastS: 0, fastMetres: 0, fastWon: 0, slowWon: 0, picked: 0, grabbed: 0 });
  const state: EndlessState = fresh();
  /** Ice back, never past a full bar: what was really gained. */
  const thaw = (by: number): number => { const was = state.ice; state.ice = Math.min(b.bar, state.ice + by); return state.ice - was; };
  let obstacles: Obstacle[] = [];
  let chainLeft = 0, lastMetres = 0, wasHeld = false;
  const ride = { held: 0, away: 0 }, slid = { road: 0, work: 0 };
  const events: EndlessEvent[] = [];
  /** Pays `points` at the multiplier as it stands, then builds it: the next one is worth more. */
  const pay = (points: number, by: number, hold = 1): number => {
    const won = Math.round(points * state.mult);
    state.score += won;
    state.mult = Math.min(MULT_MAX, state.mult + by * b.combo);
    chainLeft = Math.max(chainLeft, CHAIN_S * hold);
    return won;
  };
  return {
    state,
    get obstacles() { return obstacles; },
    bar: () => b.bar,
    edge: () => Math.cbrt(state.ice / b.bar), // a full bar is a full-size cube, however big the bar
    lay(track, lapDistance, lapMetres, lap, avoid) {
      obstacles = layoutObstacles(track, lapDistance, lapMetres, lap, avoid);
    },
    put(list) { obstacles = list; },
    award: (points, by) => (state.over ? 0 : pay(points, by)),
    step(p, metres, dt, behind = 0) {
      events.length = 0;
      if (state.over) return events;
      rideWall(p, ride, dt); // riding a wall drains speed (sim/glide.ts) and nothing else: the road pays as usual there, now that blades stand against the walls (Paul, 2026-12-21)
      const now = Math.hypot(p.vx, p.vz), gained = Math.max(0, metres - lastMetres);
      state.score += stepFast(state, now, gained, (now / PACE_SPEED) * state.mult, dt); // only road gained pays, and more the faster; what was at high speed is counted apart
      lastMetres = metres;
      if (chainLeft > 0 && (chainLeft -= dt) <= 0) state.mult = 1;
      if (p.wasDrifting) { if (!wasHeld) slid.road = slid.work = 0; stepSlide(slid, gained + behind, now, p.driftWork ?? 0); }
      if (wasHeld && !p.wasDrifting) { // A DRIFT LET GO pays if it bought boost, EVEN WHILE AN EARLIER BOOST RUNS (Paul, 2026-12-21, "the second drift does not count"), by the new road it slid over
        const bought = boostEarned(p.driftHeld ?? 0, p.driftWork ?? 0), counts = bought > 0 ? slideCounts(slid) : 0;
        if (counts > 0.05) { const points = pay(DRIFT_POINTS * slidePays(slid), MULT_DRIFT * counts, counts); state.drifts++; state.driftWon += points; events.push({ kind: 'drift', points, ice: thaw(DRIFT_ICE_PER_S * bought * b.driftIce * counts) }); }
      }
      wasHeld = !!p.wasDrifting;

      const half = Math.cbrt(state.ice / b.bar) / 2;
      const fx = -Math.sin(p.heading), fz = -Math.cos(p.heading);
      const speed = Math.hypot(p.vx, p.vz);
      const cube = squareOf(p.x, p.z, fx, fz, half);
      for (const o of obstacles) {
        const dx = p.x - o.x, dz = p.z - o.z;
        if (Math.abs(dx) > 12 || Math.abs(dz) > 12 || (p.y !== undefined && Math.abs(p.y - 0.5 - o.y) > LEVEL_M)) { o.lon = NaN; continue; }
        if (touching(cube, wedgeOf(o))) {
          if (o.lock) continue; // it has cut already and is going through
          // Which side of the cube the TIP stands on (the cube's right is (-fz, fx)): that side loses the slab.
          const c = (o.x - o.tx * o.hl - p.x) * -fz + (o.z - o.tz * o.hl - p.z) * fx;
          const lost = 1 / HITS, cut = Math.min(1, lost / state.ice);
          state.hits++;
          state.ice = state.ice - lost < 1e-6 ? 0 : state.ice - lost;
          state.mult = 1;
          chainLeft = 0;
          o.lock = true; for (const q of obstacles) if (q.row === o.row) q.passed = true; // A HIT PAYS NO CLOSE CALL, on that blade or on its neighbours in the row
          p.vx *= 1 - SLOW * lost; // slowed, on the line it had
          p.vz *= 1 - SLOW * lost;
          events.push({ kind: 'hit', lost, cut, side: c >= 0 ? 1 : -1, flank: Math.abs(c) >= half, at: o });
          if (state.ice === 0) { state.over = true; return events; }
          continue;
        }
        // A CLOSE CALL IS JUDGED ONCE THE CUBE IS CLEAR OF THE WHOLE ROW (`CLEAR_M` past its line), on the least air there was beside the blade on the way through. It was judged as the cube's
        // middle crossed the blade's, where a wedge is half as wide as at its base: a cube beside the tip was paid, then met the base (Paul: "close calls even if i hit the object, shouldnt happen").
        const lon = dx * o.tx + dz * o.tz, lat = Math.abs(-dx * o.tz + dz * o.tx);
        if (o.lock && (Math.abs(lon) > o.hl + 1.5 || lat > o.hw + 1.5)) o.lock = false; // a head that hit stays spent until the cube is CLEAR of it, not merely untouched: one blade took all three hits
        const mine = half * (Math.abs(fx * -o.tz + fz * o.tx) + Math.abs(-fz * -o.tz + fx * o.tx)); // the cube's own reach across the road
        const side = Math.abs(lon) > CLEAR_M ? Math.sign(lon) : 0; // whichever way it is driven past: the wrong way pays too (Paul: "close calls should still count")
        if (!side) o.air = Math.min(o.air ?? Infinity, lat - o.hw - mine);
        else if (!o.passed && side === -o.lon) {
          o.passed = true;
          if (speed >= CLOSE_SPEED && (o.air ?? Infinity) < CLOSE_M) {
            const points = pay(CLOSE_POINTS * speedShare(speed), MULT_CLOSE);
            state.closeCalls++;
            state.closeWon += points;
            events.push({ kind: 'close', points, ice: thaw(CLOSE_ICE * b.closeIce), at: o });
          }
        }
        if (side) (o.lon = side), (o.air = Infinity);
      }
      return events; },
    reset(boosts) {
      if (boosts) b = boosts;
      Object.assign(state, fresh());
      chainLeft = 0;
      lastMetres = 0;
      wasHeld = false, (ride.held = ride.away = 0);
      for (const o of obstacles) Object.assign(o, { alive: true, passed: false, lon: NaN, lock: false, air: Infinity });
    },
  };
}
