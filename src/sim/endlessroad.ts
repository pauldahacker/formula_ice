// THE ENDLESS ROAD: not a circuit, A SEQUENCE THAT REPEATS (Paul, 2026-12-19: "i dont want a
// real closed circuit, i want a repeating sequence. no matter what the track path is, as long
// as the start and end are at a long enough distance from each other, we can just repeat that
// sequence forever"; and "i dont want the track to be sectioned... more random succession").
//
// So the road is DRAWN BY CHANCE, from a seed: sweepers, hairpins, esses, helixes up and down,
// dives, climbs, waves and twisting straights come in no order, and each carries whatever else
// the dice give it at the same time (a climb that rolls, a turn that narrows). Two things are
// kept true while it is drawn: the heading never strays far from "onward", so the road keeps
// leaving where it has been, and it ends pointing the way it began, at the height it began.
// Then one copy follows another by a plain shift (`shift`), for ever.
//
// What the game is given is one sequence with the end of the copy before it in front and the
// start of the copy after it behind: far enough each way (`VIEW_M`) that from anywhere a
// player can be, everything in sight is there. Crossing the far seam, the cube is put back by
// one shift (core/endlessrun.ts) and nothing on screen moves.
// PURE, like everything in sim/. A seed that tangles with itself is refused and the next tried.
import type { MapData } from './map';
import type { TrackPoint } from './tracktypes';

export const VIEW_M = 520; // how far the eye reaches: the fog's far edge in this mode
export const START_WIDTH = 24;
const TARGET_M = 6800; // one sequence, about (6000 of the dice, 800 of the two jumps' crests)
const BANK_K = 620, BANK_MAX = 16;
const STRAY = 72; // degrees the heading may wander from onward
const CLEAR_UP = 10; // metres between two levels of road, at least
const ROOM = 6; // metres between the edges of two stretches on one level, at least

/** `kick`: a ramp, steeper to its end. `gap`: NO ROAD HERE (sim/jump.ts); the line through it leaves at this grade and comes down level, and `bend`s by so many degrees just past the lip. `jump`: its part in a jump. */
export type Piece = { len?: number; turn?: number; r?: number; dy?: number; roll?: [number, number]; twist?: [number, number]; width?: number; kick?: boolean; gap?: number; bend?: number; jump?: 'ramp' | 'gap' | 'land' | 'out' };
export type Pt = { x: number; z: number; y: number; s: number; w: number; bank: number; piece: number };
// THE JUMPS (Paul, 2026-12-21: "a gap in the track, with a ledge on point a rising up, then a drop, and further back, the
// continuation of the track... a lot of air time (maybe 1.5 seconds)... point b should have a wide enough road"). The
// first was one jump in the middle, behind a 120m straight, onto a landing dead ahead, and he drove it: "its way too
// easy, i think the jump should occur at a less predictable time, and the landing must not be just a straight jump,
// there should be an angle. right now it seems practically impossible to fail". So:
//   NO STRAIGHT IN FRONT: the ramp follows whatever the dice had laid, and there are several a sequence, unevenly apart.
//   THE LANDING IS OFF TO ONE SIDE: just past the lip the line turns BEND degrees, left and right in turn, and the landing
//   lies along that. A cube that leaves straight comes down beside it. It has to be TURNED ON THE RAMP.
// He drove that too: "still it feels like there is too much space given to make/land the jump, i want there to be the
// jump, then almost directly a turn or something, right now it looks like a plane landing strip". So THE LANDING IS A
// PAD AND THE ROAD TURNS AT ONCE: PAD_M long, then TURN degrees back across, and another turn that puts the heading
// back where the dice had it. EVERY CUBE COMES DOWN ON THE SAME SPOT whatever its speed (sim/jump.ts: gravity goes
// with the launch speed). Laid where the dice have drawn JUMPS_AT metres, WITHOUT A THROW OF THEM.
// Newcomers could not learn it (Paul, 2026-12-21: "you dont see the track where you land on... always have a steep descent
// before jump ramps so that you see the destination"). So EVERY JUMP IS COME AT OVER A CREST: UP_M of climb that hides it,
// then DOWN_M of steep descent from which the ramp, the gap and the pad off to its side are all in sight below.
export const JUMPS_AT = [2100, 5150], LIP_GRADE = 0.2, GAP_M = 95, BEND = 16, PAD_M = 65, TURN = 56, CREST = 45, UP_M = 220, DOWN_M = 180;
const RAMP_M = 70, RISE = (LIP_GRADE * RAMP_M) / 2, rad = (deg: number) => (deg * Math.PI) / 180, TURN_R = 80, BACK_R = 110;
const JUMP_M = UP_M + DOWN_M + RAMP_M + GAP_M + PAD_M + rad(TURN) * TURN_R + rad(TURN - BEND) * BACK_R;
const jumpTo = (side: number): Piece[] => [
  { len: UP_M, dy: CREST, width: 26 }, { len: DOWN_M, dy: -CREST, width: 26 },
  { len: RAMP_M, dy: RISE, kick: true, width: 26, jump: 'ramp' }, { len: GAP_M, dy: -RISE, gap: LIP_GRADE, bend: side * BEND, width: 36, jump: 'gap' },
  { len: PAD_M, width: 32, jump: 'land' }, { turn: -side * TURN, r: TURN_R, width: 26, jump: 'out' }, { turn: side * (TURN - BEND), r: BACK_R, width: 28 },
];
export type Road = {
  map: MapData; seed: number; pieces: Piece[];
  /** One sequence's length, and the move from one copy to the next. */
  period: number; shift: { x: number; z: number };
  /** Metres of the copy before, in front of the start, and of the copy after, past the end. */
  lead: number; ahead: number;
  /** The jumps, as points of one sequence: the ramp's foot, the lip, where the road begins again, where the turn after its pad ends. */
  jumps: { from: Pt; lip: Pt; land: Pt; to: Pt; /** 1: the landing is off to the left, -1 to the right. */ side: number }[];
};

const dice = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const HOME_CLIMB = 50, LEAD_M = 2100; // metres the last bends climb to the seam; road built behind the start at least (a full bar melts within it: sim/wayback.ts)
/** The sequence a seed draws. */
export function draw(seed: number): Piece[] {
  const rnd = dice(seed), span = (a: number, b: number) => a + (b - a) * rnd();
  const pieces: Piece[] = [{ len: 100, width: START_WIDTH }];
  let h = 0, y = 0, length = 100, width = START_WIDTH, last = '', tight = false;
  const add = (p: Piece) => {
    if (rnd() < 0.4) width = [18, 22, 26, 30][Math.floor(rnd() * 4)];
    p.width = p.r !== undefined && p.r < 50 ? Math.min(width, 22) : width; // a tight turn is a narrow one
    pieces.push(p);
    length += p.turn !== undefined ? (Math.abs(p.turn) * Math.PI * p.r!) / 180 : p.len!;
    h += p.turn ?? 0;
    y += p.dy ?? 0;
  };
  // A turn of about `a` degrees, signed: either way by chance, unless that would stray from onward, and no further than that.
  const bend = (a: number) => { let s = rnd() < 0.5 ? 1 : -1; if (Math.abs(h + s * a) > STRAY) s = -s; return s * Math.max(18, Math.min(a, STRAY - s * h)); };
  // Up or down: by chance, leaning back toward the middle.
  const lift = (m: number) => (rnd() < 0.5 - y / 170 ? m : -m);
  // A run of `len` metres: more often a slow curve than a straight.
  const run = (len: number): Piece => { if (rnd() < 0.3) return { len }; const a = bend(span(18, 55)); return { turn: a, r: len / (Math.abs(a) * 0.01745) }; };
  const rolling = (): Piece => (rnd() < 0.35 ? { roll: [span(1.2, 2.1), span(42, 54)] } : {});
  // [name, weight, tight (the next move is an open one), what it lays]
  const moves: [string, number, boolean, () => void][] = [
    ['sweep', 4, false, () => { const a = bend(span(35, 95)), r = span(70, 150); add({ turn: a, r, dy: lift(span(0, 0.1) * Math.abs(a) * r * 0.0175), ...rolling() }); }],
    // A switchback: round and back again, so the road goes on the way it was going.
    ['hairpins', 2, true, () => { const a = span(150, 178) * (rnd() < 0.5 ? 1 : -1), r = span(30, 40), fall = lift(span(2, 7)); add({ turn: a, r, dy: fall }); add({ len: span(40, 90), dy: fall / 2 }); add({ turn: -a, r, dy: fall }); }],
    ['esses', 2, true, () => { const a = span(40, 62), r = span(40, 62); let s = h > 0 ? -1 : 1; for (let i = 2 * Math.floor(span(1, 3)); i > 0; i--, s = -s) add({ turn: s * a, r, dy: lift(span(0, 4)) }); }],
    // A helix: whole turns over itself, so it leaves on the line it came in on, a level or two up or down.
    ['helix', 3.2, true, () => { const turns = [1, 1, 1, 2, 2, 3][Math.floor(rnd() * 6)], r = span(30, 44); add({ len: 60 }); add({ turn: (rnd() < 0.5 ? 360 : -360) * turns, r, dy: lift(turns * span(14, 17)) }); add({ len: 60 }); }], // level either side: a slope there closes the gap between the levels
    ['dive', 2.4, false, () => { const len = span(110, 200), down = y > -70; add({ ...run(len), dy: down ? -len * span(0.14, 0.24) : len * span(0.1, 0.16) }); }],
    ['waves', 2, false, () => add({ ...run(span(150, 250)), dy: lift(span(0, 8)), roll: [span(1.6, 2.3), span(44, 54)] })],
    ['twister', 2, false, () => add({ ...run(span(140, 230)), dy: lift(span(0, 10)), twist: [span(13, 20), span(70, 110)], ...rolling() })],
    ['kink', 1.5, false, () => { const a = bend(span(22, 40)); add({ turn: a, r: 55 }); add({ turn: -a, r: 55 }); }],
  ];
  const total = moves.reduce((sum, m) => sum + m[1], 0);
  let jumped = 0;
  while (length < TARGET_M) {
    if (length >= JUMPS_AT[jumped]) { pieces.push(...jumpTo(jumped++ % 2 ? -1 : 1)); length += JUMP_M; }
    let pick = rnd() * total, move = moves[0];
    for (const m of moves) if ((pick -= m[1]) < 0) { move = m; break; }
    if (move[0] === last || (tight && move[2])) continue; // never the same thing twice running, and room after anything wound up
    last = move[0];
    tight = move[2];
    move[3]();
  }
  // Home: the heading back to onward the short way, the height back to where it began (by a helix when it is far), and a straight run to the seam.
  width = START_WIDTH;
  const back = ((((-h + 180) % 360) + 360) % 360) - 180;
  if (Math.abs(back) > 1) pieces.push({ turn: back, r: span(70, 110), width: 22 });
  const off = y + HOME_CLIMB, turns = Math.round(Math.abs(off) / 15.5);
  if (turns) pieces.push({ len: 60, width: 22 }, { turn: (rnd() < 0.5 ? 360 : -360) * turns, r: span(32, 42), dy: -Math.sign(off) * turns * 15, width: 22 }, { len: 60, width: 22 });
  // THE LAST 500m ARE THE WAY TO THE SECRET (sim/jellyleap.ts; Paul: "more of a downward slope, maybe a few turns, so that it makes the user curious"): met from the start, flat, then four bends falling away.
  const climb = HOME_CLIMB - (off - Math.sign(off) * turns * 15), bends = [38, -76, 76, -38];
  pieces.push({ len: 64, width }, ...bends.map((turn) => ({ turn, r: 90, dy: (climb * Math.abs(turn)) / 228, width })), { len: 80, width });
  return pieces;
}

/** Walks the pieces from the origin, heading onward (-z): a point every `step` metres, or as many as each piece needs. */
export function walk(pieces: Piece[], step = 0): Pt[] {
  const out: Pt[] = [{ x: 0, z: 0, y: 0, s: 0, w: START_WIDTH, bank: 0, piece: -1 }];
  let x = 0, z = 0, y = 0, h = 0, s = 0, w = START_WIDTH;
  for (const [piece, p] of pieces.entries()) {
    const turn = ((p.turn ?? 0) * Math.PI) / 180;
    const len = turn ? Math.abs(turn) * p.r! : p.len!;
    const n = Math.max(2, Math.ceil(len / (step || (p.roll || p.gap ? 8 : turn ? Math.min(12, p.r! * 0.26) : 12))));
    const bent = (k: number) => { const t = Math.min(1, Math.max(0, (k - 0.1) / 0.3)); return (((p.bend ?? 0) * Math.PI) / 180) * t * t * (3 - 2 * t); }; // a gap's turn: all of it between a tenth and four tenths of the way over
    // Points are kept about as far apart everywhere: the spline through them folds where a long gap meets a short one.
    const lean = turn ? -Math.sign(turn) * Math.min(BANK_MAX, BANK_K / p.r!) : 0; // a left turn banks negative (track2)
    const [y0, w0] = [y, w];
    for (let i = 1; i <= n; i++) {
      const k = i / n, dh = turn ? turn / n : bent(k) - bent((i - 1) / n), ease = k * k * (3 - 2 * k);
      // Along the chord of this step: exact for a straight, and for an arc the chord of its angle.
      const chord = turn ? 2 * p.r! * Math.sin(Math.abs(dh) / 2) : len / n;
      x += -Math.sin(h + dh / 2) * chord;
      z += -Math.cos(h + dh / 2) * chord;
      h += dh;
      s += len / n;
      const fade = Math.sin(k * Math.PI) ** 0.6; // what rides on a piece starts and ends at nothing
      // A ramp steepens to its lip. The line through a gap GOES ON STRAIGHT at the lip's grade for a fifth of it and is level for
      // its last fifth: bent sooner, the spline through these points took a fifth off the grade the lip was built to.
      const fall = Math.min(1, Math.max(0, (k - 0.2) / 0.6)), drop = fall * fall * (3 - 2 * fall);
      const rise = p.kick ? k * k : p.gap ? drop : turn ? k : ease, leave = p.gap ? p.gap * len * k * (1 - drop) : 0;
      y = y0 + (p.dy ?? 0) * rise + leave + (p.roll ? p.roll[0] * Math.sin((k * len * 2 * Math.PI) / p.roll[1]) * fade : 0);
      w = w0 + ((p.width ?? w0) - w0) * ease;
      const bank = lean * Math.min(1, k * 5, (1 - k) * 5) + (p.twist ? p.twist[0] * Math.sin((k * len * 2 * Math.PI) / p.twist[1]) * fade : 0);
      out.push({ x, z, y, s, w, bank, piece });
    }
    y = y0 + (p.dy ?? 0); // the roll's last ripple is not carried on
  }
  return out;
}

/** Why a sequence cannot be used, or null: it must leave, and never come near itself or its copies except a level apart. */
export function tangle(pieces: Piece[]): string | null {
  const P = walk(pieces, 5), end = P[P.length - 1];
  if (Math.hypot(end.x, end.z) < 1400) return `it ends ${Math.hypot(end.x, end.z).toFixed(0)}m from its start: not far enough to repeat`;
  const cell = 48, grid = new Map<string, Pt[]>();
  const key = (x: number, z: number) => `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
  for (const p of P) grid.set(key(p.x, p.z), [...(grid.get(key(p.x, p.z)) ?? []), p]);
  for (const copy of [0, 1]) for (const p of P) {
    const [px, pz] = [p.x + copy * end.x, p.z + copy * end.z];
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) for (const q of grid.get(key(px + dx * cell, pz + dz * cell)) ?? []) {
      if (Math.abs(p.s + copy * end.s - q.s) < 110) continue; // its own neighbours along the road, the seam's included
      if (Math.hypot(px - q.x, pz - q.z) < (p.w + q.w) / 2 + ROOM && Math.abs(p.y + copy * end.y - q.y) < CLEAR_UP) return `at ${p.s.toFixed(0)}m it meets ${copy ? 'the next copy' : 'itself'} at ${q.s.toFixed(0)}m`;
    }
  }
  return null;
}

/** The road that is shipped to whoever asks for none: picked from the plots of a search (scripts/roadprobe.mjs), five helixes, dives, waves and twists. */
export const SEED = 259;

export function buildRoad(seed = SEED): Road { // the first seed from there on whose sequence does not tangle
  for (let tries = 0; tangle(draw(seed)); seed++) if (++tries > 400) throw new Error('four hundred seeds and every sequence tangles: the moves have changed, look at what tangle() says');
  const pieces = draw(seed);
  const fine = walk(pieces, 5), end = fine[fine.length - 1];
  // How much of the copies either side can be seen from this one: anything of theirs within sight of anything of ours.
  const near = (p: Pt, dx: number, dz: number) => fine.some((q, i) => i % 4 === 0 && Math.hypot(p.x + dx - q.x, p.z + dz - q.z) < VIEW_M + 40);
  const ahead = fine.reduce((m, p) => (p.s > m && near(p, end.x, end.z) ? p.s : m), 300) + 30;
  const lead = Math.max(LEAD_M, end.s - fine.reduce((m, p) => (p.s < m && near(p, -end.x, -end.z) ? p.s : m), end.s - 300) + 30);
  const one = walk(pieces);
  const point = (p: Pt, k: number): TrackPoint => ({ x: p.x + k * end.x, z: p.z + k * end.z, elevation: p.y, width: p.w, banking: p.bank, grip: 1 });
  const track = [...one.filter((p) => p.s >= end.s - lead && p.s < end.s - 1e-6).map((p) => point(p, -1)), ...one.map((p) => point(p, 0)), ...one.filter((p) => p.s > 1e-6 && p.s <= ahead).map((p) => point(p, 1))];
  const last = (piece: number) => one.findLast((p) => p.piece === piece)!;
  const jumps = pieces.flatMap((p, i) => (p.jump === 'ramp' ? [{ from: one.findLast((q) => q.piece < i)!, lip: last(i), land: last(i + 1), to: last(i + 3), side: Math.sign(pieces[i + 1].bend ?? 0) }] : []));
  return { map: { track, closedLoop: false, start: { x: 0, z: 0, rotation: 0 } }, seed, pieces, period: end.s, shift: { x: end.x, z: end.z }, lead, ahead, jumps };
}
