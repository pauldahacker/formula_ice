import type { BuiltTrack } from '../sim/track';

// A top-down (x/z) 2D fit of a track, shared by the menu preview and the in-game
// minimap so both draw the same shape. `to()` maps any world x/z into the same
// space, for live dots (player, ghosts).
export type TrackProjection = {
  w: number;
  h: number;
  pathD: string; // centerline
  ribbonD: string; // filled road, at true width
  to(x: number, z: number): { x: number; y: number };
};

// `fitBox` returns the full maxW x maxH box with the track centred inside it,
// instead of bounds hugging the shape. Callers drawing several tracks at the same
// size need it: tight bounds give each one a different aspect ratio, so they
// letterbox by different amounts and end up visibly different sizes.
export function projectTrack(
  track: BuiltTrack,
  maxW: number,
  maxH: number,
  pad = 8,
  fitBox = false
): TrackProjection {
  const s = track.samples;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of s) {
    // Half the road width, or the ribbon is drawn outside the bounds computed
    // from the centreline and its outer edge gets clipped off.
    const hw = p.width / 2;
    minX = Math.min(minX, p.x - hw); maxX = Math.max(maxX, p.x + hw);
    minZ = Math.min(minZ, p.z - hw); maxZ = Math.max(maxZ, p.z + hw);
  }
  const spanX = Math.max(maxX - minX, 1e-3);
  const spanZ = Math.max(maxZ - minZ, 1e-3);
  const scale = Math.min((maxW - 2 * pad) / spanX, (maxH - 2 * pad) / spanZ);
  const drawW = spanX * scale;
  const drawH = spanZ * scale;
  const w = fitBox ? maxW : drawW + 2 * pad;
  const h = fitBox ? maxH : drawH + 2 * pad;
  const offX = fitBox ? (maxW - drawW) / 2 : pad;
  const offY = fitBox ? (maxH - drawH) / 2 : pad;
  const to = (x: number, z: number) => ({ x: offX + (x - minX) * scale, y: offY + (z - minZ) * scale });

  // One subpath per route, so the centreline of a fork draws as two strokes
  // rather than one line jumping between them at the array seam.
  let pathD = '';
  for (const range of track.paths) {
    for (let i = range.start; i <= range.end; i++) {
      const p = to(s[i].x, s[i].z);
      pathD += (i === range.start ? 'M' : 'L') + p.x.toFixed(1) + ' ' + p.y.toFixed(1);
    }
    if (range.closedLoop) pathD += 'Z';
  }

  // Road ribbon: one filled quad per segment between the two edges (center +/-
  // right * width/2, using right's xz so a banked road reads its true top-down
  // footprint). Separate quads paint over each other on overlaps/hairpins, so
  // there are no fill-rule holes, and a point within width/2 of the centerline
  // (i.e. the on-road player) always lands inside it.
  let ribbonD = '';
  for (const range of track.paths) {
    const segEnd = range.closedLoop ? range.end + 1 : range.end;
    for (let i = range.start; i < segEnd; i++) {
      const a = s[i];
      const b = s[i + 1 > range.end ? range.start : i + 1];
      const aL = to(a.x - a.right.x * a.width / 2, a.z - a.right.z * a.width / 2);
      const aR = to(a.x + a.right.x * a.width / 2, a.z + a.right.z * a.width / 2);
      const bL = to(b.x - b.right.x * b.width / 2, b.z - b.right.z * b.width / 2);
      const bR = to(b.x + b.right.x * b.width / 2, b.z + b.right.z * b.width / 2);
      ribbonD +=
        `M${aL.x.toFixed(1)} ${aL.y.toFixed(1)}L${aR.x.toFixed(1)} ${aR.y.toFixed(1)}` +
        `L${bR.x.toFixed(1)} ${bR.y.toFixed(1)}L${bL.x.toFixed(1)} ${bL.y.toFixed(1)}Z`;
    }
  }

  return { w, h, pathD, ribbonD, to };
}
