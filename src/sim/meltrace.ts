// THE MELT RACE: the leader melts fastest, and sitting in someone's shadow keeps
// you cold. A prototype rule (race.html, dev only for now) for turning survival's
// melt into a race mechanic against a field of real players' recorded laps.
//
// Why this way round: "the further behind, the faster you melt" punishes the
// player who is already losing, so one bad corner decides the race ten seconds
// in. Every racer that keeps a pack together helps the one behind. So the cost
// lands on the lead (out in front, nothing between you and the sun), drafting
// slows the melt (you bank ice to spend on the overtake), and the flakes off
// the racing line are the leader's problem more than the pack's.
//
// Pure, so the rule can be tested and tuned without a scene. Positions are
// metres along the race - lap * lapMetres + distance into the lap - the same
// quantity survival scores.
import type { GhostRecording } from '../render/ghost';
import type { RaceRecording } from './racelap'; // the player's own best, placed whole

// One colour per ghost, shared by the cube (main.ts) and its name tag (race.ts).
// Seven ghosts in an eight-cube race, each apart from the player's pale blue.
export const RACE_COLORS = [0xff5fb0, 0xffb347, 0x7fe07f, 0xb28dff, 0xffe45c, 0xff7a5c, 0x5cf2d6];

export type MeltRaceRule = {
  /** Melt multiplier for the cube in first place. */
  leadScale: number;
  /** Melt multiplier while a rival is just ahead (within draftM). */
  draftScale: number;
  /** How far behind a rival still counts as drafting, in metres. */
  draftM: number;
  /** The whole melt, scaled: below 1 the bar lasts longer. The pack melts by it too. Absent is 1. */
  rate?: number;
  rowEveryS?: number; // seconds of a racing lap between refills (sim/raceflakes.ts rowFractions); absent is ROW_EVERY_S
};
// Starting values, not measured ones: lead costs 60% more melt, a draft halves
// it, and a draft is anything inside roughly two cube lengths of road.
export const DEFAULT_RULE: MeltRaceRule = { leadScale: 1.6, draftScale: 0.5, draftM: 14 };

// DRIFTING MELTS YOU. The race had one verb (drift) and one resource (ice) and
// they never met: the melt was a timer you waited out. Sliding now melts you
// this much faster, so every corner is a question of HOW MUCH drift, not
// whether to drift at all - and the slide already pays for itself in boost
// (Paul, 2026-09-18, replacing a separate spend-ice button; one verb, not two).
//
// Charged for the SLIDE, not the button: a flick costs a moment of it, a long
// powerslide costs the whole corner. The ghosts do not pay it - their laps were
// driven before the rule existed, and nothing in a recording says it was sliding.
export const DRIFT_MELT_MULT = 2;

// A DRIFT, not any slide. `isSliding` alone is "slip angle past the grip peak",
// and grinding along a wall is that too - nose into the wall, travelling along
// it - so a wall scrape melted like a powerslide (Paul). The charge is what makes
// a slide a drift, and this is the same pair that earns boost (player.ts
// driftWork): what costs ice is exactly what pays it back.
export const isDrifting = (s: { isSliding: boolean; driftCharge: number }): boolean => s.isSliding && s.driftCharge > 0;

/** The melt multiplier for this step: where you are in the race, times what you are doing. */
export const meltScaleNow = (positionScale: number, sliding: boolean, rate = 1): number =>
  positionScale * (sliding ? DRIFT_MELT_MULT : 1) * rate;

export type MeltVerdict = {
  rank: number;
  field: number;
  scale: number;
  drafting: boolean;
  /** Metres to the leader; 0 when leading. */
  leadGapM: number;
};

// The rule, for one step: where the player stands among the others and what
// that does to the melt. Alone on the track there is no race and no scaling.
export function meltScale(player: number, others: number[], rule: MeltRaceRule): MeltVerdict {
  let ahead = 0;
  let nearestAhead = Infinity;
  let leader = player;
  for (const o of others) {
    if (o > player) {
      ahead++;
      nearestAhead = Math.min(nearestAhead, o - player);
    }
    if (o > leader) leader = o;
  }
  const rank = ahead + 1;
  const drafting = nearestAhead <= rule.draftM;
  const scale = others.length === 0 ? 1 : rank === 1 ? rule.leadScale : drafting ? rule.draftScale : 1;
  return { rank, field: others.length + 1, scale, drafting, leadGapM: leader - player };
}

// Progress along the race for a cube whose only known quantity is the lap
// distance of the track sample under it. ACCUMULATED, exactly as survival does
// for the player (survival.ts step): the start line is not at lap distance
// zero, so reading the sample directly put every ghost most of a lap ahead
// before the lights went out. Deltas from the first reading, a wrap when the
// distance jumps back by more than half a lap (the line), and a wrap only
// counts as a lap when most of one was actually covered.
export type Progress = { update(atSample: number): number; reset(): void };
export function createProgress(lapMetres: number): Progress {
  let prevAt = -1;
  let pos = 0;
  let laps = 0;
  return {
    update(at: number): number {
      if (prevAt >= 0) {
        const step = at - prevAt;
        const half = lapMetres / 2;
        if (step < -half) {
          if (pos > half) laps++;
          pos = 0;
        } else if (step > half) {
          pos = 0; // backwards over the line
        } else {
          pos = Math.max(0, pos + step);
        }
      }
      prevAt = at;
      return laps * lapMetres + pos;
    },
    reset() {
      prevAt = -1;
      pos = 0;
      laps = 0;
    },
  };
}

// THE RESULT. A race is `laps` laps; the pack finishes on its own clock (a
// ghost's lap replayed `laps` times), the player on theirs, and the position is
// how many finished first. Melting out is a DNF: last, no time. Time is shown
// but is not the score - the position is - which is what makes drafting and
// the leader's melt a race rather than a time trial with company.
export type RaceResult = {
  position: number;
  field: number;
  timeMs: number | null;
  dnf: boolean;
  order: { name: string; timeMs: number | null; you: boolean }[];
};

export function raceResult(
  playerMs: number | null,
  ghosts: { name: string; timeMs: number; flyingMs?: number; totalMs?: number; dnf?: boolean; progress?: number }[],
  laps: number,
  playerProgress = 0
): RaceResult {
  // A ghost's race time: given outright (sim/racelap.ts builds it), or its
  // standing lap plus flying laps, or failing both its lap times `laps`. A ghost
  // that melted has no time.
  const rows = ghosts.map((g) => ({
    name: g.name,
    timeMs: g.dnf ? null : g.totalMs ?? g.timeMs + (laps - 1) * (g.flyingMs ?? g.timeMs),
    you: false,
    progress: g.progress ?? 0,
  }));
  const dnf = playerMs === null;
  const you = { name: 'you', timeMs: playerMs, you: true, progress: playerProgress };
  // Finishers by time, then everyone who melted by how far they got. You go in
  // first so a stable sort gives you a tie: a tie is not a beat.
  const all = [you, ...rows].sort((a, b) => {
    if ((a.timeMs === null) !== (b.timeMs === null)) return a.timeMs === null ? 1 : -1;
    if (a.timeMs !== null && b.timeMs !== null) return a.timeMs - b.timeMs;
    return b.progress - a.progress;
  });
  const position = all.indexOf(you) + 1;
  const order = all.map((r) => ({ name: r.name, timeMs: r.timeMs, you: r.you }));
  return { position, field: rows.length + 1, timeMs: playerMs, dnf, order };
}

// THE SEAM race.html uses to hand main.ts a field. Null in the shipped game, so
// nothing below the seam runs for a player; set before main.ts is imported.
/** `recording` starts from rest. `flying`: the lap as driven, when it was a rolling one given a launch (sim/racelaunch.ts) - laps two and three use it as it is. */
export type FieldEntry = { userId?: string; name: string; timeMs: number; recording: GhostRecording; flying?: GhostRecording; /** A race driven whole, placed as it is (the player's own best, data/bestrun.ts): `recording` is then unused. */ race?: RaceRecording; self?: boolean; /** Candidate flying laps for laps 2 and 3, by lap ms (sim/rival.ts): the leader of a shipped pack. */ rivals?: { timeMs: number; recording: GhostRecording }[]; /** Laps 2 and 3, dealt from the pack's flying laps (sim/racedirector.ts). */ dealt?: GhostRecording[] };
export type RaceClock = { lap: number; laps: number; elapsedMs: number; /** the player's metres along the race */ progress: number };
/** A ghost in the running order: metres along the race, and its time once its laps are run. */
export type GhostStanding = { name: string; progress: number; finishedMs: number | null; melted?: boolean };
export type MeltRaceField = {
  /** Replace the array (never mutate it) to hand over a new pack: main.ts seats it on the next restart. */
  entries: FieldEntry[];
  rule: MeltRaceRule;
  laps: number;
  /** How many of the pack are set to melt out (raceladder.ts packMeltOuts), read when a pack is seated. */
  meltOuts?: number;
  /** Every physics step: the verdict, where each ghost is, and the race clock. */
  onVerdict?: (v: MeltVerdict, ghosts: GhostStanding[], clock: RaceClock) => void;
  /** Once, when the player finishes the last lap or melts out. */
  onFinish?: (r: RaceResult) => void;
  /** Every frame: where each ghost's name tag goes on screen, and whether it shows. */
  onTags?: (tags: { name: string; x: number; y: number; on: boolean; dist: number }[]) => void;
  /** Lobby (race.ts): no pack, the camera rides, nothing counts; cleared + restart() seats the grid. Count-in beats: 3, 2, 1, 0 = GO, null = clear. */
  lobby?: boolean;
  noMelt?: boolean; // a stage that does not melt (sim/stages.ts): no flakes on the road, no melt lessons
  onCountdown?: (beat: number | null) => void; solid?: 'hold' | 'dodge'; // solid: DEV, ?solid=1 or =dodge, opponents you can hit (sim/solidpack.ts)
  /** Every restart, from any source (R, the pause panel, the card's Race again): back to the grid. */
  onReset?: () => void;
  restart?: () => void; // set by main.ts: a standing restart of the same race
  onRun?: (run: { recording: GhostRecording; finishStep: number }) => void; // the player's own race, to the line and a cool-down past it (data/bestrun.ts)
};
let field: MeltRaceField | null = null;
export function setMeltRaceField(f: MeltRaceField | null): void {
  field = f;
}
export const meltRaceField = (): MeltRaceField | null => field;
