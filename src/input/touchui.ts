// The on-screen furniture for touch driving: the floating joystick, its knob,
// and the dim DRIFT tab on the right edge. Construction and placement only -
// touch.ts owns the gestures and decides when any of this moves.
//
// Nothing here is a real event target. Both elements are pointer-events: none
// and are hit-tested by geometry in touch.ts, because as real targets they would
// swallow the very gestures they advertise.
import { JOYSTICK_RADIUS } from './touchconst';

let joystickEl: HTMLDivElement | null = null;
let knobEl: HTMLDivElement | null = null;
let driftPadEl: HTMLDivElement | null = null;

export const driftMarker = {
  hold: (on: boolean) => driftPadEl?.classList.toggle('held', on),
};

// Parked in the lower-left when idle rather than hidden. A stick that only
// exists once you already guessed to touch there teaches nobody it's a stick;
// a dim one sitting in the thumb's resting spot is self-explanatory. It still
// floats to wherever the thumb actually lands, which beats a fixed pivot.
// Tried centred in the steering half: it sat in the middle of the view, blocked
// the road, and read as an obstacle rather than a control - a thumb rests in the
// corner, so that is where the ring belongs.
const JOYSTICK_HOME_X = 96;
const JOYSTICK_HOME_Y = 96;

export function ensureJoystickElements() {
  if (joystickEl) return;
  joystickEl = document.createElement('div');
  joystickEl.className = 'joystick-base idle';
  knobEl = document.createElement('div');
  knobEl.className = 'joystick-knob';
  joystickEl.appendChild(knobEl);
  document.body.appendChild(joystickEl);
  parkJoystick();
}

export function parkJoystick() {
  if (!joystickEl) return;
  // env(), not a measured number: on an iPhone in landscape the notch sits over
  // this corner, and the parked ring has to clear it. Zero on every other device.
  joystickEl.style.left = `calc(${JOYSTICK_HOME_X - JOYSTICK_RADIUS}px + var(--safe-l))`;
  // Not lifted for the home bar, which is drawn in the last 13px: the ring ends 34px up, and lifted it stood under its own label.
  joystickEl.style.top = `${globalThis.innerHeight - JOYSTICK_HOME_Y - JOYSTICK_RADIUS}px`;
  joystickEl.classList.add('idle');
  joystickEl.classList.remove('coasting');
  moveKnob(0);
}

// A dim permanent marker for the drift half, on the same argument the parked
// joystick is built on: a control that only exists once you guessed to touch
// there teaches nobody. Drift was the one touch control with no resting visual -
// it was advertised by a single flash of the hint plate, and hasDrifted is a
// lifetime pref, so a player who missed that flash was never told again.
export function ensureDriftPad() {
  if (driftPadEl) return;
  driftPadEl = document.createElement('div');
  driftPadEl.className = 'drift-pad';
  driftPadEl.textContent = 'DRIFT';
  document.body.appendChild(driftPadEl);
}

export function moveKnob(dx: number, dy = 0) {
  if (!knobEl) return;
  knobEl.style.transform = `translate(${dx}px, ${dy}px)`;
}

// Always dead under the thumb. Nudging it clear of the speed gauge was tried and
// reverted: a far-left drag drew the ring 120px right of the finger, which reads
// far worse than the overlap it avoided - the gauge moved out of this half instead.
export function showJoystick(x: number, y: number) {
  ensureJoystickElements();
  if (!joystickEl) return;
  joystickEl.style.left = `${x - JOYSTICK_RADIUS}px`;
  joystickEl.style.top = `${y - JOYSTICK_RADIUS}px`;
  joystickEl.classList.remove('idle');
  moveKnob(0);
}

// Back to the parked spot rather than gone, so it stays discoverable.
export function hideJoystick() {
  parkJoystick();
}


// Both controls are on screen from the start - they have to be findable before
// they can be used. CSS hides them outside gameplay.
export function ensureTouchUi(): void {
  ensureDriftPad();
  ensureJoystickElements();
}

export function repark(): void {
  parkJoystick();
}

// The knob's coast glow: the one band on the stick worth confirming, since the
// deadzone widens with steering and moves it.
export function joystickCoasting(on: boolean): void {
  joystickEl?.classList.toggle('coasting', on);
}
