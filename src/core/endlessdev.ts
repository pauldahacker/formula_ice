// Endless: THE DEV SEAM, `window.__endless`, for stills and staged hits (the browser pane cannot drive: CLAUDE.md).
// `stand(p, m, across, i, kind)` stands obstacle `i` `m` metres ahead of the cube, so a hit can be staged. `slow` stretches
// a hit's beat and its drawing (6: six times as long), `view` photographs the cube from a side ([right, up, back] metres).
// Split from endlessrun.ts, which is at its size.
import type { BuiltTrack } from '../sim/tracktypes';
import type { PlayerState } from '../sim/player';
import { SIZES } from '../sim/endless';
import type { Endless, Kind, Obstacle } from '../sim/endless';
import type { RoadLoop } from './roadloop';

export function createEndlessDev(track: BuiltTrack, loop: RoadLoop | null, rules: Endless, field: { show(list: Obstacle[]): void }, heal: { hold: number | null }) {
  const dev = {
    slow: 1,
    view: null as [number, number, number] | null,
    jumps: loop?.jumps ?? [], // the jumps' samples, for a still of one
    secret: null as { hold: number | null } | null, // the leap behind the start line, held at `hold` seconds (core/endlesssecret.ts)
    world: null as number | null, // the endless road's world, held: 2 is the third, 2.5 half way into the fourth
    go(p: PlayerState, metres: number) { // stands the cube `metres` along the sequence, for a still
      const at = track.samples[(loop?.from ?? 0) + Math.round(metres * 2)];
      Object.assign(p, { x: at.x, y: at.y + 0.5, z: at.z, prevX: at.x, prevZ: at.z, vx: 0, vz: 0, heading: Math.atan2(-at.tangent.x, -at.tangent.z) });
      loop?.seat(p);
    },
    rules, heal, // `heal.hold = 0.3` holds the healing look there, for a still
    stand(p: PlayerState, ahead: number, across = 0, i = 0, kind = 1) {
      const o = rules.obstacles[i];
      const fx = -Math.sin(p.heading), fz = -Math.cos(p.heading), x = p.x + fx * ahead - fz * across, z = p.z + fz * ahead + fx * across;
      const ground = track.samples.reduce((best, s) => (Math.abs(s.y - p.y) < 6 && (s.x - x) ** 2 + (s.z - z) ** 2 < (best.x - x) ** 2 + (best.z - z) ** 2 ? s : best)).y; // the road there, on this level
      Object.assign(o, { kind, hw: SIZES[kind as Kind][0], hl: SIZES[kind as Kind][1], x, z, y: ground, tx: fx, tz: fz, alive: true, passed: false, lon: NaN });
      field.show(rules.obstacles);
    },
  };
  if (import.meta.env.DEV) (window as unknown as { __endless?: object }).__endless = dev; // the mode ships; its seam does not
  return dev;
}
