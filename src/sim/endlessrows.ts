// Where the endless prototype's obstacles stand (sim/endless.ts has what they cost): rows
// across the road, each cut into lanes with some blocked and AT LEAST ONE LEFT OPEN, closer
// together and fuller WITH THE DISTANCE. First guesses, like the rest of it.
// IT GETS HARDER BY THE METRE, NOT BY THE LAP (Paul, 2026-12-21: "the game becomes a bit too hard a bit too quickly...
// when it starts having 3 fins on the tracks it gets super tough. maybe we could make the fins increase more gradually,
// but dont make it too easy"). It was a step a lap: every row of the second pass of the road (from 5,082m) had a blade
// more and stood 7m closer, and a day of his runs ended about 6,000m. Now the first 3km are as they were, and from
// there the SAME step is spread over 7km (`level`): the extra blade comes to one row in ten, then two, and the rows
// close by the metre. What lap one was at 5km is reached at 10km, and what lap two was at 10km, at 17km.
// THERE IS NO CORRIDOR ALONG A WALL (Paul, 2026-12-19: "just hugging one side makes it practically impossible to
// crash"). Rows kept 1.2m off both walls and a blade in a wall lane stood anywhere in it, so a strip a cube wide ran
// the length of each wall with almost nothing in it. Lanes now span the whole road, a blade in a wall lane stands
// AGAINST the wall, and every row has one, the walls taking turns: each wall is shut every other row at least.
import { SAMPLE_SPACING, type BuiltTrack } from './tracktypes';
import type { Obstacle, Kind } from './endless';
import { SIZES } from './endless';
import { acrossFork } from './raceflakes';

const SPACING_M = 64, SPACING_PER_LEVEL = 7, SPACING_MIN = 36; // metres between rows: closer with every level
const EASY_M = 3000, LEVEL_M = 7000; // the run is level 0 for this long, then climbs one level in this many metres
const FIRST_ROW_M = 90, LAST_ROW_M = 40; // a clean launch, and a clean line
const LANE_M = 3.6; // rows are cut into lanes about this wide: room for the broadest head and a cube beside it
const FILL = 0.3, FILL_PER_LEVEL = 0.1, FILL_MAX = 0.7; // the share of a row's lanes that are blocked
const BEHIND_AS_M = EASY_M; // the rows behind the start stand as they do this far into a run: the drain is the hard part there
const FLAKE_CLEAR = 3.5; // nothing stands on a snowflake
// THE OUTSIDE WALL OF A BEND IS LEFT OPEN EARLY IN A RUN (Paul, 2026-12-21, watching newcomers: "a lot of people do not
// release the 'w' or up arrow... only gamers or experts. this makes some of the fins very hard to dodge for them,
// especially the wall-hugging ones", and the hits were "mostly in bends"). A cube at full throttle runs wide onto the
// outside wall and slides along it (riding it already costs speed), and a blade stood there every other row, hidden by
// the bend. Not a metre before EASY_M; then, row by row, in a growing share of rows, all of them LEVEL_M later.
const BEND_R = 220, BEND_LOOK = 30; // a bend: tighter than this radius, measured across this many samples either side

/** -1 or 1: the wall on the outside of the bend sample `on` is in (-1: the left of the road's `right`); 0 on a straight. */
export function outsideWall(track: BuiltTrack, on: number): number {
  const S = track.samples, s = S[on], path = s.pathIndex;
  let a = on, b = on;
  while (a > 0 && on - a < BEND_LOOK && S[a - 1].pathIndex === path) a--;
  while (b < S.length - 1 && b - on < BEND_LOOK && S[b + 1].pathIndex === path) b++;
  const span = Math.hypot(S[b].x - S[a].x, S[b].z - S[a].z) || 1;
  const toRight = ((S[b].tangent.x - S[a].tangent.x) * s.right.x + (S[b].tangent.z - S[a].tangent.z) * s.right.z) / span; // about 1 / radius, signed
  return Math.abs(toRight) < 1 / BEND_R ? 0 : toRight > 0 ? -1 : 1;
}

const hash01 = (a: number, b: number): number => {
  const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return x - Math.floor(x);
};

/** THE FINS ON THE WAY TO THE SECRET: rows on the `length` metres of road BEFORE sample `from`, as many as a run begins with,
 *  a clear stretch at both ends, POINTING AS EVERY FIN ON THE ROAD DOES (Paul, 2026-12-24: "the fins should be the same
 *  direction as all fins on the track"; they were turned round to face a cube going back). They pay close calls as any other. */
export function layoutBehind(track: BuiltTrack, from: number, length: number): Obstacle[] {
  const back = Float32Array.from(track.samples, (_, i) => (i <= from ? (from - i) * SAMPLE_SPACING : -1e9));
  return layoutObstacles(track, back, length, 1, [], BEHIND_AS_M);
}

/** How hard the run is `metres` in: 0 at the start, a fraction more with every metre past the easy ones. */
export const level = (metres: number): number => Math.max(0, metres - EASY_M) / LEVEL_M;
/** How far apart the rows are at this level, metres. */
export const rowSpacing = (lv: number): number => Math.max(SPACING_MIN, SPACING_M - SPACING_PER_LEVEL * lv);
/** How many of a row's `lanes` are blocked: the opening count, plus the level's share, the odd blade by the row's own draw `h`. */
export function blockedAt(lanes: number, lv: number, h: number): number {
  const more = lanes * (Math.min(FILL_MAX, FILL + FILL_PER_LEVEL * lv) - FILL);
  return Math.min(lanes - 1, Math.max(1, Math.round(lanes * FILL) + Math.floor(more) + (h < more % 1 ? 1 : 0)));
}

/**
 * A lap's obstacles: rows across the road, each cut into lanes with some blocked and AT LEAST
 * ONE LEFT OPEN, more blocked and closer together the further the run has come. Deterministic
 * in the lap, like the flakes: every run of lap two meets the same road. A row inside a fork
 * is on every branch. `period`: a whole lap's metres, where `lapMetres` is only the part to lay.
 */
export function layoutObstacles(track: BuiltTrack, lapDistance: ArrayLike<number>, lapMetres: number, lap: number, avoid: { x: number; z: number }[] = [], period = lapMetres): Obstacle[] {
  const laid: Obstacle[] = [];
  let row = 0;
  for (let d = lap === 0 ? FIRST_ROW_M : LAST_ROW_M; d <= lapMetres - LAST_ROW_M; d += rowSpacing(level(lap * period + d)), row++) {
    const lv = level(lap * period + d);
    const at = Math.round(d); // whole metres: a row between two samples was one sample on this copy of the road and the other on the next
    let best = 0;
    for (let i = 1; i < track.samples.length; i++) if (Math.abs(lapDistance[i] - at) < Math.abs(lapDistance[best] - at)) best = i;
    for (const on of acrossFork(track, best)) {
      const s = track.samples[on];
      const usable = s.width;
      const lanes = Math.max(2, Math.floor(usable / LANE_M));
      const lane = usable / lanes;
      const blocked = blockedAt(lanes, lv, hash01(row * 7 + 3, lap * 31 + 11));
      // This row's wall lane first, then the lanes with the lowest draws.
      const shut = row % 2 === 0 ? 0 : lanes - 1;
      // In a bend the outside wall's lane takes no blade on this row, unless the run has come far enough for this row's draw.
      const out = outsideWall(track, on), open = out && hash01(row * 17 + 9, lap * 29 + 5) >= lv ? (out < 0 ? 0 : lanes - 1) : -1;
      const draws = Array.from({ length: lanes }, (_, k) => ({ k, h: hash01(row * 13 + lap * 101 + 1, k + 1) })).filter((p) => p.k !== open).sort((p, q) => (p.k === shut ? -1 : q.k === shut ? 1 : p.h - q.h));
      const tl = Math.hypot(s.tangent.x, s.tangent.z) || 1;
      for (const { k, h } of draws.slice(0, blocked)) {
        const kind: Kind = h * 7 % 1 < 0.25 ? 0 : h * 7 % 1 < 0.75 ? 1 : 2;
        const [hw, hl] = SIZES[kind];
        const slack = Math.max(0, lane / 2 - hw - 0.15);
        const wall = k === 0 ? -1 : k === lanes - 1 ? 1 : 0;
        const lat = wall ? wall * (usable / 2 - hw) : -usable / 2 + lane * (k + 0.5) + slack * (hash01(row + 5, k + lap * 17) * 2 - 1);
        const x = s.x + s.right.x * lat, z = s.z + s.right.z * lat;
        if (avoid.some((f) => Math.hypot(f.x - x, f.z - z) < FLAKE_CLEAR)) continue;
        laid.push({ x, y: s.y + s.right.y * lat, z, tx: s.tangent.x / tl, tz: s.tangent.z / tl, hw, hl, kind, ...(wall ? { wall } : {}), row: on, alive: true, passed: false, lon: NaN, pitch: Math.atan2(s.tangent.y, tl), bank: Math.asin(Math.max(-1, Math.min(1, s.right.y))) });
      }
    }
  }
  return laid;
}
