// lint-exempt:size stepPlayer is six numbered stages of one physics step - linear, and worse split.
// How the cube drives, in plain terms:
//
// The cube has a heading (where it points) and a velocity (where it moves).
// They are allowed to disagree - that disagreement is called slip, and a lot
// of slip is a slide/drift. Every physics step:
//
//   1. Steering rotates the heading.
//   2. Velocity is split into "along the heading" and "sideways".
//   3. The tires get one shared grip budget. Throttle, holding the curve,
//      and pulling the sideways part back to zero all draw from it - ask
//      for too much at once and everything weakens together.
//   4. Slopes push the cube, drag slows it, walls stop it, and the cube
//      sticks to the road surface.
//
// All of it is plain scalar math over PlayerState, advanced only in fixed
// PHYSICS_TIMESTEP steps - so identical inputs always produce identical
// runs (leaderboard fairness), and a server could re-run a submitted run
// to verify it. The THREE.js object is just a puppet: syncPlayerObject
// copies the state onto it for rendering and never feeds anything back.

import { glideOff, glideLimit } from './glide';
import { stepAir, settle, LOOSE } from './jump';
import type { Air, Touchdown } from './jump';
import {
  ACCELERATION,
  BRAKE_SCALE,
  MAX_SPEED,
  FRICTION,
  COAST_DRAG,
  ROTATION_SPEED,
  TURN_RAMP_SPEED,
  REVERSE_STEER_MIN_SPEED,
  COAST_ROTATION_MULTIPLIER,
  TIRE_GRIP_MAX,
  SLIP_PEAK_DEG,
  SLIP_FALLOFF_RATE,
  SLIP_FALLOFF_FLOOR,
  CENTRIPETAL_REFERENCE_SPEED,
  DRIFT_KICK_STRENGTH,
  DRIFT_KICK_ARM_TIME,
  DRIFT_KICK_MIN_LATERAL,
  DRIFT_ROTATION_MULTIPLIER,
  DRIFT_SLIP_PEAK_SCALE,
  DRIFT_CHARGE_TIME,
  DRIFT_RELEASE_TIME,
  DRIFT_TAP_CHARGE,
  DRIFT_KICK_FLOOR_SPEED,
  DRIFT_HELD_GRIP_SCALE,
  DRIFT_MAX_SLIP_DEG,
  DRIFT_SLIP_RECOVERY,
  DRIFT_SETTLE_FLOOR,
  DRIFT_BOOST_MIN_HOLD,
  DRIFT_BOOST_MIN_WORK,
  DRIFT_BOOST_PER_WORK,
  DRIFT_BOOST_MAX_S,
  DRIFT_BOOST_ACCEL,
  DRIFT_BOOST_HOLD_MIN_SPEED,
  SLOPE_FORCE,
  WALL_IMPACT_FRICTION,
  WALL_GRIND_FRICTION,
  PLAYER_SIZE,
} from '../core/constants';
import type { MapSystem, TrackQuery } from './map';
import type { MoveInput } from '../input/input';
import { lateralOffset } from './track';
import { lerp } from '../core/mathutil';

export type Start = { x: number; z: number; rotation: number };

// How far ahead (in world units) the slope under the cube is sampled.
const SLOPE_PROBE_DISTANCE = 1;

// All simulation state for the cube, in one plain struct.
export type PlayerState = {
  x: number;
  y: number;
  z: number;
  heading: number; // yaw in radians, same convention as Object3D.rotation.y
  vx: number;
  vz: number;
  // Drift bookkeeping: wasDrifting detects the key's press moment,
  // isSliding is the "a slide is in progress" state (it outlives the key),
  // driftCharge is how much drift is live, 0..1 (see stage 0), and
  // driftKickArmed is the time left for a straight-line press to catch its
  // steering input.
  wasDrifting: boolean;
  isSliding: boolean;
  driftCharge: number;
  driftKickArmed: number;
  // Seconds of committed sliding banked during the drift being held right now,
  // and the seconds of boost it bought when it ended. See constants.ts.
  driftWork: number;
  /** Seconds the button has been down this press - the commitment gate. */
  driftHeld: number;
  boost: number;
  /** ENDLESS ONLY (core/endlessrun.ts): the engine's push and the top speed, times this. Unset everywhere else, which is 1:
   * no lap, ghost or record is driven with it. */
  pace?: number;
  /** ENDLESS ONLY: walls turn the cube along them instead of stopping it (see the wall code in stepPlayer). Unset everywhere else. */
  glide?: boolean;
  /** ENDLESS ONLY (sim/jump.ts): in the air over the jump; seconds of a landing left, without steering; the landing just made, for the page to read. */
  air?: Air;
  landing?: number;
  touchdown?: Touchdown;
  // Wall contact from last step. The impact cost fires only on the first
  // frame of a contact, and grip is told not to push into a touched wall.
  touchingWall: boolean;
  wallNx: number;
  wallNz: number;
  lastTrackQuery: TrackQuery | null;
  // Transform as of the previous step - rendering blends between prev and
  // current so the fixed-rate sim looks smooth at any display refresh rate.
  prevX: number;
  prevY: number;
  prevZ: number;
  prevHeading: number;
};

export function createPlayerState(start: Start): PlayerState {
  const state: PlayerState = {
    x: 0,
    y: 0,
    z: 0,
    heading: 0,
    vx: 0,
    vz: 0,
    wasDrifting: false,
    isSliding: false,
    driftCharge: 0,
    driftKickArmed: 0,
    driftWork: 0,
    driftHeld: 0,
    boost: 0,
    touchingWall: false,
    wallNx: 0,
    wallNz: 0,
    lastTrackQuery: null,
    prevX: 0,
    prevY: 0,
    prevZ: 0,
    prevHeading: 0,
  };
  resetPlayerState(state, start);
  return state;
}

export function resetPlayerState(state: PlayerState, start: Start) {
  // y stays 0 here - the first step's ground-follow puts it on the road.
  state.x = start.x;
  state.y = 0;
  state.z = start.z;
  state.heading = start.rotation;
  state.vx = 0;
  state.vz = 0;
  state.wasDrifting = false;
  state.isSliding = false;
  state.driftCharge = 0;
  state.driftKickArmed = 0;
  state.driftWork = 0;
  state.driftHeld = 0;
  state.boost = 0;
  state.touchingWall = false;
  state.wallNx = 0;
  state.wallNz = 0;
  state.lastTrackQuery = null;
  state.air = state.landing = state.touchdown = undefined;
  snapPlayerPrev(state);
}

// Collapses the render-interpolation window so the cube draws exactly at
// the current state - used on reset and at the finish line.
export function snapPlayerPrev(state: PlayerState) {
  state.prevX = state.x;
  state.prevY = state.y;
  state.prevZ = state.z;
  state.prevHeading = state.heading;
}

// Grip available at a given slip angle, as a fraction of the full budget:
// full up to the peak, then falling off, never below the floor.
function gripFraction(slipDeg: number, slipPeakDeg: number): number {
  if (slipDeg <= slipPeakDeg) return 1;
  const over = slipDeg - slipPeakDeg;
  return Math.max(SLIP_FALLOFF_FLOOR, 1 - over * SLIP_FALLOFF_RATE);
}

// The drift charge after one step: builds while held, bleeds when not. Because
// the bleed starts from wherever the build got to, the length of a drift is the
// length of the press - see constants.ts for the latch this replaced.
function driftChargeAfter(charge: number, held: boolean, justPressed: boolean, dt: number): number {
  const next = held ? charge + dt / DRIFT_CHARGE_TIME : charge - dt / DRIFT_RELEASE_TIME;
  return Math.min(1, Math.max(justPressed ? DRIFT_TAP_CHARGE : 0, next));
}

// Pressed against a wall, grip must not "straighten" the cube by pushing
// velocity into the wall - the wall would just delete it, silently bleeding
// speed. Suppresses the into-wall part of the correction.
function wallSuppressed(request: number, state: PlayerState, rx: number, rz: number): number {
  if (!state.touchingWall || request === 0) return request;
  const sign = Math.sign(request);
  const intoWall = sign * rx * state.wallNx + sign * rz * state.wallNz;
  return intoWall > 0 ? request * Math.max(0, 1 - intoWall) : request;
}

// Holds the slide to DRIFT_MAX_SLIP_DEG by turning the sideways speed it sheds
// into forward speed rather than binning it. The heading sweeps at 2.2 rad/s
// while drifting, which manufactures sideways velocity every step; the old cap
// deleted all of it, so speed settled wherever throttle balanced the leak - 45
// m/s fell to 20 in two seconds and stuck, which is why a long corner could not
// be held on the drift.
function capSlip(vForward: number, vLateral: number): [number, number] {
  const maxLateral = Math.abs(vForward) * Math.tan((DRIFT_MAX_SLIP_DEG * Math.PI) / 180);
  if (Math.abs(vLateral) <= maxLateral) return [vForward, vLateral];
  const shed = vLateral * vLateral - maxLateral * maxLateral;
  const keep = vForward * vForward + shed * DRIFT_SLIP_RECOVERY;
  return [(vForward < 0 ? -1 : 1) * Math.sqrt(Math.max(0, keep)), Math.sign(vLateral) * maxLateral];
}

// The drift's steering bonus, damped by how sideways the cube already is: full
// at turn-in, down to DRIFT_SETTLE_FLOOR of it at the slip cap. This is the
// auto-counter-steer - see constants.ts for why it is not optional.
function driftYawScale(drift: number, slipDeg: number): number {
  const settle = 1 - Math.min(1, Math.max(0, slipDeg / DRIFT_MAX_SLIP_DEG));
  const eased = drift * (DRIFT_SETTLE_FLOOR + (1 - DRIFT_SETTLE_FLOOR) * settle);
  return lerp(1, DRIFT_ROTATION_MULTIPLIER, eased);
}

// What a finished drift is worth, in seconds of boost. Below the threshold it is
// worth nothing at all rather than a little - a mechanic that pays out for every
// twitch teaches players to twitch. Exported so the HUD gauge can read the reward
// the CURRENT drift has earned so far - max(boost, boostEarned(...)) fills the bar
// mid-drift and then lets it drain as `boost` is spent.
export function boostEarned(held: number, work: number): number {
  if (held < DRIFT_BOOST_MIN_HOLD || work < DRIFT_BOOST_MIN_WORK) return 0;
  return Math.min(DRIFT_BOOST_MAX_S, work * DRIFT_BOOST_PER_WORK);
}

// Opens the tab on a new drift and settles it on release. The reward is KEPT,
// not summed, when one drift ends while a previous boost is still running -
// otherwise a rhythm of short drifts stacks into permanent thrust.
function bankDrift(
  state: PlayerState,
  held: boolean,
  justPressed: boolean,
  justReleased: boolean,
  dt: number
): void {
  if (justPressed) {
    state.driftWork = 0;
    state.driftHeld = 0;
  }
  if (held) state.driftHeld += dt;
  if (!justReleased) return;
  state.boost = Math.max(state.boost, boostEarned(state.driftHeld, state.driftWork));
}

// Spends a running boost. It is tire grip returning, so it sits beside the slope
// push and outside the grip budget - and it only ever pushes FORWARD, so it can
// never help a spin along.
//
// BANKED UNTIL THE CUBE HOOKS UP. The reward is awarded the instant the button
// comes up, but the cube is still sideways then - so spending it there put the
// push into a slide that had not finished, drained the bar while nothing visibly
// happened, and on a small reward was over before the slide was. That is why the
// smallest drifts appeared to earn no contrail at all: render/contrail.ts starts
// its mist at exactly this moment (boost running, no longer sliding), and by the
// time it arrived there was no boost left to shed.
//
// Held instead, so the whole reward is spent on the exit: the bar sits full while
// the cube straightens, then drains as the mist flows and the push arrives. One
// moment instead of two, and the small ones survive to be seen.
function spendBoost(state: PlayerState, vForward: number, dt: number, speed: number): number {
  if (state.boost <= 0) return vForward;
  // Waiting for the exit - but only while there is one coming. See the speed
  // floor in constants.ts.
  if (state.isSliding && speed >= DRIFT_BOOST_HOLD_MIN_SPEED) return vForward;
  state.boost = Math.max(0, state.boost - dt);
  return vForward > 0 ? vForward + DRIFT_BOOST_ACCEL * dt : vForward;
}

// Advances the simulation by exactly dt seconds (always PHYSICS_TIMESTEP).
export function stepPlayer(state: PlayerState, mapSystem: MapSystem, moveInput: MoveInput, dt: number) {
  snapPlayerPrev(state);
  if (state.air) return stepAir(state, mapSystem, dt); // ENDLESS ONLY (sim/jump.ts): in the air nothing below runs
  const loose = state.landing ? ((moveInput = settle(state, moveInput, dt)), LOOSE) : 1; // and landing, it slides without steering. Unset, this is 1.

  const speed = Math.hypot(state.vx, state.vz);

  // --- 0. The drift charge ------------------------------------------------
  // How much drift is live, 0..1. Everything below scales by this rather than
  // by the button, so nothing outlives the input by more than the bleed.
  const driftJustPressed = moveInput.drift && !state.wasDrifting;
  const driftJustReleased = !moveInput.drift && state.wasDrifting;
  state.wasDrifting = moveInput.drift;
  bankDrift(state, moveInput.drift, driftJustPressed, driftJustReleased, dt);
  state.driftCharge = driftChargeAfter(state.driftCharge, moveInput.drift, driftJustPressed, dt);
  const drift = state.driftCharge;

  // --- 1. Steering rotates the heading -----------------------------------
  // Authority fades to zero at a standstill, drift steers harder (damped by how
  // sideways it already is), and lifting off steers harder still. Steering
  // inverts while actually travelling backwards, measured against the CURRENT
  // heading - the basis below is built after the rotation and cannot be reused.
  const turnAuthority = Math.min(speed / TURN_RAMP_SPEED, 1);
  const vForwardNow = state.vx * -Math.sin(state.heading) + state.vz * -Math.cos(state.heading);
  const vLateralNow = state.vx * Math.cos(state.heading) + state.vz * -Math.sin(state.heading);
  const slipNow = Math.atan2(Math.abs(vLateralNow), Math.abs(vForwardNow)) * (180 / Math.PI);
  const rotationSpeed = ROTATION_SPEED * driftYawScale(drift, slipNow) * (moveInput.forward <= 0 ? COAST_ROTATION_MULTIPLIER : 1);
  const steerSign = vForwardNow < -REVERSE_STEER_MIN_SPEED ? -1 : 1;
  state.heading += steerSign * moveInput.turn * rotationSpeed * turnAuthority * dt;

  // Heading basis vectors in the xz plane (matching Object3D.rotation.y):
  // forward = (-sin h, -cos h), right = (cos h, -sin h).
  const fx = -Math.sin(state.heading);
  const fz = -Math.cos(state.heading);
  const rx = Math.cos(state.heading);
  const rz = -Math.sin(state.heading);

  // --- 2. Read the road ---------------------------------------------------
  // Surface grip under the cube, and the slope a short distance ahead
  // (downhill pushes, uphill holds back - applied in stage 5).
  const surfaceQuery = mapSystem.query(state.x, state.z);
  const aheadQuery = mapSystem.query(state.x + fx * SLOPE_PROBE_DISTANCE, state.z + fz * SLOPE_PROBE_DISTANCE);
  const slopeGrade = (aheadQuery.groundHeight - surfaceQuery.groundHeight) / SLOPE_PROBE_DISTANCE;
  const slopeAccel = -slopeGrade * SLOPE_FORCE;

  // --- 3. Split velocity, work out the slip -------------------------------
  // The heading just rotated but velocity still points where it was going -
  // whatever ends up "sideways" relative to the new heading is the slip.
  const vForwardPrev = state.vx * fx + state.vz * fz;
  const vLateralBase = state.vx * rx + state.vz * rz;

  // Tapping the drift key kicks the tail out by a fraction of current
  // speed, in the direction the cube is already sliding or steering. Pressed
  // dead straight there's no direction yet, so the kick is ARMED instead and
  // fires as soon as steering (or any slip) picks a side within
  // DRIFT_KICK_ARM_TIME - drift-then-turn works, not just turn-then-drift.
  if (driftJustPressed) state.driftKickArmed = DRIFT_KICK_ARM_TIME;
  // Steering says which way to throw the tail; an already-meaningful slide is
  // the fallback. Tiny sideways noise (any curving track has it) must NOT count,
  // or the kick fires the moment drift is pressed on a straight and is spent
  // before the player ever turns in.
  const kickDir =
    moveInput.turn !== 0
      ? Math.sign(moveInput.turn)
      : Math.abs(vLateralBase) > DRIFT_KICK_MIN_LATERAL
        ? Math.sign(vLateralBase)
        : 0;
  const kickFires = state.driftKickArmed > 0 && kickDir !== 0;
  if (kickFires) {
    state.driftKickArmed = 0; // spent - only re-arms on the next press
  } else if (state.driftKickArmed > 0) {
    // Still held: stay armed indefinitely, so you can hold drift down a
    // straight and have it fire on turn-in. Released: decay over the grace.
    state.driftKickArmed = moveInput.drift
      ? DRIFT_KICK_ARM_TIME
      : Math.max(0, state.driftKickArmed - dt);
  }
  const kickSpeed = Math.max(speed, DRIFT_KICK_FLOOR_SPEED);
  const vLateralPrev = kickFires ? vLateralBase + kickDir * kickSpeed * DRIFT_KICK_STRENGTH : vLateralBase;

  const slipDeg = Math.atan2(Math.abs(vLateralPrev), Math.abs(vForwardPrev)) * (180 / Math.PI);

  // The charge lowers the grip peak, and nothing else does - the latch that
  // kept its own condition true is gone (see constants.ts).
  const slipPeakDeg = SLIP_PEAK_DEG * lerp(1, DRIFT_SLIP_PEAK_SCALE, drift);
  // For spray, trail and the slide sound: past the grip peak AS THE CHARGE HAS
  // REDEFINED IT. Drifting, the bar is at 3.5 degrees so the trail shows on the
  // kick itself; spent, it is back at 10, so the trail also cannot snap to
  // "gripped" while the cube is still visibly sideways.
  state.isSliding = slipDeg > slipPeakDeg;
  if (drift > 0 && state.isSliding) state.driftWork += dt * drift;

  // --- 4. The shared grip budget ------------------------------------------
  // Holding a curve costs grip like real cornering force (speed² × turn
  // rate), even with zero slip - so no turn is ever "free" at speed. What
  // remains is what throttle and slide-straightening get to share.
  const yawRate = Math.abs(moveInput.turn) * rotationSpeed * turnAuthority;
  const curvatureLoad = (speed * speed * yawRate) / CENTRIPETAL_REFERENCE_SPEED;
  const gripBudget = Math.max(
    0,
    TIRE_GRIP_MAX * gripFraction(slipDeg, slipPeakDeg) * surfaceQuery.grip - curvatureLoad
  );

  // Engine force fades to zero as forward speed approaches MAX_SPEED.
  // Braking (pushing against current motion) is never faded.
  const poweringForward =
    moveInput.forward !== 0 && (vForwardPrev === 0 || Math.sign(moveInput.forward) === Math.sign(vForwardPrev));
  const pace = state.pace ?? 1, topSpeed = MAX_SPEED * pace;
  const throttleCurve = poweringForward ? Math.max(0, 1 - Math.abs(vForwardPrev) / topSpeed) : 1;
  // Braking is asking to slow down while actually rolling FORWARD. Pressing
  // forward while rolling backwards opposes motion too, but it's throttle, not
  // brake - scaling it left ~0.6s of dead pedal when pulling out of a reverse.
  const braking = moveInput.forward < 0 && vForwardPrev > 0;

  // Throttle and the pull that straightens slides both request force from
  // the budget; if together they exceed it, both are scaled down equally.
  // (Summed rather than combined as a true force circle so that a large
  // cornering demand visibly eats into throttle - see git history.)
  // Braking gets only BRAKE_SCALE of the engine; everything else (powering,
  // reversing from a standstill, pulling out of a reverse) is full strength.
  const throttleRequest = moveInput.forward * ACCELERATION * pace * throttleCurve * (braking ? BRAKE_SCALE : 1);
  let lateralRequest =
    -Math.sign(vLateralPrev) * Math.min(Math.abs(vLateralPrev) / Math.max(dt, 1e-6), TIRE_GRIP_MAX);

  // Holding drift keeps the tires from clawing the slide back - without this
  // the slide dies in a fraction of a second however long the key is held.
  lateralRequest *= lerp(1, DRIFT_HELD_GRIP_SCALE, drift) * loose;

  lateralRequest = wallSuppressed(lateralRequest, state, rx, rz);
  const requestMag = Math.abs(throttleRequest) + Math.abs(lateralRequest);
  const budgetScale = requestMag > gripBudget ? gripBudget / requestMag : 1;

  // Straightening stops competing with throttle for the budget as the charge
  // dies. Sharing it is right DURING a drift; after one it means a slide you
  // stopped asking for is held open by the fact that you are still on the gas.
  const lateralScale = lerp(1, budgetScale, drift);
  let vForward = vForwardPrev + throttleRequest * budgetScale * dt;
  let vLateral = vLateralPrev + lateralRequest * lateralScale * dt;

  // --- 5. Slopes and drag -------------------------------------------------
  // Slope push is gravity, not tire force - it ignores the grip budget.
  vForward += slopeAccel * dt;
  vForward = spendBoost(state, vForward, dt, speed);

  // Sideways speed always decays. Forward speed is untouched while
  // powering (the MAX_SPEED fade governs it), brakes hard at FRICTION,
  // and merely glides at COAST_DRAG when the throttle is just released.
  // Holding drift unloads the tires sideways, so the sideways scrub eases off
  // too - otherwise it alone kills a held slide in well under a second.
  const lateralFriction = FRICTION * lerp(1, DRIFT_HELD_GRIP_SCALE, drift) * loose;
  vLateral *= Math.max(0, 1 - lateralFriction * dt);

  // Spin guard: a held drift can't slip past DRIFT_MAX_SLIP_DEG, so holding the
  // key through a corner settles into a deep-but-controlled slide instead of
  // spinning out. Only while held - a released slide can still run past it.
  // Capped by REDIRECTING the excess forward, not by deleting it - deleting it
  // was the drift's whole speed problem, see DRIFT_SLIP_RECOVERY.
  if (drift > 0) {
    [vForward, vLateral] = capSlip(vForward, vLateral);
  }
  if (!poweringForward) {
    // The brake drag is scaled like the engine push-back above - it dominates
    // braking at speed, so leaving it full would make BRAKE_SCALE cosmetic.
    const forwardDragRate = braking ? FRICTION * BRAKE_SCALE : COAST_DRAG;
    vForward *= Math.max(0, 1 - forwardDragRate * dt);
  }

  // Recombine into world velocity and cap at the hard ceiling.
  state.vx = fx * vForward + rx * vLateral;
  state.vz = fz * vForward + rz * vLateral;
  const newSpeed = Math.hypot(state.vx, state.vz);
  if (newSpeed > topSpeed) {
    const clampScale = topSpeed / newSpeed;
    state.vx *= clampScale;
    state.vz *= clampScale;
  }

  // --- 6. Move, hit walls, stick to the road ------------------------------
  state.x += state.vx * dt;
  state.z += state.vz * dt;

  let groundQuery = mapSystem.query(state.x, state.z);

  // The track edges are physical. Ending a step past the edge clamps the
  // cube back on, deletes the into-wall part of its velocity (the along-
  // wall part survives - wall-sliding is a real move), charges a one-off
  // impact cost scaled by how square-on the hit was, and applies a light
  // grind drag while touching.
  const sample = mapSystem.builtTrack.samples[groundQuery.index];
  const offset = lateralOffset(mapSystem.builtTrack, groundQuery.index, state.x, state.z);
  const limit = state.glide ? glideLimit(sample.width, Math.hypot(sample.right.x, sample.right.z), PLAYER_SIZE) : sample.width / 2 - PLAYER_SIZE / 2;
  // An edge marked "open" has no wall there (that part of the boundary sits
  // on more road, e.g. inside a hairpin) - the cube drives straight through.
  const edgeOpen = offset >= 0 ? sample.rightWallOpen : sample.leftWallOpen;
  let hitWall = Math.abs(offset) > limit;
  if (hitWall && edgeOpen) {
    // The covering fold can sit outside the query's hint window, so jump the
    // query to whichever pass contains the cube; if none does anymore, the
    // edge behaves as a wall after all - open edges never lead into the void.
    const adopted = mapSystem.reattach(state.x, state.z, state.y - PLAYER_SIZE / 2);
    if (adopted) {
      groundQuery = adopted;
      hitWall = false;
    }
  }
  if (hitWall) {
    const side = Math.sign(offset);
    // Outward wall normal in the xz plane. On banked sections the right
    // vector leans out of the plane, so its xz part is renormalized, and
    // excess offset is converted back to a distance with the same factor.
    const rightXZLen = Math.max(Math.hypot(sample.right.x, sample.right.z), 1e-6);
    const nx = (sample.right.x / rightXZLen) * side;
    const nz = (sample.right.z / rightXZLen) * side;
    const excess = Math.abs(offset) - limit;
    state.x -= nx * (excess / rightXZLen);
    state.z -= nz * (excess / rightXZLen);

    const vInto = state.vx * nx + state.vz * nz;
    if (state.glide) glideOff(state, nx, nz, sample.tangent.x, sample.tangent.z, dt);
    else if (vInto > 0) {
      const speedBefore = Math.hypot(state.vx, state.vz);
      state.vx -= nx * vInto;
      state.vz -= nz * vInto;
      if (!state.touchingWall) {
        const intoFrac = vInto / Math.max(speedBefore, 1e-6);
        const scrape = Math.max(0, 1 - WALL_IMPACT_FRICTION * intoFrac * intoFrac);
        state.vx *= scrape;
        state.vz *= scrape;
      }
    }

    const grind = state.glide ? 1 : Math.max(0, 1 - WALL_GRIND_FRICTION * dt);
    state.vx *= grind;
    state.vz *= grind;
    state.touchingWall = true;
    state.wallNx = nx;
    state.wallNz = nz;

    groundQuery = mapSystem.query(state.x, state.z);
  } else {
    state.touchingWall = false;
    state.wallNx = 0;
    state.wallNz = 0;
  }

  // Ground-follow: the cube always sits on the road surface.
  state.y = groundQuery.groundHeight + PLAYER_SIZE / 2;
  state.lastTrackQuery = groundQuery;
}

