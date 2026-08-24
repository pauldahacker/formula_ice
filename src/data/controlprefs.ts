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

// Whether this player has ever drifted, on any track, in any session. The hint
// is for someone who has not found the control; once they have, replaying it is
// noise over the road. Persisted, so Monday's lesson is not repeated on Tuesday.
const DRIFTED_KEY = 'webcube.hasDrifted';

export const hasDriftedPref = { get: () => read(DRIFTED_KEY), set: (on: boolean) => write(DRIFTED_KEY, on) };

// ...and once more for survival, a different lesson. In time trial drift makes
// you faster and a player who never finds it still finishes laps; in survival it
// is how you reach a flake parked against the wall, so not finding it is how a
// run ends. Separate, so a veteran is still told once on their first survival
// run - and never again.
const DRIFTED_SURVIVAL_KEY = 'webcube.hasDriftedSurvival';

export const hasDriftedSurvivalPref = { get: () => read(DRIFTED_SURVIVAL_KEY), set: (on: boolean) => write(DRIFTED_SURVIVAL_KEY, on) };

// Same discipline for pause, where the full board, the rival picker and the way
// to another track all live - a player who never finds it finds none of them.
// A convenience rather than a mechanic, so it waits, then never asks twice.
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

// The best medal a player has been SHOWN on a track, which is not the same as the
// best they hold. The celebration is owed on the difference between the two.
//
// Per track, because medals are: gold on one map says nothing about another, and
// a single global "last celebrated" would swallow every medal after the first.
//
// Stored as the tier string rather than a rank, so the value in storage still
// means something when read by hand, and an unknown string (a tier renamed, a
// corrupted write) simply falls back to "nothing shown yet" - which shows one
// celebration too many rather than swallowing one, the right way round to fail.
const MEDAL_SHOWN_KEY = 'webcube.medalShown.';

export const medalShownPref = {
  get(mapUrl: string): string | null {
    try {
      return localStorage.getItem(MEDAL_SHOWN_KEY + mapUrl);
    } catch {
      return null;
    }
  },
  set(mapUrl: string, tier: string): void {
    try {
      localStorage.setItem(MEDAL_SHOWN_KEY + mapUrl, tier);
    } catch {
      // No storage: the celebration may replay on a later visit. Harmless, and
      // better than not showing it at all.
    }
  },
};

// --- Visit-scoped state (sessionStorage, not localStorage) -----------------
//
// Which lessons this VISIT has already fired. It was a plain variable inside
// init(), which meant it died on every page load - and openTrack() navigates, so
// changing track silently started the sequence over and replayed every lesson.
// Measured on the playtime view, a typical play spans 1.7-1.9 page loads, so that
// was most of a session's lessons arriving twice.
//
// sessionStorage rather than localStorage because a visit is exactly what it
// models: per tab, gone when the tab closes. Persisted, a lesson shown yesterday
// would never be shown again to someone coming back to a game they have forgotten.
//
// A companion visit-driving-time counter lived here while the lessons ran off a
// stopwatch. They are paced by lap count now, so it went with them.
const VISIT_HINTS_KEY = 'webcube.visitHintsFired';

function readSession(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null; // storage unavailable - the visit just won't carry across pages
  }
}

function writeSession(key: string, value: string): void {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // as above: degrades to the old per-page behaviour rather than breaking
  }
}

// The one-shot lessons already shown this visit. Needed even though each has its
// own lifetime pref: hasPausedPref is only set when the player actually PAUSES, so
// without this the pause hint would re-fire on every track change, forever - each
// new page starts its own lap count and would reach lap 2 again.
export const visitHintsFired = {
  has(name: string): boolean {
    return (readSession(VISIT_HINTS_KEY) ?? '').split(',').includes(name);
  },
  add(name: string): void {
    const fired = (readSession(VISIT_HINTS_KEY) ?? '').split(',').filter(Boolean);
    if (!fired.includes(name)) writeSession(VISIT_HINTS_KEY, [...fired, name].join(','));
  },
  clear(): void {
    writeSession(VISIT_HINTS_KEY, '');
  },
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

// Human label for a key code, for the settings rows and the controls hint. Shows
// the PHYSICAL position's QWERTY letter; on AZERTY the cap under the player's
// finger differs, which is exactly why bindings use codes.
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
