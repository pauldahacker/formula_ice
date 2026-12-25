// The line down the middle of a generated road, as a recording: frame i is physics step i
// (ghost recordings have no timestamps), at a steady speed. The endless road has no lap
// driven by a person, and survival needs one: it measures distance along it. This is that
// lap, made from the road itself: one sequence of it, seam to seam.
import type { BuiltTrack } from './tracktypes';
import { SAMPLE_SPACING } from './tracktypes';
import type { GhostFrame } from '../render/ghost';

const STEP_HZ = 120;

/** The middle of a road from sample `from` to sample `to` (the whole of it by default) at `speed` m/s. The cube's middle rides half a metre above the ground. */
export function centreLine(track: BuiltTrack, speed = 30, from = 0, to = track.samples.length - 1): GhostFrame[] {
  const S = track.samples;
  const frames: GhostFrame[] = [];
  const per = speed / STEP_HZ / SAMPLE_SPACING; // samples per frame
  for (let at = from; at < to; at += per) {
    const i = Math.floor(at), k = at - i;
    const a = S[i], b = S[Math.min(S.length - 1, i + 1)];
    frames.push({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k + 0.5, z: a.z + (b.z - a.z) * k, heading: Math.atan2(-a.tangent.x, -a.tangent.z) });
  }
  return frames;
}

/** The same line in the shape survival asks a trainer for. */
export function lineTrainer(track: BuiltTrack, speed = 30, from = 0, to = track.samples.length - 1): { name: string; timeMs: number; rate: number; recording: { frames: GhostFrame[] } } {
  const frames = centreLine(track, speed, from, to);
  return { name: 'The road', timeMs: Math.round((frames.length / STEP_HZ) * 1000), rate: 1, recording: { frames } };
}
