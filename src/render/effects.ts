// lint-exempt:size the trail shares the shadow track queries and the update loop; splitting it is a visual-behaviour change with no test coverage.
import * as THREE from 'three';
import { surfaceNormal, followTrackIndex, sampleGroundHeight } from '../sim/track';
import type { MapSystem } from '../sim/map';
import { PLAYER_SIZE } from '../core/constants';
import {
  TRAIL_WIDTH,
  TRAIL_POINT_SPACING,
  TRAIL_MAX_POINTS,
  MIN_TRAIL_SPEED,
  DRIFT_TRAIL,
  HUMID_TRAIL,
  TRAIL_VERTEX_SHADER,
  TRAIL_FRAGMENT_SHADER,
} from './trail';
import type { TrailPoint } from './trail';
import { TERRAIN_STYLE } from './terrain';

// Stylized ground effects for the ice cube - flat decals floating just above
// the road, no shadow mapping, no particles. Purely visual; physics never
// sees any of this.
//
// Shadow: a soft ellipse CAST along the same sun direction the terrain
// texture is baked with (TERRAIN_STYLE.sunDirection), offset and stretched
// away from the light like the hills' own shading - not a ring sitting
// under the cube.
//
// Trail: a continuous ribbon as wide as the cube, following the cube's real
// driven path (so it sweeps sideways in a drift), fading gently to nothing
// toward the tail. Each ribbon point carries the style of the moment it was
// dropped: an icy melt streak while sliding (state.isSliding), a barely-there
// damp sheen the rest of the time - so one ribbon can carry both looks with
// a smooth handover mid-corner. Per-vertex alpha + color needs a small
// shader; standard materials only fade/tint whole objects.

// EXACTLY THE CUBE, because the quad turns with it: at 0.62 the square was a
// quarter wider than the thing casting it, which is the gap you see under a
// cube that is not moving. The elongation away from the sun stays - that is a
// cast shadow's shape, not an error - and it lives on SHADOW_STRETCH below.
const SHADOW_RADIUS = PLAYER_SIZE * 0.5;
const SHADOW_STRETCH = 1.5; // elongated away from the sun, like a cast shadow
const SHADOW_OPACITY = 0.28;
const SURFACE_LIFT = 0.04; // keeps decals from z-fighting the road

/** `air`: over the endless road's jump (sim/jump.ts), where between `from` and `to` there is no road to cast a shadow on or wet. */
export type Mover = { vx: number; vz: number; isSliding: boolean; air?: { from: number; to: number; lost: boolean } };

// Player: cast shadow + drift/humid trail. Ghost: no shadow, single trailColor
// at its own trailOpacity and trailLife (seconds a point lasts = trail length),
// independent of the player trail.
export type CubeEffectsOptions = {
  shadow?: boolean;
  trailColor?: THREE.Color;
  trailOpacity?: number;
  // Opacity while the mover is sliding - lets a ghost's trail visibly thicken
  // through its drifts. Defaults to trailOpacity (no change).
  trailDriftOpacity?: number;
  trailLife?: number;
  /** A trail worn from the locker (render/trailskins.ts): the look of the point laid `n` points into the run, in place of the drift/humid pair. */
  paint?: ((n: number, sliding: boolean) => { color: { r: number; g: number; b: number }; opacity: number; life: number }) | null;
};

export type CubeEffects = {
  update(object: THREE.Object3D, state: Mover, mapSystem: MapSystem, delta: number): void;
  /** How wide the ribbon is from now on, 1 = the cube's full width. */
  setTrailWidth(scale: number): void;
  /** 1 is a whole cube; survival shrinks it as the cube melts away. */
  setShadowScale(scale: number): void;
  reset(): void;
};


export function createCubeEffects(scene: THREE.Scene, options: CubeEffectsOptions = {}): CubeEffects {
  const drawShadow = options.shadow !== false;
  // Single-color trail (ghost) or the default drift/humid pair (player).
  const overrideStyle = options.trailColor
    ? {
        color: options.trailColor,
        opacity: options.trailOpacity ?? DRIFT_TRAIL.opacity,
        life: options.trailLife ?? DRIFT_TRAIL.life,
      }
    : null;
  // Same color/life, just bolder - used while the mover is sliding.
  const overrideDriftStyle =
    overrideStyle && { ...overrideStyle, opacity: options.trailDriftOpacity ?? overrideStyle.opacity };

  // Own nearest-sample hints, so cosmetic lookups never disturb the shared
  // hint the physics query relies on (the ghost can be far from the player).
  let shadowHint = 0;
  let trailHint = 0, laid = 0;

  // CircleGeometry faces +Z; decals are rotated from +Z onto the road normal.
  const faceZ = new THREE.Vector3(0, 0, 1);
  const normal = new THREE.Vector3();

  // --- Shadow -------------------------------------------------------------
  // Where the cube's center lands when projected along the sunlight: the
  // same sun the terrain texture bake uses, so bright/dark sides agree.
  const sun = new THREE.Vector3(
    TERRAIN_STYLE.sunDirection[0],
    TERRAIN_STYLE.sunDirection[1],
    TERRAIN_STYLE.sunDirection[2]
  ).normalize();
  const shadowOffsetX = -(sun.x / sun.y) * (PLAYER_SIZE / 2);
  const shadowOffsetZ = -(sun.z / sun.y) * (PLAYER_SIZE / 2);
  // Rotation (in the decal plane) pointing the ellipse's long axis along the
  // cast direction. After the faceZ->normal alignment, local (cos t, sin t)
  // lands at world (cos t, 0, -sin t), hence the sign on z.
  const castLen = Math.hypot(shadowOffsetX, shadowOffsetZ);
  const castAngle = castLen > 1e-6 ? Math.atan2(-shadowOffsetZ / castLen, shadowOffsetX / castLen) : 0;
  const stretchRotation = new THREE.Quaternion().setFromAxisAngle(faceZ, castAngle);

  // A SQUARE, because the thing casting it is a cube - a disc read as a blob
  // that belonged to no particular object, and never turned with the body.
  //
  // Two objects, not one. The stretch has to stay pinned to the sun while the
  // square turns with the cube, and a single mesh cannot do both: its scale is
  // applied in its own frame, so rotating it to the heading drags the stretch
  // round with it. The parent holds the surface tilt, the cast direction and
  // the stretch; the quad inside it carries the heading.
  const shadowRoot = drawShadow ? new THREE.Object3D() : null;
  const shadow = drawShadow
    ? new THREE.Mesh(
        new THREE.PlaneGeometry(SHADOW_RADIUS * 2, SHADOW_RADIUS * 2),
        new THREE.MeshBasicMaterial({
          color: 0x1a0833, // deep sky-purple, not black, to sit in the palette
          transparent: true,
          opacity: SHADOW_OPACITY,
          depthWrite: false,
        })
      )
    : null;
  if (shadowRoot && shadow) {
    shadowRoot.scale.set(SHADOW_STRETCH, 1, 1);
    // Rebuilt whenever the melt moves it - see setShadowScale.
    shadowRoot.add(shadow);
    scene.add(shadowRoot);
  }

  // --- Trail --------------------------------------------------------------
  const points: TrailPoint[] = [];
  const trailPositions = new Float32Array(TRAIL_MAX_POINTS * 2 * 3);
  const trailAlphas = new Float32Array(TRAIL_MAX_POINTS * 2);
  const trailTints = new Float32Array(TRAIL_MAX_POINTS * 2 * 3);
  const trailGeometry = new THREE.BufferGeometry();
  trailGeometry.setAttribute('position', new THREE.BufferAttribute(trailPositions, 3));
  trailGeometry.setAttribute('alpha', new THREE.BufferAttribute(trailAlphas, 1));
  trailGeometry.setAttribute('tint', new THREE.BufferAttribute(trailTints, 3));
  const trailIndices: number[] = [];
  for (let i = 0; i < TRAIL_MAX_POINTS - 1; i++) {
    const a = i * 2;
    trailIndices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  trailGeometry.setIndex(trailIndices);
  trailGeometry.setDrawRange(0, 0);

  const trailMaterial = new THREE.ShaderMaterial({
    vertexShader: TRAIL_VERTEX_SHADER,
    fragmentShader: TRAIL_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    // Bias toward the camera so the road mesh (a separate fold-repaired
    // Catmull-Rom surface) can't depth-occlude the decal where the two diverge.
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
    side: THREE.DoubleSide,
  });
  const trail = new THREE.Mesh(trailGeometry, trailMaterial);
  // Geometry rewrites every frame; a stale bounding sphere would cull it.
  trail.frustumCulled = false;
  scene.add(trail);

  let distanceSinceDrop = 0;
  // Survival narrows this as the cube melts; 1 everywhere else.
  let widthScale = 1;
  const travelDir = new THREE.Vector3();
  const rightVec = new THREE.Vector3();

  function rebuildTrail() {
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      const half = (TRAIL_WIDTH * p.w) / 2;
      trailPositions[i * 6] = p.x - p.rx * half;
      trailPositions[i * 6 + 1] = p.y - p.ry * half;
      trailPositions[i * 6 + 2] = p.z - p.rz * half;
      trailPositions[i * 6 + 3] = p.x + p.rx * half;
      trailPositions[i * 6 + 4] = p.y + p.ry * half;
      trailPositions[i * 6 + 5] = p.z + p.rz * half;
      // Lives differ per style, so an interior point can dry up before the
      // tail does - clamp instead of going negative.
      const a = Math.max(0, p.opacity * (1 - p.age / p.life));
      trailAlphas[i * 2] = a;
      trailAlphas[i * 2 + 1] = a;
      trailTints[i * 6] = p.r;
      trailTints[i * 6 + 1] = p.g;
      trailTints[i * 6 + 2] = p.b;
      trailTints[i * 6 + 3] = p.r;
      trailTints[i * 6 + 4] = p.g;
      trailTints[i * 6 + 5] = p.b;
    }
    trailGeometry.attributes.position.needsUpdate = true;
    trailGeometry.attributes.alpha.needsUpdate = true;
    trailGeometry.attributes.tint.needsUpdate = true;
    trailGeometry.setDrawRange(0, points.length >= 2 ? (points.length - 1) * 6 : 0);
  }

  function update(object: THREE.Object3D, state: Mover, mapSystem: MapSystem, delta: number) {
    const track = mapSystem.builtTrack;

    // Shadow: cast onto the road away from the sun, tilted with the surface.
    if (shadowRoot && shadow) {
      const sx = object.position.x + shadowOffsetX;
      const sz = object.position.z + shadowOffsetZ;
      shadowHint = followTrackIndex(track, sx, sz, shadowHint);
      normal.copy(surfaceNormal(track, shadowHint, sx, sz));
      shadowRoot.position.set(sx, sampleGroundHeight(track, shadowHint, sx, sz) + SURFACE_LIFT, sz);
      shadowRoot.quaternion.setFromUnitVectors(faceZ, normal).multiply(stretchRotation);
      // Heading measured against the cast direction, since the parent already
      // turned the plane by castAngle - otherwise the square counts that twice.
      shadow.rotation.z = -object.rotation.y - castAngle;
      shadowRoot.visible = !(state.air && (state.air.lost || (shadowHint > state.air.from && shadowHint < state.air.to)));
    }

    // Trail points dry up; expired ones fall off the tail.
    for (const p of points) p.age += delta;
    while (points.length > 0 && points[0].age >= points[0].life) points.shift();

    // Extend the ribbon while moving.
    const speed = Math.hypot(state.vx, state.vz);
    if (speed >= MIN_TRAIL_SPEED && !state.air) {
      distanceSinceDrop += speed * delta;
      if (distanceSinceDrop >= TRAIL_POINT_SPACING) {
        distanceSinceDrop = 0;
        const px = object.position.x;
        const pz = object.position.z;
        const last = points[points.length - 1];
        if (last) {
          travelDir.set(px - last.x, 0, pz - last.z);
        } else {
          travelDir.set(state.vx, 0, state.vz);
        }
        if (travelDir.lengthSq() < 1e-8) travelDir.set(0, 0, -1);
        travelDir.normalize();

        trailHint = followTrackIndex(track, px, pz, trailHint);
        normal.copy(surfaceNormal(track, trailHint, px, pz));
        // Perpendicular to travel, lying in the road surface - so the ribbon
        // lies flush across banking.
        rightVec.crossVectors(normal, travelDir).normalize();

        if (points.length >= TRAIL_MAX_POINTS) points.shift();
        const style = options.paint
          ? options.paint(laid++, state.isSliding)
          : overrideStyle
          ? state.isSliding
            ? overrideDriftStyle!
            : overrideStyle
          : state.isSliding
            ? DRIFT_TRAIL
            : HUMID_TRAIL;
        points.push({
          x: px,
          // Below the shadow's lift so the shadow always draws over the trail.
          y: sampleGroundHeight(track, trailHint, px, pz) + SURFACE_LIFT / 2,
          z: pz,
          rx: rightVec.x,
          ry: rightVec.y,
          rz: rightVec.z,
          age: 0,
          r: style.color.r,
          g: style.color.g,
          b: style.color.b,
          opacity: style.opacity,
          life: style.life,
          w: widthScale,
        });
      }
    }

    rebuildTrail();
  }

  function reset() {
    points.length = 0;
    distanceSinceDrop = 0;
    widthScale = 1;
    shadowHint = 0;
    trailHint = 0;
    trailGeometry.setDrawRange(0, 0);
  }

  return {
    update,
    // A melting cube casts a melting shadow. Without this the square stayed
    // full size under a puddle, which reads as the cube hovering over its own
    // outline. The stretch stays on x, so the sun's cast direction survives the
    // shrink; z is the plane's normal and must stay 1.
    setShadowScale(scale: number) {
      const k = Math.max(0.05, scale);
      shadowRoot?.scale.set(SHADOW_STRETCH * k, k, 1);
    },
    setTrailWidth(scale: number) {
      widthScale = Math.max(0, scale);
    },
    reset,
  };
}
