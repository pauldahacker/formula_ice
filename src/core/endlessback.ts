// The wrong way's glue (sim/wayback.ts has the rules and Paul's words): the drain off the health and what it says. Called by core/endlessrun.ts after each physics step.
import type { BuiltTrack } from '../sim/tracktypes';
import type { PlayerState } from '../sim/player';
import type { Endless } from '../sim/endless';
import { createWayBack, createBackRoad } from '../sim/wayback';
import { HP } from '../sim/endlessperks';

const END = 40; // samples from the very start of the built road, two kilometres behind the start line: the run ends there, not on nothing (only a full, upgraded bar at the run's top speed gets that far)

export type BackRun = {
  /** Before the rules' step: metres of road it has just covered the wrong way for the first time. */
  road(p: PlayerState): number;
  /** Health is draining. */
  draining(): boolean;
  /** The treadmill moved the cube. */
  wrapped(): void;
  /** After a physics step: true when the drain took the last of the health. */
  step(p: PlayerState, dt: number): boolean;
  /** Back from the secret: nothing drains, and the road it drifted on there has been paid. */
  home(): void;
  reset(): void;
};

/** Stands the cube on sample `i`, in the middle, along the road, at `v` m/s. The caller seats the road's search. */
export function standAt(p: PlayerState, track: BuiltTrack, i: number, v: number): void {
  const s = track.samples[i], flat = Math.hypot(s.tangent.x, s.tangent.z) || 1, h = Math.atan2(-s.tangent.x, -s.tangent.z);
  Object.assign(p, { x: s.x, y: s.y + 0.5, z: s.z, prevX: s.x, prevY: s.y + 0.5, prevZ: s.z, heading: h, prevHeading: h, vx: (s.tangent.x / flat) * v, vz: (s.tangent.z / flat) * v, boost: 0 });
  p.air = p.landing = p.touchdown = undefined;
}

export function createBackRun(track: BuiltTrack, rules: Endless, call: (text: string) => void): BackRun {
  const way = createWayBack(), ground = createBackRoad();
  let draining = false;
  return {
    road: (p) => (p.air || !p.lastTrackQuery ? 0 : ground.step(p.lastTrackQuery.index)),
    draining: () => draining,
    wrapped: ground.reset,
    step(p, dt) {
      const i = p.lastTrackQuery?.index ?? -1, st = rules.state;
      if (p.air || i < 0 || st.over) return false;
      const w = way.step(p, track.samples[i].tangent, dt);
      draining = w.drain > 0;
      if (w.began) call('Losing health');
      if (w.drain) st.ice = i < END ? 0 : Math.max(0, st.ice - w.drain / HP);
      if (st.ice > 1e-6) return false;
      st.ice = 0;
      return (st.over = true);
    },
    home() { way.reset(); ground.moved(); draining = false; },
    reset() { way.reset(); ground.reset(); draining = false; },
  };
}
