// What the endless prototype's obstacles look like (sim/endless.ts owns where they are and
// what a hit costs): FINS OF BLACK GLASS WITH A HOT EDGE. Paul, 2026-12-19: the coloured
// wedges "neither look menacing or beautiful"; and the world round them went soft and liquid
// the same day, so these are THE ONLY SHARP THINGS IN IT: sharp means danger at a glance.
// The plan is still sim's arrowhead (the point toward whoever comes down the road, the base
// behind it, as wide as the rules say), because the flanks are solid and must be where they
// are seen. On it stands a tall blade: black, with a cold rim so it reads against a night
// sky, and its leading edge, from the point on the road to the top, glowing hot: that edge is
// what cuts the cube, and it is allowed over the bloom.
// Three shapes, `?fin=a|b|c` (dev): a fin swept back, a claw hooked forward over its point,
// a dagger. They never break: what happens at a hit happens to the cube (render/chipfx.ts).
// PURELY COSMETIC. First-pass shapes, seen in stills only.
import * as THREE from 'three';
import type { Obstacle, Kind } from '../sim/endless';
import { SIZES } from '../sim/endless';
import { sightOf } from './sight';
import { nearFade } from './nearfade';

const HEIGHT: Record<Kind, number> = { 0: 2.3, 1: 2.7, 2: 3.1 };
const LEVELS = 12;
/** A shape: at height t (0 the road, 1 the top) where the leading edge and the back stand, from 0.5 (the point) to -0.5 (the base), and how wide it still is. */
type Shape = { front: (t: number) => number; back: (t: number) => number; wide: (t: number) => number };
const SHAPES: Record<string, Shape> = {
  a: { front: (t) => 0.5 - 0.78 * t ** 1.5, back: (t) => -0.5 + 0.22 * t ** 0.6, wide: (t) => (1 - t) ** 0.8 },
  b: { front: (t) => 0.5 - 0.5 * Math.sin(Math.PI * t) ** 0.9 - 0.02 * t, back: (t) => -0.5 + 0.98 * t ** 2.2, wide: (t) => (1 - t) ** 0.65 },
  c: { front: (t) => 0.5 - 0.35 * t, back: (t) => -0.5 + 0.65 * t, wide: (t) => 1 - t },
};

export type ObstacleField = {
  /** A new layout (a new lap, a restart): the meshes are reused. */
  show(obstacles: Obstacle[]): void;
};

/** The blade at its real size, standing on y = 0 with its point at +z, and the line of its leading edge. Three faces
 * (two flanks, the back), each smooth in itself and sharp against the others. */
function fin(shape: Shape, hw: number, hl: number, h: number): { body: THREE.BufferGeometry; edge: THREE.Vector3[] } {
  const col = (which: 0 | 1 | 2, t: number): [number, number, number] =>
    which === 0 ? [0, h * t, 2 * hl * shape.front(t)] : [(which === 1 ? 1 : -1) * hw * shape.wide(t), h * t, 2 * hl * shape.back(t)];
  const pos: number[] = [], index: number[] = [];
  for (const [l, r] of [[0, 1], [2, 0], [1, 2]] as const) { // right flank, left flank, back: each seen from outside, l is on the left
    const base = pos.length / 3;
    for (let k = 0; k <= LEVELS; k++) pos.push(...col(l, k / LEVELS), ...col(r, k / LEVELS));
    for (let k = 0; k < LEVELS; k++) { const p = base + 2 * k; index.push(p, p + 2, p + 1, p + 1, p + 2, p + 3); }
  }
  const body = new THREE.BufferGeometry();
  body.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  body.setIndex(index);
  body.computeVertexNormals();
  return { body, edge: Array.from({ length: LEVELS + 1 }, (_, k) => new THREE.Vector3(...col(0, k / LEVELS))) };
}

export function createObstacleField(scene: THREE.Scene): ObstacleField {
  const shape = SHAPES[new URLSearchParams(location.search).get('fin') ?? 'b'] ?? SHAPES.b;
  // Black glass: nearly no colour of its own, a hard highlight, and a cold rim where it turns from the eye.
  const glass = new THREE.MeshPhongMaterial({ color: 0x030308, specular: 0x5f78c8, shininess: 120, side: THREE.DoubleSide }); // lit by the world's warm sun it came out brown
  glass.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>',
      'outgoingLight += pow(clamp(1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition))), 0.0, 1.0), 3.0) * vec3(0.1, 0.14, 0.36);\n#include <opaque_fragment>');
  };
  const hot = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 0.5, 0.12) }); // over the bloom, on purpose: the one lamp on the road
  for (const m of [glass, hot]) nearFade(m, 5, 13, [2, 4]); // one that hit goes on to where the camera is
  const kinds = ([0, 1, 2] as Kind[]).map((k) => {
    const { body, edge } = fin(shape, SIZES[k][0], SIZES[k][1], HEIGHT[k]);
    return { body, edge: new THREE.TubeGeometry(new THREE.CatmullRomCurve3(edge), 24, 0.035, 5) };
  });
  const group = new THREE.Group();
  group.name = 'endless-obstacles';
  scene.add(group);
  const meshes: THREE.Mesh[] = [], balls: THREE.Sphere[] = [];

  return {
    show(obstacles) {
      obstacles.forEach((o, i) => {
        if (!meshes[i]) {
          meshes[i] = new THREE.Mesh(kinds[0].body, glass);
          meshes[i].add(new THREE.Mesh(kinds[0].edge, hot));
          for (const m of [meshes[i], meshes[i].children[0]]) m.renderOrder = -1; // before what is see-through
          group.add(meshes[i]);
          sightOf(scene).still(meshes[i], () => balls[i] ?? new THREE.Sphere()); // and they stand still: 550 matrices were worked out again every frame
        }
        const m = meshes[i];
        m.geometry = kinds[o.kind].body;
        (m.children[0] as THREE.Mesh).geometry = kinds[o.kind].edge;
        // Its middle is sim's: the point hl ahead of it, the base hl behind.
        m.position.set(o.x, o.y, o.z);
        m.rotation.set(o.pitch ?? 0, Math.atan2(-o.tx, -o.tz), o.bank ?? 0, 'YXZ'); // the cube's convention: forward is (-sin, -cos), so local -z is down the road; then the road's own slope and bank
        m.visible = true;
        m.updateMatrix();
        m.updateMatrixWorld(true);
        balls[i] = new THREE.Sphere(m.position.clone(), HEIGHT[2] + SIZES[2][1]);
      });
      for (let i = obstacles.length; i < meshes.length; i++) meshes[i].visible = false;
      sightOf(scene).moved();
    },
  };
}
