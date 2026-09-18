// The melt race's rating ladder. Pure: the page stores it, the tests drive it.
//
// THE RATING IS ICICLES, AND A CEILING ON THE PACK'S PACE. Every opponent is a
// recorded lap with a known place on the board: a rate of 0.35 means "race the
// laps that 65% of the board beat", fetched at percentile 1 - rate
// (net/ghostfield.ts), and the board always has someone faster, so the ladder
// never runs out. The rating was that rate outright until 2026-09-18; now the
// pack is drawn at the slower of the rating and the player's measured pace
// (sim/racepace.ts has why). Shown as a tier and points (rating x 1000).
//
// MAPS OPEN ON RACES FINISHED (sim/racetracks.ts), not on ranks, since 2026-09-18:
// a rank is now something you compete for, and most players never reach the top
// ones. `peak` is still kept - the highest icicle count ever reached.
//
// MEDALS PER TRACK, time trial's theme in race terms (Paul): finish 3rd for
// bronze, 2nd for silver, 1st for gold. Each track keeps its best.

import { START_PACE, paceAfter, marginBonus, pacePull } from './racepace';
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
export type Ladder = { rating: number; medals: Record<string, RaceMedal>; races: number; peak?: number; tier?: number; /** Hidden: where they really drive (sim/racepace.ts). */ pace?: number; /** Per track url (sim/racestats.ts). */ tracks?: Record<string, TrackStats>; /** Icicles a veteran was placed at (racepace.ts seededLadder). */ seed?: number; /** Races driven to the line: what opens tracks (racetracks.ts). */ finished?: number };

export const START_RATING = 0.2; // the icicles everyone starts with; the first pack is racepace.ts START_PACE
// ICICLES BY FINISH, as a curve over the field rather than a straight line
// (Paul: it should vary a lot by position). A win is worth far more than a
// podium and the middle barely moves. Read at the finisher's share of the field
// (1st = 0, last = 1) and interpolated, so a big field uses the same shape.
export const RACE_FIELD = 6;
const CEILING = 0.98; // keeps a few laps on the board faster than the pack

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
// race STARTED in: what a race is worth is known on the grid.
export const TIERS = [
  { name: 'Snowflake', from: 0, pays: [80, 50, 25, 15, 0, -5], melt: -15 },
  { name: 'Frost', from: 0.3, pays: [70, 40, 20, 5, -5, -10], melt: -30 },
  { name: 'Ice', from: 0.5, pays: [60, 35, 15, 0, -10, -20], melt: -50 },
  { name: 'Glacier', from: 0.7, pays: [50, 30, 10, -5, -20, -35], melt: -70 },
  { name: 'Blizzard', from: 0.85, pays: [40, 25, 5, -10, -35, -55], melt: -100 },
] as const;

export const freshLadder = (): Ladder => ({ rating: START_RATING, medals: {}, races: 0, peak: START_RATING, pace: START_PACE });
export const peakOf = (l: Ladder): number => Math.max(l.peak ?? 0, l.rating);
export const points = (rating: number): number => Math.round(rating * 1000);
export const packPercentile = (rating: number): number => Math.min(1, Math.max(1 - CEILING, 1 - rating));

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

// A RANK IS EARNED AT ITS LINE AND LOST BELOW IT. With no gap, a player whose
// level sat on a line crossed it both ways all evening: simulated on the real
// board, a slow newcomer went 310 305 300 295 310 ... and was "promoted to Frost"
// nine times in forty races, the takeover playing every fourth race for someone
// who had not beaten anybody. Held until the rating is DEMOTION_BUFFER under the
// line, that is three times, and a player faster than half the board is never
// demoted at all. The rating itself is untouched: it still sets the pack's pace.
// What follows the rank - its row of the table, its melt-outs, its colour - is
// the rank HELD, so the card never shows Frost and charges Snowflake.
export const DEMOTION_BUFFER = 0.03;
export function heldRank(rating: number, prev?: number): number {
  let i = tierOf(rating, prev).index; // no `prev`: a ladder stored before ranks were held reads its rating
  while (i + 1 < TIERS.length && rating >= TIERS[i + 1].from) i++;
  while (i > 0 && rating < TIERS[i].from - DEMOTION_BUFFER) i--;
  return i;
}
export const rankOf = (l: Ladder): number => heldRank(l.rating, l.tier);

export type Outcome = {
  ladder: Ladder;
  from: number;
  to: number;
  delta: number;
  /** Icicles of the delta from the pull toward your pace (racepace.ts pacePull); either sign. */
  pull: number;
  /** Icicles of the delta that came from the winning margin (racepace.ts marginBonus). */
  bonus: number;
  /** The rank held going into the race and coming out of it (heldRank). */
  fromTier: number;
  toTier: number;
  /** A better medal than this track held, or null. */
  medal: RaceMedal | null;
  promoted: string | null;
  demoted: string | null;
  /** The map this race opened, by url, or null. */
  unlocked: string | null;
};

export function applyRace(
  ladder: Ladder,
  trackUrl: string,
  /** `finishers`: how many crossed the line, you included - what the pace is measured against. Absent (a forfeit): no evidence, the pace stays. */
  r: { position: number; field: number; dnf: boolean; finishers?: number; /** A win's lead over second, as a share of your race time. */ margin?: number; timeMs?: number | null },
  order: string[]
): Outcome {
  const from = ladder.rating;
  const a = rankOf(ladder);
  const bonus = marginBonus(r.position, r.dnf, r.margin) / 1000;
  // The pace this race taught, then the pull toward it (racepace.ts): a forfeit teaches and pulls nothing.
  const pace = r.finishers === undefined ? (ladder.pace ?? from) : paceAfter(ladder, Math.min(r.position, r.finishers), r.finishers, r.dnf, r.margin);
  const pull = r.finishers === undefined ? 0 : pacePull(points(from), pace, r.dnf, ladder.races) / 1000;
  const delta = ratingDelta(r.position, r.field, r.dnf, from, a) + bonus + pull;
  // Whole points: sums of 0.05s drift in floating point over a season of races.
  const to = Math.round(Math.min(CEILING, Math.max(0, from + delta)) * 1000) / 1000;
  const won = medalForFinish(r.position, r.dnf);
  const medal = medalRank(won) > medalRank(ladder.medals[trackUrl]) ? won : null;
  const medals = medal ? { ...ladder.medals, [trackUrl]: medal } : ladder.medals;
  const b = heldRank(to, a);
  const next = { rating: to, medals, races: ladder.races + 1, peak: Math.max(peakOf(ladder), to), tier: b, pace, seed: ladder.seed, finished: finishedOf(ladder) + (r.dnf ? 0 : 1),
    tracks: { ...ladder.tracks, [trackUrl]: statsAfter(ladder.tracks?.[trackUrl], r, points(to) - points(from)) } };
  const opened = order.findIndex((_, i) => !mapOpen(i, ladder) && mapOpen(i, next));
  const unlocked = opened >= 0 ? order[opened] : null;
  return {
    ladder: next,
    from,
    to,
    delta: to - from,
    bonus: Math.round(bonus * 1000),
    pull: Math.round(pull * 1000),
    fromTier: a,
    toTier: b,
    medal,
    promoted: b > a ? TIERS[b].name : null,
    demoted: b < a ? TIERS[b].name : null,
    unlocked,
  };
}
