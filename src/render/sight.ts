// ONLY WHAT CAN BE SEEN IS DRAWN, on the endless road (Paul, 2026-12-23: "i'd like my game to look and feel really good
// for the average computer used on crazygames"). Every kind of thing in that world is one instanced mesh spanning the
// whole road, so all of it was drawn every frame, behind the camera and past the fog included: 5.9 million triangles.
// Before each draw this walks the instances and hands the GPU the ones in view, nearer than the fog's end, bigger than a
// pixel, and standing in the world the run is in (render/liquid.ts KEEP); those small on screen get a lighter shape.
// Draw calls stay one a kind and shape. `still` is for single meshes: past the fog's end they are skipped too.
// CHECKING SEVEN THOUSAND THINGS A FRAME COST A SLOW PROCESSOR MORE THAN IT SAVED THE GPU (at a sixth of this one's speed,
// 16ms a frame against 11): so what is within reach is listed every 24m the camera moves, only the
// list is checked, and that only once the camera has moved 6m or turned 4 degrees, with that much to spare at the edges.
// The first renders draw everything, so that no shader is first compiled in the middle of a run.
import * as THREE from 'three';
import { KEEP } from './liquid';
import { worldNow } from './roadworlds';
import type { Batch } from './roadwonders';

const WARM = 8; // renders that draw everything: the six faces of the reflections, then the first two frames
const SMALL = 0.0016, LIGHT = 0.05; // half the picture's height is 1: under the first nothing is drawn, under the second the lighter shape
const FAINT = 0.02; // past the fog's end only what is smaller than this is left out: what is far is the fog's colour, but the sky behind it is not, and a big thing going out was seen
const STRIDE_M = 24; // how far the camera goes between two lists of what is within reach
const STEP_M = 6, TURN = 0.07; // and between two checks of what is in view; radians
const EDGE = 2e-3; // how near the world's draw may be to its limit before the shader is left to decide

type Crowd = { full: THREE.InstancedMesh; light: THREE.InstancedMesh | null; n: number; at: Float32Array; tint: Float32Array; cell: Float32Array; ball: Float32Array; near: Int32Array; nears: number; always: boolean };
export type Sight = { crowd(b: Batch): void; /** `where`: its place, for one that is moved about. */ still(m: THREE.Object3D, where?: () => THREE.Sphere): void; /** Things were moved about: list them again. */ moved(): void };

const known = new WeakMap<THREE.Scene, Sight>();
export const sightOf = (scene: THREE.Scene): Sight => known.get(scene) ?? known.set(scene, createSight(scene)).get(scene)!;

function createSight(scene: THREE.Scene): Sight {
  const crowds: Crowd[] = [], stills: { mesh: THREE.Mesh; where: () => THREE.Sphere }[] = [];
  const eye = new THREE.Vector3(), frustum = new THREE.Frustum(), m4 = new THREE.Matrix4(), ball = new THREE.Sphere();
  let warm = WARM;
  const listed = { at: new THREE.Vector3(Infinity), reach: 0, a: -1, b: -1 }, planes = new Float32Array(24); // where the lists were made
  const checked = { at: new THREE.Vector3(Infinity), turn: new THREE.Quaternion(), zoom: 0, reach: 0 }, turn = new THREE.Quaternion(); // and where the view was last checked

  const mesh = (geo: THREE.BufferGeometry, b: Batch): THREE.InstancedMesh => {
    const own = geo.clone(); // its own copy: the squares' draws are an attribute of the instances, and kinds share shapes
    const room = Math.max(1, b.at.length), m = new THREE.InstancedMesh(own, b.mat, room);
    own.setAttribute('aCell', new THREE.InstancedBufferAttribute(new Float32Array(room), 1).setUsage(THREE.DynamicDrawUsage));
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(room * 3), 3).setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false; // done here, one by one
    m.name = 'roadscenery';
    scene.add(m);
    return m;
  };
  const put = (m: THREE.InstancedMesh, c: Crowd, i: number) => {
    const k = m.count++, to = m.instanceMatrix.array as Float32Array, tint = m.instanceColor!.array as Float32Array;
    for (let j = 0; j < 16; j++) to[k * 16 + j] = c.at[i * 16 + j];
    for (let j = 0; j < 3; j++) tint[k * 3 + j] = c.tint[i * 3 + j];
    (m.geometry.attributes.aCell.array as Float32Array)[k] = c.cell[i];
  };
  const send = (m: THREE.InstancedMesh | null) => {
    if (!m || !(m.visible = m.count > 0)) return;
    for (const a of [m.instanceMatrix, m.instanceColor!, m.geometry.attributes.aCell as THREE.InstancedBufferAttribute]) (a.clearUpdateRanges(), a.addUpdateRange(0, m.count * a.itemSize), (a.needsUpdate = true));
  };
  /** Whether a world stands the things of a square whose draw is `cell`; near the limit, yes: the shader decides. */
  const stands = (cell: number, world: number) => { const f = (cell + world * 0.61803) % 1; return f < KEEP + EDGE || f > 1 - EDGE; };

  /** What is within `reach` of the eye, and a stride more, in the worlds `a` and `b`. */
  const list = (reach: number, a: number, b: number, zoom: number) => {
    listed.at.copy(eye);
    Object.assign(listed, { reach, a, b });
    for (const c of crowds) {
      c.nears = 0;
      for (let i = 0; i < c.n; i++) {
        const k = i * 4, x = c.ball[k] - eye.x, y = c.ball[k + 1] - eye.y, z = c.ball[k + 2] - eye.z, r = c.ball[k + 3], out = Math.max(reach + r, (r * zoom) / FAINT) + STRIDE_M;
        if (x * x + y * y + z * z < out * out && (c.always || stands(c.cell[i], a) || stands(c.cell[i], b))) c.near[c.nears++] = i;
      }
    }
    for (const s of stills) s.mesh.layers.mask = s.where().distanceToPoint(eye) < Math.max(reach, (s.where().radius * zoom) / FAINT) + STRIDE_M ? 1 : 0; // the layer, not `visible`: that one is its owner's
  };
  const inView = (x: number, y: number, z: number, r: number) => {
    for (let p = 0; p < 24; p += 4) if (planes[p] * x + planes[p + 1] * y + planes[p + 2] * z + planes[p + 3] < -r) return false;
    return true;
  };

  scene.onBeforeRender = (_r, _s, camera) => {
    const fog = scene.fog as THREE.Fog | null, reach = fog ? fog.far : 1e6, all = warm > 0 || !!scene.userData.whole; // `whole`: a check's switch, to compare with nothing left out
    if (warm > 0) warm--;
    eye.setFromMatrixPosition(camera.matrixWorld);
    const a = worldNow.a.value, b = worldNow.b.value, zoom = camera.projectionMatrix.elements[5];
    if (all) {
      for (const s of stills) s.mesh.layers.mask = 1;
      listed.at.setScalar(Infinity);
      checked.at.setScalar(Infinity);
    } else if (!(listed.at.distanceToSquared(eye) < STRIDE_M * STRIDE_M) || reach > listed.reach || a !== listed.a || b !== listed.b) list(Math.max(reach, listed.reach), a, b, zoom), checked.at.setScalar(Infinity);
    turn.setFromRotationMatrix(camera.matrixWorld);
    if (checked.at.distanceToSquared(eye) < STEP_M * STEP_M && checked.turn.angleTo(turn) < TURN && Math.abs(zoom / checked.zoom - 1) < 0.02 && reach <= checked.reach + 1) return;
    checked.at.copy(eye);
    checked.turn.copy(turn);
    Object.assign(checked, { zoom, reach });
    frustum.setFromProjectionMatrix(m4.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem);
    frustum.planes.forEach((p, i) => planes.set([p.normal.x, p.normal.y, p.normal.z, p.constant], i * 4));
    for (const c of crowds) {
      c.full.count = 0;
      if (c.light) c.light.count = 0;
      for (let j = 0, n = all ? c.n : c.nears; j < n; j++) {
        if (all) { put(c.full, c, j); continue; }
        const i = c.near[j], k = i * 4, x = c.ball[k], y = c.ball[k + 1], z = c.ball[k + 2], r = c.ball[k + 3];
        const far = Math.sqrt((x - eye.x) ** 2 + (y - eye.y) ** 2 + (z - eye.z) ** 2), size = far > r ? (r / far) * zoom : 9;
        if ((far - r > reach + STEP_M && size < FAINT) || size < SMALL || !inView(x, y, z, r + STEP_M + far * TURN * 1.3)) continue; // to spare: 4 degrees, and 2% of lens
        put(c.light && size < LIGHT ? c.light : c.full, c, i);
      }
      send(c.full);
      send(c.light);
    }
  };

  return {
    crowd(b) {
      const n = b.at.length, look = b.mat.userData as { climb?: number; wobble?: number; sway?: number; worlds?: boolean }, climb = look.climb ?? 0;
      const c: Crowd = { full: mesh(b.geo, b), light: b.low ? mesh(b.low, b) : null, n, at: new Float32Array(n * 16), tint: new Float32Array(n * 3), cell: new Float32Array(b.cell), ball: new Float32Array(n * 4), near: new Int32Array(n), nears: 0, always: !look.worlds };
      b.geo.computeBoundingSphere();
      b.geo.computeBoundingBox();
      const own = b.geo.boundingSphere!, low = Math.max(Math.abs(b.geo.boundingBox!.min.y), b.geo.boundingBox!.max.y);
      const loose = own.radius + 2 * (look.wobble ?? 0) + 1.5 * (look.sway ?? 0) * low * low; // how far its shader may push its skin
      const colour = new THREE.Color();
      b.at.forEach((m, i) => {
        m.toArray(c.at, i * 16);
        colour.setHex(b.tint[i]).multiplyScalar(b.dim).toArray(c.tint, i * 3);
        ball.center.copy(own.center).applyMatrix4(m);
        ball.center.y += climb / 2; // one that rises is somewhere on its column
        ball.center.toArray(c.ball, i * 4);
        c.ball[i * 4 + 3] = loose * m.getMaxScaleOnAxis() + Math.abs(climb) / 2;
      });
      crowds.push(c);
    },
    still(o, where) {
      o.updateMatrixWorld(true);
      o.traverse((m) => {
        if (!(m instanceof THREE.Mesh)) return;
        if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere();
        const own = m.geometry.boundingSphere!.clone().applyMatrix4(m.matrixWorld);
        m.matrixAutoUpdate = false; // whoever moves one says so
        stills.push({ mesh: m, where: where ?? (() => own) });
      });
    },
    moved: () => void listed.at.setScalar(Infinity),
  };
}

/** A long mesh in pieces of about `tris` triangles, each skipped when out of view: the same corners, shared, so not a pixel changes. */
export function pieces(geo: THREE.BufferGeometry, tris: number): THREE.BufferGeometry[] {
  const index = geo.index!.array, at = geo.attributes.position, out: THREE.BufferGeometry[] = [], v = new THREE.Vector3(), box = new THREE.Box3();
  for (let a = 0; a < index.length; a += tris * 3) {
    const part = index.slice(a, a + tris * 3), g = new THREE.BufferGeometry();
    for (const [name, attribute] of Object.entries(geo.attributes)) g.setAttribute(name, attribute);
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(part), 1));
    box.makeEmpty();
    for (const i of part) box.expandByPoint(v.fromBufferAttribute(at, i));
    g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    out.push(g);
  }
  return out;
}
