// The road ribbon and the ice rails as three.js buffers. Render-only: nothing
// here is consulted by the physics, which works from TrackSamples directly.
//
// buildRoadGeometry writes each sample's arcLength into uv.y, which is what lets
// a shader colour the ribbon by distance along the track. In the GAME that uv is
// then overwritten (world.ts) with the landscape's top-down projection, so the
// road samples the terrain texture; the editor preview keeps the arcLength one.
import * as THREE from 'three';
import type { PathView } from '../sim/tracktypes';
import { computeEdgeLine } from '../sim/trackedges';


// Extrudes the road surface as a triangle-strip ribbon: two vertices per
// sample (left/right edge, offset by width/2 along right, fold-repaired by
// computeEdgeLine), stitched to the next sample's pair. Shared by world.ts
// rendering and the editor's 3D preview so what's authored is exactly what's
// driven on.
export function buildRoadGeometry(view: PathView): THREE.BufferGeometry {
  const { samples, closedLoop } = view;
  const n = samples.length;
  const positions = new Float32Array(n * 2 * 3);
  const uvs = new Float32Array(n * 2 * 2);
  const leftEdge = computeEdgeLine(view, -1).points;
  const rightEdge = computeEdgeLine(view, 1).points;

  for (let i = 0; i < n; i++) {
    const s = samples[i];
    positions.set([leftEdge[i].x, leftEdge[i].y, leftEdge[i].z], i * 6);
    positions.set([rightEdge[i].x, rightEdge[i].y, rightEdge[i].z], i * 6 + 3);
    uvs.set([0, s.arcLength, 1, s.arcLength], i * 4);
  }

  const segmentCount = closedLoop ? n : n - 1;
  const indices: number[] = [];
  for (let i = 0; i < segmentCount; i++) {
    const a = i * 2;
    const b = (((i + 1) % n) * 2) % (n * 2);
    indices.push(a, a + 1, b);
    indices.push(a + 1, b + 1, b);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

// Continuous half-cylinder wall swept along one edge: a rounded rail with its
// flat base on the (possibly banked) surface, inner lip flush with the road
// edge. Closed everywhere - unlike the old ribbon, it ignores the open-wall
// flags, so there are no gaps on hairpins or overlaps. Visual only: off-track
// driving is a grip penalty (see player.ts), never a collision.
export function buildBarrierGeometry(
  view: PathView,
  side: -1 | 1,
  halfWidth: number,
  height: number,
  rail: { hollow: number; crest: number } = { hollow: 0x3c65d1, crest: 0x6dacea }
): THREE.BufferGeometry {
  const { samples, closedLoop } = view;
  const n = samples.length;
  const RADIAL = 8; // cross-section steps over the half-circle
  const ring = RADIAL + 1;
  const edge = computeEdgeLine(view, side).points;

  // Baked gradient (like the player cube): dark in the hollows at the base,
  // bright on the crest, speckled by noise for a crystalline rather than a
  // smooth vertical fade. The two colours come from the palette, so the same
  // rail is frozen crystal in one world and cooling ember in the other. Shows
  // only if the material has vertexColors on (the game's does; the editor's
  // ignores it, which is why there are defaults).
  const hollow = new THREE.Color(rail.hollow);
  const crystal = new THREE.Color(rail.crest);
  const vColor = new THREE.Color();

  const up = new THREE.Vector3();
  const right = new THREE.Vector3();
  const center = new THREE.Vector3();
  const p = new THREE.Vector3();
  const positions = new Float32Array(n * ring * 3);
  const colors = new Float32Array(n * ring * 3);
  for (let i = 0; i < n; i++) {
    const s = samples[i];
    up.crossVectors(s.right, s.tangent).normalize();
    right.copy(s.right).normalize();
    // Open edges have no physical wall (more road lies beyond), so pinch the
    // rail to nothing there - a drawn rail must always be a real wall.
    const open = side < 0 ? s.leftWallOpen : s.rightWallOpen;
    const railHalf = open ? 0 : halfWidth;
    const railHeight = open ? 0 : height;
    // Shift outward by halfWidth so the inner base lands on the road edge.
    center.copy(edge[i]).addScaledVector(right, side * railHalf);
    for (let k = 0; k <= RADIAL; k++) {
      const theta = (k / RADIAL) * Math.PI;
      p.copy(center)
        .addScaledVector(right, Math.cos(theta) * railHalf)
        .addScaledVector(up, Math.sin(theta) * railHeight);
      positions.set([p.x, p.y, p.z], (i * ring + k) * 3);

      const crest = Math.sin(theta); // 0 at the base, 1 at the top ridge
      // Hash, not a low-frequency sine: a plain sin(ax+by+cz) is constant on
      // parallel planes and paints stripes down the rail. This decorrelates
      // per point into random crystal mottle centered on the crest gradient.
      const h = Math.sin(p.x * 127.1 + p.y * 311.7 + p.z * 74.7) * 43758.5453;
      const speckle = h - Math.floor(h); // 0..1
      const t = Math.min(Math.max(crest * 0.85 + (speckle - 0.5) * 0.3, 0), 1);
      vColor.copy(hollow).lerp(crystal, t);
      colors.set([vColor.r, vColor.g, vColor.b], (i * ring + k) * 3);
    }
  }

  const segmentCount = closedLoop ? n : n - 1;
  const indices: number[] = [];
  for (let i = 0; i < segmentCount; i++) {
    const a = i * ring;
    const b = ((i + 1) % n) * ring;
    for (let k = 0; k < RADIAL; k++) {
      indices.push(a + k, a + k + 1, b + k);
      indices.push(a + k + 1, b + k + 1, b + k);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}
