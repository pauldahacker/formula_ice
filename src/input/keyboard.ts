// Keyboard driving: bindings, the held-key map, and the recompute that turns
// them into moveInput. Also owns the recompute itself, because it is the only
// thing that reads every input source at once - touch.ts calls in here after
// changing anything.
import { keyBindingsPref } from '../data/controlprefs';
import type { KeyBindings } from '../data/controlprefs';
import { moveInput, touchState } from './shared';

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


// Armed by the first driving touch: full throttle is the neutral state on touch,
// so the run starts on first contact and the stick eases off from there.
// PC opt-in equivalent (pause-menu toggle): when the pref is on, the first
// driving key arms constant throttle. Keys still override - S still brakes.
let keyAutoAccel = false;
let keyArmed = false;

export function setKeyAutoAccel(on: boolean) {
  keyAutoAccel = on;
  if (!on) keyArmed = false;
  if (!touchState.active) updateFromKeys();
}


function isDown(names: string[]): boolean {
  return names.some((name) => keys[name]);
}

export function updateFromKeys() {
  // Drift is a modifier, not a movement axis: it's active from either the
  // keyboard drift keys or a finger held on the right half of the screen.
  moveInput.drift = isDown(KEY_DRIFT) || touchState.driftHeld;
  if (touchState.active) return;
  const keyForward = (isDown(KEY_FORWARD) ? 1 : 0) - (isDown(KEY_BACK) ? 1 : 0);
  // Under auto-accelerate neutral means full throttle; keys can still override.
  const auto = touchState.driving || (keyAutoAccel && keyArmed);
  moveInput.forward = auto && keyForward === 0 ? 1 : keyForward;
  moveInput.turn = (isDown(KEY_LEFT) ? 1 : 0) - (isDown(KEY_RIGHT) ? 1 : 0);
}

// Single-character keys arrive uppercased while Shift is held (e.key 'W' not
// 'w'), which would break steering during a Shift-drift - lowercase them.
function charKey(key: string): string {
  return 'ch:' + (key.length === 1 ? key.toLowerCase() : key);
}

// A KEY WHOSE RELEASE NEVER REACHES THE PAGE IS HELD FOR EVER (Paul, 2026-12-25: Cmd+Shift+5 to record, and the cube drifted
// at every turn: the Mac's recorder had taken the Shift's release). So: leaving the window lets go of everything, a shortcut
// with Cmd is not driving, and Shift is only down while the browser itself says so on the next key.
function letGo(): void {
  for (const k of Object.keys(keys)) keys[k] = false;
  updateFromKeys();
}
const cmdDrives = () => DRIVING_KEYS.some((k) => k.startsWith('Meta')); // someone may have bound it

globalThis.addEventListener('blur', letGo);
globalThis.addEventListener('keydown', (e) => {
  if (e.metaKey && !cmdDrives()) return letGo();
  if (!e.shiftKey) keys.ShiftLeft = keys.ShiftRight = false;
  keys[e.code] = true;
  keys[charKey(e.key)] = true;
  if (keyAutoAccel && (DRIVING_KEYS.includes(e.code) || DRIVING_KEYS.includes(charKey(e.key)))) keyArmed = true;
  updateFromKeys();
});
globalThis.addEventListener('keyup', (e) => {
  keys[e.code] = false;
  keys[charKey(e.key)] = false;
  if (!e.shiftKey) keys.ShiftLeft = keys.ShiftRight = false;
  updateFromKeys();
});


// Disarm the PC auto-accelerate latch so a restart waits for a fresh keypress.
export function resetKeyArm(): void {
  keyArmed = false;
}
