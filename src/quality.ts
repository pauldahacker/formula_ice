// Adaptive render quality. CrazyGames requires smooth play on a 4GB Chromebook
// and we can't know the review hardware, so measure rather than sniff: step down
// when frames are consistently slow, never step back up (oscillating quality
// reads worse than a stable low tier). main.ts owns what each tier means.

// 0 = full post-processing, 1 = post at reduced resolution, 2 = no post at all.
export type QualityTier = 0 | 1 | 2;

const SLOW_FRAME = 0.02; // 20ms, i.e. under ~50fps
const WINDOW = 90; // frames per verdict, ~1.5s at 60fps
const SLOW_SHARE = 0.5; // step down when this fraction of the window was slow
const GRACE = 60; // frames ignored after a change, while the new tier settles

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
      if (tier >= 2) return null; // nothing left to drop
      frames++;
      if (delta > SLOW_FRAME) slow++;
      if (frames < WINDOW) return null;
      const share = slow / frames;
      frames = 0;
      slow = 0;
      if (share < SLOW_SHARE) return null;
      tier = (tier + 1) as QualityTier;
      grace = GRACE;
      onChange?.(tier);
      return tier;
    },
  };
}
