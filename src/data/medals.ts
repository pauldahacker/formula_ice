// Medal targets are DERIVED, never designed: bronze/silver/gold come from the
// live leaderboard's time distribution, so the community calibrates each map,
// and "ice" is the author's own best. Maps stay maps - no level design debt.

export type MedalTier = 'bronze' | 'silver' | 'gold' | 'ice';
export type MedalTargets = { bronze: number; silver: number; gold: number; ice?: number };

export const MEDAL_ORDER: MedalTier[] = ['bronze', 'silver', 'gold', 'ice'];

// Boards smaller than this can't give stable percentiles; seed from the
// author time instead (or show nothing when there's no author time either).
const MIN_BOARD_SIZE = 10;

// Percentile position per tier: bronze = median, silver = top 40%, gold = top 15%.
const TIER_PERCENTILE = { bronze: 0.5, silver: 0.4, gold: 0.15 };
// Author-seeded fallback multipliers for young boards.
const TIER_AUTHOR_SCALE = { bronze: 1.5, silver: 1.25, gold: 1.1 };

// `times` is the board's time_ms column, ascending. Returns null when there is
// nothing to derive from - callers hide medal UI entirely in that case.
// `explicit` (tracks.ts) wins outright: a track whose ladder is authored by hand
// ignores the board, so the tiers can be placed against the trainer rather than
// against whoever happens to have played.
export function computeTargets(
  times: number[],
  authorTimeMs?: number,
  explicit?: MedalTargets
): MedalTargets | null {
  if (explicit) return explicit;
  if (times.length >= MIN_BOARD_SIZE) {
    const at = (p: number) => times[Math.floor(p * (times.length - 1))];
    return {
      bronze: at(TIER_PERCENTILE.bronze),
      silver: at(TIER_PERCENTILE.silver),
      gold: at(TIER_PERCENTILE.gold),
      ice: authorTimeMs,
    };
  }
  if (authorTimeMs) {
    return {
      bronze: Math.round(authorTimeMs * TIER_AUTHOR_SCALE.bronze),
      silver: Math.round(authorTimeMs * TIER_AUTHOR_SCALE.silver),
      gold: Math.round(authorTimeMs * TIER_AUTHOR_SCALE.gold),
      ice: authorTimeMs,
    };
  }
  return null;
}

// Best tier a time earns, or null for none.
export function medalFor(timeMs: number, targets: MedalTargets): MedalTier | null {
  if (targets.ice && timeMs <= targets.ice) return 'ice';
  if (timeMs <= targets.gold) return 'gold';
  if (timeMs <= targets.silver) return 'silver';
  if (timeMs <= targets.bronze) return 'bronze';
  return null;
}

// The next unbeaten target above `timeMs` (null time = nothing beaten yet).
export function nextTarget(
  timeMs: number | null,
  targets: MedalTargets
): { tier: MedalTier; ms: number } | null {
  const current = timeMs === null ? null : medalFor(timeMs, targets);
  const start = current === null ? 0 : MEDAL_ORDER.indexOf(current) + 1;
  for (let i = start; i < MEDAL_ORDER.length; i++) {
    const tier = MEDAL_ORDER[i];
    const ms = targets[tier];
    if (ms) return { tier, ms };
  }
  return null;
}
