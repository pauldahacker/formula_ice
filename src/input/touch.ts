// lint-exempt:size one control surface, roughly a third rationale comments kept beside the constants they explain.
// Touch driving: a floating joystick on the left half for steering and throttle,
// and the whole right half as hold-to-drift, marked by a dim edge tab.
import { moveInput, touchState } from './shared';
import { updateFromKeys } from './keyboard';
import { JOYSTICK_RADIUS } from './touchconst';
import {
  ensureTouchUi,
  repark,
  showJoystick,
  hideJoystick,
  moveKnob,
  joystickCoasting,
  driftMarker,
} from './touchui';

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
      touchState.active = true;
      originX = touch.clientX;
      originY = touch.clientY;
      stickForward = 1; // a resting thumb is full throttle, straight ahead
      showJoystick(touch.clientX, touch.clientY);
      moveInput.turn = 0;
      engaged = true;
    } else if (!onLeftHalf && driftTouchId === null) {
      driftTouchId = touch.identifier;
      driftMarker.hold(true);
      touchState.driftHeld = true;
      engaged = true;
    }
  }
  if (!engaged) return;
  touchState.driving = true;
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
  else moveInput.forward = touchState.driving ? 1 : 0;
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
  joystickCoasting(Math.abs(stickForward) <= 0.02);
  moveKnob(dx, dy);
  e.preventDefault();
}

function handleTouchEnd(e: TouchEvent) {
  let handled = false;
  for (let i = 0; i < e.changedTouches.length; i++) {
    const id = e.changedTouches[i].identifier;
    if (id === moveTouchId) {
      moveTouchId = null;
      touchState.active = false;
      // Lifting the steering thumb keeps the cube accelerating straight.
      stickForward = 1;
      moveInput.turn = 0;
      hideJoystick();
      handled = true;
    } else if (id === driftTouchId) {
      driftTouchId = null;
      touchState.driftHeld = false;
      driftMarker.hold(false);
      handled = true;
    }
  }
  if (!handled) return;
  applyTouchThrottle();
  updateFromKeys();
}

// Disarm auto-accelerate (on race restart) so the run starts on the next input.

// Clear touch's contribution on a race restart: the run must wait for fresh
// input rather than inherit last lap's throttle, and a restart mid-drift would
// otherwise leave the marker lit.
export function resetTouchDrive(): void {
  touchState.driving = false;
  touchState.driftHeld = false;
  driftTouchId = null;
  driftMarker.hold(false);
}

if ('ontouchstart' in globalThis) {
  // Both controls are on screen from the start - they have to be findable
  // before they can be used. CSS hides them outside gameplay.
  ensureTouchUi();
  // The parked position is measured off the viewport, so it has to follow a
  // rotation or a browser-chrome resize.
  globalThis.addEventListener('resize', () => {
    if (moveTouchId === null) repark();
  });
  globalThis.addEventListener('touchstart', handleTouchStart, { passive: false });
  globalThis.addEventListener('touchmove', handleTouchMove, { passive: false });
  globalThis.addEventListener('touchend', handleTouchEnd, { passive: false });
  globalThis.addEventListener('touchcancel', handleTouchEnd, { passive: false });
  // iOS Safari honours neither user-scalable=no nor touch-action here, so the
  // pinch that steering + drifting looks like has to be refused outright.
  // AND SO DOES EVERY TOUCH ON THE ROAD, ours or not (Paul, 2026-12-25, on itch: steering and drifting "make the phone think
  // you are zooming in"). The two handlers above refuse only the fingers they drive with: a right thumb landing just left of the
  // middle, a third finger, or the drift finger sliding alone went on to Safari, which zoomed or dragged the page around the game.
  // A press on a button is let through, or it would not click; a second finger's MOVE never is, wherever it lies.
  const refuse = (e: TouchEvent) => {
    if (e.cancelable && (!isUiTarget(e.target) || (e.type === 'touchmove' && e.touches.length > 1))) e.preventDefault();
  };
  globalThis.addEventListener('touchstart', refuse, { passive: false });
  globalThis.addEventListener('touchmove', refuse, { passive: false });
  for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
    globalThis.addEventListener(type, (e) => e.preventDefault(), { passive: false });
  }
}
