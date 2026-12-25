// THE SEA UNDER THE ENDLESS ROAD (Paul, 2026-12-21: "clouds that look like a flowing liquid"). It was a floor of grey
// balls lit the colour of the horizon over a flat disc of haze. Now it is ONE LIQUID: a surface that follows the
// camera and is painted by where each point is in the WORLD (so it stays put as the camera moves), with a pattern that
// is noise folded through itself twice (so it curls like cream stirred into coffee) and creeps with the clock, in the
// world's three sea colours (render/roadworlds.ts): the deep, the body, and thin bright veins where the folds meet.
// The MOUNDS that stand out of it (what the cloud balls were) wear the same pattern by the same rule, swell and
// settle, and are lit by the sun as well, so they read as bulges of the sea and not as things floating on it.
// Fogged by the scene's own fog, read at the draw, so the dark tunnels take it under with everything else.
// UNDER THE BLOOM: the pattern is multiplied down to 0.62 at most. PURELY COSMETIC, seen in stills only.
import * as THREE from 'three';
import { flow, liquid } from './liquid';
import { worldNow } from './roadworlds';

/** GLSL: `marble(p)` the colour of the sea at world point `p` (xz, metres). Needs uFlow and uSea0..2. */
const MARBLE = `
  uniform float uFlow; uniform vec3 uSea0, uSea1, uSea2;
  float seaHash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
  float seaNoise(vec2 p) { vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
    return mix(mix(seaHash(i), seaHash(i + vec2(1, 0)), u.x), mix(seaHash(i + vec2(0, 1)), seaHash(i + vec2(1, 1)), u.x), u.y); }
  float seaFbm(vec2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { v += a * seaNoise(p); p = p * 2.03 + 7.1; a *= 0.5; } return v; }
  vec3 marble(vec2 p) {
    p *= 0.0045; float t = uFlow * 0.035;
    vec2 q = vec2(seaFbm(p + vec2(0.0, t)), seaFbm(p + vec2(5.2, 1.3 - t)));
    vec2 r = vec2(seaFbm(p + 3.2 * q + vec2(1.7, 9.2) + 0.6 * t), seaFbm(p + 3.2 * q + vec2(8.3, 2.8) - 0.5 * t));
    float f = seaFbm(p + 3.4 * r);
    vec3 c = mix(uSea0, uSea1, smoothstep(0.25, 0.75, f));
    float vein = pow(clamp(1.0 - abs(f - 0.5) * 5.0, 0.0, 1.0), 3.0) * smoothstep(0.35, 0.7, length(q));
    return mix(c, uSea2, clamp(vein * 0.85 + smoothstep(0.62, 0.95, r.x) * 0.35, 0.0, 1.0)) * 0.62;
  }`;
/** The scene's fog as the sea read it at this draw: for the shaders that fog themselves (the sea, the veils). */
export const fogNow = { uFog: { value: new THREE.Color() }, uNear: { value: 0 }, uFar: { value: 1 } };
const seaUniforms = () => ({ uFlow: flow, uSea0: worldNow.sea[0], uSea1: worldNow.sea[1], uSea2: worldNow.sea[2] });

/** The surface: a disc that follows the camera at `y`, painted by world position. Returns it, to be added. */
export function createSea(scene: THREE.Scene, y: number): THREE.Mesh {
  const material = new THREE.ShaderMaterial({
    uniforms: { ...seaUniforms(), ...fogNow },
    vertexShader: 'varying vec3 vAt; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vAt = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: `${MARBLE}
      uniform vec3 uFog; uniform float uNear, uFar; varying vec3 vAt;
      void main() { gl_FragColor = vec4(mix(marble(vAt.xz), uFog, smoothstep(uNear, uFar, distance(vAt, cameraPosition))), 1.0); }`,
  });
  const sea = new THREE.Mesh(new THREE.CircleGeometry(1400, 48).rotateX(-Math.PI / 2), material);
  sea.frustumCulled = false;
  sea.name = 'roadsea';
  sea.renderOrder = 1; // after everything solid: its paint is the dearest here and most of it was painted over
  sea.onBeforeRender = (_r, _s, camera) => {
    sea.position.set(camera.position.x, y, camera.position.z);
    sea.updateMatrixWorld();
    const fog = scene.fog as THREE.Fog | null;
    if (!fog) return;
    fogNow.uFog.value.copy(fog.color);
    fogNow.uNear.value = fog.near;
    fogNow.uFar.value = fog.far;
  };
  return sea;
}

/** What the mounds standing out of the sea are made of: the same pattern by the same rule, lit by the sun on top. */
export function seaMounds(): THREE.MeshLambertMaterial {
  const mat = liquid({ wobble: 0.02, always: true, rim: 0.12 }, { color: 0x30343c });
  const inner = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    inner.call(mat, shader, renderer);
    Object.assign(shader.uniforms, seaUniforms());
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vSeaAt;')
      .replace('gl_Position = projectionMatrix * mvPosition;', 'gl_Position = projectionMatrix * mvPosition;\n vSeaAt = (inverse(viewMatrix) * mvPosition).xyz;');
    shader.fragmentShader = shader.fragmentShader.replace('uniform float uFlow, uTurn;', `uniform float uTurn;\nvarying vec3 vSeaAt;${MARBLE}`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += marble(vSeaAt.xz + vSeaAt.y * 0.7);');
  };
  return mat;
}
