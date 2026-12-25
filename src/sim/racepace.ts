// WHICH PACK YOU ARE GIVEN, and the two things a race can pay on top of the table.
//
// THE LADDER IS A CLIMB, NOT A RATING (Paul, 2026-09-21). For three days this file
// held a second, hidden number - `pace`, learned Elo-style from where you finished -
// and a pull that dragged your icicles toward it, because a table that paid nearly
// every finisher floated everyone to the same 830 whatever they drove like. It
// worked on a model. Paul's objection was to what it was FOR: "this is a web game, I
// don't think people will be as focused for each race" - a rank you can lose asks
// for a focus a two-minute visit does not have. So, up to Ice:
//   - finish in the TOP THREE and you gain icicles and meet a slightly faster pack;
//   - finish lower, melt or quit and nothing is lost - you race THE SAME PACK again.
// The opponents are recordings, so the same pack drives the same race every time:
// a retry is a boss fight you can learn, and there is no search between attempts.
// Icicles cannot rise above skill any more (you only climb by beating a pack drawn
// at them), so the pace, the pull and demotions are gone - sim/raceladder.ts has the
// rules, and the top two ranks, which still have something at stake.
//
// NOBODY IS WALLED. A pack you cannot podium against is, otherwise, the end of the
// game. Every FAILS_PER_EASE misses on the run, the next pack is drawn a little
// slower (`ease`), quietly; every podium gives a step of it back. It is capped, so
// icicles can drift at most EASE_MAX above what a player could win unaided: a rank
// is mostly skill and a little persistence, and never a gift.
//
// Pure. The page stores it with the ladder; the tests drive it.
import type { Ladder } from './raceladder';

const FLOOR = 0.04; // slower laps than this are mostly cubes left against a wall
export const PACK_CEILING = 0.98; // keeps a few laps on the board faster than the pack

// A NEWCOMER'S FIRST PACK is drawn 50 icicles under their 200: slower than 85% of the
// board, about 22s a lap on Short Circuit. Set from what newcomers actually drive -
// over 4,972 players the first lap ever has a median of 20.0s (quartiles 17.8 and
// 24.6) and the first three average 18.0s - so the typical newcomer wins their first
// race clearly, which is the hook, and the slower quarter has a fight. It was 0.1 for
// a day, on a guess that newcomers lap in 25-30s (really the slowest tenth): those
// packs were a walkover by 13s, and Paul saw it. It is given back a step per podium.
export const START_EASE = 0.05;
export const EASE_STEP = 0.03;
export const EASE_MAX = 0.15;
export const FAILS_PER_EASE = 3;

/** The rate the pack is fetched at (raceladder.ts packPercentile): your icicles, less whatever ease you are owed. */
export const packRate = (l: Ladder): number => Math.min(PACK_CEILING, Math.max(FLOOR, l.rating - (l.ease ?? 0)));

// WINNING BY A MARGIN PAYS (Paul, 2026-09-18): icicles on top of the win, by how
// far ahead of second you finished - 10 for every 1% of your race time, to a cap.
// It is how somebody far better than their icicles (a veteran, a fast newcomer)
// leaves the slow packs quickly instead of eighty icicles at a time, and it ends
// itself: as the packs get faster the margins shrink. IT TAPERS WITH THE RANK, like
// the table it sits on: at one cap for every rank Paul drove a veteran from 300 to
// 980 in three races - handed the top rank, not climbing to it.
export const BIG_MARGIN = 0.1; // 10% of the race: on a 60s race, six seconds clear
const MARGIN_PER = 1000; // icicles per unit of margin share: 1% is 10
export const MARGIN_CAPS = [100, 40, 25, 15, 10]; // by rank held, Snowflake .. Blizzard; 120 until a Snowflake win became 100: the server takes 200 a race (gpcheck.ts)
const byRank = (caps: number[], rank: number): number => caps[Math.max(0, Math.min(caps.length - 1, Math.round(rank)))];
export const marginBonus = (place: number, dnf: boolean, margin = 0, rank = 0): number =>
  dnf || place !== 1 ? 0 : Math.round(Math.min(byRank(MARGIN_CAPS, rank), Math.max(0, margin) * MARGIN_PER));

// PAST THE FASTEST PACK, EVERY GAIN IS WORTH LESS (Paul, 2026-09-21: "you can just
// keep going up and up with no real challenge"). The pack cannot get faster than
// PACK_CEILING, so above it a good enough player would win for ever at full price.
// What a race PAYS fades to nothing over the next TOP_SPAN; what it COSTS does not.
// Someone who wins every Blizzard race closes on 1380 and never reaches it; anyone
// who sometimes finishes fourth rests well below. The top of the board is a fight.
export const TOP_SPAN = 0.4;
export const topTaper = (rating: number): number => (rating <= PACK_CEILING ? 1 : Math.max(0, 1 - (rating - PACK_CEILING) / TOP_SPAN));

// A VETERAN STARTS AT FROST (Paul, 2026-09-18). The server places every time-trial
// player on the rank board by pace (migrations 0047/0048), and a first visit adopts
// that (net/gpboard.ts adoptSeed) - as where they START, never as icicles handed
// over: seeded at the ceiling there was nothing to climb. A fast veteran wins Frost
// packs by a street, so the table and the margin carry them up a rank every two or
// three races. `seed` is kept: the menu hides their own seeded row by it.
// The server's `start_icicles` follows the same rule (0048) - keep them together.
export const VETERAN_START = 0.3;
export function seededLadder(icicles: number): Ladder {
  const rating = Math.min(VETERAN_START, Math.max(0.2, Math.round(icicles) / 1000));
  return { rating, medals: {}, races: 0, peak: rating, seed: Math.round(icicles), kept: 0 }; // kept: a new ladder, owed no track from an older rule (racetracks.ts)
}
