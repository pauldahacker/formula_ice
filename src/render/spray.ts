import * as THREE from 'three';
import { PLAYER_SIZE } from '../core/constants';
import { pointScale } from './pointscale';

// Ice-spray particles: a rooster-tail of frozen flecks kicked from the cube's
// contact patch while sliding. Additive points so bloom makes them sparkle.
// Purely cosmetic; physics never sees any of this.

// Just the movement state the spray reads; PlayerState satisfies it structurally.
type Mover = { vx: number; vz: number; isSliding: boolean };

// --- Tuning (the knobs to taste) -------------------------------------------
const MAX_PARTICLES = 250; // pool size - the spray can't show more at once than this
const SPRAY_COLOR = 0xdff2ff; // icy near-white; bright so bloom catches it
const EMIT_PER_SECOND = 120; // flecks per second at full tilt (scaled by speed below)
const MIN_SPEED = 6; // no spray when crawling
const FULL_SPEED = 40; // speed at which emission and throw reach full strength
const LIFE_MIN = 0.05; // seconds a fleck lasts (randomized up to LIFE_MAX)
const LIFE_MAX = 0.2;
const GRAVITY = 15; // pulls flecks back to the road (world units / s^2)
const THROW_BACK = 0.15; // launch speed backward along travel, as a fraction of cube speed
const THROW_UP = 0.15; // launch speed upward, as a fraction of cube speed
const THROW_SPREAD = 1.5; // sideways scatter, as a fraction of cube speed
const SIZE_START = 42; // point size at birth (screen px at 1 unit depth)
const SIZE_END = 16; // point size just before death - flecks shrink as they settle
const BASE_ALPHA = 0.85; // opacity at birth, faded to 0 over the life

const VERTEX_SHADER = `
  attribute float alpha;
  attribute float size;
  uniform float uPoint;
  varying float vAlpha;
  void main() {
    vAlpha = alpha;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = size * uPoint * (1.0 / -mv.z);
    gl_Position = projectionMatrix * mv;
  }
`;

const FRAGMENT_SHADER = `
  uniform vec3 color;
  varying float vAlpha;
  void main() {
    float d = length(gl_PointCoord - vec2(0.5));
    if (d > 0.5) discard;
    float soft = smoothstep(0.5, 0.0, d);
    gl_FragColor = vec4(color, vAlpha * soft);
  }
`;

export type Spray = {
  update(object: THREE.Object3D, state: Mover, delta: number): void;
  reset(): void;
};

export function createSpray(scene: THREE.Scene): Spray {
  const positions = new Float32Array(MAX_PARTICLES * 3);
  const alphas = new Float32Array(MAX_PARTICLES);
  const sizes = new Float32Array(MAX_PARTICLES);
  // CPU-only per-particle motion and lifetime.
  const vel = new Float32Array(MAX_PARTICLES * 3);
  const age = new Float32Array(MAX_PARTICLES);
  const life = new Float32Array(MAX_PARTICLES);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('alpha', new THREE.BufferAttribute(alphas, 1));
  geometry.setAttribute('size', new THREE.BufferAttribute(sizes, 1));

  const material = new THREE.ShaderMaterial({
    uniforms: { uPoint: pointScale, color: { value: new THREE.Color(SPRAY_COLOR) } },
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const points = new THREE.Points(geometry, material);
  // Positions are rewritten every frame; a stale bounding sphere would cull it.
  points.frustumCulled = false;
  scene.add(points);

  let writeIndex = 0; // ring cursor - new flecks overwrite the oldest slot
  let emitCredit = 0; // fractional flecks owed, so low rates still emit over time

  function spawn(x: number, y: number, z: number, speed: number, tdx: number, tdz: number) {
    const i = writeIndex;
    writeIndex = (writeIndex + 1) % MAX_PARTICLES;

    // A pinch of randomness so the flecks don't stack into one dot.
    const jitter = 0.15;
    positions[i * 3] = x + (Math.random() - 0.5) * jitter;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z + (Math.random() - 0.5) * jitter;

    // Backward along travel, up into the air, and scattered sideways.
    const px = -tdz; // travel-perpendicular in the xz plane
    const pz = tdx;
    const spread = (Math.random() - 0.5) * 2;
    vel[i * 3] = -tdx * speed * THROW_BACK + px * spread * speed * THROW_SPREAD;
    vel[i * 3 + 1] = speed * THROW_UP * (0.6 + Math.random() * 0.4);
    vel[i * 3 + 2] = -tdz * speed * THROW_BACK + pz * spread * speed * THROW_SPREAD;

    age[i] = 0;
    life[i] = LIFE_MIN + Math.random() * (LIFE_MAX - LIFE_MIN);
  }

  function update(object: THREE.Object3D, state: Mover, delta: number) {
    // Age and integrate every live fleck; dead ones go invisible (alpha 0).
    for (let i = 0; i < MAX_PARTICLES; i++) {
      if (age[i] >= life[i]) {
        alphas[i] = 0;
        continue;
      }
      age[i] += delta;
      if (age[i] >= life[i]) {
        alphas[i] = 0;
        continue;
      }
      vel[i * 3 + 1] -= GRAVITY * delta;
      positions[i * 3] += vel[i * 3] * delta;
      positions[i * 3 + 1] += vel[i * 3 + 1] * delta;
      positions[i * 3 + 2] += vel[i * 3 + 2] * delta;
      const t = age[i] / life[i];
      alphas[i] = BASE_ALPHA * (1 - t);
      sizes[i] = SIZE_START + (SIZE_END - SIZE_START) * t;
    }

    // Emit from the cube's base while sliding, more and harder the faster it goes.
    const speed = Math.hypot(state.vx, state.vz);
    if (state.isSliding && speed > MIN_SPEED && delta > 0) {
      const strength = Math.min(speed / FULL_SPEED, 1);
      emitCredit += EMIT_PER_SECOND * strength * delta;
      const baseY = object.position.y - PLAYER_SIZE / 2;
      const tdx = state.vx / speed;
      const tdz = state.vz / speed;
      while (emitCredit >= 1) {
        emitCredit -= 1;
        spawn(object.position.x, baseY, object.position.z, speed, tdx, tdz);
      }
    }

    geometry.attributes.position.needsUpdate = true;
    geometry.attributes.alpha.needsUpdate = true;
    geometry.attributes.size.needsUpdate = true;
  }

  function reset() {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      age[i] = 0;
      life[i] = 0;
      alphas[i] = 0;
    }
    emitCredit = 0;
    geometry.attributes.alpha.needsUpdate = true;
  }

  return { update, reset };
}
