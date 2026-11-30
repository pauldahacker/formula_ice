// lint-exempt:size the mode is one rule, and its constants are only defensible next to the paragraphs saying what was measured and what it broke.
// Survival: you are melting from the moment you start, and it only gets worse.
//
// THE RULE, in one line: the ice always melts, snowflakes on the road refill it,
// and every lap it melts faster. There is nothing to chase and nowhere to hide -
// what you are managing is a countdown you can only ever reset, never stop.
//
// THIS REPLACED A CHASE. Earlier versions measured you against Professor Ice's
// recorded lap: ahead of his pace was safe, behind it melted. It was legible on
// paper and unreadable in the car - the thing that decided your fate was an
// invisible line whose position you could only infer from a HUD word, and every
// attempt to draw it (a pink ghost, then a green wash, then a frost zone on the
// road) either cluttered the road or read as decoration. Snowflakes solve the
// same problem with an object: a thing you can see, aim at and take.
//
// LAPS ARE LEVELS. A completed lap fully refreezes the cube and winds the melt
// up, so the run is a ladder of laps rather than one long decline - which is
// also why the end screen leads with the lap you died on.
//
// Scored on its own terms - metres to the survival_scores board, medals by lap
// reached, local bests - through a parallel stack (survivalboard.ts,
// submit-survival) that never touches a time-trial write path.
import { followTrackIndex, findContainingSampleIndex } from './trackquery';
import type { BuiltTrack } from './track';
import type { PlayerState } from './player';
import type { Trainer } from '../data/trainer';
import { PLAYER_SIZE } from '../core/constants';

// Seconds to melt away completely from full, at LAP ONE speed and with every
// flake missed.
//
// 32 was set against a metric - CrazyGames scores a play by whether it held
// someone a minute, and only 43.9% of ours do - on the reasoning that a
// newcomer who fumbles everything should still see half a minute. It made the
// mode trivial: a lap refills the cube completely, so at 32 seconds a budget
// against laps of eighteen the flakes were optional for the first three laps
// and the run had no shape. Paul's call to bring it down; the metric argument
// is recorded above rather than repeated, and this is the dial to move if the
// one-minute number suffers for it.
//
// At 20 the budget is 20s on lap one against a newcomer's ~25s lap, so lap one
// forgives ONE missed flake and not two, lap two forgives none, and from lap
// three the flakes are the lap.
export const MELT_FULL_S = 20;
// Multiplied into that rate per completed lap. Only lap one is flat, so the
// heat is already on by lap two, and it doubles by lap four.
const MELT_LAP_RAMP = 1.28;
// ...for this many rungs. Past them the ramp eases to MELT_LATE_RAMP, because
// at 1.28 all the way up the late laps were not hard, they were closed:
// measured with a pace-and-detour model (a player at P x his gap time plus ~1s
// of detour per flake), the fastest pace that could earn ice was 0.91-0.98x
// HIS OWN on three maps - faster than the trainer, i.e. impossible by
// construction (Paul's report: the last lap before ice is basically
// impossible, Bumpy Slide first). The flake count is fixed per map and the
// layout can only be equalized, never enlarged (flakeFrames), so the melt is
// the one dial that can keep a top rung humanly open - and starting the ease
// at rung four keeps laps one to four, the funnel almost every player lives
// in, exactly as tuned. 1.18 chosen by grid search with FLAKE_GAP_SAFETY:
// every map's ice run lands at 1.12-1.34x pace headroom, medal walls still
// strictly rise, and no lap comes out easier than the one before it.
const MELT_RAMP_FULL_RUNGS = 3;
const MELT_LATE_RAMP = 1.18;
// What "as hot as the world gets" means, for the SKY - not a limit on the rate.
// It used to clamp the rate, on the argument that at 4.5x a full cube is gone in
// seven seconds so nobody could ride the ladder forever. It did not work and
// could not: the flake gaps are budgeted against the rate, so refills sped up
// exactly as fast as the melt did and a clean driver survived any rate you named.
// Measured, a run past ice went round indefinitely.
//
// What ends a run is the layout FREEZING at the ice lap (placeFlakes) while the
// rate keeps climbing past it - the gaps stop keeping pace and the budget falls
// under them within a lap or two. This ceiling was the thing in the way of that,
// because 20 / 4.5 = 4.44s still clears a 4.2s gap forever. It never bound before
// ice anyway: the highest rung any shipped ladder reaches is 6, at rate 3.45.
const MELT_RATE_MAX = 4.5;
// The rate's own ceiling, a sanity bound rather than a difficulty decision. At
// 10x a full cube is gone in two seconds, which no layout on any map can refill
// through, so every run has ended several laps before this binds. It exists to
// keep the number a number: unbounded, lap twenty melts at 139x.
const MELT_RATE_HARD_MAX = 10;
// Laps that melt at the base rate before the ramp starts biting. ONE: lap one
// teaches the refill and lap two already asks for it.
//
// This was two, on the argument that 88% of players only ever finish laps on one
// track and a fifth drive a single lap, so a ladder whose second rung already
// bites is a ladder almost nobody sees the designed part of. Paul's call to
// bring it forward - the mode reads as flat if nothing changes when a lap does,
// and a run that never gets harder is not a run. The generous MELT_FULL_S is
// what keeps lap one survivable while the ramp starts this early.
const MELT_FLAT_LAPS = 1;

// THE LAYOUT STOPS ADAPTING AT THE LADDER'S TOP RUNG. Past ice there is
// nothing left for the track to ask for - so the flakes freeze where the ice
// lap put them (with no split safety: see flakeFrames) while the melt keeps
// climbing, and the run ends within a lap or two of the medal. That ending is
// the design: a run must only ever get harder, and the distance score
// separates the players who stretch the endgame from the ones who reach it.
//
// Per track, because the rung means different things on different maps: a lap
// of Cold Cuts is 2.3x a lap of Try Not To Drift in melt charged, which is why
// its ladder tops out at 5 where TNTD's tops out at 7 (tracks.ts). Capping on a
// single global lap number would have made the long maps harder past their own
// top rung than the short ones are past theirs.
//
// `rung` is 0-based and the ladder is authored in displayed laps, so the cap is
// ice - 1. Null ladder falls back to the geometric ceiling, which is where this
// used to stop for everyone.
// THE WORLD KEEPS HEATING PAST THE CAP, and so does the melt - the cap freezes
// only the LAYOUT (placeFlakes), which is what actually ends a run: the refills
// stay put while the rate keeps climbing past them (see the block in step()).
// `heat` follows the uncapped rung too and reaches full at lap nine on every
// map (the late ramp bought it a lap), so the sky and the melt read the ladder
// the same way.
// The ramp itself, so the melt and the sky read it the same way and can only
// differ in which rung they are handed. Two slopes - full strength through
// MELT_RAMP_FULL_RUNGS, MELT_LATE_RAMP after - see the constants for why.
function rampRate(rung: number): number {
  const late = Math.max(0, rung - MELT_RAMP_FULL_RUNGS);
  return Math.min(
    MELT_RATE_HARD_MAX,
    Math.pow(MELT_LAP_RAMP, Math.min(rung, MELT_RAMP_FULL_RUNGS)) * Math.pow(MELT_LATE_RAMP, late)
  );
}

// The real wall-clock budget on this lap: full cube to melted, no cap. What
// feasibility is measured against (tests/run.mjs); maxGapS below is this times
// the safety.
export const meltBudgetS = (lap: number): number =>
  MELT_FULL_S / rampRate(Math.max(0, lap - (MELT_FLAT_LAPS - 1)));

// The longest gap a lap can afford, in HIS seconds - see FLAKE_GAP_SAFETY.
export function maxGapS(lap: number, capRung: number): number {
  const rung = Math.min(capRung, Math.max(0, lap - (MELT_FLAT_LAPS - 1)));
  return (MELT_FULL_S / rampRate(rung)) * FLAKE_GAP_SAFETY;
}

function placeFlake(
  track: BuiltTrack,
  f: { x: number; y: number; z: number },
  want: number,
  lap = 0
): Flake {
  const idx = findContainingSampleIndex(track, f.x, f.z, f.y, 3);
  const s = idx >= 0 ? track.samples[idx] : null;
  const rightSq = s ? s.right.x * s.right.x + s.right.z * s.right.z : 0;
  if (!s || rightSq < 1e-6) {
    // No road found under a recorded position should be impossible - but if it
    // ever is, his own line is the one place guaranteed to be drivable.
    return { x: f.x, y: f.y + FLAKE_HOVER, z: f.z, taken: false };
  }
  const lat = ((f.x - s.x) * s.right.x + (f.z - s.z) * s.right.z) / rightSq;
  const room = Math.max(0, s.width / 2 - marginForLap(lap));
  const reach = (sign: number) => {
    const put = Math.min(room, Math.max(-room, lat + sign * Math.abs(want)));
    return { put, got: Math.abs(put - lat) };
  };
  const wanted = reach(want < 0 ? -1 : 1);
  const other = reach(want < 0 ? 1 : -1);
  // The preferred side wins when it delivers a real detour; otherwise take
  // whichever side the road actually has space on. Where neither clears the
  // reach the road is simply too narrow there, and the flake is a gift - see
  // FLAKE_OFFSET_MIN.
  const at = wanted.got >= FLAKE_OFFSET_MIN || wanted.got >= other.got ? wanted.put : other.put;
  // HEIGHT MOVES WITH THE OFFSET. `f.y` is how high HE was, on HIS line - and
  // `right` is tilted by the banking, so a flake shoved several metres across
  // a banked corner belongs several centimetres higher or lower than he was.
  // Keeping his height regardless left the offset flakes floating over the
  // road or sunk into it while the one placed at zero offset sat correctly,
  // which is why the first flake looked right and the second did not. Invisible
  // until the offsets grew past a couple of metres; now they are 4 to 8.
  // AND CHECKED AGAINST THE SAMPLE THE GAME WILL ACTUALLY FIND. `at` is measured
  // from the sample under HIS position, but a flake pushed several metres across
  // a bend can end up nearest a NEIGHBOUR of it - narrower, or curving away - and
  // sit against that one's wall while being comfortably inside this one's. Pickup
  // and collision both go through the query, so the query's answer is the one
  // that decides whether a flake can be taken.
  // Pulled back towards his own line until it clears, which always terminates:
  // his line is a lap he actually drove.
  const spot = (k: number): Flake => {
    const cand = lat + (at - lat) * k;
    return {
      x: s.x + s.right.x * cand,
      y: f.y + s.right.y * (cand - lat) + FLAKE_HOVER,
      z: s.z + s.right.z * cand,
      taken: false,
    };
  };
  for (const k of [1, 0.66, 0.33]) {
    const p = spot(k);
    const j = findContainingSampleIndex(track, p.x, p.z, p.y, 3);
    if (j < 0) continue;
    const n = track.samples[j];
    const nsq = n.right.x * n.right.x + n.right.z * n.right.z;
    if (nsq < 1e-6) continue;
    const off = Math.abs(((p.x - n.x) * n.right.x + (p.z - n.z) * n.right.z) / nsq);
    if (off <= n.width / 2 - marginForLap(lap)) return p;
  }
  return spot(0);
}

// WHICH FRAMES OF HIS LAP GET A FLAKE. Pure arithmetic over the recording - no
// road, no offsets, no placement - which is why it sits out here: putting a flake
// somewhere and deciding where somewhere is are two jobs, and only the second one
// is about the shape of a lap.
//
// The gaps are randomised, not the flakes. Jittering each flake inside its own
// slot leaves every gap the same length on average and the lap reads as "the same
// layout, nudged". Drawing the STRETCHES means a lap can hand you two quick
// refills then a long committed run, and the next one won't.
export function flakeFrames(lap: number, n: number, frameCount: number, capRung: number): number[] {
  const weights = Array.from(
    { length: n + 1 },
    (_, k) => 1 + (hash01(lap * 31 + k, k) - 0.5) * 2 * GAP_JITTER
  );
  const total = weights.reduce((a, w) => a + w, 0);
  let acc = 0;
  const idx: number[] = [];
  for (let i = 0; i < n; i++) {
    acc += weights[i];
    idx.push(
      lap === 0 && i === 0
        ? Math.floor(frameCount * FIRST_FLAKE_AT)
        : Math.min(frameCount - 1, Math.floor((acc / total) * frameCount))
    );
  }
  // ...then, where the ramp has made that draw undrivable, the lap is
  // EQUALIZED instead: the SAME flakes, evenly spaced. NEVER ONE MORE. This
  // replaced a splitter that inserted extra flakes into over-budget gaps, and
  // every version of it read as the game getting generous exactly where it
  // claims to get harder - Paul flagged it twice in one day: first the laps
  // past ice carrying two flakes more than the climb, then the ice lap itself
  // carrying three where the whole ladder below had two. A fixed count also
  // has no split cliff: a gap a hair over the limit used to halve, handing the
  // hardest lap the softest layout on the map. Equal spacing is the most a
  // count can offer; when even that busts the limit, the answer is the map's
  // ladder or the late melt (see MELT_LATE_RAMP), never a free refill.
  //
  // THE FROZEN LAP GETS NO SAFETY. FLAKE_GAP_SAFETY exists to keep REQUIRED
  // rungs humanly open; the frozen layout gates nothing - it is the run's
  // designed ending, the melt overtaking a layout that has stopped adapting.
  // Its limit is the full budget, so its first drive binds at or above every
  // climb lap (81-100% measured across the six maps, same flake count), and
  // every lap after is the same layout under a strictly faster melt. Tested.
  const frozen = lap >= capRung;
  const limit = (maxGapS(lap, capRung) / (frozen ? FLAKE_GAP_SAFETY : 1)) * 120;
  const ends = [...idx, frameCount];
  let worst = ends[0];
  for (let i = 1; i < ends.length; i++) worst = Math.max(worst, ends[i] - ends[i - 1]);
  if (worst <= limit) return idx;
  return Array.from({ length: n }, (_, i) =>
    Math.min(frameCount - 1, Math.floor(((i + 1) / (n + 1)) * frameCount))
  );
}

export function rampCapRung(iceLap: number | null): number {
  return iceLap === null ? Infinity : Math.max(0, iceLap - 1);
}

// Flakes are spaced by TIME ALONG HIS LAP, and the count falls out of that. A
// fixed number cannot work across these maps: two put a flake every 250m on
// firstreal and every 800m on track6, and 800m is 17 seconds of his own pace
// against a 19-second melt - the second flake was not a decision, it was out of
// range. Seconds rather than metres because they already carry how fast a map
// drives, and 200m of open sweep is not the same ask as 200m of hairpin.
//
// Eight of his seconds, against MELT_FULL_S: a player at three-quarter pace
// covers a gap in about eleven, so lap one has slack and the ramp is the thing
// that takes it away.
const FLAKE_GAP_S = 8;
// ...but only while the lap can afford it. That 8 is measured against
// MELT_FULL_S at the base rate, and the rate is the whole ramp: the budget is
// 20s on lap one, 9.5s by lap four and 8.1s by lap five, so a gap authored at 8
// of HIS seconds stops being drivable somewhere in between - and stays that way
// for every lap after. Measured on track6, where both branches carry a ~500m gap
// that is ~10 of his seconds: lap four clears it with room and lap five cannot be
// driven at all, on either route, however cleanly.
//
// So the gap is capped against the budget per lap, and a lap whose jittered
// draw runs over is EQUALIZED - same flakes, even spacing, see flakeFrames.
// The mode gets harder by melting faster, which is the ramp doing its job; a
// refill placed out of reach is not difficulty, it is the route being closed.
//
// NOT 1, because 1 budgets the layout at HIS pace over HIS line - and a player
// is neither. A gap ends at a flake that sits 4-9m off the line (offsetForLap),
// so covering it costs the gap plus a detour, at whatever pace the player
// actually has. Modelled as gap x pace + ~1s detour against the real budget,
// safety 1 left three maps' ice runs needing pace FASTER than his (0.91-0.98x:
// closed, not hard). At 0.81, with equalization and the late ramp, every map's
// ice run allows 1.12-1.34x: the hardest lap still demands near-trainer driving
// with every flake taken, which is a rung earned, not handed out. There is a
// test holding the floor.
const FLAKE_GAP_SAFETY = 0.81;
// How much of a lap must actually be driven before crossing the line counts as
// completing one. Past halfway is unreachable by nudging the gate, and well
// under any real racing line's worst shortcut.
const LAP_MIN_PROGRESS = 0.6;
// Two, so a lap is still one decision and then one more - at one there is
// nothing to weigh. Six, so a long map is a road you drive rather than a trail
// of coins you follow.
const FLAKES_MIN = 2;
const FLAKES_MAX = 6;
// How many flakes a lap of this length carries. Exported for the ladder test,
// which replays the shipped layouts to prove each medal rung gates on a new,
// harder lap - the constants stay private, the derivation stays here.
export const flakesPerLapFor = (drivenLapS: number): number =>
  Math.min(FLAKES_MAX, Math.max(FLAKES_MIN, Math.round(drivenLapS / FLAKE_GAP_S)));
// Where the taught first flake sits, as a fraction of his lap. Far enough in
// that the player has stopped reading the start line and is driving, early
// enough that it lands well inside the first melt.
const FIRST_FLAKE_AT = 0.2;
// Metres either side of his racing line on LAP ONE, so a flake is something you
// steer at rather than something you collect by driving normally.
//
// THE MINIMUM IS THE WHOLE POINT, and its absence was a real bug. The offset
// used to be uniform in +/-2.4m while the pickup reach is 3.2m - so every flake
// on lap one sat INSIDE the reach of his racing line, and a player following
// the road swept up all of them without ever steering at one. It read as
// "I survived six laps without collecting a snowflake", because collecting them
// was invisible. Anything under FLAKE_REACH is not a decision, it is scenery
// you drive through, so the offset now starts beyond it.
const FLAKE_OFFSET_MIN = 4.2;
const FLAKE_SPREAD = 6.5;
// ...and this much further out per lap after that, to a ceiling. THIS IS THE
// PLACEMENT'S DIFFICULTY RAMP, and it is the only one placement can honestly
// provide: moving a flake along the lap changes which stretch is long, not how
// hard it is, because the gaps are shared out evenly by construction. Moving it
// ACROSS the road changes the price - a flake on the racing line is free, one
// against the wall costs a line, a lift and a real chance of the barrier.
// Clamped into the road by WALL_MARGIN, so on a narrow map the ramp simply
// stops rather than asking for something unreachable.
const FLAKE_SPREAD_PER_LAP = 0.55;
const FLAKE_SPREAD_MAX = 9;
// How much each between-refill stretch may vary from the mean, as a fraction.
// At 0.35 a lap can deal a stretch two thirds the usual length and another a
// third longer, which is felt; much past that and a single stretch gets long
// enough that no flake can save you and the lap is decided by the draw.
const GAP_JITTER = 0.35;
// Metres of road that must stay between a flake and the wall on LAP ONE. He
// drives the racing line, which on most corners IS the wall, so an offset
// measured from his line alone put flakes where you cannot reach them without
// crashing. This is measured from the road instead and clamps the offset into it.
//
// IT TIGHTENS EVERY LAP, and that is what carries the difficulty after the melt
// rate stops. The rate ceiling lands on lap eight by design - past there a run
// that only escalated by melting faster would simply stop escalating - so the
// flakes keep moving toward the barrier instead. The floor is what keeps it
// possible: 1.6m still leaves a cube's width and a half of road outside the
// flake, so the line is tight rather than a wall-scrape.
const WALL_MARGIN = 3.5;
const WALL_MARGIN_PER_LAP = 0.3;
const WALL_MARGIN_MIN = 1.6;
// Metres, and this is the WHOLE rule: inside it the flake is yours, on the
// frame you get there. Generous enough to forgive a slide, small enough that
// you have to drive at it.
//
// A homing version was tried and cut. The flake latched on within 4m and flew
// at the cube at 42m/s, which sounds fast until the cube is doing 35 in the
// other direction - the flake closed at walking pace, trailed behind for half a
// lap, and the player melted waiting for the refill they had already earned.
// Anything that makes collection depend on the two speeds is broken the same
// way. Collection is a distance test and nothing else; the flying-in is drawn
// afterwards (render/snowflake.ts) and cannot change the outcome.
// 4 read as magnetic - flakes you had not aimed at came to you.
const FLAKE_REACH = 3.2;
// How high above the cube's own centre line a flake floats.
const FLAKE_HOVER = 0.55;

/** One pickup, in world space. Plain numbers: sim/ does not know about meshes.
 *  `byGhost`: taken by a melt-race ghost, so it vanishes rather than flying into
 *  the player's cube (render/snowflake.ts). */
export type Flake = { x: number; y: number; z: number; taken: boolean; byGhost?: boolean; /** Its own pickup radius, metres: a race row on a wide road (sim/raceflakes.ts). Absent is the run's. */ reach?: number };

/** The melt race's variant of the rule (race.html). `flatMelt`: no per-lap ramp
 *  - a three-lap race is decided by position, not by which lap you are on.
 *  `reach`: pickup distance in metres, shorter than survival's so a row of three
 *  is a choice of one. */
export type SurvivalOptions = { flatMelt?: boolean; reach?: number };

export type SurvivalState = {
  /** 0 intact .. 1 gone. */
  melt: number;
  /** Melt speed right now, as a multiple of the lap-one rate. */
  meltRate: number;
  /** The ladder as 0..1, bottom rung to ceiling. What the world is told, so the
   *  sky and the sim can never disagree about how hot it has got. */
  heat: number;
  /** Laps completed this run - the level you are on. */
  lap: number;
  /** This lap's pickups, in track order. */
  flakes: Flake[];
  /** How many of them are still out there. */
  flakesLeft: number;
  elapsedMs: number;
  /** Metres travelled - the distance score. */
  metres: number;
  over: boolean;
};

export type Survival = {
  state: SurvivalState;
  /** `scale` multiplies this step's melt - the melt race's lever (sim/meltrace.ts). */
  step(player: PlayerState, dt: number, scale?: number): void;
  /** True once per completed lap, for the caller to flash the line. Clears when read. */
  takeLapped(): boolean;
  /** True once per flake collected, for the caller to sound it. Clears when read. */
  takeCollected(): boolean;
  reset(): void;
};

// Deterministic in both arguments and nothing else - no Math.random anywhere in
// here. Every player driving lap one of a track finds the same flakes in the
// same places, which is the only way two runs are comparable.
function hash01(a: number, b: number): number {
  const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return x - Math.floor(x);
}

// A lap coordinate that survives forks, in METRES ALONG HIS LAP. arcLength
// restarts at zero on every path and totalLength is the first path only, so
// neither is one; the distance he had covered when he passed each sample is
// monotone along a real lap, so it is.
//
// Metres rather than the seconds this used to hold. Progress was being read as a
// fraction of his lap TIME and then multiplied by the lap's length to get a
// score - which silently assumes he drove at a constant speed. He does not: 23
// to 49 m/s on track2, and the error peaked at 22 metres, 3.2% of a lap, a third
// of the way round. Storing distance makes the score exact and deletes the
// conversion entirely.
export function buildLapDistance(track: BuiltTrack, trainer: Trainer): Float32Array {
  const frames = trainer.recording.frames;
  const table = new Float32Array(track.samples.length).fill(-1);
  let hint = 0;
  let covered = 0;
  for (let i = 0; i < frames.length; i++) {
    if (i > 0) {
      covered += Math.hypot(frames[i].x - frames[i - 1].x, frames[i].z - frames[i - 1].z);
    }
    hint = followTrackIndex(track, frames[i].x, frames[i].z, hint);
    if (table[hint] < 0) table[hint] = covered;
  }
  // Samples he never claimed - the far side of a fork he did not take - used to
  // inherit the last known value, which made the whole branch ONE coordinate.
  // Three things broke at once, and all three are this:
  //   - distance stopped accumulating while you drove that branch, because every
  //     sample on it answered with the value at the fork;
  //   - it jumped by the length of the stretch the moment you rejoined;
  //   - and `reached` never grew, so LAP_MIN_PROGRESS refused the lap - which is
  //     the refill and the fresh flakes completing one is supposed to pay. The
  //     branch stayed drivable and silently stopped scoring.
  //
  // BY PATH, VIA THE JUNCTIONS - not by runs of holes in the array. The merged
  // array lays paths end to end in declaration order, so on track6 the branch he
  // skipped is the LAST block in it: treated as a run, its exit is off the end of
  // the array and anything accumulated there lands past the finish line, which
  // inflates max(lapDistance) - the lap length itself - and then no lap is long
  // enough to count. The topology has the answer instead: a branch runs from one
  // named junction to another, and both of those have real values on the side he
  // did drive.
  const valueAt = (i: number) => (table[i] < 0 ? -1 : table[i]);
  for (const path of track.paths) {
    let claimed = -1;
    for (let i = path.start; i <= path.end; i++) {
      if (table[i] >= 0) {
        claimed = i;
        break;
      }
    }
    // A path he drove: hole-fill it against its own claimed samples further down.
    if (claimed >= 0) continue;
    // Entering from whatever leads here, leaving into whatever follows. Both are
    // read off HIS route, which is what keeps the coordinate continuous at the
    // fork and at the rejoin.
    let entry = -1;
    let exit = -1;
    for (const other of track.paths) {
      if (other === path) continue;
      if (other.to === path.from) entry = Math.max(entry, valueAt(other.end));
      if (other.from === path.to && valueAt(other.start) >= 0) {
        exit = exit < 0 ? valueAt(other.start) : Math.min(exit, valueAt(other.start));
      }
    }
    // Cumulative real distance along this path, so a branch that bends covers its
    // share of the coordinate where the bend actually is.
    const span = path.end - path.start;
    const cum = new Float64Array(span + 1);
    for (let k = 1; k <= span; k++) {
      const p0 = track.samples[path.start + k - 1];
      const p1 = track.samples[path.start + k];
      cum[k] = cum[k - 1] + Math.hypot(p1.x - p0.x, p1.z - p0.z);
    }
    const total = cum[span] || 1;
    // No junction to leave into - or one that wraps back past the start line -
    // means accumulate instead. The two sides of a fork otherwise share the same
    // stretch of coordinate, the shorter one advancing through it faster.
    if (entry < 0) entry = 0;
    if (exit <= entry) exit = entry + total;
    for (let k = 0; k <= span; k++) {
      table[path.start + k] = entry + (exit - entry) * (cum[k] / total);
    }
  }
  // Whatever holes are left are gaps between his own frames on a path he DID
  // drive - his recording is sparser than the samples are - so the last known
  // value is the right answer for those.
  let last = 0;
  for (let i = 0; i < table.length; i++) {
    if (table[i] < 0) table[i] = last;
    else last = table[i];
  }
  return table;
}

// How much road must stay outside a flake on this lap.
function marginForLap(lap: number): number {
  return Math.max(WALL_MARGIN_MIN, WALL_MARGIN - lap * WALL_MARGIN_PER_LAP);
}

// EVERY ROUTE NEEDS A FLAKE. Placement follows HIS RECORDED LAP, and on a forked
// map he only drove one side of the fork - so the other branch had none at all,
// and choosing it was a guaranteed melt. That is not a choice between two routes,
// it is a trap with a road drawn on it.
//
// Given a point on one branch, this returns the matching point on its sibling at
// the same fraction along, for the caller to place a second flake at. Taking
// EITHER refills you. Duplicating rather than pairing is deliberate: a pair needs
// shared state and a rule for what becomes of the twin, whereas a duplicate is
// just another flake that happens to be unreachable this lap - and the count it
// inflates is shown nowhere. Measured from the sibling's CENTRE line, since he
// never drove it and there is no racing line there to offset from.
function forkTwin(track: BuiltTrack, f: { x: number; y: number; z: number }) {
  const idx = findContainingSampleIndex(track, f.x, f.z, f.y, 3);
  if (idx < 0) return null;
  const mine = track.paths[track.samples[idx].pathIndex];
  const sibling = track.paths.find((p) => p !== mine && !p.closedLoop && p.from === mine.from);
  if (!sibling) return null;
  const along = (idx - mine.start) / Math.max(1, mine.end - mine.start);
  const s = track.samples[Math.round(sibling.start + along * (sibling.end - sibling.start))];
  return { x: s.x, y: s.y + PLAYER_SIZE / 2, z: s.z };
}

// How far off his line this lap's flakes sit: a signed offset that never lands
// inside the pickup reach, so every one of them costs a deliberate move.
// `u` and `side` are the two hash draws, kept as arguments so the placement
// stays a pure function of the lap and the index.
function offsetForLap(lap: number, u: number, side: number): number {
  const max = Math.max(
    FLAKE_OFFSET_MIN,
    Math.min(FLAKE_SPREAD_MAX, FLAKE_SPREAD * (1 + lap * FLAKE_SPREAD_PER_LAP))
  );
  return (side < 0.5 ? -1 : 1) * (FLAKE_OFFSET_MIN + u * (max - FLAKE_OFFSET_MIN));
}

/** `iceLap` is the track's top medal rung, as displayed (survivalmedals.ts), or
 *  null on a track with no ladder authored. It is where the ramp stops. */
export function createSurvival(
  track: BuiltTrack,
  trainer: Trainer,
  iceLap: number | null = null,
  opts: SurvivalOptions = {}
): Survival {
  const reachSq = (opts.reach ?? FLAKE_REACH) ** 2;
  const capRung = rampCapRung(iceLap);
  // The lap the ramp stops on, as placeFlakes counts laps: rung is measured from
  // the first lap that is NOT flat, so the two differ by MELT_FLAT_LAPS - 1.
  const capLap = capRung + (MELT_FLAT_LAPS - 1);
  const lapDistance = buildLapDistance(track, trainer);
  const lapMetres = Math.max(...lapDistance);
  const drivenLapS = trainer.recording.frames.length / 120;
  const frames = trainer.recording.frames;
  const frameCount = frames.length;
  const flakesPerLap = flakesPerLapFor(drivenLapS);

  // Spread around HIS RECORDED LAP rather than around the sample array. The
  // recording is a complete, drivable lap on every map, so no flake can strand
  // itself on a fork leg nobody takes - and it puts them on the racing line by
  // construction, which is what makes a detour to one an actual decision.
  //
  // THE START LINE IS A REFILL TOO. Crossing it refreezes the cube completely,
  // so the things spaced around a lap are not the flakes - they are the GAPS
  // BETWEEN REFILLS, and there are one more of those than there are flakes:
  // line -> flake -> ... -> flake -> line. Placing n flakes at (i + 0.5)/n
  // ignored that and produced, for two flakes, gaps of 0.25 / 0.50 / 0.25: the
  // middle stretch twice as long as either end, the two beside the line nearly
  // free, and - once the jitter was widened - flakes landing at 7% of the lap,
  // metres from a refill you had just been given. Sharing the lap into n + 1
  // equal stretches puts every gap under the same pressure, which is the only
  // arrangement where moving a flake changes the difficulty rather than just
  // moving where the easy part is.
  function placeFlakes(lap: number): Flake[] {
    const out: Flake[] = [];
    // EVERY LAP PAST ICE IS THE ICE LAP AGAIN. Capping the melt rate was only a
    // third of it: the flakes also drift further off his line each lap
    // (offsetForLap) and are allowed nearer the wall each lap (marginForLap),
    // and the layout re-rolls its jitter every lap, handing out easier and
    // harder laps with no pattern. All of that is difficulty, and none of it
    // was capped, so the ladder's top rung was not actually the top.
    //
    // Clamped rather than frozen at construction because the ladder is per track
    // and this is the one place that needs to know: past `capLap` the layout, the
    // offsets, the wall margin and the gap budget are all the ones the ice lap
    // had. What is left climbing is the sky (see rampCapRung), which costs the
    // player nothing.
    //
    // The layout seed is clamped too, so those laps are IDENTICAL rather than
    // merely equivalent. Past ice the mode is an endurance hold, and a hold that
    // re-rolls its own layout is still handing out easier and harder laps - just
    // without a pattern to the mercy.
    const d = Math.min(lap, capLap);
    const idx = flakeFrames(d, flakesPerLap, frameCount, capRung);
    for (let i = 0; i < idx.length; i++) {
      // EVERY FLAKE OF LAP ONE IS A FREEBIE: exactly on his line, no offset, so
      // a player who only follows the road survives the lap. It was only the
      // first (the sentence teaching what a flake DOES), but the budget
      // arithmetic in MELT_FULL_S is in trainer seconds while a first-ever lap
      // runs 1.6-2.2x his pace - measured, the modal first run died at ~90% of
      // lap one having missed the second, offset flake, a 26-second first
      // impression ending in an empty medal strip. Lap one is now the tutorial
      // the freebie comment always claimed; lap two, where the 1.28x ramp
      // already bites and the offsets start, is the first real test. Collecting
      // is not invisible at zero offset the way the FLAKE_OFFSET_MIN block
      // fears, because the refill is announced (bar snap, freeze whoosh) - what
      // that block protects is laps whose flakes are meant to COST something,
      // and lap one is no longer one of them.
      const want = lap === 0 ? 0 : offsetForLap(d, hash01(d + 7, i), hash01(d + 19, i));
      pushAt(out, frames[idx[i]], want, d);
    }
    return out;
  }

  // One flake here, and its twin on the other branch if this is a fork.
  function pushAt(out: Flake[], f: { x: number; y: number; z: number }, want: number, lap: number) {
    out.push(placeFlake(track, f, want, lap));
    const twin = forkTwin(track, f);
    if (twin) out.push(placeFlake(track, twin, want, lap));
  }

  // One flake: his recorded position, shifted `want` metres across the road and
  // then clamped to leave WALL_MARGIN either side.
  //
  // THE SIDE IS CHOSEN, NOT DICTATED. `want`'s sign is only a preference. His
  // racing line hugs the wall through most corners, so an offset pushing into
  // that wall was clamped straight back onto his line - flakes measured 0.2m,
  // 0.4m and 1.3m from the line he drives, well inside the 3.2m pickup reach,
  // and free. Trying both sides and keeping whichever actually clears the reach
  // is what makes the minimum offset mean anything on a real road.
  //
  // The sample is found by a GLOBAL containing search, never by a hinted walk.
  // followTrackIndex only ever walks the path its hint is already on, so asking
  // it about a point a third of a lap from the last one lands on the wrong path
  // on the two forked maps - which is how an earlier version put a flake 80
  // metres off a 28-metre road. The search here is O(samples) and runs a
  // handful of times a lap.


  const state: SurvivalState = {
    melt: 0, meltRate: 1, heat: 0, lap: 0, flakes: placeFlakes(0), flakesLeft: flakesPerLap,
    elapsedMs: 0, metres: 0, over: false,
  };
  // Lap detection is done HERE, off the lap clock, not by lapFinish - which
  // refuses a lap driven untidily, correct for a leaderboard and wrong for a
  // mode where untidy laps are the norm.
  let prevAt = -1;
  // Where you are around this lap and the furthest you have ever been, both in
  // metres. See the block in step() for why two numbers are needed.
  let pos = 0;
  let reached = 0;
  let lapped = false;
  let collected = false;

  function startLap(lap: number) {
    state.lap = lap;
    pos = 0;
    reached = 0;
    state.melt = 0;
    state.flakes = placeFlakes(lap);
    state.flakesLeft = flakesPerLap;
  }

  return {
    state,

    step(player: PlayerState, dt: number, scale = 1) {
      if (state.over) return;
      state.elapsedMs += dt * 1000;

      const q = player.lastTrackQuery;
      if (q) {
        const at = lapDistance[q.index] ?? 0;
        // HOW FAR ROUND YOU HAVE GOT, INTEGRATED STEP BY STEP. Both scores hang
        // off this and both were exploitable: metres was odometer distance so
        // reversing ADDED to it, and any forward crossing counted a lap, so
        // shuttling the gate paid a refill each time - 8,881m and thirteen laps
        // without driving one.
        //
        // Reading the clock directly cannot fix it; the first attempt proved it.
        // The clock WRAPS, so reversing over the line teleports `at` from nearly
        // zero to nearly a full lap, which looks exactly like having gone round.
        // Only the step-by-step sum tells those apart: a wrap is recognised and
        // thrown away rather than counted.
        //
        // `pos` is where you are, which reversing pushes down. `reached` is the
        // furthest you have been, which nothing pushes down - so ground covered
        // twice is paid for once.
        if (prevAt >= 0) {
          const step = at - prevAt;
          const half = lapMetres * 0.5;
          if (step < -half) {
            // Forward over the line. A lap only counts if one was actually
            // driven; otherwise this is the gate being nudged, and the run
            // starts the lap again with its earnings intact.
            if (reached > lapMetres * LAP_MIN_PROGRESS) {
              startLap(state.lap + 1);
              lapped = true;
            }
            pos = 0;
          } else if (step > half) {
            pos = 0; // reversed over the line - you are behind it now
          } else {
            pos = Math.max(0, pos + step);
            reached = Math.max(reached, pos);
          }
        }
        prevAt = at;
      }
      // Whole laps behind you, plus the furthest into this one you have been.
      // Both already in metres, so there is no conversion to get wrong.
      state.metres = state.lap * lapMetres + reached;

      // Flat XZ distance: a flake hovering above the road should be catchable
      // from a bank or a crest without asking the player to judge height.
      for (const f of state.flakes) {
        if (f.taken) continue;
        const dx = player.x - f.x;
        const dz = player.z - f.z;
        if (dx * dx + dz * dz > (f.reach ? f.reach * f.reach : reachSq)) continue;
        f.taken = true;
        state.flakesLeft--;
        // A FULL refill, not a top-up. Partial credit turns every flake into
        // arithmetic mid-corner; full means the decision is simply whether the
        // detour is worth it, which is a decision you can make at speed.
        state.melt = 0;
        collected = true;
      }

      // NOT capped at ice. The ladder stops asking for anything past its top rung,
      // but the melt does not stop climbing - otherwise the run has no ending, and
      // measured, it had none: past ice every lap was identical and a clean driver
      // went round forever. What ice caps is the flake LAYOUT (placeFlakes), so
      // from there the refills stay put while the melt gains on them, and the lap
      // after ice is the first one they cannot cover.
      const rung = opts.flatMelt ? 0 : Math.max(0, state.lap - (MELT_FLAT_LAPS - 1));
      state.meltRate = rampRate(rung);
      // Clamped here rather than in the ramp: the sky has a hottest it can look,
      // and the melt has no fastest it can go.
      // Square-rooted, and that is not decoration. The rate ramps GEOMETRICALLY,
      // so a linear reading of it sits at 0.08 on lap two and 0.18 on lap three -
      // the sky would not visibly move until lap five, by which point most runs
      // are over. The curve front-loads the change so the second lap already
      // looks hotter than the first, which is when the player needs telling.
      state.heat = Math.min(1, Math.sqrt((state.meltRate - 1) / (MELT_RATE_MAX - 1)));
      state.melt += (dt / MELT_FULL_S) * state.meltRate * scale;
      if (state.melt >= 1) {
        state.melt = 1;
        state.over = true;
      }
    },

    takeLapped() {
      const was = lapped;
      lapped = false;
      return was;
    },

    takeCollected() {
      const was = collected;
      collected = false;
      return was;
    },

    reset() {
      startLap(0);
      state.meltRate = 1;
      state.heat = 0;
      state.elapsedMs = 0;
      state.metres = 0;
      state.over = false;
      prevAt = -1;
      pos = 0;
      reached = 0;
      lapped = false;
      collected = false;
    },
  };
}
