// Flattening the generated landscape wherever the road runs through it, so the
// hills never stand over the track. Pure geometry surgery on the terrain mesh.
import * as THREE from 'three';
import { lateralOffset } from '../sim/track';
import type { BuiltTrack } from '../sim/track';
import { TERRAIN_STYLE } from './terrainstyle';

// Flattens the land onto the road (plus a shoulder), easing back into free
// hills over the falloff distance - digs cuttings through high ground and
// raises embankments over low ground. Where the track passes over itself
// (an overpass), every distinct pass near a vertex is carved against and
// the LOWEST result wins: the ground drops to the lower road and the upper
// road crosses the gap as a bridge, instead of the hills swallowing the
// underpass. Runs once at load.
const COARSE_STEP = 8;
// Candidates further apart than this along the track (in samples; 0.5 world
// units each) are treated as separate passes over the same ground, even
// though they are close together in space. Two different paths are always
// separate passes, however adjacent their samples are in the merged array:
// at a fork the wide approach road ends one index before the narrow branch
// begins, and merging them kept only whichever was nearer - so the outer
// half of the approach was carved against the branch's width instead of its
// own, and the hills stayed standing over the road there.
const PASS_GAP = 64;

export function carveTerrainAlongTrack(geometry: THREE.BufferGeometry, track: BuiltTrack) {
  const S = TERRAIN_STYLE;
  const vertices = geometry.attributes.position.array as Float32Array;
  const samples = track.samples;
  const n = samples.length;

  // Generous coarse-filter radius: per-pass carving below uses each
  // sample's actual width.
  let maxHalfWidth = 0;
  for (const s of samples) maxHalfWidth = Math.max(maxHalfWidth, s.width / 2);
  const outerRadius = maxHalfWidth + S.shoulder + S.falloff;
  const outerRadiusSq = outerRadius * outerRadius;

  for (let v = 0; v < vertices.length / 3; v++) {
    const vx = vertices[v * 3];
    const vz = vertices[v * 3 + 2];
    const noiseH = vertices[v * 3 + 1];

    // Coarse scan: the nearest candidate of every distinct pass near this
    // vertex. Samples are 0.5 apart, so distance-to-nearest-sample is a
    // good stand-in for distance-to-centerline.
    const passBest: number[] = [];
    const passBestDistSq: number[] = [];
    let prevCandidate = -Infinity;
    let prevPath = -1;
    for (let i = 0; i < n; i += COARSE_STEP) {
      const dx = samples[i].x - vx;
      const dz = samples[i].z - vz;
      const dsq = dx * dx + dz * dz;
      if (dsq >= outerRadiusSq) continue;
      if (samples[i].pathIndex !== prevPath || i - prevCandidate > PASS_GAP) {
        passBest.push(i);
        passBestDistSq.push(dsq);
      } else if (dsq < passBestDistSq[passBestDistSq.length - 1]) {
        passBest[passBest.length - 1] = i;
        passBestDistSq[passBestDistSq.length - 1] = dsq;
      }
      prevCandidate = i;
      prevPath = samples[i].pathIndex;
    }
    if (passBest.length === 0) continue;

    // Carve against every pass; keep the lowest height so underpasses stay
    // open. (A closed loop's seam can split one pass into two clusters -
    // harmless, both refine to the same nearest sample.)
    let carved = Infinity;
    for (let c = 0; c < passBest.length; c++) {
      const base = passBest[c];
      let bestI = base;
      let bestDistSq = passBestDistSq[c];
      // Refine within the pass's own path - stepping past a path's end lands
      // on an unrelated route's samples, which sit somewhere else entirely.
      const range = track.paths[samples[base].pathIndex];
      const span = range.end - range.start + 1;
      for (let o = -COARSE_STEP; o <= COARSE_STEP; o++) {
        const i = range.closedLoop
          ? range.start + ((((base + o - range.start) % span) + span) % span)
          : Math.min(Math.max(base + o, range.start), range.end);
        const dx = samples[i].x - vx;
        const dz = samples[i].z - vz;
        const dsq = dx * dx + dz * dz;
        if (dsq < bestDistSq) {
          bestDistSq = dsq;
          bestI = i;
        }
      }

      const s = samples[bestI];
      const inner = s.width / 2 + S.shoulder;
      const d = Math.sqrt(bestDistSq);
      if (d >= inner + S.falloff) continue; // this pass is out of range

      // Road height at this point, with the banking plane clamped to the
      // shoulder edge so the bank's tilt doesn't extend into the landscape.
      const offset = lateralOffset(track, bestI, vx, vz);
      const clamped = Math.max(-inner, Math.min(inner, offset));
      const roadH = s.y + clamped * s.right.y - S.lip;

      let h: number;
      if (d <= inner) {
        h = roadH;
      } else {
        const t = (d - inner) / S.falloff;
        const ease = t * t * (3 - 2 * t); // smoothstep
        h = roadH * (1 - ease) + noiseH * ease;
      }
      carved = Math.min(carved, h);
    }
    if (carved !== Infinity) vertices[v * 3 + 1] = carved;
  }
}
