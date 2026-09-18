// THE PACK IS DRAWN AT YOUR PACE, NOT ONLY AT YOUR ICICLES (Paul, 2026-09-18).
//
// The ladder began as "the rating is a pace": icicles alone said how fast the
// pack was. With a table that is generous at the bottom that cannot hold, and the
// reason is arithmetic, not tuning: a player rests where a race is worth nothing
// on average, and on a row that pays nearly every finisher that is the back of
// the pack. Simulated on the real track2 board, a newcomer lapping in 24.7s was
// the last finisher in 100% of races, still gained 15 a race (two cubes melt at
// Snowflake, so last is 4th), and was pinned at 300 icicles against packs a
// quarter faster than them, for good. Of generous low ranks, fair races, and a
// rank that means skill, a ladder gets two. Paul chose the first two.
//
// So there is a second number, never shown: `pace`, where on the board this
// player actually drives, learned from where they finish. The pack is drawn at
// the SLOWER of the two (packRate):
//   - a strong player's icicles are below their pace, so the pack is set by the
//     icicles and gets faster as they climb, exactly as before;
//   - a weak player's pace is below their icicles, so the pack is one they can
//     race, and they climb on what the table pays. Rank becomes part skill, part
//     time played - which also means nobody is kept off a track by their hands.
//
// Pure. The page stores it with the ladder; the tests drive it.
import type { Ladder } from './raceladder';

// A NEWCOMER'S FIRST PACK: slower than 85% of the board, about 22s a lap on Short
// Circuit and a 64s race. Set from what newcomers actually drive, not from a
// guess: over 4,972 players' lap_finish events there, the very first lap anyone
// completes has a median of 20.0s (quartiles 17.8 and 24.6) and their first three
// laps average 18.0s (16.5 and 20.8) - about a 54s race. It was 0.1 for a day,
// on my guess that a newcomer laps in 25-30s, which is really the slowest tenth:
// those packs took 67-78s, a walkover by 13s, and Paul saw it ("they really seem
// very bad"). At 0.15 the typical newcomer still wins their first race clearly -
// the hook - the slower quarter has a fight, and anyone slower than that is given
// an easier pack from race two, because a last place moves the pace down fast.
export const START_PACE = 0.15;
const FLOOR = 0.04; // slower laps than this are mostly cubes left against a wall
const CEILING = 0.98;
// How far one race moves it. Fast while it knows nothing (a good player leaves
// the slow packs in two or three races), then settled enough that one bad race
// does not hand you an easy one.
const K_NEW = 0.16;
const K_SETTLED = 0.06;
const NEW_RACES = 12;

/** The rate the pack is fetched at (raceladder.ts packPercentile). A ladder stored before there was a pace reads its icicles. */
export const packRate = (l: Ladder): number => Math.min(l.rating, l.pace ?? l.rating);

// One race's evidence: `place` among the `finishers` (you included), 1 = first;
// melting out is last. Scored against what was EXPECTED of you in that pack, the
// way a chess rating is: a pack drawn at your pace expects the middle, so the
// middle moves nothing and at your own pace the number rests. A pack slower than
// your pace (a strong player still climbing: their icicles set it) expects a win,
// so winning it teaches nothing - counted at face value, those wins ran the pace
// to the ceiling, and the player met impossible packs the day their icicles
// caught up. A tenth of the board ahead of the pack is a win expected outright.
const EDGE = 5;
// `margin`: on a win, how far ahead of second, as a share of your own race time.
// A win by a street says more than a win by a nose, so it counts for up to a
// second win's worth: a strong newcomer's pace is found in two or three races
// instead of seven, and the walkovers end sooner.
export function paceAfter(l: Ladder, place: number, finishers: number, dnf: boolean, margin = 0): number {
  const from = l.pace ?? l.rating;
  if (!dnf && finishers < 2) return from; // nobody to be measured against
  const score = dnf ? 0 : (finishers - place) / (finishers - 1) + (place === 1 ? Math.min(1, Math.max(0, margin) / BIG_MARGIN) : 0);
  const expected = Math.min(1, Math.max(0, 0.5 + EDGE * (from - packRate(l))));
  const k = l.races < NEW_RACES ? K_NEW : K_SETTLED;
  return Math.round(Math.min(CEILING, Math.max(FLOOR, from + k * (score - expected))) * 1000) / 1000;
}

// WINNING BY A MARGIN PAYS (Paul, 2026-09-18): icicles on top of the win, by how
// far ahead of second you finished - 10 for every 1% of your race time, to a cap
// that with the win itself is a whole rank. It is the ladder catching up with a
// player it has under-placed: someone far better than their icicles say is given
// slow packs (packRate), wins them by a street, and would otherwise grind through
// ranks that are not theirs eighty icicles at a time. And it corrects itself: as
// the icicles and the pace rise the packs get faster, the margins shrink, and
// the bonus goes to nothing on its own. No rule ends it; being matched does.
export const BIG_MARGIN = 0.1; // 10% of the race: on a 60s race, six seconds clear
const MARGIN_PER = 1000; // icicles per unit of margin share: 1% is 10
const MARGIN_CAP = 120;
export const marginBonus = (place: number, dnf: boolean, margin = 0): number =>
  dnf || place !== 1 ? 0 : Math.round(Math.min(MARGIN_CAP, Math.max(0, margin) * MARGIN_PER));

// A VETERAN'S PACE IS KNOWN; THEIR ICICLES ARE STILL TO WIN (Paul, 2026-09-18). The
// server places every time-trial player on the rank board by pace (migrations
// 0047/0048), and a first visit to Grand Prix adopts that (net/gpboard.ts
// adoptSeed). For a day it adopted the ICICLES too, which started the best drivers
// at the ladder's ceiling - nothing to climb, a table that costs a mid-pack
// Blizzard, no tracks to open by rank - so nothing to gain and a rank to lose. Now
// the pace is what is adopted, and the icicles start at Frost's line (or at a
// newcomer's 200, for a seed below it). The game knows they are fast from the
// first race, so the winning margin and the pull toward pace (below) pay a rank a
// race: someone faster than 95% of the board is at Blizzard in about four.
// The server's `start_icicles` follows the same rule (0048) - keep them together.
export const VETERAN_START = 0.3;
export function seededLadder(icicles: number): Ladder {
  const pace = Math.min(CEILING, Math.max(FLOOR, Math.round(icicles) / 1000));
  const rating = Math.min(VETERAN_START, Math.max(0.2, pace));
  return { rating, medals: {}, races: 0, peak: rating, pace, seed: Math.round(icicles) };
}

// ICICLES SETTLE AT YOUR PACE (Paul, 2026-09-18). The table alone pays nearly
// every finisher, so with fair packs everyone floated to the same ~830 however
// they drove - and a rank that everyone reaches says nothing, least of all beside
// time-trial players SEEDED at their honest pace on the same board (0047).
// Simulated on the real board, players faster than 10%, 50% and 70% of it all
// stood at 827 after a hundred races, and none of the cubes they raced held
// their rank. So each finished race also pulls the icicles toward where the
// player really drives: under your pace a race pays extra (the generous climb a
// newcomer or an under-placed veteran should have), at it the table is all there
// is, above it the surplus drains. With it those three settle at 293, 567 and
// 726; the table's generosity is what keeps the slow end a little above its pace.
//
// Only a FINISHED race: a pull that paid a melt or a quit would be icicles for
// giving up, to exactly the players it is most generous to.
//
// AND IT NEVER DRAINS A NEWCOMER. Everyone starts on 200 icicles and a pace nobody
// has measured (START_PACE, 0.15), so the first version read every new player as
// over-placed and docked them from race one - a third place paid 13, not 25. For
// as long as the pace is still being learned fast (NEW_RACES) the pull only adds.
const PULL = 0.15;
export const PULL_CAP = 60;
export function pacePull(icicles: number, pace: number, dnf: boolean, races = NEW_RACES): number {
  if (dnf) return 0;
  const pull = Math.max(-PULL_CAP, Math.min(PULL_CAP, Math.round(PULL * (pace * 1000 - icicles))));
  return races < NEW_RACES ? Math.max(0, pull) : pull;
}

