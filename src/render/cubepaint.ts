// THE CUBE'S PAINT (Paul, 2026-12-17, picked from three rounds of pictures): the carved
// shape the game always had, in its own colours (deep blue in the hollows, frost on the
// crystals), but drawn in CLEAN TONES with a faint glint, to sit with the ink line and
// the cartoon hats. Rejected on the way: rounder corners, a smooth box, panels, eyes; a
// full-white glint was "a bit shiny".
// It replaced a frosted MeshStandardMaterial (flat shaded, roughness 0.95, opacity 0.92),
// which under the ink line read as the faceted style he had turned down for the hats.
import * as THREE from 'three';

// ICE IS PALE EVEN IN ITS SHADE, and the cube's lights are dim by design (cube.ts
// lightCube: a white surface facing the sun comes out 48% grey), so part of the colour is
// the cube's own (emissive) and the lights only choose the tone. MANY steps, not the
// hats' three: the carved facets differ by a few degrees, and in three or five steps they
// all took one tone, which threw the carving away and kept only a wobbly outline.
const STEPS = [40, 60, 80, 100, 120, 140, 160, 175, 190, 205, 220, 235, 245, 255];
let tones: THREE.DataTexture | null = null;
function toneSteps(): THREE.DataTexture {
  if (!tones) {
    tones = new THREE.DataTexture(new Uint8Array(STEPS), STEPS.length, 1, THREE.RedFormat);
    tones.minFilter = tones.magFilter = THREE.NearestFilter;
    tones.needsUpdate = true;
  }
  return tones;
}

// THE GLINT, the cartoonist's shorthand for "shiny": a streak and a dot, top left of every side. IT IS PAINTED INTO THE ICE, by
// where a point of the cube was carved, so it lies on every bump, and bends and melts with them. It was two flat discs held
// 0.075 off each side, clear of the relief, and from any angle but straight on it floated: "it looks like it hovers parallel to
// the sides of the cube" (Paul, 2026-12-22).
const GLINT = 0.35; // how white; a full-white one was "a bit shiny"
const GLINT_GLSL = `
  { vec3 g = vGlintAt, a = abs(g);
    vec2 p = a.z > a.x ? vec2(g.x * sign(g.z), g.y) : vec2(-g.z * sign(g.x), g.y); // across and up its own side
    vec2 q = p - vec2(-0.25, 0.17);
    q = vec2(q.x * cos(0.3) + q.y * sin(0.3), q.y * cos(0.3) - q.x * sin(0.3));
    float streak = length(q / vec2(0.04, 0.12)), dot_ = length((p - vec2(-0.2, -0.07)) / 0.032);
    float s = min(fwidth(streak), 0.4), d = min(fwidth(dot_), 0.4); // held: where one side meets the next these jump, and drew a hairline down every edge
    float on = max(1.0 - smoothstep(1.0 - s, 1.0 + s, streak), 1.0 - smoothstep(1.0 - d, 1.0 + d, dot_));
    gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(1.0), on * glint); }`;

/** The shell's material. The hue is the geometry's baked vertex colours, tinted. `userData.glint.value` is how white the glint is: melt.ts fades it. */
export const icePaint = (): THREE.MeshToonMaterial => {
  const paint = new THREE.MeshToonMaterial({ color: 0xbfe6ff, emissive: new THREE.Color(0x8fd6ff).multiplyScalar(0.3), gradientMap: toneSteps(), vertexColors: true, transparent: true, opacity: 0.94 });
  const glint = (paint.userData.glint = { value: GLINT });
  paint.onBeforeCompile = (shader) => {
    shader.uniforms.glint = glint;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vGlintAt;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlintAt = position;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vGlintAt;\nuniform float glint;').replace('#include <opaque_fragment>', '#include <opaque_fragment>' + GLINT_GLSL);
  };
  return paint;
};

/** One flat tone per carved facet: the toon paint has no flat shading of its own, so the facets get their own normals. */
export function facet(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const flat = geometry.toNonIndexed();
  flat.computeVertexNormals();
  return flat;
}
