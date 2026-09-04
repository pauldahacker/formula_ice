// Lap validation: deciding whether a pass through the start line is a real lap,
// and at what fraction of the physics step it happened.
//
// Split out of map.ts, which now owns only "where is the road here" (query and
// reattach). The two were one closure but share no state: the nearest-sample
// hint is a search optimisation, while everything below is a per-lap state
// machine with its own reset. Keeping them apart also means the sector/junction
// rules can be read without the road-following code around them.
import { gateSampleIndex } from './track';
import type { TrackPath, BuiltTrack, TrackSample } from './track';

// Samples counted as "near an end" for point-to-point finish detection.
const NEAR_END_WINDOW = 5;
// How far past the road edge the gate plane still counts as the start line.
const GATE_REACH_MARGIN = 2;
// Closed loops are split into this many ordered sectors for lap validation:
// the player must enter each in forward order, so reverse/partial laps don't
// count. More sectors = stricter.
const LAP_SECTORS = 4;

// The nodes every route has to pass through, in order, starting and ending at
// the start line. Walking the graph from the start node, a fork's branches all
// reconverge on one node - that node is mandatory, the branches are not. The
// walk stops at anything more tangled than that (branches ending on different
// nodes), leaving only the nodes proven mandatory as checkpoints.
//
// Exported because it is also the basis for a branch-invariant lap coordinate:
// the mandatory chain is the one ordering both routes through a fork agree on.
export function mandatoryNodes(paths: TrackPath[], startNode: string): string[] {
  const chain = [startNode];
  let node = startNode;
  for (let step = 0; step < paths.length; step++) {
    const outgoing = paths.filter((p) => p.from === node);
    if (outgoing.length === 0) break; // the finish of a point-to-point map
    const next = outgoing[0].to;
    if (!outgoing.every((p) => p.to === next)) break;
    chain.push(next);
    node = next;
    if (node === startNode) break; // closed the circuit
  }
  return chain;
}

export type LapValidator = {
  // How far through this physics step the cube passed the finish gate (0..1),
  // or null if it didn't. Taking the step's end instead would round every lap
  // time up to a multiple of the timestep, which is coarse enough that players
  // seconds apart in skill land on the same millisecond.
  check(
    sampleIndex: number,
    px: number,
    py: number,
    pz: number,
    x: number,
    y: number,
    z: number
  ): number | null;
  // The same plane test WITHOUT the armed/sector gate: did this step cross the
  // start line forward, valid lap or not. A rolling start spawns behind the
  // line, and the clock has to start at this crossing - which check() cannot
  // report, because no sectors have been driven yet.
  gateCross(px: number, py: number, pz: number, x: number, y: number, z: number): number | null;
  reset(): void;
  // The sample the gate plane stands on - the shared origin for anything that
  // measures distance around the lap.
  finishSample: TrackSample;
};

export function createLapValidator(
  builtTrack: BuiltTrack,
  paths: TrackPath[],
  closedLoop: boolean
): LapValidator {
  const lastIndex = builtTrack.samples.length - 1;
  // A single-spline map has no nodes to check off, so it keeps validating laps
  // by sector; a multi-path map uses its junctions as the checkpoints instead.
  const nodeChain = paths.length > 1 ? mandatoryNodes(paths, paths[0].from) : null;

  // Ordered-checkpoint lap state: the next sector (or junction node) the player
  // must reach, and the sector they were in last frame (to check the finish
  // crossing is forward). Both reset per lap.
  let nextCheckpoint = 1;
  let prevSector = 0;
  let prevPathIndex = 0;
  // Set once a valid lap has reached the seam; the lap then ends on the next
  // forward pass through the gate plane below, a few centimetres further on.
  let armed = !closedLoop;

  // The gate itself, as a plane: the glowing net stands at sample 0 on a loop
  // (world.ts), and NEAR_END_WINDOW samples short of the end of the path that
  // reaches the finish on a point-to-point track. Lap times are measured
  // against this plane, so both ends of a flying lap are the same line and
  // moving it can't lengthen or shorten a lap.
  const finishPath = builtTrack.paths.find((p) => !paths.some((o) => o.from === p.to));
  const finishIndex = closedLoop
    ? gateSampleIndex(builtTrack)
    : Math.max(0, (finishPath?.end ?? lastIndex) - NEAR_END_WINDOW);
  const finishSample = builtTrack.samples[finishIndex];
  const gateNormal = finishSample.tangent;

  // Distance in front of (positive) or behind (negative) the gate.
  function gateDistance(x: number, y: number, z: number): number {
    return (
      (x - finishSample.x) * gateNormal.x +
      (y - finishSample.y) * gateNormal.y +
      (z - finishSample.z) * gateNormal.z
    );
  }

  // Multi-path: the junctions are the checkpoints. A path change counts only
  // when the two paths meet head-to-tail (the cube left one at the node the
  // other starts from) - a lateral hop between two routes that overlap isn't
  // a node crossing, and neither is anything driven backwards, so a reverse
  // lap never completes the chain. Which branch was taken doesn't matter:
  // both reconvene on the same mandatory node.
  function advanceNodeChain(sampleIndex: number): void {
    if (!nodeChain) return;
    const pathIndex = builtTrack.samples[sampleIndex].pathIndex;
    if (pathIndex !== prevPathIndex) {
      const from = builtTrack.paths[prevPathIndex];
      const to = builtTrack.paths[pathIndex];
      if (from.to === to.from && to.from === nodeChain[nextCheckpoint]) nextCheckpoint++;
      prevPathIndex = pathIndex;
    }
    // Armed on reaching the last junction before the finish, not on the
    // finish node itself: that node sits on the gate plane, so waiting for it
    // would race the crossing test below and could drop the lap entirely.
    // The only road left from there leads through the gate anyway.
    if (nextCheckpoint >= nodeChain.length - 1) {
      armed = true;
      nextCheckpoint = 1; // start the node chain over for the next lap
    }
  }

  // Single closed spline: split into ordered sectors. Advance a checkpoint
  // only when the player enters exactly the next sector (forward order), and
  // arm the gate only when every sector was passed AND the start/finish seam
  // is crossed forward (from the last sector into sector 0). A reverse lap
  // hits the sectors out of order and crosses the seam backward, so it never
  // arms.
  function advanceSectors(sampleIndex: number): void {
    const sector = Math.floor((sampleIndex / builtTrack.samples.length) * LAP_SECTORS);
    if (sector === nextCheckpoint) nextCheckpoint++;
    if (nextCheckpoint >= LAP_SECTORS && prevSector === LAP_SECTORS - 1 && sector === 0) {
      armed = true;
      nextCheckpoint = 1; // start the sector chain over for the next lap
    }
    prevSector = sector;
  }

  // Where the step's straight line from prev to current crosses the plane.
  // Backwards through the gate, or not there yet, is not a finish.
  function crossingFraction(
    px: number,
    py: number,
    pz: number,
    x: number,
    y: number,
    z: number
  ): number | null {
    const before = gateDistance(px, py, pz);
    const after = gateDistance(x, y, z);
    if (before >= 0 || after < 0) return null;
    // gateDistance measures against a PLANE, which stretches across the whole
    // world - and any circuit folds back over that plane somewhere far from the
    // line (the far end of a long branch, or the middle of a route driven back
    // down). Crossing it out there is not a finish, so the crossing point has to
    // land on the start line itself.
    const t = -before / (after - before);
    const cx = px + (x - px) * t;
    const cz = pz + (z - pz) * t;
    const reach = finishSample.width / 2 + GATE_REACH_MARGIN;
    if ((cx - finishSample.x) ** 2 + (cz - finishSample.z) ** 2 > reach * reach) return null;
    return t;
  }

  return {
    finishSample,
    check(sampleIndex, px, py, pz, x, y, z) {
      if (nodeChain) advanceNodeChain(sampleIndex);
      else if (closedLoop) advanceSectors(sampleIndex);
      if ((nodeChain || closedLoop) && !armed) return null;
      const t = crossingFraction(px, py, pz, x, y, z);
      if (t === null) return null;
      armed = !closedLoop;
      return t;
    },
    gateCross(px, py, pz, x, y, z) {
      return crossingFraction(px, py, pz, x, y, z);
    },
    reset() {
      nextCheckpoint = 1;
      prevSector = 0;
      prevPathIndex = 0;
      armed = !closedLoop;
    },
  };
}
