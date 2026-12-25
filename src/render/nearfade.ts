// NOTHING SOLID SWEEPS THROUGH THE CAMERA. The chase camera rides up to 15m behind the cube and has no body: a blade that
// had just hit the cube, the arrow boards hung in a jump's gap and the finish banner all passed through it, and for a
// frame the whole screen was black, blue or white (Paul, 2026-12-23: "black flashes... no abrupt changes in graphics";
// seen by reading every frame of a run). So they FADE as they near it: whole at `whole` metres in front of the camera,
// gone at `gone`. `beside`: what is further than this to the side of the line of sight never fades (from the first of the
// two metres to the second): a blade missed goes by as it always did.
import * as THREE from 'three';

export function nearFade<M extends THREE.Material>(mat: M, gone: number, whole: number, beside: [number, number] = [1e6, 2e6]): M {
  const inner = mat.onBeforeCompile, uniforms = { uGone: { value: gone }, uWhole: { value: whole }, uBeside: { value: new THREE.Vector2(...beside) } };
  mat.transparent = true;
  mat.onBeforeCompile = (shader, renderer) => {
    inner.call(mat, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vFromEye;').replace('#include <project_vertex>', '#include <project_vertex>\nvFromEye = mvPosition.xyz;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vFromEye;\nuniform float uGone, uWhole;\nuniform vec2 uBeside;')
      .replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.a *= max(smoothstep(uGone, uWhole, -vFromEye.z), smoothstep(uBeside.x, uBeside.y, abs(vFromEye.x)));\nif (gl_FragColor.a < 0.004) discard;');
  };
  mat.customProgramCacheKey = () => `near ${inner.toString()}`; // or two materials with different insides would share one shader
  return mat;
}
