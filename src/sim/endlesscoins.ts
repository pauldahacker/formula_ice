// COINS ON THE ENDLESS ROAD, IN LINES OF FIVE (Paul, 2026-12-22: "the average newcomer will reach around 10k points, which
// amounts to less than 70 coins earned... do you think adding collectible coins on the track (+25 each) is a good idea?",
// then "yes build it with lines of five +5 coins"; having seen them, "+1 for the first 4 coins, and +5 for the last one (make
// it purple or something)"), then +3 and +10. A line every LINE_EVERY_M, 22 coins for the whole of it. They pay COINS and no points. Pure, tested. Where a line stands:
//   THE FIRST, in the opening metres before any blade: it starts in the middle, where the cube is, and leads to the first
//   row's open lane, so a newcomer who only holds accelerate meets one and learns what it is.
//   BESIDE A BLADE, half of them: through a row, BESIDE_AIR from a blade, so taking it dead centre is a close call too.
//   BETWEEN ROWS, the others: from one row's open lane to the next one's: the line shows the way through.
//   ON EACH RAMP, bending to the landing's side: the line IS the turn a jump asks for, which is what newcomers miss. A
//   test drives it with the real physics at every speed a run has, and lands.
// NEVER IN A WALL'S LANE: riding a wall is what this mode charges for.
import type { TrackSample } from './tracktypes';
import type { PlayerState } from './player';
import type { Obstacle } from './endless';
import type { JumpSpan } from './jump';
import { PLAYER_SIZE } from '../core/constants';

export const LINE = 5, LINE_EVERY_M = 400, GAP_M = 9; // coins in a line, metres between lines and between the coins of one: a tenth of a second at top speed
const REACH_M = 1.8, LEVEL_M = 3; // how near the cube's middle takes a coin; another level of the road is not near
const FIRST_AT_M = 58; // the middle of the first line
const LANE_M = 3.6, BESIDE_AIR = 0.9, ROOM_AIR = 0.6; // a lane as the rows are cut (endlessrows.ts); air left beside the blade a line hugs; the least a line ever leaves
const NEAR_M = 100, SWERVE_M = 4; // a line's row is looked for this far past its mark; between two rows a line never swings wider than this
const RAMP_FROM_M = 41, RAMP_DEG = 13; // the ramp's line begins this far before the lip, and has turned this far when it gets there

export const PLAIN_WORTH = 3, LAST_WORTH = 10; // the first four of a line, and the purple one that closes it
// AT ANY SPEED. For an hour a coin taken under high speed paid 1, and the purple one 3, so that crawling along to take them all
// did not pay; but a big turn cannot be driven cleanly above it, "so nearly all coins collected while on big turns will be
// value 1" (Paul, same day): it fined the lines that are hardest to take. By sums, taking them all pays 117 a minute at 40
// m/s and 291 at 80. Do not bring it back.
export const isLast = (c: Pick<Coin, 'worth'>): boolean => c.worth === LAST_WORTH;

export type Coin = { /** What it pays. */ worth: number; x: number; y: number; z: number; tx: number; tz: number; /** The sample it stands on. */ row: number; /** Metres right of the road's middle. */ lat: number; taken: boolean };

const hash01 = (a: number, b: number): number => { const x = Math.sin(a * 91.7 + b * 263.3) * 24634.6345; return x - Math.floor(x); };

/** The lines on one sequence of the road: `from` is its first sample (0.5m apart), `metres` how much of it to lay, `rows` its blades on this lap. */
export function layCoins(S: TrackSample[], from: number, metres: number, lap: number, rows: Obstacle[], jumps: JumpSpan[]): Coin[] {
  const out: Coin[] = [];
  const reach = (LINE - 1) * GAP_M; // samples from a line's middle to its ends
  const onJump = (mid: number) => jumps.some((j) => mid + reach > j.clear && mid - reach <= j.end); // its ramp, its gap, its landing: only the ramp's own line
  const line = (mid: number, lat: (k: number) => number) => {
    for (let k = 0; k < LINE; k++) {
      const on = Math.round(mid + (k - (LINE - 1) / 2) * GAP_M * 2), s = S[on], d = lat(k), tl = Math.hypot(s.tangent.x, s.tangent.z) || 1;
      out.push({ worth: k === LINE - 1 ? LAST_WORTH : PLAIN_WORTH, x: s.x + s.right.x * d, y: s.y + s.right.y * d, z: s.z + s.right.z * d, tx: s.tangent.x / tl, tz: s.tangent.z / tl, row: on, lat: d, taken: false });
    }
  };
  // Each row's blades, by where they stand across the road.
  const blades = new Map<number, { lat: number; hw: number }[]>();
  for (const o of rows) {
    const s = S[o.row!], flat = s.right.x ** 2 + s.right.z ** 2;
    blades.set(o.row!, [...(blades.get(o.row!) ?? []), { lat: ((o.x - s.x) * s.right.x + (o.z - s.z) * s.right.z) / flat, hw: o.hw }]);
  }
  const at = [...blades.keys()].sort((a, b) => a - b);
  const airAt = (row: number, lat: number) => Math.min(...blades.get(row)!.map((b) => Math.abs(b.lat - lat) - b.hw - PLAYER_SIZE / 2));
  // The lanes of a row a line may take: not a wall's, not a blade's.
  const open = (row: number) => {
    const w = S[row].width, lanes = Math.max(2, Math.floor(w / LANE_M));
    return Array.from({ length: Math.max(0, lanes - 2) }, (_, k) => -w / 2 + (w / lanes) * (k + 1.5)).filter((lat) => airAt(row, lat) >= ROOM_AIR);
  };
  const nearest = (lats: number[], to: number) => lats.reduce((a, b) => (Math.abs(b - to) < Math.abs(a - to) ? b : a));

  if (lap === 0 && at.length) {
    const lanes = open(at[0]), to = lanes.length ? nearest(lanes, 0) : 0;
    line(from + FIRST_AT_M * 2, (k) => (to * k) / (LINE - 1));
  }
  for (let n = 1; n * LINE_EVERY_M < metres; n++) {
    const mark = from + n * LINE_EVERY_M * 2, i = at.findIndex((r) => r >= mark), row = at[i], next = at[i + 1];
    if (i < 0 || row - mark > NEAR_M * 2) continue; // a jump: its ramp has a line of its own
    const lanes = open(row);
    if (!lanes.length) continue;
    const ahead = next !== undefined && next - row < NEAR_M * 2 ? open(next) : [], a = nearest(lanes, 0), b = ahead.length ? nearest(ahead, a) : a;
    const wide = Math.abs(b - a) > SWERVE_M; // too far across to weave to: the line runs straight at the next row's lane, if it can start clear of this row
    if (ahead.length && hash01(n, lap + 1) >= 0.5 && !(wide && next - row < reach * 2 + 16)) {
      if (!onJump((row + next) / 2)) line((row + next) / 2, (k) => (wide ? b : a + ((b - a) * k) / (LINE - 1)));
      continue;
    }
    const lat = lanes.reduce((p, q) => (airAt(row, q) < airAt(row, p) ? q : p)); // the open lane nearest a blade, and then nearer
    const blade = blades.get(row)!.reduce((p, q) => (Math.abs(q.lat - lat) - q.hw < Math.abs(p.lat - lat) - p.hw ? q : p));
    const to = lat + Math.sign(blade.lat - lat) * Math.min(Math.max(0, airAt(row, lat) - BESIDE_AIR), LANE_M / 2);
    if (!onJump(row)) line(row, () => to);
  }
  for (const j of jumps) {
    if (j.lip > from + metres * 2) continue;
    const span = (LINE - 1) * GAP_M, bend = Math.tan((RAMP_DEG * Math.PI) / 180) / (2 * span);
    line(j.lip - (RAMP_FROM_M - span / 2) * 2, (k) => -j.side * bend * (k * GAP_M) ** 2); // `side` 1 is a landing to the left
  }
  return out;
}

/** After a physics step: the coins the cube has just reached, taken. */
export function takeCoins(coins: Coin[], p: Pick<PlayerState, 'x' | 'y' | 'z'>): Coin[] {
  const got = coins.filter((c) => !c.taken && (c.x - p.x) ** 2 + (c.z - p.z) ** 2 < REACH_M ** 2 && Math.abs(c.y - p.y) < LEVEL_M);
  for (const c of got) c.taken = true;
  return got;
}
