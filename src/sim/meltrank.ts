// The melt race's rule, by rank. Split from meltrace.ts, which is the rule's
// shape; this is how hard it bites, and for whom.
import { DEFAULT_RULE } from './meltrace';
import type { MeltRaceRule } from './meltrace';

// THE MELT EASES IN WITH THE RANKS (Paul, 2026-09-18). At one rule for everyone,
// leading cost x1.6 from the first race - and with packs now drawn to be beaten
// (sim/racepace.ts) a good newcomer leads from the first corner, so the mode's
// first lesson was a bar emptying in 12.5s for driving well. A Snowflake's bar now
// lasts 28.6s in the pack and 22.9s in front; every rank tightens both a little,
// and the top is still gentler than the old rule was for anyone: 20s, and 13.8s
// leading. "A bit more challenging", not a different game. By rank HELD, like the
// table and the melt-outs. Drafting is the same at every rank: it is the skill.
const RANK_MELT = [
  { rate: 0.7, leadScale: 1.25 },
  { rate: 0.78, leadScale: 1.3 },
  { rate: 0.86, leadScale: 1.35 },
  { rate: 0.93, leadScale: 1.4 },
  { rate: 1, leadScale: 1.45 },
];
export const ruleForRank = (rank: number): MeltRaceRule => ({ ...DEFAULT_RULE, ...RANK_MELT[Math.max(0, Math.min(RANK_MELT.length - 1, rank))] });
