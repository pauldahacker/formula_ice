// THE STAGE ROAD (Paul, 2026-12-17): Grand Prix as numbered stages, in place of the rank
// ladder (raceladder.ts, hidden, not deleted). His diagnosis: the game had no "what's
// next". A stage is a track, a lap count, whether the cube melts, and how fast the pack
// is; the opponents are fixed and ship with the game, so a stage is the same race for
// everyone and a medal on it means one thing.
//
// MEDALS ARE THE RACE: gold, silver and bronze are finishing 1st, 2nd and 3rd, against
// ghosts that get faster stage by stage. ICE is not a ghost: it is a TIME, as hard on
// stage one as on stage ten (the track's time-trial ice lap, over the stage's laps from
// a standing start), a personal achievement that opens nothing.
// A BRONZE OPENS THE NEXT STAGE (OPENS_ON). Gold-only was weighed: packs harden, so every
// player meets a stage they cannot win, and a road that stops there has no "what's next"
// for them. Gold is what PAYS: the one-time medal bonus is most of the cash on a stage.
// CASH IS PAID ON EVERY RACE, melted or last, and never taken away.
// Pure: no storage, no DOM, no three. Not wired to anything yet.
export type Medal = 'bronze' | 'silver' | 'gold' | 'ice';
export const MEDALS: Medal[] = ['bronze', 'silver', 'gold', 'ice'];
/** `track`: index in TRACKS. `lap`: the middle of the pack, as a multiple of the track's trainer lap (its bronze). */
export type Stage = { track: number; laps: number; melt: boolean; lap: number };

// SEVEN STAGES (Paul, 2026-12-17): the first track twice, once without melting and once
// with, then every other track once, in TRACKS order. One new idea at a time: melting
// arrives ON a stage line, on a road already known, and from there every stage is a new
// place. A first table of ten reused tracks at three laps to reach a round number; a
// stage that sends you back is the weakest "what's next". Two laps: a flying lap, in
// half the time of the old three. A second tour (three laps, faster packs) can follow.
// THE FIRST TWO STAGES ARE ONE LAP (Paul, 2026-12-17): the first is how to drive, the second
// that you melt, and each is said in a lap. One lap has no flying lap for a rival to answer
// (sim/rival.ts), so stage one is a plain shipped pack now, not the newcomer pack.
// THE PACK'S PACE IS A MULTIPLE OF THE TRAINER'S LAP, not a place on the track's board.
// The first packs were drawn at a board percentile (the old icicle scale) and came out
// level for four stages and then 15% faster than the trainer on the last: few newcomers
// reach the late tracks, so the same percentile of their boards is a far better player.
// The trainer is one driver on every track, so its lap is the yardstick. Stage one is the
// measured newcomer pack (21.7s laps on a 17.6s trainer); from there, three points a stage.
export const STAGES: Stage[] = [
  { track: 0, laps: 1, melt: false, lap: 1.23 },
  { track: 0, laps: 1, melt: true, lap: 1.12 },
  { track: 1, laps: 2, melt: true, lap: 1.09 },
  { track: 2, laps: 2, melt: true, lap: 1.06 },
  { track: 3, laps: 2, melt: true, lap: 1.03 },
  { track: 4, laps: 2, melt: true, lap: 1.0 },
  { track: 5, laps: 2, melt: true, lap: 0.97 },
];
export const OPENS_ON: Medal = 'bronze';

// What a standing start costs against a flying one, from the engine's own law
// (player.ts: dv = ACCELERATION * (1 - v / MAX_SPEED) * dt): 1.4s to reach 80% of top
// speed, 1.7s to reach 90%.
export const STANDING_START_MS = 1500;
/** The ice time of a stage: the track's time-trial ice lap, flown `laps` times, from rest. */
export const iceRaceMs = (iceLapMs: number, laps: number): number => Math.round(iceLapMs * laps + STANDING_START_MS);

const tier = (m: Medal | null | undefined): number => (m ? MEDALS.indexOf(m) + 1 : 0);
/** At least as good as `than`. */
export const reaches = (m: Medal | null | undefined, than: Medal): boolean => tier(m) >= tier(than);

/** What a finish earns. `place` is 1-based; a melted cube earns nothing; ice wants the win as well as the time. */
export function medalFor(place: number, dnf: boolean, timeMs: number | null, iceMs: number | null): Medal | null {
  if (dnf || place > 3) return null;
  if (place === 1 && timeMs !== null && iceMs !== null && timeMs <= iceMs) return 'ice';
  return place === 1 ? 'gold' : place === 2 ? 'silver' : 'bronze';
}

/** `times`: the best race time on each stage, any place, never a melted race. A save from before it has none. */
export type Progress = { medals: (Medal | null)[]; cash: number; times?: (number | null)[] };
export const newProgress = (): Progress => ({ medals: STAGES.map(() => null), cash: 0, times: STAGES.map(() => null) });
export const stageOpen = (i: number, p: Progress): boolean => i <= 0 || (i < STAGES.length && reaches(p.medals[i - 1], OPENS_ON));
/** The furthest stage open: where "play" sends you. */
export const frontier = (p: Progress): number => STAGES.reduce((best, _, i) => (stageOpen(i, p) ? i : best), 0);
/** The stage to offer: the first open one with no medal yet, else the furthest open. `open` is the caller's test (the save, plus whatever an old ladder had opened). */
export function nextToPlay(p: Progress, open: (i: number) => boolean = (i) => stageOpen(i, p)): number {
  const first = STAGES.findIndex((_, i) => open(i) && !p.medals[i]);
  return first >= 0 ? first : STAGES.reduce((best, _, i) => (open(i) ? i : best), 0);
}
/** A track is open in time trial once a stage on it is open here. */
export const trackReached = (track: number, p: Progress): boolean => STAGES.some((s, i) => s.track === track && stageOpen(i, p));

// The race pays by place, more on later stages; a melted cube is paid least, never nothing.
export const PLACE_PAY = [100, 70, 50, 30, 20, 15];
export const MELT_PAY = 10;
export const STAGE_STEP = 0.1; // each stage pays this much more than stage one
// Paid ONCE per stage for each medal first reached, the ones below it included: a first
// gold is 350, most of what a stage is worth. Replaying for a missing gold is the loop.
export const MEDAL_BONUS: Record<Medal, number> = { bronze: 50, silver: 100, gold: 200, ice: 500 };

export type Paid = { race: number; bonus: number; newMedals: Medal[] };
export function payout(stage: number, place: number, dnf: boolean, earned: Medal | null, had: Medal | null): Paid {
  const factor = 1 + STAGE_STEP * stage;
  const base = dnf ? MELT_PAY : PLACE_PAY[Math.max(0, Math.min(PLACE_PAY.length - 1, place - 1))];
  const newMedals = MEDALS.filter((m) => reaches(earned, m) && !reaches(had, m));
  return { race: Math.round(base * factor), bonus: Math.round(newMedals.reduce((sum, m) => sum + MEDAL_BONUS[m], 0) * factor), newMedals };
}

export type StageResult = { progress: Progress; medal: Medal | null; paid: Paid; opened: number | null };
/** One race on `stage`, applied. The best medal is kept; `opened` is the stage this race opened, if it did. */
export function applyStage(p: Progress, stage: number, place: number, dnf: boolean, timeMs: number | null, iceMs: number | null): StageResult {
  const had = p.medals[stage] ?? null;
  const medal = medalFor(place, dnf, timeMs, iceMs);
  const paid = payout(stage, place, dnf, medal, had);
  const medals = p.medals.slice();
  if (tier(medal) > tier(had)) medals[stage] = medal;
  const times = STAGES.map((_, i) => p.times?.[i] ?? null);
  if (!dnf && timeMs !== null && (times[stage] === null || timeMs < times[stage]!)) times[stage] = Math.round(timeMs);
  const progress = { medals, cash: p.cash + paid.race + paid.bonus, times };
  const next = stage + 1;
  return { progress, medal, paid, opened: next < STAGES.length && !stageOpen(next, p) && stageOpen(next, progress) ? next : null };
}
