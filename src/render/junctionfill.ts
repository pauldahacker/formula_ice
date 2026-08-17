// Sews up the sliver of terrain that shows between two routes leaving a fork.
//
// WHAT THE GEOMETRY ACTUALLY IS, measured rather than assumed. A fork is not
// three ribbons radiating from one point - the mouths sit SIDE BY SIDE across
// the junction, and whether there is a hole depends on whether the branch
// half-widths add up to the distance between their centres:
//
//   forkspike s1  36m trunk -> two 18m branches, centres 18m apart.
//                 9 + 9 = 18, so the branches touch. Nothing to fill.
//   track6 s1     44m trunk -> 18m + 22m branches, centres 24.1m apart.
//                 9 + 11 = 20 against 24.1, so 4.1m of ground shows through,
//                 and it widens as the routes diverge. That is the artefact.
//
// A first version fanned a polygon through the mouth corners at the node. It
// filled 3.3 square metres on forkspike (which needed none) and only covered
// the junction line itself on track6, missing the wedge downstream where the
// gap actually opens. This walks the two routes away from the node instead and
// bridges the edges that face each other, which is where the hole is.
//
// Render-only. The physics already treats the space between two routes as
// off-track; this changes what is DRAWN there, nothing about where you can go.
import * as THREE from 'three';
import type { BuiltTrack, TrackSample, PathRange } from '../sim/tracktypes';

// Facing edges further apart than this are two roads with countryside between
// them, not a seam - past it the fill would be webbing strung across scenery.
const GAP_MAX = 7;
// Edges closer than this are already touching (forkspike), so the pair is
// skipped rather than stitched with a strip of zero-area triangles.
const GAP_MIN = 0.25;
// How far to walk from the node before giving up, in samples.
const MAX_STEPS = 40;

type Mouth = { index: number; step: 1 | -1; range: PathRange };

function edgePoint(s: TrackSample, side: -1 | 1, out: THREE.Vector3): THREE.Vector3 {
  return out.set(s.x, s.y, s.z).addScaledVector(s.right, (side * s.width) / 2);
}

// Every mouth at every node: a sample index and the direction that walks away
// from the junction into that route.
function mouthsByNode(track: BuiltTrack): Map<string, Mouth[]> {
  const byNode = new Map<string, Mouth[]>();
  const add = (node: string, m: Mouth) => {
    const list = byNode.get(node);
    if (list) list.push(m);
    else byNode.set(node, [m]);
  };
  for (const range of track.paths) {
    if (range.closedLoop) continue; // starts where it ends - no junction here
    add(range.from, { index: range.start, step: 1, range });
    add(range.to, { index: range.end, step: -1, range });
  }
  return byNode;
}

const a0 = new THREE.Vector3();
const b0 = new THREE.Vector3();

// Which side of A faces which side of B, decided once at the node and then held
// for the whole walk - re-deciding per step lets the strip flip across the road
// the moment the two distances cross, which tears a bowtie through the fill.
function facingSides(a: TrackSample, b: TrackSample): { sa: -1 | 1; sb: -1 | 1; gap: number } {
  let best = { sa: -1 as -1 | 1, sb: -1 as -1 | 1, gap: Infinity };
  for (const sa of [-1, 1] as const) {
    for (const sb of [-1, 1] as const) {
      const gap = edgePoint(a, sa, a0).distanceTo(edgePoint(b, sb, b0));
      if (gap < best.gap) best = { sa, sb, gap };
    }
  }
  return best;
}

export function buildJunctionFill(track: BuiltTrack): THREE.BufferGeometry | null {
  const positions: number[] = [];
  const uvs: number[] = [];
  const pa = new THREE.Vector3();
  const pb = new THREE.Vector3();

  for (const mouths of mouthsByNode(track).values()) {
    if (mouths.length < 3) continue; // an ordinary join, already continuous
    for (let i = 0; i < mouths.length; i++) {
      for (let j = i + 1; j < mouths.length; j++) {
        const A = mouths[i];
        const B = mouths[j];
        const start = facingSides(track.samples[A.index], track.samples[B.index]);
        // Already touching - this is the trunk against one of its own branches,
        // whose outer edges are the same line.
        if (start.gap < GAP_MIN || start.gap > GAP_MAX) continue;

        let prev: { ax: number; ay: number; az: number; bx: number; by: number; bz: number; arc: number } | null = null;
        for (let k = 0; k <= MAX_STEPS; k++) {
          const ia = A.index + A.step * k;
          const ib = B.index + B.step * k;
          if (ia < A.range.start || ia > A.range.end) break;
          if (ib < B.range.start || ib > B.range.end) break;
          const sa = track.samples[ia];
          const sb = track.samples[ib];
          edgePoint(sa, start.sa, pa);
          edgePoint(sb, start.sb, pb);
          if (pa.distanceTo(pb) > GAP_MAX) break;
          const cur = { ax: pa.x, ay: pa.y, az: pa.z, bx: pb.x, by: pb.y, bz: pb.z, arc: sa.arcLength };
          if (prev) {
            positions.push(prev.ax, prev.ay, prev.az, prev.bx, prev.by, prev.bz, cur.ax, cur.ay, cur.az);
            positions.push(prev.bx, prev.by, prev.bz, cur.bx, cur.by, cur.bz, cur.ax, cur.ay, cur.az);
            uvs.push(0, prev.arc, 1, prev.arc, 0, cur.arc, 1, prev.arc, 1, cur.arc, 0, cur.arc);
          }
          prev = cur;
        }
      }
    }
  }
  if (!positions.length) return null;

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  return geometry;
}
