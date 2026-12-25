// The melt race's rating ladder. Pure: the page stores it, the tests drive it.
//
// ICICLES ARE THE PACE OF THE PACK YOU ARE GIVEN. Every opponent is a recorded lap
// with a known place on the board: a rate of 0.35 means "race the laps that 65% of
// the board beat", fetched at percentile 1 - rate (net/ghostfield.ts). Shown as a
// rank and points (rating x 1000).
//
// TWO ZONES (Paul, 2026-09-21; sim/racepace.ts has the argument).
//   THE CLIMB - Snowflake, Frost, Ice: finish in the top three and the table pays
//   and the next pack is a little faster; finish lower, melt or quit and nothing
//   moves - the SAME pack again, a boss fight you can retry. Nothing is ever lost.
//   RANKED - Glacier and Blizzard: the whole table, losses and all, a new pack every
//   race. "For higher ranked players, icicles become stupid if you can never lose
//   them" (Paul): the players who get here are the ones who want something at stake.
// A RANK, ONCE REACHED, IS NEVER LOST in either zone: icicles stop at its line.
//
// MAPS OPEN ON RANKS (sim/racetracks.ts, Paul 2026-12-04): Frost two, Ice two more,
// Glacier the last. `peak` is still kept - the highest icicle count ever reached.
//
// MEDALS PER TRACK, time trial's theme in race terms (Paul): finish 3rd for
// bronze, 2nd for silver, 1st for gold. Each track keeps its best.

import { START_EASE, EASE_STEP, EASE_MAX, FAILS_PER_EASE, PACK_CEILING, marginBonus, topTaper } from './racepace';
import { mapOpen, finishedOf } from './racetracks';
import { statsAfter } from './racestats';
import type { TrackStats } from './racestats';

export type RaceMedal = 'bronze' | 'silver' | 'gold';
export const RACE_MEDALS: { tier: RaceMedal; place: number }[] = [
  { tier: 'bronze', place: 3 },
  { tier: 'silver', place: 2 },
  { tier: 'gold', place: 1 },
];
const medalRank = (m: RaceMedal | null | undefined) => (m ? RACE_MEDALS.findIndex((x) => x.tier === m) : -1);
export const medalForFinish = (position: number, dnf: boolean): RaceMedal | null =>
  dnf ? null : (RACE_MEDALS.find((x) => x.place === position)?.tier ?? null);

/** `peak`: the highest rating ever reached - what unlocks read. `medals`: each track's best. `tier`: the rank held (heldRank). */
export type Ladder = { rating: number; medals: Record<string, RaceMedal>; races: number; peak?: number; tier?: number; /** Misses in a row against the pack in front of them, and how much slower the next is drawn for it (racepace.ts). */ fails?: number; ease?: number; /** Per track url (sim/racestats.ts). */ tracks?: Record<string, TrackStats>; /** Icicles a veteran was placed at (racepace.ts seededLadder). */ seed?: number; /** Races driven to the line. */ finished?: number; /** Tracks an older unlock rule had opened, kept (racetracks.ts legacyKept). */ kept?: number };

export const START_RATING = 0.2; // the icicles everyone starts with; the first pack is racepace.ts START_PACE
// ICICLES BY FINISH, as a curve over the field rather than a straight line
// (Paul: it should vary a lot by position). A win is worth far more than a
// podium and the middle barely moves. Read at the finisher's share of the field
// (1st = 0, last = 1) and interpolated, so a big field uses the same shape.
export const RACE_FIELD = 6;
// A guard, not the top: past the fastest pack every gain is worth less (racepace.ts topTaper).
export const CEILING = 2;

// THE HIGHER THE RANK, THE LESS A PLACE PAYS AND THE MORE IT COSTS (Paul,
// 2026-09-18; Brawl Stars' showdown table is the model). One table for everyone
// was positive almost everywhere: placing at random it paid +27 a race. The
// rating is the pace of the pack you are given, so every player rose until the
// packs were too fast for them - simulated on the real track2 board, players of
// every skill settled at an average place of 5.5, in the last two 9 races in 10.
// By rank instead: generous at the bottom, so a newcomer climbs and a melt is
// cheap (-15); thinner every rank up; and at Blizzard the back of the field and
// a melt cost more than a podium pays. Fourth is +15 for a Snowflake, -5 at
// Glacier, -10 at Blizzard.
//
// THE NUMBERS ARE PAUL'S (2026-09-18), every one. `pays`: icicles for 1st .. 6th.
// `melt`: melting out, worse than last at every rank. The rank is the one the
// race STARTED in. A WIN IS 100 IN SNOWFLAKE AND FROST (were 80, 70; Paul 2026-12-04:
// "win first race -> go to frost ... win next 2 races -> enough for Ice").
export const TIERS = [
  { name: 'Snowflake', from: 0, pays: [100, 50, 25, 15, 0, -5], melt: -15 },
  { name: 'Frost', from: 0.3, pays: [100, 40, 20, 5, -5, -10], melt: -30 },
  { name: 'Ice', from: 0.5, pays: [60, 35, 15, 0, -10, -20], melt: -50 },
  { name: 'Glacier', from: 0.7, pays: [50, 30, 10, -5, -20, -35], melt: -70 },
  { name: 'Blizzard', from: 0.85, pays: [40, 25, 5, -10, -35, -55], melt: -100 },
] as const;

export const freshLadder = (): Ladder => ({ rating: START_RATING, medals: {}, races: 0, peak: START_RATING, ease: START_EASE });
export const peakOf = (l: Ladder): number => Math.max(l.peak ?? 0, l.rating);
export const points = (rating: number): number => Math.round(rating * 1000);
export const packPercentile = (rating: number): number => Math.min(1, Math.max(1 - PACK_CEILING, 1 - rating));

/** `rating`, and the rank `held` at it: where the race started from, which sets the rank's row. */
export function ratingDelta(position: number, field: number, dnf: boolean, rating = 0, held?: number): number {
  const tier = TIERS[tierOf(rating, held).index];
  if (dnf) return tier.melt / 1000;
  if (field < 2) return 0;
  const pays = tier.pays;
  const at = ((position - 1) / (field - 1)) * (pays.length - 1);
  const i = Math.min(pays.length - 2, Math.floor(at));
  return (pays[i] + (pays[i + 1] - pays[i]) * (at - i)) / 1000;
}

// What the result card says, by where you finished (Paul's wording). The top
// three are named; everyone else by the share of the field they finished in, so
// a big field reads the same as a small one. Melting out is last: "Ouch!".
export function finishCall(position: number, field: number, dnf = false): string {
  if (dnf) return 'Ouch!';
  if (position === 1) return 'Ice cold!';
  if (position === 2) return 'Well done!';
  if (position === 3) return 'Excellent driving!';
  const share = position / Math.max(1, field);
  if (share <= 0.4) return 'Great driving!';
  if (share <= 0.6) return 'Good driving!';
  if (share <= 0.8) return "You'll do better next time!";
  return 'Ouch!';
}

// How many of the pack are set to melt out (sim/packmelt.ts has the why): two at
// the bottom rank, so a newcomer who finishes finds cubes below them, one at the
// next, and from there the race is whatever the driving makes it.
export const packMeltOuts = (rating: number, held?: number): number => Math.max(0, 2 - tierOf(rating, held).index);

export type Tier = { name: string; index: number; from: number; to: number; progress: number };
/** The rank a rating falls in - or, given `held`, that rank at this rating (the bar empty below its line, full above it). */
export function tierOf(rating: number, held?: number): Tier {
  let i = 0;
  if (held !== undefined) i = Math.max(0, Math.min(TIERS.length - 1, Math.round(held)));
  else while (i + 1 < TIERS.length && rating >= TIERS[i + 1].from) i++;
  const from = TIERS[i].from;
  const to = i + 1 < TIERS.length ? TIERS[i + 1].from : 1;
  return { name: TIERS[i].name, index: i, from, to, progress: Math.min(1, Math.max(0, (rating - from) / (to - from))) };
}

// A RANK, ONCE REACHED, IS NEVER LOST (Paul, 2026-09-21). It used to be held until 30
// icicles under its line and then taken away; now icicles simply stop at the line of
// the best rank reached, so there is nothing to demote. `prev` is that rank. What
// follows the rank - its row of the table, its melt-outs, its colour - is this one.
// DEMOTION_BUFFER survives only as the server's tolerance for old ladders (gpcheck.ts mirrors it).
export const DEMOTION_BUFFER = 0.03;
export const heldRank = (rating: number, prev = 0): number => Math.max(tierOf(rating).index, Math.min(TIERS.length - 1, Math.max(0, Math.round(prev))));
export const rankOf = (l: Ladder): number => heldRank(l.rating, l.tier);
/** The climb: the ranks where a race can only ever pay. Above it a race is ranked. */
export const CLIMB_RANKS = 3;
export const PODIUM = 3;
export const isClimb = (rank: number): boolean => rank < CLIMB_RANKS;

export type Outcome = {
  ladder: Ladder;
  from: number;
  to: number;
  delta: number;
  /** Icicles of the delta that came from the winning margin (racepace.ts marginBonus). */
  bonus: number;
  /** The rank going into the race and coming out of it. */
  fromTier: number;
  toTier: number;
  /** A better medal than this track held, or null. */
  medal: RaceMedal | null;
  promoted: string | null;
  /** The race was run in the climb (nothing to lose) rather than ranked. */
  climb: boolean;
  /** Climb only: below the podium - the SAME pack is raced again, unless `eased`, when a slower one is drawn. */
  retry: boolean;
  eased: boolean;
  /** The maps this race opened, by url: a new rank can open two. */
  unlocked: string[];
};

export function applyRace(
  ladder: Ladder,
  trackUrl: string,
  r: { position: number; field: number; dnf: boolean; /** A win's lead over second, as a share of your race time. */ margin?: number; timeMs?: number | null },
  order: string[]
): Outcome {
  const from = ladder.rating;
  const a = rankOf(ladder);
  const climb = isClimb(a);
  const passed = !r.dnf && r.position <= PODIUM;
  const retry = climb && !passed;
  const bonus = marginBonus(r.position, r.dnf, r.margin, a) / 1000;
  // The climb pays the table's podium and nothing else; ranked, the whole row applies. Gains fade past the fastest pack.
  const raw = retry ? 0 : ratingDelta(r.position, r.field, r.dnf, from, a) + bonus;
  const fade = raw > 0 ? topTaper(from) : 1;
  const delta = raw * fade;
  // Whole points: sums of 0.05s drift in floating point over a season of races. Never under the rank's own line.
  const to = Math.round(Math.min(CEILING, Math.max(TIERS[a].from, from + delta)) * 1000) / 1000;
  // Misses on the run, and the ease they earn (racepace.ts): a third miss draws a slower pack, a podium gives a step back.
  const fails = retry ? (ladder.fails ?? 0) + 1 : 0;
  const eased = retry && fails % FAILS_PER_EASE === 0 && (ladder.ease ?? 0) < EASE_MAX;
  const before = ladder.ease ?? 0;
  const ease = !climb ? 0 : Math.round(Math.min(EASE_MAX, Math.max(0, before + (eased ? EASE_STEP : passed ? -EASE_STEP : 0))) * 1000) / 1000;
  const won = medalForFinish(r.position, r.dnf);
  const medal = medalRank(won) > medalRank(ladder.medals[trackUrl]) ? won : null;
  const medals = medal ? { ...ladder.medals, [trackUrl]: medal } : ladder.medals;
  const b = heldRank(to, a);
  const next: Ladder = { rating: to, medals, races: ladder.races + 1, peak: Math.max(peakOf(ladder), to), tier: b, fails, ease, seed: ladder.seed, finished: finishedOf(ladder) + (r.dnf ? 0 : 1), kept: ladder.kept,
    tracks: { ...ladder.tracks, [trackUrl]: statsAfter(ladder.tracks?.[trackUrl], r, points(to) - points(from)) } };
  return {
    ladder: next,
    from,
    to,
    delta: to - from,
    bonus: Math.round(bonus * fade * 1000),
    fromTier: a,
    toTier: b,
    medal,
    promoted: b > a ? TIERS[b].name : null,
    climb,
    retry,
    eased,
    unlocked: order.filter((_, i) => !mapOpen(i, a, ladder.kept) && mapOpen(i, b, ladder.kept)),
  };
}
