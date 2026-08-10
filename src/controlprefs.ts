// Persisted control preferences, same wrapper discipline as audioprefs:
// storage can be unavailable (private mode) without crashing input handling.
const AUTO_ACCEL_KEY = 'webcube.autoAccel';

function read(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}
function write(key: string, on: boolean): void {
  try {
    localStorage.setItem(key, on ? '1' : '0');
  } catch {
    // storage unavailable - the preference just won't persist
  }
}

export const autoAccelPref = { get: () => read(AUTO_ACCEL_KEY), set: (on: boolean) => write(AUTO_ACCEL_KEY, on) };

// Whether this player has ever drifted, on any track, in any session. The mid-lap
// drift hint exists for someone who hasn't found the control yet; once they have,
// replaying it every lap is noise over the road. Persisted rather than kept per
// session so a player who learned it on Monday isn't taught it again on Tuesday.
const DRIFTED_KEY = 'webcube.hasDrifted';

export const hasDriftedPref = { get: () => read(DRIFTED_KEY), set: (on: boolean) => write(DRIFTED_KEY, on) };

// Same discipline for pause. Pause is where the full board, the rival picker and
// the way to another track all live, so a player who never finds it never finds
// any of them - but it's a convenience, not a mechanic, so the hint waits until
// they've settled in and then never asks twice.
const PAUSED_KEY = 'webcube.hasPaused';

export const hasPausedPref = { get: () => read(PAUSED_KEY), set: (on: boolean) => write(PAUSED_KEY, on) };

// Whether the lift-off lesson has been shown. Note what this does NOT track:
// whether the player has ever lifted. That was the first cut, and it was wrong -
// almost everyone comes off the throttle by accident within a lap or two
// (braking, a crash, simply letting go), and none of that teaches them that
// coasting turns the nose in harder (COAST_ROTATION_MULTIPLIER, constants.ts).
// Gating on it meant the lesson reached practically nobody. So the hint goes to
// every keyboard player once, and this is only what stops it repeating.
const LIFT_HINT_KEY = 'webcube.liftHintSeen';

export const liftHintSeenPref = {
  get: () => read(LIFT_HINT_KEY),
  set: (on: boolean) => write(LIFT_HINT_KEY, on),
};

// Rebindable primary key per action, stored as KeyboardEvent.code (physical
// position - layout-independent, so WASD is ZQSD on AZERTY automatically).
// Arrows, right Shift and Enter stay fixed alternates in input.ts.
export type KeyBindings = { forward: string; back: string; left: string; right: string; drift: string };
export const DEFAULT_BINDINGS: KeyBindings = {
  forward: 'KeyW',
  back: 'KeyS',
  left: 'KeyA',
  right: 'KeyD',
  // Space, not Shift: it's the handbrake every driving game trains you to reach
  // for, it's the one key the thumb has free while the left hand holds WASD, and
  // repeated taps on it can't trip Windows' Sticky Keys the way Shift can.
  drift: 'Space',
};
const BINDINGS_KEY = 'webcube.keyBindings';

export const keyBindingsPref = {
  get(): KeyBindings {
    try {
      const raw = localStorage.getItem(BINDINGS_KEY);
      if (!raw) return { ...DEFAULT_BINDINGS };
      const b = { ...DEFAULT_BINDINGS, ...JSON.parse(raw) };
      // Bindings saved before the e.code switch stored characters ('w') -
      // silently fall back to defaults rather than half-working keys.
      const legacy = Object.values(b).some((v) => typeof v !== 'string' || v.length === 1 || v === 'Shift');
      return legacy ? { ...DEFAULT_BINDINGS } : b;
    } catch {
      return { ...DEFAULT_BINDINGS };
    }
  },
  set(b: KeyBindings): void {
    try {
      localStorage.setItem(BINDINGS_KEY, JSON.stringify(b));
    } catch {
      // storage unavailable - the preference just won't persist
    }
  },
};

// Human label for a key code, for the settings rows and the controls hint.
// Note: shows the PHYSICAL position's QWERTY letter; on AZERTY the cap under
// the player's finger differs, which is exactly why bindings use codes.
export function keyLabel(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  const named: Record<string, string> = {
    ArrowUp: '↑',
    ArrowDown: '↓',
    ArrowLeft: '←',
    ArrowRight: '→',
    ShiftLeft: 'Shift',
    ShiftRight: 'Shift',
    ControlLeft: 'Ctrl',
    ControlRight: 'Ctrl',
    AltLeft: 'Alt',
    AltRight: 'Alt',
    Space: 'Space',
    Enter: 'Enter',
    Escape: 'Esc',
  };
  return named[code] ?? code;
}
