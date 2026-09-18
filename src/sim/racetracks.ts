// WHICH TRACKS ARE OPEN IN GRAND PRIX: by RACES FINISHED (Paul, 2026-09-18).
//
// They opened on ranks until then - Frost, Ice, Glacier, Blizzard each handed over
// a track - which was the right reward while a rank could be reached by playing.
// It stopped being that the day the ladder was made honest (sim/racepace.ts
// pacePull): icicles now settle at how fast you actually drive, so a rank is
// something most players never reach, and a gate on it would have kept the median
// player off two tracks of six and the slower third off three, for good. A game
// whose problem is how long people stay cannot lock half of itself behind being
// good at it. So rank is what you compete for, and tracks are what playing gives
// you: everyone sees all six, at about a minute a race, inside half an hour.
//
// FINISHED, not started: melting out or quitting does not count. It is the one
// thing here a player can only get by driving three laps to the line.
//
// Pure. `finished` lives on the ladder; applyRace keeps it.
import type { Ladder } from './raceladder';

// By index in TRACKS: the first two are open to anyone, then a track at 3, 8, 15
// and 25 races finished. Early ones come fast - the third is three races in, the
// session a newcomer decides whether to stay - and the last is a goal for the
// second day. A seventh track would ask for the last number too.
export const TRACK_RACES = [0, 0, 3, 8, 15, 25];

/** Races finished. A ladder stored before this was counted reads its races run: generous to a handful of old ladders, once. */
export const finishedOf = (l: Ladder): number => l.finished ?? l.races;
export const racesFor = (index: number): number => TRACK_RACES[Math.max(0, Math.min(TRACK_RACES.length - 1, index))];
export const mapOpen = (index: number, l: Ladder): boolean => finishedOf(l) >= racesFor(index);
