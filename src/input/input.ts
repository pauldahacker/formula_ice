import { keyBindingsPref } from '../data/controlprefs';
import type { KeyBindings } from '../data/controlprefs';

export type MoveInput = {
  forward: number; // -1..1
  turn: number; // -1..1
  drift: boolean;
};

export const moveInput: MoveInput = { forward: 0, turn: 0, drift: false };

// Keys are matched BOTH by KeyboardEvent.code (physical position, prefixed
// bare - so WASD-position keys work labeled ZQSD on AZERTY, per CrazyGames'
// layout guideline) AND by the typed character ('ch:' prefix - so players who
// learned the LABELED w/a/s/d keys on a non-QWERTY layout keep their hands).
// The two never collide: a key matches by its own code or its own character.
const keys: Record<string, boolean> = {};
let KEY_FORWARD = ['KeyW', 'ArrowUp', 'ch:w'];
let KEY_BACK = ['KeyS', 'ArrowDown', 'ch:s'];
let KEY_LEFT = ['KeyA', 'ArrowLeft', 'ch:a'];
let KEY_RIGHT = ['KeyD', 'ArrowRight', 'ch:d'];
// Space drifts, it does not pause: players kept reaching for it mid-corner as
// the handbrake every other driving game puts there. Pause moved to Esc/P.
let KEY_DRIFT = ['Space', 'ShiftLeft', 'ShiftRight', 'Enter'];
let DRIVING_KEYS = [...KEY_FORWARD, ...KEY_BACK, ...KEY_LEFT, ...KEY_RIGHT, ...KEY_DRIFT];

// The first code of each list is the rebindable one (settings on the home page);
// arrows, labeled letters, both Shifts and Enter stay fixed alternates - so a
// player who rebinds drift off Space still has the Shift they may have learned.
export function applyKeyBindings(b: KeyBindings): void {
  KEY_FORWARD = [b.forward, 'ArrowUp', 'ch:w'];
  KEY_BACK = [b.back, 'ArrowDown', 'ch:s'];
  KEY_LEFT = [b.left, 'ArrowLeft', 'ch:a'];
  KEY_RIGHT = [b.right, 'ArrowRight', 'ch:d'];
  KEY_DRIFT = [b.drift, 'ShiftLeft', 'ShiftRight', 'Enter'];
  DRIVING_KEYS = [...KEY_FORWARD, ...KEY_BACK, ...KEY_LEFT, ...KEY_RIGHT, ...KEY_DRIFT];
}
applyKeyBindings(keyBindingsPref.get());

let touchActive = false;
// Armed by the first driving touch: full throttle is the neutral state on touch,
// so the run starts on first contact and the stick eases off from there.
let touchDriving = false;
// PC opt-in equivalent (pause-menu toggle): when the pref is on, the first
// driving key arms constant throttle. Keys still override - S still brakes.
let keyAutoAccel = false;
let keyArmed = false;

export function setKeyAutoAccel(on: boolean) {
  keyAutoAccel = on;
  if (!on) keyArmed = false;
  if (!touchActive) updateFromKeys();
}

function isDown(names: string[]): boolean {
  return names.some((name) => keys[name]);
}

function updateFromKeys() {
  // Drift is a modifier, not a movement axis: it's active from either the
  // keyboard drift keys or a finger held on the right half of the screen.
  moveInput.drift = isDown(KEY_DRIFT) || driftTouchId !== null;
  if (touchActive) return;
  const keyForward = (isDown(KEY_FORWARD) ? 1 : 0) - (isDown(KEY_BACK) ? 1 : 0);
  // Under auto-accelerate neutral means full throttle; keys can still override.
  const auto = touchDriving || (keyAutoAccel && keyArmed);
  moveInput.forward = auto && keyForward === 0 ? 1 : keyForward;
  moveInput.turn = (isDown(KEY_LEFT) ? 1 : 0) - (isDown(KEY_RIGHT) ? 1 : 0);
}

// Single-character keys arrive uppercased while Shift is held (e.key 'W' not
// 'w'), which would break steering during a Shift-drift - lowercase them.
function charKey(key: string): string {
  return 'ch:' + (key.length === 1 ? key.toLowerCase() : key);
}

globalThis.addEventListener('keydown', (e) => {
  keys[e.code] = true;
  keys[charKey(e.key)] = true;
  if (keyAutoAccel && (DRIVING_KEYS.includes(e.code) || DRIVING_KEYS.includes(charKey(e.key)))) keyArmed = true;
  updateFromKeys();
});
globalThis.addEventListener('keyup', (e) => {
  keys[e.code] = false;
  keys[charKey(e.key)] = false;
  updateFromKeys();
});

// Touch controls: the left half is a floating joystick (steer + throttle), the
// right half is hold-to-drift with a brake pad inside it. Each is tracked by its
// own finger id so steering, drifting and braking can overlap, one thumb each.
//
// The stick carries throttle on Y again, but behind a deadzone that widens with
// steering angle. Horizontal-only was tried and reverted: it forced
// auto-accelerate, and auto-accelerate can only produce forward 1 or -1, which
// makes forward = 0 unreachable - so mobile lost lift-off oversteer entirely
// (COAST_ROTATION_MULTIPLIER keys off `forward <= 0`). Raw dy was the real
// culprit, not Y itself: a thumb pivots in an arc, so hard lock delivered
// (-0.9, -0.3) and braked without being asked. The deadzone fixes that directly.
// Reverse is the bottom of the stick's own travel. It used to be a separate pad
// in the bottom-right corner, on the reasoning that escaping a wall should be one
// deliberate press rather than a stick pulled to its limit - but that corner is
// where a right thumb rests in landscape, and the entire right half is
// hold-to-drift, so the pad turned the most natural drift grip on a phone into a
// reverse at the moment drift matters most. One control fewer, and the half it
// was carved out of goes back to meaning one thing.
const JOYSTICK_RADIUS = 60;
// Downward travel ignored before the throttle reacts at all, as a fraction of
// the radius, plus how much more is demanded at full steering lock.
const STICK_LIFT_DEADZONE = 0.2;
const STICK_LIFT_TURN_GUARD = 0.3;
// Floor of the stick's throttle range, and deliberately NOT full reverse even
// though the pad that used to own full reverse is gone. -0.4 is enough to get
// unstuck: reversing from a standstill has vForward 0, so `poweringForward` is
// true and `braking` is false (player.ts), which means it draws 40% of
// ACCELERATION at full strength - no brake scaling, no top-speed fade. Deepening
// it to -1 was tried and reverted: the reverse band is only the last ~9px of
// stick travel, so overshooting the coast plateau mid-corner would have snapped
// the cube into full reverse - the same accidental input the pad was removed for,
// moved onto the steering thumb.
const STICK_LIFT_FLOOR = -0.4;
// Where the coast plateau (forward = 0) starts and ends, as a fraction of the
// throttle travel left after the deadzone.
const COAST_FROM = 0.45;
const COAST_TO = 0.82;

let moveTouchId: number | null = null;
let driftTouchId: number | null = null;
let originX = 0;
let originY = 0;
// The stick's own throttle demand, kept apart from moveInput.forward so the
// brake pad can override it without the next stick event clobbering the pad.
let stickForward = 1;
let joystickEl: HTMLDivElement | null = null;
let knobEl: HTMLDivElement | null = null;
let driftPadEl: HTMLDivElement | null = null;

// Taps that land on a real UI control (menu buttons, name field, music widget)
// must pass through as normal clicks - we don't drive or preventDefault on those.
function isUiTarget(target: EventTarget | null): boolean {
  // Overlays count as UI wholesale: while one is up the driving handler must
  // keep its hands off, or a drag on the pause board starts the joystick and
  // preventDefault kills the scroll that was actually being asked for.
  // .leaderboard.full is the pre-race board with pickable rows - a tap there is
  // choosing a rival, not starting a drift. Only the grown board: the two-row
  // HUD during a lap must stay transparent to the drift half beneath it.
  return (
    target instanceof Element &&
    !!target.closest(
      'button, input, a, select, label, .home, .pause, .settings, .legal, .leaderboard.full'
    )
  );
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

// Parked in the lower-left when idle rather than hidden. A stick that only
// exists once you already guessed to touch there teaches nobody it's a stick;
// a dim one sitting in the thumb's resting spot is self-explanatory. It still
// floats to wherever the thumb actually lands, which beats a fixed pivot.
// Tried centred in the steering half: it sat in the middle of the view, blocked
// the road, and read as an obstacle rather than a control - a thumb rests in the
// corner, so that is where the ring belongs.
const JOYSTICK_HOME_X = 96;
const JOYSTICK_HOME_Y = 96;

function ensureJoystickElements() {
  if (joystickEl) return;
  joystickEl = document.createElement('div');
  joystickEl.className = 'joystick-base idle';
  knobEl = document.createElement('div');
  knobEl.className = 'joystick-knob';
  joystickEl.appendChild(knobEl);
  document.body.appendChild(joystickEl);
  parkJoystick();
}

function parkJoystick() {
  if (!joystickEl) return;
  // env(), not a measured number: on an iPhone in landscape the notch sits over
  // this corner, and the parked ring has to clear it. Zero on every other device.
  joystickEl.style.left = `calc(${JOYSTICK_HOME_X - JOYSTICK_RADIUS}px + env(safe-area-inset-left, 0px))`;
  joystickEl.style.top = `calc(${globalThis.innerHeight - JOYSTICK_HOME_Y - JOYSTICK_RADIUS}px - env(safe-area-inset-bottom, 0px))`;
  joystickEl.classList.add('idle');
  joystickEl.classList.remove('coasting');
  moveKnob(0);
}

// A dim permanent marker for the drift half, on the same argument the parked
// joystick is built on: a control that only exists once you guessed to touch
// there teaches nobody. Drift was the one touch control with no resting visual -
// it was advertised by a single flash of the hint plate, and hasDrifted is a
// lifetime pref, so a player who missed that flash was never told again.
function ensureDriftPad() {
  if (driftPadEl) return;
  driftPadEl = document.createElement('div');
  driftPadEl.className = 'drift-pad';
  driftPadEl.textContent = 'DRIFT';
  document.body.appendChild(driftPadEl);
}

function moveKnob(dx: number, dy = 0) {
  if (!knobEl) return;
  knobEl.style.transform = `translate(${dx}px, ${dy}px)`;
}

// Always dead under the thumb. Nudging it clear of the speed gauge was tried and
// reverted: a far-left drag drew the ring 120px right of the finger, which reads
// far worse than the overlap it avoided - the gauge moved out of this half instead.
function showJoystick(x: number, y: number) {
  ensureJoystickElements();
  if (!joystickEl) return;
  joystickEl.style.left = `${x - JOYSTICK_RADIUS}px`;
  joystickEl.style.top = `${y - JOYSTICK_RADIUS}px`;
  joystickEl.classList.remove('idle');
  moveKnob(0);
}

// Back to the parked spot rather than gone, so it stays discoverable.
function hideJoystick() {
  parkJoystick();
}

function findTouch(list: TouchList, id: number | null): Touch | null {
  if (id === null) return null;
  for (let i = 0; i < list.length; i++) {
    if (list[i].identifier === id) return list[i];
  }
  return null;
}

function handleTouchStart(e: TouchEvent) {
  // Ignore touches that begin on a UI control so its tap/click still fires.
  if (isUiTarget(e.target)) return;
  let engaged = false;
  for (let i = 0; i < e.changedTouches.length; i++) {
    const touch = e.changedTouches[i];
    const onLeftHalf = touch.clientX < globalThis.innerWidth / 2;
    if (onLeftHalf && moveTouchId === null) {
      moveTouchId = touch.identifier;
      touchActive = true;
      originX = touch.clientX;
      originY = touch.clientY;
      stickForward = 1; // a resting thumb is full throttle, straight ahead
      showJoystick(touch.clientX, touch.clientY);
      moveInput.turn = 0;
      engaged = true;
    } else if (!onLeftHalf && driftTouchId === null) {
      driftTouchId = touch.identifier;
      driftPadEl?.classList.add('held');
      engaged = true;
    }
  }
  if (!engaged) return;
  touchDriving = true;
  applyTouchThrottle();
  updateFromKeys();
  e.preventDefault();
}

// One place decides the throttle: the stick's own demand while a thumb is on it,
// then auto-accelerate. There used to be a REVERSE pad ahead of both, carved out
// of the drift half's bottom-right corner - removed, because that corner is
// where a right thumb rests in landscape and the whole right half is
// hold-to-drift, so the most natural drift grip on a phone produced a reverse
// instead, mid-corner, at speed. The stick reaches full reverse on its own
// (STICK_LIFT_FLOOR), which is all the pad was ever for.
function applyTouchThrottle() {
  if (moveTouchId !== null) moveInput.forward = stickForward;
  else moveInput.forward = touchDriving ? 1 : 0;
}

function handleTouchMove(e: TouchEvent) {
  const touch = findTouch(e.touches, moveTouchId);
  if (!touch) return;
  const dx = clamp(touch.clientX - originX, -JOYSTICK_RADIUS, JOYSTICK_RADIUS);
  const dy = clamp(touch.clientY - originY, -JOYSTICK_RADIUS, JOYSTICK_RADIUS);
  const turn = clamp(-dx / JOYSTICK_RADIUS, -1, 1);
  moveInput.turn = turn;

  // Vertical travel eases off the throttle, but only past a deadzone that GROWS
  // with steering angle. A thumb pivots in an arc, so hard lock is exactly when
  // stray downward travel appears - at full lock it now takes most of the stick
  // to register, while a straight-line lift responds almost immediately.
  // Auto-accelerate can only ever produce 1 or -1, which puts forward = 0 out of
  // reach entirely; COAST_ROTATION_MULTIPLIER keys off `forward <= 0`, so that
  // cost mobile players lift-off oversteer altogether.
  const dead = (STICK_LIFT_DEADZONE + STICK_LIFT_TURN_GUARD * Math.abs(turn)) * JOYSTICK_RADIUS;
  const travel = Math.max(0, dy - dead) / Math.max(1, JOYSTICK_RADIUS - dead);
  // Three bands, not one ramp: throttle eases to zero, then a COAST PLATEAU wide
  // enough to hold without hunting for it, then a short tail into a light brake.
  // A single linear ramp made coast a knife-edge the thumb slid straight past,
  // which would have wasted the whole point of restoring the axis.
  if (travel < COAST_FROM) stickForward = 1 - travel / COAST_FROM;
  else if (travel <= COAST_TO) stickForward = 0;
  else stickForward = ((travel - COAST_TO) / (1 - COAST_TO)) * STICK_LIFT_FLOOR;
  stickForward = clamp(stickForward, STICK_LIFT_FLOOR, 1);
  applyTouchThrottle();
  // The ring paints the zones; the knob only confirms the coast band, whose
  // position shifts with steering as the deadzone widens.
  joystickEl?.classList.toggle('coasting', Math.abs(stickForward) <= 0.02);
  moveKnob(dx, dy);
  e.preventDefault();
}

function handleTouchEnd(e: TouchEvent) {
  let handled = false;
  for (let i = 0; i < e.changedTouches.length; i++) {
    const id = e.changedTouches[i].identifier;
    if (id === moveTouchId) {
      moveTouchId = null;
      touchActive = false;
      // Lifting the steering thumb keeps the cube accelerating straight.
      stickForward = 1;
      moveInput.turn = 0;
      hideJoystick();
      handled = true;
    } else if (id === driftTouchId) {
      driftTouchId = null;
      driftPadEl?.classList.remove('held');
      handled = true;
    }
  }
  if (!handled) return;
  applyTouchThrottle();
  updateFromKeys();
}

// Disarm auto-accelerate (on race restart) so the run starts on the next input.
export function resetAutoDrive() {
  touchDriving = false;
  keyArmed = false;
  // A restart mid-drift would otherwise leave the marker stuck lit.
  driftTouchId = null;
  driftPadEl?.classList.remove('held');
  if (!touchActive) updateFromKeys();
}

if ('ontouchstart' in globalThis) {
  // Both controls are on screen from the start - they have to be findable
  // before they can be used. CSS hides them outside gameplay.
  ensureDriftPad();
  ensureJoystickElements();
  // The parked position is measured off the viewport, so it has to follow a
  // rotation or a browser-chrome resize.
  globalThis.addEventListener('resize', () => {
    if (moveTouchId === null) parkJoystick();
  });
  globalThis.addEventListener('touchstart', handleTouchStart, { passive: false });
  globalThis.addEventListener('touchmove', handleTouchMove, { passive: false });
  globalThis.addEventListener('touchend', handleTouchEnd, { passive: false });
  globalThis.addEventListener('touchcancel', handleTouchEnd, { passive: false });
  // iOS Safari honours neither user-scalable=no nor touch-action here, so the
  // pinch that steering + drifting looks like has to be refused outright.
  for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
    globalThis.addEventListener(type, (e) => e.preventDefault(), { passive: false });
  }
}
