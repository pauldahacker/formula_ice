// Adaptive render quality. CrazyGames requires smooth play on a 4GB Chromebook
// and we can't know the review hardware, so measure rather than sniff.
//
// Two hard-won rules live here. Degrade by RESOLUTION first and only drop the
// bloom as a last resort - and when it drops, main.ts disables just the bloom
// PASS and keeps the composer, because the old raw-render fallback changed the
// whole colour pipeline and the sky flipped to a different (much darker)
// palette whenever frames ran slow. And always allow RECOVERY: a transient
// stall (a screen recorder, a background tab, one bad GC) must not permanently
// downgrade the session. The step-down and step-up thresholds are far apart,
// so a machine sitting between them settles instead of oscillating.

// 0 = full res + bloom, 1 and 2 = progressively smaller render, 3 = no bloom.
export type QualityTier = 0 | 1 | 2 | 3;
export const MAX_TIER = 3;

// 20ms: anything under 50fps is worth helping. Being this sensitive is only safe
// because the first steps just shrink the render - the bloom, whose loss changes
// how the game LOOKS, is three step-downs away and needs sustained trouble.
const SLOW_FRAME = 1 / 50;
// These were both 120, and that made the ladder too slow to matter: window and
// grace are FRAME counts, so the phones that needed help - the ones at 20fps -
// paid 12 real seconds per step and ~40 seconds to reach tier 3, which is the
// whole CrazyGames QA window spent janking. Halved, a struggling device settles
// in a quarter of the time; the dead band below is still what prevents
// oscillation, and 36 slow frames (0.6 x 60) is still far more than any single
// hitch can produce. The seed below is the other half of the fix: most
// sessions now START where the last one settled and never ramp at all.
const WINDOW = 60; // frames per verdict - a hitch can't decide it
const STEP_DOWN_SHARE = 0.6; // most of the window has to be slow to give up quality
const STEP_UP_SHARE = 0.1; // and near-flawless to take it back - a wide dead band
const GRACE = 45; // frames ignored after any change, while the new tier settles

// The tier this device settled on, remembered across sessions and track
// changes - every track switch is a full page navigation, so without this the
// ramp restarted from full quality on every track a weak phone visited.
// Storage wrapped like every pref: private mode just means no memory.
const TIER_KEY = 'webcube.qualityTier';
function storedTier(): QualityTier | null {
  try {
    const v = Number(localStorage.getItem(TIER_KEY));
    return Number.isInteger(v) && v >= 0 && v <= MAX_TIER ? ((v | 0) as QualityTier) : null;
  } catch {
    return null;
  }
}
function storeTier(t: QualityTier): void {
  try {
    localStorage.setItem(TIER_KEY, String(t));
  } catch {
    // storage unavailable - the tier just won't persist
  }
}

// The tier this device is KNOWN to be, before any measuring: what one-shot
// boot decisions (prop density, render/scatter.ts) should read. Stored beats
// prior, exactly as the monitor itself starts.
export function deviceTier(): QualityTier {
  return storedTier() ?? priorTier();
}

// First-ever session on this device: a cautious prior instead of measuring from
// full quality. Only the clearly-weak combination steps down - a low-core or
// low-memory TOUCH device - because a wrong guess of 1 costs a strong phone two
// seconds of slightly-soft render before recovery, while a wrong guess of 0
// costs a weak one the whole first impression. deviceMemory is Chrome-only and
// undefined elsewhere; undefined comparisons are false, which is the right
// default (don't downgrade on no evidence).
function priorTier(): QualityTier {
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const weak =
    (navigator as { deviceMemory?: number }).deviceMemory !== undefined
      ? (navigator as { deviceMemory?: number }).deviceMemory! <= 4
      : navigator.hardwareConcurrency !== undefined && navigator.hardwareConcurrency <= 4;
  return coarse && weak ? 1 : 0;
}

export type QualityMonitor = {
  // Feed every rendered frame's delta in seconds; returns the new tier on a
  // change, else null.
  sample(delta: number): QualityTier | null;
  /** Where the ladder currently stands - at creation, the seed (stored tier,
   *  else the device prior). The caller applies this once at boot; onChange
   *  only fires on runtime changes, so a seeded start stays out of analytics. */
  tier(): QualityTier;
};

export function createQualityMonitor(onChange?: (tier: QualityTier) => void): QualityMonitor {
  let tier: QualityTier = storedTier() ?? priorTier();
  let frames = 0;
  let slow = 0;
  let grace = GRACE; // also skips the first frames, which include scene warm-up

  return {
    tier: () => tier,
    sample(delta: number): QualityTier | null {
      if (grace > 0) {
        grace--;
        return null;
      }
      frames++;
      if (delta > SLOW_FRAME) slow++;
      if (frames < WINDOW) return null;
      const share = slow / frames;
      frames = 0;
      slow = 0;

      const next =
        share >= STEP_DOWN_SHARE && tier < MAX_TIER
          ? ((tier + 1) as QualityTier)
          : share <= STEP_UP_SHARE && tier > 0
            ? ((tier - 1) as QualityTier)
            : tier;
      if (next === tier) return null;

      tier = next;
      grace = GRACE;
      storeTier(tier);
      onChange?.(tier);
      return tier;
    },
  };
}
