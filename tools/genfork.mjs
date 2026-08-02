// Source of public/maps/forkspike.json - the branching-routes spike. Run:
//   node tools/genfork.mjs public/maps/forkspike.json
// The editor still edits one spline at a time, so multi-route maps are authored
// here until it grows a path list. Nodes: start (the start line), j1 (the fork),
// j2 (the merge). A path's endpoints are offset laterally from its node so the
// two routes tile the wide approach road side by side, leaving a splitter island
// between them - and each path's first (or last) two points are colinear with
// the node's direction of travel, which is what makes the tangents match across
// the junction.
import { writeFileSync } from 'node:fs';

const P = (x, z, elevation, width, banking = 0, grip = 1) => ({ x, z, elevation, width, banking, grip });

const BASE = 12; // road elevation over the hills

// --- the loop's two "shared" quarters ---------------------------------------
// The start line sits in the middle of a straight running along +x. A node is
// only seamless where BOTH paths meet it along the same direction of travel, so
// run-in arrives colinear along +x and opening leaves colinear along +x. (An
// earlier version put the start line on the curve of an ellipse, where the two
// chords met at 35 degrees: the ribbons splayed apart into a wedge and left a
// visible hole in the barrier just past the gate.)
const START_STRAIGHT = 70;

// start line -> j1. Widens from a normal road into the wide fork approach, and
// its last two points are colinear along +z so the tangent at j1 is exactly +z.
const opening = [
  P(0, -190, BASE, 14),
  P(START_STRAIGHT, -190, BASE, 14),
  P(115, -155, BASE + 2, 16),
  P(130, -90, BASE + 1, 18),
  P(130, -45, BASE, 20),
  P(130, 0, BASE, 20),
];

// j2 -> start line. Mirror: colinear along -z at j2, along +x at the start line.
const runIn = [
  P(-130, 0, BASE, 20),
  P(-130, -45, BASE, 20),
  P(-130, -90, BASE + 1, 18),
  P(-115, -155, BASE + 2, 16),
  P(-START_STRAIGHT, -190, BASE, 14),
  P(0, -190, BASE, 14),
];

// --- the two routes -------------------------------------------------------
// Long way round: a wide, fast sweep well outside the ellipse. More distance,
// but every corner can be taken flat.
// x at the nodes. The two branches tile the 20-wide approach exactly, edge to
// edge: outer edges flush with it so the rails run on without a notch, inner
// edges touching on its centreline. The splitter island opens out of that
// single point as the routes diverge - the game pinches their facing rails
// away until there is room for them, which is what makes the nose a clean V.
const OUTER = 135;
// The colinear run out of the node pins the heading so the junction stays
// seamless, and the points after it stay a SIMILAR distance apart. Catmull-Rom
// is uniformly parameterised, so a short segment followed by a long one makes
// the curve overshoot sideways - here that bulged both routes back toward each
// other and their roads crossed over ~25m past the split.
const longWay = [
  P(OUTER, 0, BASE, 10),
  P(OUTER, 30, BASE, 10),
  P(141, 62, BASE, 10),
  P(153, 100, BASE, 10),
  P(112, 215, BASE - 1, 11),
  P(0, 258, BASE - 2, 11),
  P(-112, 215, BASE - 1, 11),
  P(-153, 100, BASE, 10),
  P(-141, 62, BASE, 10),
  P(-OUTER, 30, BASE, 10),
  P(-OUTER, 0, BASE, 10),
];

// Ice cut: shorter, but narrow, bumpy and slick, and kinked through a chicane
// where the long way just sweeps. Worth roughly a tenth of the lap in distance
// if - and only if - you keep it out of the walls.
const INNER = 125;
const cut = [
  P(INNER, 0, BASE, 10),
  P(INNER, 30, BASE, 10, 0, 0.92),
  P(119, 62, BASE + 1, 9.5, 0, 0.9),
  P(104, 100, BASE + 3, 9, 0, 0.88),
  P(64, 176, BASE - 3, 8.5, 0, 0.86),
  P(-4, 156, BASE + 5, 8, 0, 0.86),
  P(-70, 180, BASE - 2, 8.5, 0, 0.86),
  P(-104, 100, BASE + 3, 9, 0, 0.88),
  P(-119, 62, BASE + 1, 9.5, 0, 0.9),
  P(-INNER, 30, BASE, 10, 0, 0.92),
  P(-INNER, 0, BASE, 10),
];

// At a free end Catmull-Rom's tangent is just the chord to the next point, and
// the game's forward vector for rotation.y is (-sin, 0, -cos) - same inverse
// the editor's export uses.
const dx = opening[1].x - opening[0].x;
const dz = opening[1].z - opening[0].z;
const len = Math.hypot(dx, dz);

const map = {
  paths: [
    { id: 'opening', from: 'start', to: 'j1', points: opening },
    { id: 'long-way', from: 'j1', to: 'j2', points: longWay },
    { id: 'ice-cut', from: 'j1', to: 'j2', points: cut },
    { id: 'run-in', from: 'j2', to: 'start', points: runIn },
  ],
  closedLoop: true,
  start: { x: opening[0].x, z: opening[0].z, rotation: Math.atan2(-dx / len, -dz / len) },
};

writeFileSync(process.argv[2], JSON.stringify(map, null, 2));
console.log('wrote', process.argv[2]);
