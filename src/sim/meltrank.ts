// The melt race's rule, by rank. Split from meltrace.ts, which is the rule's
// shape; this is how hard it bites, and for whom.
import { DEFAULT_RULE } from './meltrace';
import type { MeltRaceRule } from './meltrace';

// THE MELT EASES IN WITH THE RANKS (Paul, 2026-09-18). At one rule for everyone,
// leading cost x1.6 from the first race - and with packs now drawn to be beaten
// (sim/racepace.ts) a good newcomer leads from the first corner, so the mode's
// first lesson was a bar emptying in 12.5s for driving well. A Snowflake's bar then
// lasted 28.6s in the pack and 22.9s in front, and every rank tightened both a
// little (the numbers have moved since: see below). By rank HELD, like the table
// and the melt-outs. Drafting is the same at every rank: it is the skill.
//
// FROM ICE UP IT HAS TO BE FELT (Paul, 2026-11-27: "more noticeable, more difficult
// but not impossible"). With a row every ~3s at a fast driver's pace, the old top
// rule cost a clean leader a fifth of the bar between refills: the ice never fell
// under half and the mode's one resource was scenery. Ice, Glacier and Blizzard now
// melt 16%, 29% and 40% faster (20s/14.8s, 16.7s/11.9s, 14.3s/9.9s in the pack and
// leading) AND meet a refill less often (`rowEveryS`, sim/raceflakes.ts, in seconds
// of a racing lap), so a Blizzard leader spends about a third of the bar per gap and
// two thirds for a missed row. The first try spaced the rows on the trainer's lap
// and left flakes 1.8m wide on 20m roads: Glacier on Bumpy Slide was "too hard"
// (Paul, a day later), fast recorded laps melting on every track. Fixed in the rows
// (their spacing and their reach), not here: the rates stood.
//
// THE CLIMB TOO, A STEP (Paul, the same day, after driving it: "the first two ranks
// are still too easy"). They had been left alone because 8 of 86 newcomers already
// melted in their first race. Snowflake 0.7 to 0.85 and Frost 0.78 to 0.93, over the
// same dense rows: 23.5s/18.8s and 21.5s/16.5s. What it costs, on recorded laps that
// were NOT driven for flakes (pessimistic: a racer aims): slow laps (19s+) in the
// pack still never melt, lowest ice 53% to 43%; the same laps LEADING go from 0 melts
// in 20 to 4. At rate 1 it was 3 in 20 in the pack and 7 leading, which is where
// this stops. If newcomer melt-outs climb on the metrics page, this is the dial.
const RANK_MELT = [
  { rate: 0.85, leadScale: 1.25, rowEveryS: 3 },
  { rate: 0.93, leadScale: 1.3, rowEveryS: 3 },
  { rate: 1, leadScale: 1.35, rowEveryS: 3.6 },
  { rate: 1.2, leadScale: 1.4, rowEveryS: 3.6 },
  { rate: 1.4, leadScale: 1.45, rowEveryS: 3.6 },
];
// A PLAYER'S FIRST TWO RACES KEEP THE GENTLE RATE (Paul, 2026-11-27). The step above
// is for someone who has learned what the flakes are for; the first race is where a
// newcomer decides whether to stay, and one in eleven already melted in it at 0.7.
// `races` is the ladder's own count (a finish or a melt, not a quit), so a newcomer
// who melts in race one gets one more at this rate. Only the rate: the rows and the
// lead cost are the rank's. A veteran seeded at Frost starts on Frost's old rate.
export const FIRST_RACES = 2;
const FIRST_RACE_RATE = [0.7, 0.78];
export const ruleForRank = (rank: number, races = Infinity): MeltRaceRule => {
  const i = Math.max(0, Math.min(RANK_MELT.length - 1, rank));
  const gentle = races < FIRST_RACES ? FIRST_RACE_RATE[i] : undefined;
  return { ...DEFAULT_RULE, ...RANK_MELT[i], rate: gentle ?? RANK_MELT[i].rate };
};
