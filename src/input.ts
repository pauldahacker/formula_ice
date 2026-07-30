import { keyBindingsPref } from './controlprefs';
import type { KeyBindings } from './controlprefs';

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
let KEY_DRIFT = ['ShiftLeft', 'ShiftRight', 'Enter'];
let DRIVING_KEYS = [...KEY_FORWARD, ...KEY_BACK, ...KEY_LEFT, ...KEY_RIGHT, ...KEY_DRIFT];

// The first code of each list is the rebindable one (settings on the home
// page); arrows, labeled letters, right Shift and Enter stay fixed alternates.
export function applyKeyBindings(b: KeyBindings): void {
  KEY_FORWARD = [b.forward, 'ArrowUp', 'ch:w'];
  KEY_BACK = [b.back, 'ArrowDown', 'ch:s'];
  KEY_LEFT = [b.left, 'ArrowLeft', 'ch:a'];
  KEY_RIGHT = [b.right, 'ArrowRight', 'ch:d'];
  KEY_DRIFT = [b.drift, 'ShiftRight', 'Enter'];
  DRIVING_KEYS = [...KEY_FORWARD, ...KEY_BACK, ...KEY_LEFT, ...KEY_RIGHT, ...KEY_DRIFT];
}
applyKeyBindings(keyBindingsPref.get());

let touchActive = false;
// Armed by the first driving touch: mobile runs auto-accelerate (the stick only
// steers), so the run starts on first touch and full throttle is the neutral state.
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

// Touch controls: the left half of the screen is a floating joystick (drag to
// steer/accelerate), the right half is hold-to-drift. Each is tracked by its own
// finger id so you can steer and drift at the same time, one thumb each.
const JOYSTICK_RADIUS = 60;

let moveTouchId: number | null = null;
let driftTouchId: number | null = null;
let originX = 0;
let originY = 0;
let joystickEl: HTMLDivElement | null = null;
let knobEl: HTMLDivElement | null = null;

// Taps that land on a real UI control (menu buttons, name field, music widget)
// must pass through as normal clicks - we don't drive or preventDefault on those.
function isUiTarget(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest('button, input, a, select, label, .home');
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function ensureJoystickElements() {
  if (joystickEl) return;
  joystickEl = document.createElement('div');
  joystickEl.className = 'joystick-base';
  joystickEl.style.display = 'none';
  knobEl = document.createElement('div');
  knobEl.className = 'joystick-knob';
  joystickEl.appendChild(knobEl);
  document.body.appendChild(joystickEl);
}

function moveKnob(dx: number, dy: number) {
  if (!knobEl) return;
  knobEl.style.transform = `translate(${dx}px, ${dy}px)`;
}

function showJoystick(x: number, y: number) {
  ensureJoystickElements();
  if (!joystickEl) return;
  joystickEl.style.left = `${x - JOYSTICK_RADIUS}px`;
  joystickEl.style.top = `${y - JOYSTICK_RADIUS}px`;
  joystickEl.style.display = 'block';
  moveKnob(0, 0);
}

function hideJoystick() {
  if (!joystickEl) return;
  joystickEl.style.display = 'none';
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
      showJoystick(originX, originY);
      // A resting thumb is neutral, and neutral means straight at full throttle.
      moveInput.forward = 1;
      moveInput.turn = 0;
      engaged = true;
    } else if (!onLeftHalf && driftTouchId === null) {
      driftTouchId = touch.identifier;
      engaged = true;
    }
  }
  if (!engaged) return;
  touchDriving = true;
  updateFromKeys();
  e.preventDefault();
}

function handleTouchMove(e: TouchEvent) {
  const touch = findTouch(e.touches, moveTouchId);
  if (!touch) return;
  const dx = clamp(touch.clientX - originX, -JOYSTICK_RADIUS, JOYSTICK_RADIUS);
  const dy = clamp(touch.clientY - originY, -JOYSTICK_RADIUS, JOYSTICK_RADIUS);
  moveInput.turn = clamp(-dx / JOYSTICK_RADIUS, -1, 1);
  // Steering-only stick: throttle is automatic, at full PC-parity strength.
  // Pulling down eases off - coasting at half-radius, then a gentle brake
  // (BRAKE_SCALE keeps it soft) ramping to full reverse for wall escapes.
  moveInput.forward = dy > 0 ? clamp(1 - (2 * dy) / JOYSTICK_RADIUS, -1, 1) : 1;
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
      moveInput.forward = touchDriving ? 1 : 0;
      moveInput.turn = 0;
      hideJoystick();
      handled = true;
    } else if (id === driftTouchId) {
      driftTouchId = null;
      handled = true;
    }
  }
  if (!handled) return;
  updateFromKeys();
}

// Disarm auto-accelerate (on race restart) so the run starts on the next input.
export function resetAutoDrive() {
  touchDriving = false;
  keyArmed = false;
  if (!touchActive) updateFromKeys();
}

if ('ontouchstart' in globalThis) {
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
