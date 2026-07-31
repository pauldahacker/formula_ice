// Adaptive render quality. CrazyGames requires smooth play on a 4GB Chromebook
// and we can't know the review hardware, so measure rather than sniff.
//
// Two hard-won rules live here. Degrade by RESOLUTION first and only drop the
// bloom as a last resort - switching post-processing off is a visible change of
// art direction, not a quality setting, and it made the aurora look like a
// different (much darker) sky. And always allow RECOVERY: a transient stall (a
// screen recorder, a background tab, one bad GC) must not permanently downgrade
// the session. The step-down and step-up thresholds are far apart, so a machine
// sitting between them settles instead of oscillating.

// 0 = full res + bloom, 1 and 2 = progressively smaller render, 3 = no post.
export type QualityTier = 0 | 1 | 2 | 3;
export const MAX_TIER = 3;

// 20ms: anything under 50fps is worth helping. Being this sensitive is only safe
// because the first steps just shrink the render - the bloom, whose loss changes
// how the game LOOKS, is three step-downs away and needs sustained trouble.
const SLOW_FRAME = 1 / 50;
const WINDOW = 120; // frames per verdict, ~2s at 60fps - a hitch can't decide it
const STEP_DOWN_SHARE = 0.6; // most of the window has to be slow to give up quality
const STEP_UP_SHARE = 0.1; // and near-flawless to take it back - a wide dead band
const GRACE = 120; // frames ignored after any change, while the new tier settles

export type QualityMonitor = {
  // Feed every rendered frame's delta in seconds; returns the new tier on a
  // change, else null.
  sample(delta: number): QualityTier | null;
};

export function createQualityMonitor(onChange?: (tier: QualityTier) => void): QualityMonitor {
  let tier: QualityTier = 0;
  let frames = 0;
  let slow = 0;
  let grace = GRACE; // also skips the first frames, which include scene warm-up

  return {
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
      onChange?.(tier);
      return tier;
    },
  };
}
