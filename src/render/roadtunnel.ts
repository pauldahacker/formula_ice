// THE TUNNELS of the endless road (Paul, 2026-12-19: "I really like the tunnel-looking
// sections... replace with an actual tunnel, perhaps see-through or with a lot of lights and
// colors and liquid forms inside"; he took both, alternating). A tube swept along whole
// stretches of the road, helixes included, wider than the road and closed underneath it.
// IT IS A SHELL: the road's own walls hold the cube in, so nothing here touches the physics.
//  - GLASS: see-through, a ring of colour every few metres with the colours sweeping along
//    it, and blobs of liquid sliding down the outside. The world stays in sight.
//  - THE ABYSS (kind 'lights'): deep water, and the world goes under with it (render/abyss.ts).
//    Drawn from the INSIDE ONLY: the chase camera rides up to 15m behind the
//    cube and swings outside the tube on a tight turn, where an outer skin would hide the
//    cube. From outside you look in through the near wall.
// Both are painted by a shader on the tube's own coordinates: across (0..1 round the tube,
// 0.25 the ceiling) and metres along. Where they stand repeats with the road (`tunnelSpans` is a pure deal by chance).
import * as THREE from 'three';
import { roadEdge } from './roadedge';
import { EDGE_M } from '../sim/jellyleap';
import type { TrackSample } from '../sim/tracktypes';
import { SAMPLE_SPACING } from '../sim/tracktypes';
import { flow } from './liquid';
import { sightOf } from './sight';

/** Past the road's edge, metres; the tube's half height; how far its middle is above the road. */
export const TUBE = { side: 3, tall: 6, lift: 3 };
export type Span = { from: number; to: number; kind: 'glass' | 'lights' };
const rand = (a: number, b: number): number => { const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return x - Math.floor(x); };

/** Tunnels along one sequence, as sample ranges: 180 to 340m long, 300 to 600m apart, the two kinds in turn. `skip`: ranges of samples no tunnel may cover (the jumps). */
export function tunnelSpans(from: number, to: number, skip: [number, number][] = []): Span[] {
  const out: Span[] = [];
  for (let d = 220 + rand(1, 2) * 200, k = 0; ; k++) {
    const len = 180 + rand(k, 3) * 160;
    if (d + len > (to - from) * SAMPLE_SPACING - 140) return out;
    const over = skip.find((r) => from + (d + len) / SAMPLE_SPACING > r[0] - 120 && from + d / SAMPLE_SPACING < r[1] + 120);
    if (over) { d = (over[1] - from) * SAMPLE_SPACING + 80; k--; continue; } // no tunnel over a jump: it goes on after it
    out.push({ from: from + Math.round(d / SAMPLE_SPACING), to: from + Math.round((d + len) / SAMPLE_SPACING), kind: k % 2 ? 'lights' : 'glass' });
    d += len + 300 + rand(k, 4) * 300;
  }
}

/** How far under the cube is at sample `i`, 0 to 1: only the dark tunnels, easing in over 40m from just inside a mouth
 * (the camera rides behind the cube: it is still outside when the cube goes in). */
export function depthAt(spans: Span[], i: number): number {
  for (const t of spans) if (t.kind === 'lights' && i > t.from && i < t.to) return Math.min(1, Math.max(0, Math.min(i - t.from - 10, t.to - i) * SAMPLE_SPACING / 40));
  return 0;
}

const AROUND = 32;
/** The tube over samples a..b: `uv` is (round the tube, metres along), `ends` the metres to its nearer mouth. */
function tube(S: TrackSample[], a: number, b: number): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], ends: number[] = [], index: number[] = [];
  const up = new THREE.Vector3(), c = new THREE.Vector3();
  let rows = 0, flipped = false;
  for (let i = a; i <= b; i += 2, rows++) {
    const s = S[i], wide = s.width / 2 + TUBE.side, m = (i - a) * SAMPLE_SPACING;
    up.crossVectors(s.right, s.tangent).normalize();
    if (up.y < 0) (up.negate(), (flipped = true));
    c.set(s.x, s.y, s.z).addScaledVector(up, TUBE.lift);
    for (let k = 0; k <= AROUND; k++) {
      const t = (k / AROUND) * Math.PI * 2, x = Math.cos(t) * wide, y = Math.sin(t) * TUBE.tall;
      pos.push(c.x + s.right.x * x + up.x * y, c.y + s.right.y * x + up.y * y, c.z + s.right.z * x + up.z * y);
      uv.push(k / AROUND, m);
      ends.push(Math.min(m, (b - i) * SAMPLE_SPACING));
    }
  }
  for (let r = 0; r < rows - 1; r++) for (let k = 0; k < AROUND; k++) {
    const p = r * (AROUND + 1) + k, q = p + AROUND + 1;
    if (flipped) index.push(p, p + 1, q, p + 1, q + 1, q); // wound so that the FRONT of every face is the outside, whichever way `right` runs
    else index.push(p, q, p + 1, p + 1, q, q + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('ends', new THREE.Float32BufferAttribute(ends, 1));
  g.setIndex(index);
  return g;
}

const VERT = `
  attribute float ends;
  varying vec2 vAt; varying float vEnds;
  #include <fog_pars_vertex>
  void main() {
    vAt = uv; vEnds = ends;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;
// Shared paint: a colour wheel, and a field of soft blobs on a grid of cells that drift (each cell's blob wanders in it).
const PAINT = `
  uniform float uFlow; varying vec2 vAt; varying float vEnds;
  #include <fog_pars_fragment>
  vec3 wheel(float t) { return 0.5 + 0.5 * cos(6.28318 * (t + vec3(0.0, 0.33, 0.67))); }
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float blobs(vec2 p) {
    vec2 cell = floor(p); float f = 0.0;
    for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) {
      vec2 at = cell + vec2(float(i), float(j));
      float h = hash(at), r = 0.3 + 0.32 * hash(at + 7.0);
      vec2 mid = at + 0.5 + 0.34 * vec2(sin(uFlow * (0.3 + h) + h * 40.0), cos(uFlow * (0.25 + h * 0.6) + h * 17.0));
      vec2 d = p - mid; f += exp(-dot(d, d) / (r * r));
    }
    return f;
  }`;
// Everything on the glass stays UNDER THE BLOOM (0.7): the first one had white-hot rings and drop edges, and from inside it
// was a storm of lightning with no world behind it. Clear glass first; the rings and the drops are colour, not lamps.
const GLASS = PAINT + `
  void main() {
    float m = vAt.y, round = abs(fract(vAt.x + 0.25) - 0.5) * 2.0; // 0 at the ceiling, 1 under the road
    float ring = smoothstep(0.465, 0.5, abs(fract(m / 10.0) - 0.5));
    vec3 hue = wheel(m * 0.004 + uFlow * 0.06) * 0.62;
    float f = blobs(vec2(vAt.x * 18.0, m / 4.0 + uFlow * 0.5)); // drops a few metres across: at 7 by 9 one drop was a third of the view
    float drop = smoothstep(0.8, 0.92, f), edge = smoothstep(0.7, 0.8, f) - drop;
    float mouth = smoothstep(2.5, 0.0, vEnds);
    vec3 col = mix(vec3(0.34, 0.5, 0.66), hue, max(ring, mouth));
    col = mix(col, wheel(m * 0.006 + 0.4 + f * 0.1) * 0.5, drop) + edge * 0.1;
    float a = 0.04 + 0.08 * round + ring * 0.75 + drop * 0.4 + edge * 0.3 + mouth * 0.8;
    gl_FragColor = vec4(col, min(a, 0.9));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;
// THE ABYSS (kind 'lights': the name is from its first look, bands of neon and lava lamps, which Paul found too neon:
// "a more underwater feel inside the tunnel, like in the abysses"). Deep water: nearly black below, a little light from
// above with slow ripples of it on the ceiling, soft bells that glow and fade like jellyfish, and specks drifting.
// Nothing here is a lamp: the brightest thing is a speck. render/abyss.ts takes the road and the fog under with it.
const LIGHTS = PAINT + `
  vec3 bells(vec2 p) {
    vec2 cell = floor(p); vec3 sum = vec3(0.0);
    for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) {
      vec2 at = cell + vec2(float(i), float(j));
      float h = hash(at);
      if (h < 0.5) continue; // half the cells are empty water
      vec2 mid = at + 0.5 + 0.3 * vec2(sin(uFlow * 0.2 + h * 40.0), cos(uFlow * 0.17 + h * 17.0));
      float r = 0.2 + 0.2 * hash(at + 5.0), d = length(p - mid) / r;
      float beat = 0.4 + 0.6 * pow(max(0.0, 0.5 + 0.5 * sin(uFlow * (0.7 + h) + h * 30.0)), 2.0);
      vec3 tint = mix(vec3(0.07, 0.5, 0.46), vec3(0.34, 0.22, 0.72), hash(at + 11.0));
      sum += tint * beat * (exp(-d * d) * 0.6 + exp(-(d - 0.85) * (d - 0.85) * 22.0) * 0.5); // a soft middle and a rim: a bell
    }
    return sum;
  }
  void main() {
    float m = vAt.y, u = vAt.x;
    float up = 1.0 - abs(fract(u + 0.25) - 0.5) * 2.0; // 1 at the ceiling, 0 under the road
    vec3 col = mix(vec3(0.003, 0.01, 0.026), vec3(0.008, 0.045, 0.085), up * up);
    vec2 p = vec2(u * 40.0, m * 0.35);
    float c = sin(p.x + sin(p.y * 1.3 + uFlow * 0.6) * 1.6) * sin(p.y * 1.1 - uFlow * 0.45 + sin(p.x * 0.7) * 1.4);
    col += vec3(0.04, 0.2, 0.24) * pow(max(0.0, c), 3.0) * smoothstep(0.35, 0.9, up); // light from the surface, rippling
    col += bells(vec2(u * 9.0, m / 8.0 + uFlow * 0.04)) * 0.5;
    vec2 q = vec2(u * 150.0, m * 1.7 + uFlow * 0.7), cell = floor(q);
    float h = hash(cell), speck = smoothstep(0.14, 0.0, length(fract(q) - 0.5 - (vec2(hash(cell + 3.0), hash(cell + 9.0)) - 0.5) * 0.6));
    col += vec3(0.45, 0.9, 0.82) * speck * step(0.8, h) * (0.35 + 0.65 * sin(uFlow * 2.0 + h * 50.0) * sin(uFlow * 2.0 + h * 50.0)) * 0.8;
    col += vec3(0.02, 0.1, 0.12) * smoothstep(2.0, 0.0, vEnds);
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;

/** Builds every tunnel of the sequence and stands a copy a shift either way. Returns the spans, for whoever must keep out. */
export function buildTunnels(scene: THREE.Scene, S: TrackSample[], from: number, to: number, shift: { x: number; z: number }, skip: [number, number][] = []): Span[] {
  const uniforms = () => ({ ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uFlow: flow });
  const mats = {
    glass: new THREE.ShaderMaterial({ uniforms: uniforms(), vertexShader: VERT, fragmentShader: GLASS, fog: true, transparent: true, depthWrite: false, side: THREE.DoubleSide }),
    lights: new THREE.ShaderMaterial({ uniforms: uniforms(), vertexShader: VERT, fragmentShader: LIGHTS, fog: true, side: THREE.BackSide }),
  };
  const spans = tunnelSpans(from, to, skip);
  for (const span of spans) {
    const geo = tube(S, span.from, span.to);
    for (const k of [-1, 0, 1]) {
      const mesh = new THREE.Mesh(geo, mats[span.kind]);
      mesh.position.set(k * shift.x, 0, k * shift.z);
      mesh.name = 'roadtunnel';
      mesh.renderOrder = span.kind === 'glass' ? 2 : 0; // glass after everything solid
      (k < 0 && span.from - (to - from) < from - EDGE_M * 2 ? roadEdge.beyond : scene).add(mesh); // one behind the road's edge comes with that road
      sightOf(scene).still(mesh);
    }
  }
  return spans;
}
