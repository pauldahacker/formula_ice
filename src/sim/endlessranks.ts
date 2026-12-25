// ENDLESS'S RANKS (Paul, 2026-12-25: "build the ranks now"; the lines are his: 0, 5,000, 15,000, 40,000, 80,000, and
// 120,000 for Blizzard, with Avalanche put in under it the same day). A rank is read off THE BEST SCORE EVER MADE, so it is never lost and a bad run costs nothing; there is
// nothing to save and nothing to send. Not Grand Prix's ladder (sim/raceladder.ts), which has icicles; only the names are shared.
// Pure, tested. The badges are drawn by scripts/makeranks.mjs.
export type RankId = 'snowflake' | 'frost' | 'ice' | 'glacier' | 'avalanche' | 'blizzard';
export type Rank = { id: RankId; name: string; from: number };
/** Lowest first. */
export const RANKS: Rank[] = [
  { id: 'snowflake', name: 'Snowflake', from: 0 },
  { id: 'frost', name: 'Frost', from: 5000 },
  { id: 'ice', name: 'Ice', from: 15000 },
  { id: 'glacier', name: 'Glacier', from: 40000 },
  { id: 'avalanche', name: 'Avalanche', from: 80000 },
  { id: 'blizzard', name: 'Blizzard', from: 120000 },
];
/** `next`: null at the top. `share`: the best score out of the one the next rank asks, 0 to 1, as the words beside the bar say it; 1 at the top. */
export type Standing = { rank: Rank; index: number; next: Rank | null; share: number };
export function standingOf(best: number): Standing {
  const score = Math.max(0, Math.round(best) || 0);
  const index = RANKS.filter((r) => score >= r.from).length - 1, rank = RANKS[index], next = RANKS[index + 1] ?? null;
  return { rank, index, next, share: next ? score / next.from : 1 };
}
