// WHICH TRACKS ARE OPEN IN GRAND PRIX: by RACES FINISHED (Paul, 2026-09-18).
//
// They opened on ranks until then - Frost, Ice, Glacier, Blizzard each handed over
// a track - which was the right reward while a rank could be reached by playing.
// It stopped being that the day the ladder was made honest: icicles stop at the
// fastest pack you can beat (sim/racepace.ts), so a high rank is something most
// players never reach, and a gate on it would have kept the median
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

// A WIN OPENS THE NEXT ONE (Paul, 2026-11-30): each track opens on a 1st place on the
// track before it, read off the ladder's best medal there ('gold'). The first is open to
// anyone. Races finished opened them before; a ladder stored under that rule keeps what
// it had (`opened`, counted once on load by LEGACY_TRACK_RACES), so nobody loses a track.
export const LEGACY_TRACK_RACES = [0, 0, 3, 8, 15, 25];

/** Races finished. A ladder stored before this was counted reads its races run: generous to a handful of old ladders, once. */
export const finishedOf = (l: Ladder): number => l.finished ?? l.races;
/** How many tracks the races-finished rule had opened: what an old ladder keeps. */
export const legacyOpened = (l: Ladder): number => LEGACY_TRACK_RACES.filter((n) => finishedOf(l) >= n).length;
/** `order`: the track urls, in TRACKS order. */
export const mapOpen = (index: number, l: Ladder, order: string[]): boolean =>
  index <= 0 || index < (l.opened ?? 0) || l.medals[order[index - 1]] === 'gold';
