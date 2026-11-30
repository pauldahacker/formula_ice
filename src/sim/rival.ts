// THE RIVAL: the pack's leader in a newcomer's first races answers the player's
// first lap (Paul, 2026-10-07). Measured on Short Circuit: 27 of 35 newcomers won
// race one, the median by thirteen seconds, because the shipped pack was drawn
// from time-trial FIRST laps (median 20s) and a newcomer in a race runs 16-17s laps
// by lap two. One fixed leader cannot be a race for a 39-second player and a
// 60-second one both.
//
// So the leader ships with several candidate flying laps (public/packs, made by
// scripts/makepack.mjs --rivals), real laps by real players, and at the step where
// its own lap 2 would begin, main.ts picks the one that brings it home A HAIR BEHIND
// the player's predicted race: race one is still the hook, won narrowly rather than
// by a street. The leader's lap 1 is never touched; its lap 2, 3 and cool-down are
// the chosen lap, joined at the line with the physics' own acceleration (racelap.ts).
// Only real laps, chosen once, from the player's own driving.
//
// ITS LAP ONE IS FAST, AND THE ANSWER COUNTS THE WHOLE RACE (Paul, 2026-10-18: "the
// best ghost should be better, and become worse if the user does not perform well on
// the first lap"). The first version gave the rival the pack's own slow lap 1 and
// answered with laps 2 and 3 alone: a decent player was five seconds clear before the
// answer came, and raced alone. Now the shipped leader's lap 1 is a real fast lap
// (makepack.mjs --leader), so a good player has company from the lights, and the
// candidate is chosen on the race TOTAL: a newcomer who lost ground in lap 1 gets a
// rival that slows enough to be caught and passed on lap 3 - and still wins, just.
//
// A SLOW FIRST LAP IS NOT A SLOW DRIVER (Paul, 2026-11-09: "lap 1 is almost certain to
// be worse than lap 2, as we start with no speed"). The first version predicted the race
// as 2.8 x lap 1, and that holds only for players who were already quick. First
// sessions on Short Circuit, 3,521 players with three laps, medians by lap 1:
//   lap 1   15.4  17.2  18.9  21.4  26.3  36.1 s
//   laps 2-3  14.3  15.8  16.6  17.3  18.2  19.9 s
// A standing start plus a wall or two by lap two converges on a 16-20s lap whatever
// lap 1 was, so 2.8 x a 26s lap aimed the rival at a 75s race against a real 64s one:
// eleven seconds behind, the walkover HAIR could never fix. The flying lap is now the
// lesser of a share of lap 1 and a floor that rises slowly with it, in units of the
// track's trainer lap (bronze, data/tracks.ts) so one curve serves every track; on Try
// Not To Slip it is within a second a lap, erring slow at the bottom so the slowest
// newcomers still win narrowly. Candidates must reach ~33s laps to answer a 36s lap 1
// (makepack.mjs --rivals). Pure: the page stores nothing; the tests drive it.
export const FLYING_OVER_FIRST = 0.93; // a quick starter's flying lap over their first
export const FLOOR_OF_TRAINER = 0.78; // the floor everyone else converges on: this much of the trainer lap...
export const FLOOR_PER_FIRST = 0.19; // ...plus this share of their lap 1
export const HAIR = 1.02; // the rival's race over the player's predicted one
// THE CHASERS (Paul, 2026-11-29): the next two cubes answer lap 1 too, from the rival's own pool of real laps,
// so the player wins with the pack a few seconds behind, not 15-30s (measured: the fixed newcomer laps finished out of sight).
export const CHASE = [1.05, 1.09]; // each chaser's race over the player's predicted one

/** The player's lap 1, predicted mid-lap: time so far over the share of the lap covered. Known outright once run. */
export function projectLap1(elapsedMs: number, lapFraction: number, lap1Ms: number | null): number {
  if (lap1Ms !== null) return lap1Ms;
  return elapsedMs / Math.max(0.2, Math.min(1, lapFraction)); // under a fifth of a lap the estimate is noise: read it as a fifth
}

/** A player's flying lap, predicted from their lap 1 (the curve above). Without a trainer lap, the quick starter's share. */
export const predictFlyingMs = (lap1Ms: number, trainerMs?: number): number =>
  trainerMs ? Math.min(FLYING_OVER_FIRST * lap1Ms, FLOOR_OF_TRAINER * trainerMs + FLOOR_PER_FIRST * lap1Ms) : FLYING_OVER_FIRST * lap1Ms;

/** The player's whole race, predicted from their lap 1. */
export const predictRaceMs = (lap1Ms: number, laps: number, trainerMs?: number): number => lap1Ms + (laps - 1) * predictFlyingMs(lap1Ms, trainerMs);

/** The flying lap a cube needs for laps 2.. to finish `over` (HAIR for the rival) behind the player, given the lap 1 it has already driven. */
export function rivalLapTargetMs(playerLap1Ms: number, rivalLap1Ms: number, laps: number, trainerMs?: number, over = HAIR): number {
  const remaining = predictRaceMs(playerLap1Ms, laps, trainerMs) * over - rivalLap1Ms;
  return Math.max(0, remaining / Math.max(1, laps - 1));
}

/** Which candidate (by flying-lap ms) is nearest the target; a tie goes to the slower one. -1 for no candidates. */
export function pickRival(candidatesMs: number[], targetMs: number): number {
  let best = -1;
  for (let i = 0; i < candidatesMs.length; i++) {
    if (best < 0) best = i;
    else {
      const d = Math.abs(candidatesMs[i] - targetMs);
      const b = Math.abs(candidatesMs[best] - targetMs);
      if (d < b || (d === b && candidatesMs[i] > candidatesMs[best])) best = i;
    }
  }
  return best;
}

/** What each cube answers with, by index: HAIR for the leader (the one carrying candidates), CHASE for the fastest cubes behind it
 * that are not set to melt out and not a whole recorded race (your own best), undefined for the rest. */
export function answerOver(entries: { timeMs: number; hasPool: boolean; whole: boolean; doomed: boolean }[]): (number | undefined)[] {
  const out: (number | undefined)[] = entries.map(() => undefined);
  const leader = entries.findIndex((e) => e.hasPool);
  if (leader < 0) return out;
  out[leader] = HAIR;
  entries
    .map((e, i) => ({ e, i }))
    .filter(({ e, i }) => i !== leader && !e.whole && !e.doomed)
    .sort((a, b) => a.e.timeMs - b.e.timeMs)
    .slice(0, CHASE.length)
    .forEach(({ i }, n) => (out[i] = CHASE[n]));
  return out;
}
