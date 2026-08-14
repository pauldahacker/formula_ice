import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { buildTrack, buildTracks, pathViews } from '../sim/track';
import { buildRoadGeometry, buildBarrierGeometry } from '../render/trackgeometry';
import type { TrackPoint, BuiltTrack } from '../sim/track';
import type { MapData } from '../sim/map';
import { BARRIER_HEIGHT } from '../core/constants';

const MIN_ZOOM = 0.3;
const MAX_ZOOM = 60;
const HIT_RADIUS = 10; // px, for picking a control point under the pointer

// Camera: zoom is px per world unit, viewX/viewY is the world point rendered
// at the center of the canvas. Together they let the (fixed-size) canvas act
// as a window onto an unbounded world instead of a 1:1 fixed-size buffer, so
// there's no inherent limit on how big a track can be.
let zoom = 6;
let viewX = 0;
let viewY = 0;
let isPanning = false;
let lastPanX = 0;
let lastPanY = 0;

// A route between two junction nodes. A track with one path is an ordinary
// circuit; two paths sharing a `from` fork, two sharing a `to` merge again.
type EditorPath = { id: string; from: string; to: string; points: TrackPoint[] };

const START_NODE = 'start';
// Routes leaving a node tile its road exactly, edge to edge. The splitter
// island is not a gap left here - it opens up on its own as the two roads
// diverge, and the game pinches their facing rails away until it has room for
// them (openSplitterNose in track.ts). Leaving bare ground between them instead
// puts a wedge of nothing at the split.
const SPLITTER_GAP = 0;
// Shortest a junction's colinear neighbour may sit from the node. Aligning a
// neighbour only ever ROTATES it onto the node's heading and keeps its
// distance: Catmull-Rom is uniformly parameterised, so a control point pulled
// much closer than its neighbours makes the curve overshoot violently right
// where the road has to be straightest.
const MIN_HELPER = 8;
// A junction reads as broken past roughly this much misalignment.
const MAX_KINK_DEG = 3;
const MAX_NODE_GAP = 0.5;

function defaultPoints(): TrackPoint[] {
  return [
    { x: 0, z: 0, elevation: 0, width: 8, banking: 0, grip: 1 },
    { x: 0, z: -30, elevation: 0, width: 8, banking: 0, grip: 1 },
  ];
}

let paths: EditorPath[] = [{ id: 'main', from: START_NODE, to: START_NODE, points: defaultPoints() }];
let activePath = 0;
let closedLoop = false;
let selectedIndex: number | null = null;
let draggingIndex: number | null = null;
// While set, the next click on another route's point joins a route's free end
// to it instead of selecting - the merge half of building a fork. The route
// being merged is remembered when the mode is armed, so browsing to the target
// route in between (which changes the active one) doesn't lose track of it.
let joining = false;
let mergeSource: number | null = null;

// The active route's control points - what every edit below acts on.
function points(): TrackPoint[] {
  return paths[activePath].points;
}

const canvas = document.getElementById('grid') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;
const closedLoopInput = document.getElementById('closed-loop') as HTMLInputElement;
const loadInput = document.getElementById('load') as HTMLInputElement;
const pointEmpty = document.getElementById('point-empty') as HTMLDivElement;
const pointFields = document.getElementById('point-fields') as HTMLDivElement;
const elevationInput = document.getElementById('pt-elevation') as HTMLInputElement;
const widthInput = document.getElementById('pt-width') as HTMLInputElement;
const bankingInput = document.getElementById('pt-banking') as HTMLInputElement;
const gripInput = document.getElementById('pt-grip') as HTMLInputElement;
const deleteButton = document.getElementById('delete-point') as HTMLButtonElement;
const routeList = document.getElementById('route-list') as HTMLDivElement;
const nodeReport = document.getElementById('node-report') as HTMLDivElement;
const joinButton = document.getElementById('join-route') as HTMLButtonElement;

// --- junction geometry ------------------------------------------------------
// Three things have to line up at a node or the road visibly breaks there: the
// two sides must meet at the same POINT, travelling in the same DIRECTION, and
// (at a fork) the branches must tile the trunk's WIDTH. Direction is the subtle
// one - Catmull-Rom takes its tangent at a free end straight from the chord to
// the next control point, so the only way to match tangents across a junction
// is to make those chords colinear. retileNodes() below does all three.

type Vec2 = { x: number; z: number };

// Direction of travel at one end of a path, from the chord Catmull-Rom uses.
function dirAt(path: EditorPath, end: 'start' | 'end'): Vec2 {
  const pts = path.points;
  const [a, b] = end === 'end' ? [pts[pts.length - 2], pts[pts.length - 1]] : [pts[0], pts[1]];
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const len = Math.hypot(dx, dz) || 1;
  return { x: dx / len, z: dz / len };
}

// Matches the game's right vector (tangent x up), so a lateral offset here puts
// a branch exactly where the road's cross-section will put it.
function rightOf(d: Vec2): Vec2 {
  return { x: -d.z, z: d.x };
}

function endPoint(path: EditorPath, end: 'start' | 'end'): TrackPoint {
  return end === 'end' ? path.points[path.points.length - 1] : path.points[0];
}

function nodeIds(): string[] {
  const seen: string[] = [];
  for (const p of paths) {
    for (const n of [p.from, p.to]) if (!seen.includes(n)) seen.push(n);
  }
  return seen;
}

function arriving(node: string): EditorPath[] {
  return paths.filter((p) => p.to === node);
}

function leaving(node: string): EditorPath[] {
  return paths.filter((p) => p.from === node);
}

// Swings a junction's neighbouring control point onto the node's direction of
// travel without changing how far away it sits - that distance is what keeps
// the spline's spacing even, and moving it is what makes the curve overshoot.
function alignNeighbour(node: TrackPoint, neighbour: TrackPoint, dir: Vec2, sign: number) {
  const distance = Math.max(Math.hypot(neighbour.x - node.x, neighbour.z - node.z), MIN_HELPER);
  neighbour.x = node.x + dir.x * distance * sign;
  neighbour.z = node.z + dir.z * distance * sign;
}

// Swings a point around a pivot, keeping its distance - used to nudge a
// junction helper until the spline it controls leaves at the right heading.
function rotateAbout(p: TrackPoint, pivot: TrackPoint, angle: number) {
  const dx = p.x - pivot.x;
  const dz = p.z - pivot.z;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  p.x = pivot.x + dx * cos - dz * sin;
  p.z = pivot.z + dx * sin + dz * cos;
}

// Which way a route heads once it is clear of the node, as a signed offset
// across the road. The two control points at the junction are skipped: the
// endpoint sits wherever it was last laid out and the helper is colinear by
// construction, so neither says anything about where the route is going.
function branchLateral(branch: EditorPath, branchEnd: 'start' | 'end', anchor: TrackPoint, right: Vec2): number {
  const pts = branch.points;
  const beyond = branchEnd === 'start' ? pts.slice(2) : pts.slice(0, -2).reverse();
  for (const p of beyond) {
    const lat = (p.x - anchor.x) * right.x + (p.z - anchor.z) * right.z;
    if (Math.abs(lat) > 1e-3) return lat;
  }
  return 0;
}

// Snaps every branch at a node onto the trunk: same point, same heading, and
// widths that tile the trunk's road with a splitter island between them. The
// trunk is whichever side is alone - one road arriving that forks into several,
// or several merging back into one.
function retileNodes() {
  for (const node of nodeIds()) {
    const inc = arriving(node);
    const out = leaving(node);
    if (inc.length === 0 || out.length === 0) continue; // a dead end: nothing to align

    // The lone side owns the node's position, heading and width.
    const forking = inc.length === 1 && out.length >= 1;
    const trunk = forking ? inc[0] : out[0];
    const trunkEnd: 'start' | 'end' = forking ? 'end' : 'start';
    const branches = forking ? out : inc;
    const branchEnd: 'start' | 'end' = forking ? 'start' : 'end';

    const anchor = endPoint(trunk, trunkEnd);
    // Heading along the direction of travel through the node, taken from the
    // resampled spline rather than the control-point chord - branches are
    // placed square to it, so using the chord tilts them and leaks part of
    // their sideways offset into a gap along the road.
    const dir = builtDirAt(trunk, trunkEnd);
    const right = rightOf(dir);

    // Lay the branches side by side across the trunk, at the widths they
    // already have - aligning a junction must never resize a route. (It used
    // to re-divide the trunk's width among them on every call, so each press of
    // Fix junctions halved every branch until the road was a thread.)
    // Order them by the side they actually head for, not by their order in the
    // route list: laying a route that swings left onto the right of the node
    // makes the two roads cross each other the moment they leave it, which is
    // most of what makes a hand-built split look broken.
    branches.sort((p, q) => branchLateral(p, branchEnd, anchor, right) - branchLateral(q, branchEnd, anchor, right));

    const spread = branches.reduce((sum, b) => sum + endPoint(b, branchEnd).width, 0) + SPLITTER_GAP * (branches.length - 1);
    // The one thing that does get resized is the trunk, and only wider: the
    // road has to flare to carry everything meeting it, or the routes hang off
    // its edges. Catmull-Rom interpolates width, so widening the node's own
    // point opens the approach smoothly over its last segment. Only ever
    // growing keeps this idempotent, and leaves a deliberately wide approach be.
    if (anchor.width < spread) anchor.width = spread;
    let cursor = -spread / 2;
    branches.forEach((branch) => {
      const p = endPoint(branch, branchEnd);
      const centre = branches.length === 1 ? 0 : cursor + p.width / 2;
      cursor += p.width + SPLITTER_GAP;
      p.x = anchor.x + right.x * centre;
      p.z = anchor.z + right.z * centre;
      p.elevation = anchor.elevation;
      p.banking = anchor.banking;

      // The colinear helper: the neighbour control point is swung onto the
      // node's heading, keeping the distance it already had.
      const pts = branch.points;
      alignNeighbour(p, branchEnd === 'start' ? pts[1] : pts[pts.length - 2], dir, branchEnd === 'start' ? 1 : -1);
      const neighbour = branchEnd === 'start' ? pts[1] : pts[pts.length - 2];
      neighbour.elevation = p.elevation;
      neighbour.width = p.width;
    });

    // The trunk is deliberately left alone: its heading IS the reference every
    // branch was just squared to, so touching it would move the target.

    // Placing the branches lines up the control-point CHORDS, but the game builds
    // its road from the resampled spline, and those two only agree where the
    // spacing around the node is even - which it rarely is right after a cut.
    // So close the difference by feedback: measure the headings the game would
    // actually get and rotate each branch's helper until they match.
    for (let pass = 0; pass < 6; pass++) {
      const target = builtDirAt(trunk, trunkEnd);
      let worst = 0;
      for (const branch of branches) {
        const have = builtDirAt(branch, branchEnd);
        const angle = Math.atan2(have.x * target.z - have.z * target.x, have.x * target.x + have.z * target.z);
        worst = Math.max(worst, Math.abs(angle));
        const pts = branch.points;
        rotateAbout(
          branchEnd === 'start' ? pts[1] : pts[pts.length - 2],
          endPoint(branch, branchEnd),
          angle
        );
      }
      if (worst < 1e-4) break;
    }
  }
}

// What's still wrong at each node, in the two terms that actually break the
// road: a gap between the two sides, and a kink between their headings.
// Headings come from the RESAMPLED spline, not from the control-point chords -
// those two only agree while the spacing around the node stays even, and it's
// the resampled one the game builds its ribbon and rails from.
function builtDirAt(path: EditorPath, end: 'start' | 'end'): Vec2 {
  if (path.points.length < 2) return { x: 0, z: 1 };
  const samples = buildTrack(path.points, false).samples;
  const t = end === 'end' ? samples[samples.length - 1].tangent : samples[0].tangent;
  const len = Math.hypot(t.x, t.z) || 1;
  return { x: t.x / len, z: t.z / len };
}

function nodeProblems(): { node: string; gap: number; kink: number; ok: boolean }[] {
  return nodeIds()
    .map((node) => {
      const inc = arriving(node);
      const out = leaving(node);
      let gap = 0;
      let kink = 0;
      for (const a of inc) {
        const ap = endPoint(a, 'end');
        const ad = builtDirAt(a, 'end');
        for (const b of out) {
          const bp = endPoint(b, 'start');
          const bd = builtDirAt(b, 'start');
          // Only the along-travel part of the offset is a gap - branches are
          // meant to sit side by side across the road.
          const dx = bp.x - ap.x;
          const dz = bp.z - ap.z;
          gap = Math.max(gap, Math.abs(dx * ad.x + dz * ad.z));
          const dot = Math.min(Math.max(ad.x * bd.x + ad.z * bd.z, -1), 1);
          kink = Math.max(kink, (Math.acos(dot) * 180) / Math.PI);
        }
      }
      return { node, gap, kink, ok: gap <= MAX_NODE_GAP && kink <= MAX_KINK_DEG };
    })
    .filter((n) => {
      const inc = arriving(n.node);
      const out = leaving(n.node);
      if (inc.length === 0 || out.length === 0) return false;
      // A lone route whose two ends carry the same node is a circuit closing on
      // itself, not a junction - the closed-loop flag handles that seam.
      return !(inc.length === 1 && out.length === 1 && inc[0] === out[0]);
    });
}

function worldToScreen(x: number, z: number): [number, number] {
  return [(x - viewX) * zoom + canvas.width / 2, (z - viewY) * zoom + canvas.height / 2];
}

function screenToWorld(sx: number, sy: number): [number, number] {
  return [(sx - canvas.width / 2) / zoom + viewX, (sy - canvas.height / 2) / zoom + viewY];
}

// Sets zoom while keeping the world point under (anchorX, anchorY) fixed on
// screen - so scroll-to-zoom feels like it zooms "into" the cursor, and the
// zoom buttons zoom into the canvas center.
function setZoom(newZoom: number, anchorX = canvas.width / 2, anchorY = canvas.height / 2) {
  const [wx, wz] = screenToWorld(anchorX, anchorY);
  zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, newZoom));
  viewX = wx - (anchorX - canvas.width / 2) / zoom;
  viewY = wz - (anchorY - canvas.height / 2) / zoom;
  render();
}

// --- route operations -------------------------------------------------------

// Split nodes are s1, s2...; a branch's not-yet-merged loose end is j1, j2...
function freshNodeId(prefix: string): string {
  const used = nodeIds();
  for (let i = 1; ; i++) if (!used.includes(prefix + i)) return prefix + i;
}

function clonePoint(p: TrackPoint): TrackPoint {
  return { ...p };
}

// Distance from a control point to its neighbour, floored so a helper never
// lands on top of the node.
function spacing(a: TrackPoint, b: TrackPoint): number {
  return Math.max(Math.hypot(a.x - b.x, a.z - b.z) * 0.35, MIN_HELPER);
}

// Splits one route in two at a control point and returns the id of the new node
// between them - a branch can only ever start or end where a node already is.
// A closed loop is cut open at the same time: the circuit then lives in the node
// graph (start -> j1 -> start) instead of in the spline. Returns null when the
// point can't be cut at.
function cutPathAt(pathIndex: number, k: number): string | null {
  const path = paths[pathIndex];
  const src = path.points;
  const loop = closedLoop && paths.length === 1;
  if (!loop && (k <= 0 || k >= src.length - 1)) return null;

  const node = freshNodeId('s');
  let head: TrackPoint[];
  let tail: TrackPoint[];
  // The cut point becomes an endpoint of BOTH halves, and slice copies
  // references - so without cloning it the two routes would share one control
  // point object, and moving either end of the junction would drag the other
  // with it.
  if (loop) {
    // Reopen the loop at the start line, then cut: start -> node -> start.
    head = [...src.slice(0, k), clonePoint(src[k])];
    tail = [clonePoint(src[k]), ...src.slice(k + 1), clonePoint(src[0])];
    closedLoop = false;
    closedLoopInput.checked = false;
  } else {
    head = [...src.slice(0, k), clonePoint(src[k])];
    tail = [clonePoint(src[k]), ...src.slice(k + 1)];
  }

  paths.splice(
    pathIndex,
    1,
    { id: path.id, from: path.from, to: node, points: head },
    { id: path.id + '-2', from: node, to: path.to, points: tail }
  );

  // Both new ends would otherwise take their heading from whatever chord
  // happens to be there, which is not the heading the curve actually had.
  // A colinear helper on each side pins it to the original tangent; it sits a
  // fraction of the local spacing away so the spline's step size stays even.
  const t = cutTangent(src, k);
  const backSpan = spacing(src[k], src[Math.max(k - 1, 0)]);
  const fwdSpan = spacing(src[Math.min(k + 1, src.length - 1)], src[k]);
  head.splice(head.length - 1, 0, offsetFrom(head[head.length - 1], t, -backSpan));
  tail.splice(1, 0, offsetFrom(tail[0], t, fwdSpan));

  // Reopening a loop leaves a SECOND pair of loose ends, at the start line,
  // where the spline used to wrap round. Without the same treatment the start
  // line inherits two unrelated chords and comes out visibly kinked - which is
  // exactly the hole-in-the-barrier bug, reintroduced by the editor.
  if (loop) {
    const seam = cutTangent([src[src.length - 1], src[0], src[1]], 1);
    head.splice(1, 0, offsetFrom(head[0], seam, spacing(src[1], src[0])));
    tail.splice(tail.length - 1, 0, offsetFrom(tail[tail.length - 1], seam, -spacing(src[src.length - 1], src[0])));
  }
  return node;
}

// A cut needs road on both sides of the point - except on a closed loop, where
// the spline wraps and every point has some.
function canCutAt(pathIndex: number, k: number): boolean {
  if (closedLoop && paths.length === 1) return true;
  return k > 0 && k < paths[pathIndex].points.length - 1;
}

// Starts an alternative route at the selected point: the junction is made
// there, and the branch comes out as a short stub with a free end to drag and
// draw on from. The route it branches off necessarily splits in two at that
// point - the game can only hand the cube over at a route's end - but that is
// bookkeeping, not something to author by hand.
function branchFromPoint() {
  if (selectedIndex === null) {
    alert('Select the point on the track where the new route should branch off.');
    return;
  }
  if (!canCutAt(activePath, selectedIndex)) {
    alert('Pick a point with road on both sides of it - a branch needs somewhere to rejoin.');
    return;
  }
  beginChange();

  const node = cutPathAt(activePath, selectedIndex)!;
  // cutPathAt leaves the two halves at activePath and activePath + 1; the first
  // is the one arriving at the new node, so it sets the branch's heading.
  const trunk = paths[activePath];
  const anchor = endPoint(trunk, 'end');
  const dir = dirAt(trunk, 'end');
  const right = rightOf(dir);

  // The new route matches the road it leaves, and neither route is narrowed:
  // retileNodes flares the trunk to carry them both. Dividing the trunk's width
  // between them instead pinched the main road to half at the junction and left
  // the two routes half a road apart - too close to open into a V without a
  // hard turn, which is what made splits so cramped to author.
  const lane = endPoint(paths[activePath + 1], 'start').width;

  // The stub reaches out proportionally to the spacing the track is drawn at,
  // so a small circuit gets a short one: it only has to hold the heading for
  // long enough to leave cleanly, and every metre of it is a metre the two
  // routes spend running parallel before they can part.
  const pts = trunk.points;
  const reach = Math.max(spacing(pts[pts.length - 1], pts[pts.length - 2]) * 1.5, MIN_HELPER * 2);

  // Stub: the node itself, a colinear helper so the branch leaves along the
  // road rather than turning on the spot, then a free end swung out to the side.
  const stub: TrackPoint[] = [
    { ...anchor, width: lane },
    { ...anchor, width: lane, x: anchor.x + dir.x * reach, z: anchor.z + dir.z * reach },
    {
      ...anchor,
      width: lane,
      x: anchor.x + dir.x * reach * 2.2 + right.x * reach * 1.6,
      z: anchor.z + dir.z * reach * 2.2 + right.z * reach * 1.6,
    },
  ];

  paths.splice(activePath + 2, 0, {
    id: trunk.id + '-alt',
    from: node,
    to: freshNodeId('j'),
    points: stub,
  });

  retileNodes();
  setActivePath(activePath + 2);
}

// Attaches the active route's nearer end to a point on another route: the merge
// step, and the only way to end a branch somewhere you choose rather than where
// a node already happens to be. If the target point is mid-route, that route is
// cut there first so there IS a node to join.
function joinActiveTo(sourcePath: number, targetPath: number, targetPoint: number) {
  activePath = sourcePath;
  if (targetPath === activePath) {
    alert('Pick a point on a different route.');
    return;
  }
  const target = paths[targetPath];
  const atEnd = targetPoint === 0 || targetPoint === target.points.length - 1;
  if (!atEnd && !canCutAt(targetPath, targetPoint)) {
    alert('That point cannot be joined to - pick one with road on both sides of it.');
    return;
  }
  // Captured before the cut below changes the graph.
  const looseEnds = danglingNodes();
  beginChange();
  const active = paths[activePath];

  let node: string;
  if (targetPoint === 0) {
    node = target.from;
  } else if (targetPoint === target.points.length - 1) {
    node = target.to;
  } else {
    node = cutPathAt(targetPath, targetPoint)!;
    // Cutting spliced an extra route into the list before ours.
    if (targetPath < activePath) activePath++;
  }

  // The end being merged is the FREE one - the end a branch was left hanging on
  // when it was drawn. Distance is no guide: on a small circuit a branch's own
  // start often sits nearer the target than the far end it was drawn out to.
  if (looseEnds.includes(active.to) && !looseEnds.includes(active.from)) {
    active.to = node;
  } else if (looseEnds.includes(active.from) && !looseEnds.includes(active.to)) {
    active.from = node;
  } else {
    // Both ends attached (or both free): fall back to whichever is nearer.
    const anchor = nodePosition(node);
    const pts = paths[activePath].points;
    const dFirst = Math.hypot(pts[0].x - anchor.x, pts[0].z - anchor.z);
    const dLast = Math.hypot(pts[pts.length - 1].x - anchor.x, pts[pts.length - 1].z - anchor.z);
    if (dLast <= dFirst) active.to = node;
    else active.from = node;
  }

  retileNodes();
  setActivePath(activePath);
}

function nodePosition(node: string): Vec2 {
  const inc = arriving(node)[0];
  if (inc) return endPoint(inc, 'end');
  const out = leaving(node)[0];
  return out ? endPoint(out, 'start') : { x: 0, z: 0 };
}

// Catmull-Rom's tangent at a control point: the chord between its neighbours.
function cutTangent(pts: TrackPoint[], k: number): Vec2 {
  const a = pts[Math.max(k - 1, 0)];
  const b = pts[Math.min(k + 1, pts.length - 1)];
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const len = Math.hypot(dx, dz) || 1;
  return { x: dx / len, z: dz / len };
}

function offsetFrom(p: TrackPoint, dir: Vec2, distance: number): TrackPoint {
  return { ...p, x: p.x + dir.x * distance, z: p.z + dir.z * distance };
}

function deleteActiveRoute() {
  if (paths.length <= 1) return;
  beginChange();
  paths.splice(activePath, 1);
  retileNodes();
  setActivePath(Math.min(activePath, paths.length - 1));
  refreshRoutes();
}

function setActivePath(index: number) {
  activePath = Math.min(Math.max(index, 0), paths.length - 1);
  selectPoint(null);
  refreshRoutes();
}

function fitView() {
  if (points().length === 0) return;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const path of paths) {
    for (const p of path.points) {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z);
      maxZ = Math.max(maxZ, p.z);
    }
  }
  const pad = 15;
  const worldW = Math.max(maxX - minX, 1) + pad * 2;
  const worldH = Math.max(maxZ - minZ, 1) + pad * 2;
  viewX = (minX + maxX) / 2;
  viewY = (minZ + maxZ) / 2;
  zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.min(canvas.width / worldW, canvas.height / worldH)));
  render();
}

function resizeCanvas() {
  const wrap = canvas.parentElement!;
  canvas.width = wrap.clientWidth;
  canvas.height = wrap.clientHeight;
  render();
}

// Grip below 1 tints the road bluer/darker - a visual cue for slick patches
// authored directly on the track, matching what the physics will apply.
function gripColor(grip: number): string {
  const t = Math.min(Math.max(1 - grip, 0), 1);
  const r = Math.round(140 - 60 * t);
  const g = Math.round(140 - 40 * t);
  const b = Math.round(150 + 70 * t);
  return `rgb(${r}, ${g}, ${b})`;
}

// Picks a "nice" world-space grid step (1/2/5 x a power of 10) so grid lines
// land roughly targetPx apart on screen regardless of current zoom.
function niceGridStep(targetPx: number): number {
  const rawWorldStep = targetPx / zoom;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawWorldStep)));
  const residual = rawWorldStep / magnitude;
  if (residual < 2) return 2 * magnitude;
  if (residual < 5) return 5 * magnitude;
  return 10 * magnitude;
}

function drawGrid() {
  const step = niceGridStep(70);
  const [minWX, minWZ] = screenToWorld(0, 0);
  const [maxWX, maxWZ] = screenToWorld(canvas.width, canvas.height);

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
  ctx.lineWidth = 1;
  const startX = Math.floor(minWX / step) * step;
  for (let wx = startX; wx <= maxWX; wx += step) {
    const [sx] = worldToScreen(wx, 0);
    ctx.beginPath();
    ctx.moveTo(sx + 0.5, 0);
    ctx.lineTo(sx + 0.5, canvas.height);
    ctx.stroke();
  }
  const startZ = Math.floor(minWZ / step) * step;
  for (let wz = startZ; wz <= maxWZ; wz += step) {
    const [, sy] = worldToScreen(0, wz);
    ctx.beginPath();
    ctx.moveTo(0, sy + 0.5);
    ctx.lineTo(canvas.width, sy + 0.5);
    ctx.stroke();
  }

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  const [axisX] = worldToScreen(0, 0);
  const [, axisY] = worldToScreen(0, 0);
  ctx.beginPath();
  ctx.moveTo(axisX + 0.5, 0);
  ctx.lineTo(axisX + 0.5, canvas.height);
  ctx.moveTo(0, axisY + 0.5);
  ctx.lineTo(canvas.width, axisY + 0.5);
  ctx.stroke();
}

function drawRibbon(track: BuiltTrack) {
  const { samples, closedLoop: loop } = track;
  const segmentCount = loop ? samples.length : samples.length - 1;
  for (let i = 0; i < segmentCount; i++) {
    const a = samples[i];
    const b = samples[(i + 1) % samples.length];
    const [alx, alz] = worldToScreen(a.x - a.right.x * (a.width / 2), a.z - a.right.z * (a.width / 2));
    const [arx, arz] = worldToScreen(a.x + a.right.x * (a.width / 2), a.z + a.right.z * (a.width / 2));
    const [blx, blz] = worldToScreen(b.x - b.right.x * (b.width / 2), b.z - b.right.z * (b.width / 2));
    const [brx, brz] = worldToScreen(b.x + b.right.x * (b.width / 2), b.z + b.right.z * (b.width / 2));
    ctx.fillStyle = gripColor(a.grip);
    ctx.beginPath();
    ctx.moveTo(alx, alz);
    ctx.lineTo(arx, arz);
    ctx.lineTo(brx, brz);
    ctx.lineTo(blx, blz);
    ctx.closePath();
    ctx.fill();
  }
}

function drawStartMarker(track: BuiltTrack) {
  const s = track.samples[0];
  const [sx, sy] = worldToScreen(s.x, s.z);
  const [ex, ey] = worldToScreen(s.x + s.tangent.x * 5, s.z + s.tangent.z * 5);
  ctx.strokeStyle = '#4ade80';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(sx, sy);
  ctx.lineTo(ex, ey);
  ctx.stroke();
}

// The control points a junction owns: the endpoint sitting on the node, and the
// neighbour that holds the route's heading there. Fix junctions puts both back,
// so dragging them is a losing fight - they draw in the junction's own colour
// to say so, and shaping a route means moving the points beyond them.
function junctionOwned(path: EditorPath): Set<number> {
  const owned = new Set<number>();
  const n = path.points.length;
  const attached = (node: string) => arriving(node).length > 0 && leaving(node).length > 0;
  if (attached(path.from)) {
    owned.add(0);
    owned.add(1);
  }
  if (attached(path.to)) {
    owned.add(n - 1);
    owned.add(n - 2);
  }
  return owned;
}

function drawControlPoints() {
  const owned = junctionOwned(paths[activePath]);
  points().forEach((p, i) => {
    const [sx, sy] = worldToScreen(p.x, p.z);
    ctx.fillStyle = i === selectedIndex ? '#facc15' : owned.has(i) ? '#38bdf8' : i === 0 ? '#4ade80' : '#7833aa';
    ctx.beginPath();
    ctx.arc(sx, sy, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#111318';
    ctx.lineWidth = 2;
    ctx.stroke();
    if (p.elevation !== 0) {
      ctx.fillStyle = '#c4c6cc';
      ctx.font = "11px 'Iceberg', system-ui";
      ctx.fillText(`${p.elevation}`, sx + 10, sy - 8);
    }
  });
}

// A ring per junction, red where the two sides don't line up - the fastest way
// to spot the gap or kink that would show as a hole in the barrier in game.
function drawNodes() {
  const problems = nodeProblems();
  for (const { node, ok } of problems) {
    const owner = arriving(node)[0] ?? leaving(node)[0];
    const p = arriving(node)[0] ? endPoint(owner, 'end') : endPoint(owner, 'start');
    const [sx, sy] = worldToScreen(p.x, p.z);
    ctx.strokeStyle = ok ? '#38bdf8' : '#f87171';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(sx, sy, 13, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = ok ? '#38bdf8' : '#f87171';
    ctx.font = "11px 'Iceberg', system-ui";
    ctx.fillText(node, sx + 16, sy - 10);
  }
}

function render() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  drawGrid();

  // Inactive routes first and dimmed, so the one being edited reads on top.
  paths.forEach((path, i) => {
    if (path.points.length < 2) return;
    const track = buildTrack(path.points, closedLoop && paths.length === 1);
    ctx.globalAlpha = i === activePath ? 1 : 0.35;
    drawRibbon(track);
    if (i === 0) drawStartMarker(track);
    ctx.globalAlpha = 1;
  });

  drawNodes();
  drawControlPoints();
}

function findPointNear(sx: number, sy: number): number | null {
  const pts = points();
  for (let i = 0; i < pts.length; i++) {
    const [px, py] = worldToScreen(pts[i].x, pts[i].z);
    if (Math.hypot(px - sx, py - sy) <= HIT_RADIUS) return i;
  }
  return null;
}

// Any control point on any route except one - used to pick a merge target,
// where the route being merged is the only one that can't be the target.
function findPointOnAnyPath(sx: number, sy: number, except: number | null): { path: number; point: number } | null {
  for (let pi = 0; pi < paths.length; pi++) {
    if (pi === except) continue;
    const pts = paths[pi].points;
    for (let i = 0; i < pts.length; i++) {
      const [px, py] = worldToScreen(pts[i].x, pts[i].z);
      if (Math.hypot(px - sx, py - sy) <= HIT_RADIUS) return { path: pi, point: i };
    }
  }
  return null;
}

// Clicking a point on a dimmed route switches to it rather than dropping a new
// point on the active one - moving between routes is the commonest thing to do.
function findPointOnOtherPath(sx: number, sy: number): { path: number; point: number } | null {
  for (let pi = 0; pi < paths.length; pi++) {
    if (pi === activePath) continue;
    const pts = paths[pi].points;
    for (let i = 0; i < pts.length; i++) {
      const [px, py] = worldToScreen(pts[i].x, pts[i].z);
      if (Math.hypot(px - sx, py - sy) <= HIT_RADIUS) return { path: pi, point: i };
    }
  }
  return null;
}

function setJoining(on: boolean) {
  joining = on;
  mergeSource = on ? activePath : null;
  joinButton.classList.toggle('picking', on);
  joinButton.textContent = on ? 'Pick a point to merge into…' : 'Merge end into…';
  canvas.style.cursor = on ? 'crosshair' : '';
  refreshRoutes();
  render();
}

// A node with road on only one side leads nowhere - a branch that was drawn but
// never merged back, or an end left behind by re-pointing a route. Invisible
// otherwise, until a lap silently fails to count.
function danglingNodes(): string[] {
  const loops = closedLoopExpected();
  return nodeIds().filter((n) => {
    const inc = arriving(n).length;
    const out = leaving(n).length;
    if (inc > 0 && out > 0) return false;
    if (n === START_NODE) return false; // the start line, handled by the loop flag
    if (!loops && inc > 0 && out === 0) return false; // the finish of a point-to-point track
    return true;
  });
}

// Whether the map is meant to come back to the start line at all.
function closedLoopExpected(): boolean {
  return paths.length === 1 ? closedLoop : paths.some((p) => p.to === START_NODE);
}

// The route list and the junction report, both rebuilt from the model.
function refreshRoutes() {
  routeList.innerHTML = '';
  if (joining && mergeSource !== null) {
    const hint = document.createElement('div');
    hint.className = 'merge-hint';
    hint.textContent = `Merging "${paths[mergeSource].id}" — click a control point on the route it should join. Esc to cancel.`;
    routeList.appendChild(hint);
  }
  paths.forEach((path, i) => {
    const row = document.createElement('button');
    row.className = i === activePath ? 'route-row active' : 'route-row';
    if (joining && i === mergeSource) row.classList.add('merging');
    row.innerHTML = `<span class="route-id">${path.id}</span><span class="route-nodes">${path.from} &rarr; ${path.to}</span>`;
    row.addEventListener('click', () => {
      setActivePath(i);
      render();
    });
    routeList.appendChild(row);
  });

  const problems = nodeProblems();
  const dangling = danglingNodes();
  const rows = problems.map(
    (n) =>
      `<div class="${n.ok ? 'node-ok' : 'node-bad'}">${n.node}: gap ${n.gap.toFixed(2)}m, kink ${n.kink.toFixed(1)}&deg;</div>`
  );
  for (const n of dangling) {
    rows.push(`<div class="node-bad">${n}: free end &mdash; merge it into a route</div>`);
  }
  nodeReport.innerHTML = rows.length > 0 ? rows.join('') : '<div class="node-ok">No junctions yet.</div>';
}

function updatePointPanel() {
  if (selectedIndex === null) {
    pointEmpty.style.display = '';
    pointFields.style.display = 'none';
    return;
  }
  const p = points()[selectedIndex];
  pointEmpty.style.display = 'none';
  pointFields.style.display = 'flex';
  elevationInput.value = String(p.elevation);
  widthInput.value = String(p.width);
  bankingInput.value = String(p.banking);
  gripInput.value = String(p.grip);
}

function selectPoint(index: number | null) {
  selectedIndex = index;
  updatePointPanel();
  render();
}

function deleteSelected() {
  if (selectedIndex === null || points().length <= 2) return;
  beginChange();
  points().splice(selectedIndex, 1);
  selectPoint(null);
}

// --- undo / redo ---
// Snapshot-based history: beginChange() pushes the current state right
// before a mutation, so cmd/ctrl+Z restores to it. Restoring skips over
// no-op entries (e.g. clicking a point without actually dragging it).

const undoStack: string[] = [];
const redoStack: string[] = [];

function historySnapshot(): string {
  return JSON.stringify({ paths, activePath, closedLoop });
}

function beginChange() {
  undoStack.push(historySnapshot());
  redoStack.length = 0;
}

function restoreSnapshot(state: string) {
  const parsed = JSON.parse(state) as { paths: EditorPath[]; activePath: number; closedLoop: boolean };
  paths = parsed.paths;
  activePath = Math.min(parsed.activePath, paths.length - 1);
  closedLoop = parsed.closedLoop;
  closedLoopInput.checked = closedLoop;
  if (selectedIndex !== null && selectedIndex >= points().length) selectedIndex = null;
  updatePointPanel();
  refreshRoutes();
  render();
}

function undo() {
  while (undoStack.length > 0) {
    const state = undoStack.pop()!;
    if (state !== historySnapshot()) {
      redoStack.push(historySnapshot());
      restoreSnapshot(state);
      return;
    }
  }
}

function redo() {
  while (redoStack.length > 0) {
    const state = redoStack.pop()!;
    if (state !== historySnapshot()) {
      undoStack.push(historySnapshot());
      restoreSnapshot(state);
      return;
    }
  }
}

canvas.addEventListener('contextmenu', (e) => e.preventDefault());

canvas.addEventListener('pointerdown', (e) => {
  const rect = canvas.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const sy = e.clientY - rect.top;

  // Middle or right button: pan, regardless of what's under the cursor.
  // Pointer capture keeps the pan/drag alive even when the cursor leaves the
  // canvas mid-gesture - without it the drag freezes at the canvas edge.
  // preventDefault stops the browser's middle-click autoscroll mode.
  if (e.button === 1 || e.button === 2) {
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    isPanning = true;
    lastPanX = sx;
    lastPanY = sy;
    return;
  }
  if (e.button !== 0) return;

  // Waiting for a merge target: this click picks it, and nothing else happens.
  // Checked before any other hit test, so that browsing to the target route
  // first - selecting it in the list, which makes it the active one - still
  // leaves its points clickable as the target rather than draggable.
  if (joining) {
    const target = findPointOnAnyPath(sx, sy, mergeSource);
    if (target === null) return; // empty space, or the route being merged: stay armed
    const source = mergeSource;
    setJoining(false);
    if (source !== null) joinActiveTo(source, target.path, target.point);
    render();
    return;
  }

  const hit = findPointNear(sx, sy);
  if (hit !== null) {
    beginChange();
    canvas.setPointerCapture(e.pointerId);
    draggingIndex = hit;
    selectPoint(hit);
    return;
  }
  const other = findPointOnOtherPath(sx, sy);
  // A point on a dimmed route: switch to that route and grab it, rather than
  // adding a stray point to the active one.
  if (other !== null) {
    beginChange();
    canvas.setPointerCapture(e.pointerId);
    setActivePath(other.path);
    draggingIndex = other.point;
    selectPoint(other.point);
    return;
  }
  // Empty space: append a new point at the end of the track, inheriting the
  // last point's attributes so a fresh point doesn't reset width/grip/etc.
  beginChange();
  const [wx, wz] = screenToWorld(sx, sy);
  const last = points()[points().length - 1];
  points().push({
    x: wx,
    z: wz,
    elevation: last?.elevation ?? 0,
    width: last?.width ?? 8,
    banking: 0,
    grip: last?.grip ?? 1,
  });
  selectPoint(points().length - 1);
});

canvas.addEventListener('pointermove', (e) => {
  const rect = canvas.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const sy = e.clientY - rect.top;

  if (isPanning) {
    viewX -= (sx - lastPanX) / zoom;
    viewY -= (sy - lastPanY) / zoom;
    lastPanX = sx;
    lastPanY = sy;
    render();
    return;
  }

  if (draggingIndex === null) return;
  const [wx, wz] = screenToWorld(sx, sy);
  points()[draggingIndex].x = wx;
  points()[draggingIndex].z = wz;
  render();
});

// Trackpad two-finger scroll pans; pinch (which browsers report as a wheel
// event with ctrlKey set) or explicit ctrl/cmd+scroll zooms toward the
// cursor. The previous zoom-on-any-scroll made trackpad panning impossible.
canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      // Clamp per-event delta so a single mouse-wheel notch (delta ~100)
      // doesn't jump the zoom, while rapid small pinch deltas stay smooth.
      const clamped = Math.max(-40, Math.min(40, e.deltaY));
      setZoom(zoom * Math.exp(-clamped * 0.005), sx, sy);
    } else {
      viewX += e.deltaX / zoom;
      viewY += e.deltaY / zoom;
      render();
    }
  },
  { passive: false }
);

globalThis.addEventListener('pointerup', () => {
  draggingIndex = null;
  isPanning = false;
});

window.addEventListener('resize', resizeCanvas);

document.getElementById('zoom-in')!.addEventListener('click', () => setZoom(zoom * 1.3));
document.getElementById('zoom-out')!.addEventListener('click', () => setZoom(zoom / 1.3));
document.getElementById('fit-view')!.addEventListener('click', fitView);

globalThis.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) {
      redo();
    } else {
      undo();
    }
    return;
  }
  if (e.key === 'Escape' && joining) {
    setJoining(false);
    return;
  }
  if (document.activeElement instanceof HTMLInputElement) return;
  if (e.key === 'Delete' || e.key === 'Backspace') deleteSelected();
});

function onFieldInput() {
  if (selectedIndex === null) return;
  const p = points()[selectedIndex];
  p.elevation = Number(elevationInput.value) || 0;
  p.width = Math.max(1, Number(widthInput.value) || 1);
  p.banking = Number(bankingInput.value) || 0;
  p.grip = Math.max(0.05, Number(gripInput.value) || 1);
  render();
}
[elevationInput, widthInput, bankingInput, gripInput].forEach((el) => {
  // One history entry per edit session (entering the field), not per
  // keystroke - so one cmd+Z reverts the whole field edit at once.
  el.addEventListener('focus', beginChange);
  el.addEventListener('input', onFieldInput);
});

deleteButton.addEventListener('click', deleteSelected);

closedLoopInput.addEventListener('change', () => {
  beginChange();
  closedLoop = closedLoopInput.checked;
  render();
});

document.getElementById('new-track')!.addEventListener('click', () => {
  beginChange();
  paths = [{ id: 'main', from: START_NODE, to: START_NODE, points: defaultPoints() }];
  activePath = 0;
  closedLoop = false;
  closedLoopInput.checked = false;
  selectedIndex = null;
  updatePointPanel();
  refreshRoutes();
  fitView();
});

document.getElementById('branch-route')!.addEventListener('click', () => {
  branchFromPoint();
  render();
});

joinButton.addEventListener('click', () => {
  if (paths.length < 2) {
    alert('Cut the track into routes first - there is nothing to merge into yet.');
    return;
  }
  setJoining(!joining);
});

document.getElementById('delete-route')!.addEventListener('click', () => {
  deleteActiveRoute();
  render();
});

document.getElementById('fix-nodes')!.addEventListener('click', () => {
  beginChange();
  retileNodes();
  refreshRoutes();
  render();
});

// Inverse of the game's forward vector for rotation.y (-sin θ, 0, -cos θ) -
// derives the start rotation from the first sample's actual tangent, so the
// spawn heading always matches the track's real starting direction.
function rotationFromTangent(tangent: THREE.Vector3): number {
  return Math.atan2(-tangent.x, -tangent.z);
}

document.getElementById('export')!.addEventListener('click', () => {
  if (points().length < 2) return;
  const bad = nodeProblems().filter((n) => !n.ok);
  const loose = danglingNodes();
  const faults = [
    ...bad.map((n) => `${n.node}: misaligned (${n.gap.toFixed(2)}m gap, ${n.kink.toFixed(1)} deg kink) - the road breaks here`),
    ...loose.map((n) => `${n}: free end never merged - that route leads nowhere`),
  ];
  if (faults.length > 0 && !confirm(`${faults.length} problem(s):\n\n${faults.join('\n')}\n\nExport anyway?`)) {
    return;
  }
  const first = paths[0];
  const track = buildTrack(first.points, closedLoop && paths.length === 1);
  // A multi-route map is a loop when its nodes lead back to the start line; a
  // single spline still carries that in its own closedLoop flag.
  const loops = paths.length === 1 ? closedLoop : paths.some((p) => p.to === START_NODE);
  const mapData: MapData = {
    paths: paths.map((p) => ({ id: p.id, from: p.from, to: p.to, points: p.points })),
    closedLoop: loops,
    start: { x: first.points[0].x, z: first.points[0].z, rotation: rotationFromTangent(track.samples[0].tangent) },
  };
  const blob = new Blob([JSON.stringify(mapData, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'track.json';
  a.click();
  URL.revokeObjectURL(url);
});

loadInput.addEventListener('change', async () => {
  const file = loadInput.files?.[0];
  if (!file) return;
  const text = await file.text();
  const mapData = JSON.parse(text) as MapData;
  beginChange();
  paths = mapData.paths?.length
    ? mapData.paths.map((p) => ({ id: p.id, from: p.from, to: p.to, points: p.points }))
    : [
        {
          id: 'main',
          from: START_NODE,
          to: mapData.closedLoop ? START_NODE : 'finish',
          points: mapData.track ?? [],
        },
      ];
  activePath = 0;
  // Only a lone spline carries the loop itself; several routes loop through
  // their nodes instead, and each one is open.
  closedLoop = mapData.closedLoop && paths.length === 1;
  closedLoopInput.checked = closedLoop;
  selectedIndex = null;
  updatePointPanel();
  refreshRoutes();
  fitView();
  loadInput.value = '';
});

// --- 3D preview ---

const previewOverlay = document.getElementById('preview-overlay') as HTMLDivElement;
const previewCanvas = document.getElementById('preview-canvas') as HTMLCanvasElement;
const closePreviewButton = document.getElementById('close-preview') as HTMLButtonElement;
let previewRenderer: THREE.WebGLRenderer | null = null;
let previewAnimId: number | null = null;
let previewResizeHandler: (() => void) | null = null;

function openPreview() {
  if (points().length < 2) return;
  previewOverlay.style.display = 'flex';

  // Every route, built exactly the way the game builds them - so a junction
  // that looks wrong here looks wrong in game too.
  const track = buildTracks(
    paths.map((p) => ({ id: p.id, from: p.from, to: p.to, points: p.points, closedLoop: closedLoop && paths.length === 1 }))
  );
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1c2230);
  const roadMat = new THREE.MeshStandardMaterial({ color: 0x666666, side: THREE.DoubleSide });
  const barrierMat = new THREE.MeshStandardMaterial({ color: 0x5C9E84, side: THREE.DoubleSide });
  for (const view of pathViews(track)) {
    scene.add(new THREE.Mesh(buildRoadGeometry(view), roadMat));
    scene.add(new THREE.Mesh(buildBarrierGeometry(view, -1, BARRIER_HEIGHT, BARRIER_HEIGHT), barrierMat));
    scene.add(new THREE.Mesh(buildBarrierGeometry(view, 1, BARRIER_HEIGHT, BARRIER_HEIGHT), barrierMat));
  }
  scene.add(new THREE.AmbientLight(0xffffff, 0.6));
  const light = new THREE.DirectionalLight(0xffffff, 1);
  light.position.set(20, 40, 20);
  scene.add(light);

  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 2000);
  const mid = track.samples[Math.floor(track.samples.length / 2)];
  camera.position.set(mid.x, mid.y + 60, mid.z + 60);

  previewRenderer = new THREE.WebGLRenderer({ canvas: previewCanvas, antialias: true });

  const resize = () => {
    const w = previewCanvas.clientWidth;
    const h = previewCanvas.clientHeight;
    previewRenderer!.setSize(w, h, false);
    camera.aspect = w / Math.max(h, 1);
    camera.updateProjectionMatrix();
  };
  previewResizeHandler = resize;
  resize();
  window.addEventListener('resize', resize);

  const controls = new OrbitControls(camera, previewCanvas);
  controls.target.set(mid.x, mid.y, mid.z);
  controls.update();

  const animate = () => {
    previewAnimId = requestAnimationFrame(animate);
    controls.update();
    previewRenderer!.render(scene, camera);
  };
  animate();
}

function closePreview() {
  if (previewAnimId !== null) cancelAnimationFrame(previewAnimId);
  if (previewResizeHandler) window.removeEventListener('resize', previewResizeHandler);
  previewRenderer?.dispose();
  previewRenderer = null;
  previewOverlay.style.display = 'none';
}

document.getElementById('preview-3d')!.addEventListener('click', openPreview);
closePreviewButton.addEventListener('click', closePreview);

updatePointPanel();
refreshRoutes();
resizeCanvas();
// Deferred a frame - on first load the canvas's flex-computed layout size
// isn't reliably settled yet when this module script runs, so fitting
// immediately can compute zoom against a stale (often zero) canvas size.
requestAnimationFrame(() => {
  resizeCanvas();
  fitView();
});
