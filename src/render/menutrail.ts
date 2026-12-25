// THE TRAIL ON THE MENU'S CUBE (Paul, 2026-12-23: "the trails should appear as previews when selecting them, they should be
// drawn under the cube"). The race's own ribbon (render/trail.ts: its shader, its width, its paint), lying flat where the
// cube stands and curving away BEHIND it, up and to the right of the picture (Paul, 2026-12-24: "it should be curved, but
// should be trailing behind the cube, that is north-east of the ice cube"; for a day it swept toward the viewer). It does not
// turn with the cube, which would hide it half of the time.
// It is a MINIATURE: MINI metres of trail to each one drawn, or a rainbow, which takes 18m, would show two of its colours.
// It fades along its length, and before the edges of the locker's box, which would cut it straight.
import * as THREE from 'three';
import { TRAIL_VERTEX_SHADER, TRAIL_WIDTH, TRAIL_POINT_SPACING } from './trail';
import { trailPaint } from './trailskins';
import type { TrailPaint } from './trailskins';
import type { ItemId } from '../sim/locker';

const POINTS = 72, MINI = 6.5, FLOW = 10; // points along it, scale, and trail metres going by a second
const PATH: [x: number, z: number][] = [[0, 0], [0.9, -0.15], [2.0, -0.9], [2.5, -3.6]]; // the sweep, a Bezier on the ground, from under the cube
const UNDER = -0.56; // a little under the cube's base: level with it, the ribbon covered the ink line along its bottom edge

export function createMenuTrail(): { mesh: THREE.Mesh; wear(id: ItemId | undefined): void; flow(dt: number): void } {
  const n = POINTS * 2, pos = new Float32Array(n * 3), alpha = new Float32Array(n), tint = new Float32Array(n * 3), index: number[] = [];
  for (let i = 0; i < POINTS - 1; i++) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)).setAttribute('alpha', new THREE.BufferAttribute(alpha, 1)).setAttribute('tint', new THREE.BufferAttribute(tint, 3)).setIndex(index);
  const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
    vertexShader: TRAIL_VERTEX_SHADER.replace('varying float vAlpha;', 'varying float vAlpha;\n  varying vec2 vBox;').replace(/\}\s*$/, '  vBox = gl_Position.xy / gl_Position.w;\n  }'),
    fragmentShader: `varying float vAlpha; varying vec3 vTint; varying vec2 vBox;
      void main() {
        vec2 edge = smoothstep(vec2(1.0), vec2(0.72), abs(vBox));
        gl_FragColor = vec4(vTint, vAlpha * edge.x * edge.y);
        #include <colorspace_fragment>
      }`, // the race encodes its picture at the end (render/finish.ts); the menu draws straight to the page
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
  }));
  mesh.frustumCulled = false;
  mesh.visible = false;
  // Where each point lies, how far along it is, and which way is across: once, the sweep does not move (its colours do).
  const curve = new THREE.CubicBezierCurve(...(PATH.map(([x, z]) => new THREE.Vector2(x, z)) as [THREE.Vector2, THREE.Vector2, THREE.Vector2, THREE.Vector2])), long = curve.getLength();
  for (let i = 0; i < POINTS; i++) {
    const at = curve.getPointAt(i / (POINTS - 1)), dir = curve.getTangentAt(i / (POINTS - 1)), half = TRAIL_WIDTH / 2;
    pos.set([at.x - dir.y * half, UNDER, at.y + dir.x * half, at.x + dir.y * half, UNDER, at.y - dir.x * half], i * 6);
  }
  let paint: TrailPaint | null = null, gone = 0;
  return {
    mesh,
    wear(id) { paint = trailPaint(id); mesh.visible = !!paint; },
    flow(dt) {
      if (!paint) return;
      gone += FLOW * dt;
      for (let i = 0; i < POINTS; i++) {
        const t = i / (POINTS - 1), laid = (t * long * MINI - gone) / TRAIL_POINT_SPACING; // which point of the trail lies here
        const look = paint(((laid % 7200) + 7200) % 7200, true); // 3,600m: a whole number of passes of every trail there is
        const a = look.opacity * Math.min(1, (1 - t) * 2.2);
        for (const s of [0, 1]) {
          const k = i * 2 + s;
          tint.set([look.color.r, look.color.g, look.color.b], k * 3);
          alpha[k] = a;
        }
      }
      for (const name of ['alpha', 'tint']) g.getAttribute(name).needsUpdate = true;
    },
  };
}
