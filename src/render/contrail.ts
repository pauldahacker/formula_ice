// Contrails: misty air shed off the cube's whole BACK FACE while a boost runs,
// hanging in the world along the path it drove and evaporating where it hangs.
//
// WORLD SPACE, the lesson of the screen-space versions this replaced. A radial
// fan, sideways streaks, lines flying past - all moved WITH the cube, and
// anything moving with the cube reads as attached to it: a shine, a leak, an
// elastic. This is nailed to the world where it is shed and the cube LEAVES it;
// the speed you see is the gap opening between the cube and its own wake.
//
// SOFT PUFFS, NOT POLYLINES. Drawing each strand as a THREE.Line gave a
// one-pixel hairline at any distance, and six of those read as SPIDER WEBS. Air
// has volume and no edges, so a strand is a dense row of round, soft-edged
// sprites that swell and thin as they age. The tiny shader exists because
// PointsMaterial has no per-point alpha, which is most of what sells it.
//
// HEAVY AT THE BOTTOM. Rows cover the whole back face and opacity falls with
// height: dense along the road, gone at the roofline. Cold air off ice hugs the
// ground - an even curtain reads as a slab being towed, one densest at the top
// as smoke from a fire, which is the wrong element entirely.
//
// PURELY COSMETIC. Reads PlayerState.boost through its caller; writes nothing.
import * as THREE from 'three';
import { pointScale } from './pointscale';
import { PLAYER_SIZE } from '../core/constants';

const R = PLAYER_SIZE / 2;
// Seconds a puff lingers. Long enough to watch it come apart.
const LIFE = 0.85;
// World units of travel between shed rows. Tight enough that the puffs overlap
// into a continuous curtain rather than a dotted grid - but the back face has
// fifteen emitters on it, so this also sets how many are alive at once.
const SPACING = 0.5;
// At 40 m/s that is ~80 rows/s across 15 emitters over a 0.85s life: about
// 1,000 live. One draw call, so the cost is memory rather than speed.
const MAX_PUFFS = 1200;
// Puff size when shed and how far it swells: evaporation is dispersal.
const SIZE = 0.5;
const SWELL = 2.6;
// Jitter at birth (a sheet, not a thread) and drift once loose.
const SHED_JITTER = 0.14;
const DRIFT_UP = 0.6;
const DRIFT_SIDE = 0.32;
// Emitters over the BACK FACE, in units of R. Denser low down where the mist is
// heaviest and worth the puffs, sparse at the roofline where it barely shows.
const LATERAL = [-1, -0.5, 0, 0.5, 1];
const VERTICAL = [-1, -0.2, 0.6];
const EMITTERS: { lat: number; up: number }[] = [];
for (const up of VERTICAL) for (const lat of LATERAL) EMITTERS.push({ lat, up });

// Opacity at the bottom of the face and the top. The top is nearly clear so the
// curtain dissolves into nothing rather than ending on a line.
const ALPHA_LOW = 1;
const ALPHA_HIGH = 0.12;

const VERTEX = `
  attribute float size, alpha;
  uniform float uPoint;
  varying float vAlpha;
  void main() {
    vAlpha = alpha;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    // Perspective size: a puff shrinks with distance like the thing it came off.
    gl_PointSize = size * uPoint * (320.0 / max(0.001, -mv.z));
    gl_Position = projectionMatrix * mv;
  }
`;

const FRAGMENT = `
  varying float vAlpha;
  void main() {
    // A soft round falloff, procedural rather than a texture: no sprite sheet to
    // load and no hard edge anywhere on it, which is the whole point.
    float d = length(gl_PointCoord - 0.5);
    float a = smoothstep(0.5, 0.06, d);
    gl_FragColor = vec4(1.0, 1.0, 1.0, a * vAlpha);
  }
`;

type Puff = { x: number; y: number; z: number; vx: number; vy: number; vz: number; age: number; a0: number; size: number };

export type Contrail = {
  /**
   * `at` is the cube. `sliding` suppresses the mist while it is still sideways
   * (see the shed gate); `size` is how much cube is left, 1 whole and 0 gone.
   */
  update(at: THREE.Object3D, boost: number, sliding: boolean, size: number, dt: number): void;
  reset(): void;
};

export function createContrail(scene: THREE.Scene): Contrail {
  const positions = new Float32Array(MAX_PUFFS * 3);
  const sizes = new Float32Array(MAX_PUFFS);
  const alphas = new Float32Array(MAX_PUFFS);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('size', new THREE.BufferAttribute(sizes, 1)).setAttribute('alpha', new THREE.BufferAttribute(alphas, 1));
  geometry.setDrawRange(0, 0);

  const material = new THREE.ShaderMaterial({
    uniforms: { uPoint: pointScale }, vertexShader: VERTEX, fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false, // mist never occludes the road or the cube
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  scene.add(points);

  // 0 at the bottom of the face, 1 at the top.
  const heightFade = (up: number) => ALPHA_LOW + (ALPHA_HIGH - ALPHA_LOW) * ((up + 1) / 2);
  const puffs: Puff[] = [];
  // One shed position per row, so a row only advances when the cube has actually
  // travelled - otherwise standing still packs the pool in a heartbeat.
  const lastShed = EMITTERS.map(() => ({ x: 0, z: 0, has: false }));

  function shed(i: number, x: number, y: number, z: number, up: number, size: number) {
    const last = lastShed[i];
    if (last.has && Math.hypot(x - last.x, z - last.z) < SPACING) return;
    Object.assign(last, { x, z, has: true });
    const j = () => (Math.random() - 0.5) * 2 * SHED_JITTER;
    puffs.push({
      x: x + j(), y: y + j() * 0.7, z: z + j(),
      vx: (Math.random() - 0.5) * 2 * DRIFT_SIDE,
      vy: DRIFT_UP * (0.4 + Math.random() * 0.6),
      vz: (Math.random() - 0.5) * 2 * DRIFT_SIDE,
      age: 0,
      size,
      // Patchy, and scaled by how high up the face it came off - which is what
      // makes the curtain heavy at the road and thin at the roof.
      a0: (0.16 + Math.random() * 0.16) * heightFade(up),
    });
    if (puffs.length > MAX_PUFFS) puffs.shift();
  }

  return {
    update(at, boost, sliding, size, dt) {
      // A melted cube is a smaller body, so it presents a smaller back face to
      // the air and pushes less of it. Without this the wake stayed cube-sized
      // over a puddle, which is where the effect stopped looking attached.
      const body = Math.max(0.15, size);
      const fx = -Math.sin(at.rotation.y);
      const fz = -Math.cos(at.rotation.y);
      const rx = Math.cos(at.rotation.y);
      const rz = -Math.sin(at.rotation.y);
      // NOT AT THE RELEASE - AT THE SURGE. The boost is banked the instant the
      // button comes up, but the cube is still sideways then: finishing a slide,
      // not cutting through air, so mist arrives before anything has happened.
      // Waiting for the slide to end puts the first puff on the moment it hooks
      // up and goes. Sideways is ploughing air, not streaming it.
      const flowing = boost > 0 && !sliding && dt > 0;
      for (let i = 0; i < EMITTERS.length; i++) {
        if (!flowing) continue;
        const e = EMITTERS[i];
        const r = R * body;
        // Off the BACK FACE: rear along the heading, then across and up it.
        shed(
          i,
          at.position.x + rx * e.lat * r - fx * r,
          at.position.y + e.up * r,
          at.position.z + rz * e.lat * r - fz * r,
          e.up,
          body
        );
      }

      for (let n = puffs.length - 1; n >= 0; n--) {
        const p = puffs[n];
        p.age += dt;
        if (p.age >= LIFE) {
          puffs.splice(n, 1);
          continue;
        }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
      }

      for (let n = 0; n < puffs.length; n++) {
        const p = puffs[n];
        const k = p.age / LIFE;
        positions.set([p.x, p.y, p.z], n * 3);
        sizes[n] = SIZE * p.size * (1 + k * SWELL);
        // Thinning as it swells: same air over more area. Squared, so it is
        // mostly gone well before it is removed and nothing ever pops out.
        alphas[n] = p.a0 * (1 - k) * (1 - k);
      }
      geometry.setDrawRange(0, puffs.length);
      geometry.attributes.position.needsUpdate = true;
      geometry.attributes.size.needsUpdate = true;
      geometry.attributes.alpha.needsUpdate = true;
    },

    reset() {
      puffs.length = 0;
      for (const l of lastShed) l.has = false;
      geometry.setDrawRange(0, 0);
    },
  };
}
