// FROM THE WORLD TO THE SCREEN: the world drawn once, its GLOW, and one last pass that adds the glow and writes the
// picture (Paul, 2026-12-23: "i'd like my game to look and feel really good for the average computer used on
// crazygames"). It replaces three.js's composer, bloom pass and output pass, whose glow alone was about half of a
// frame's work on the GPU. The same glow to the eye, by the same sums (UnrealBloomPass: threshold 0.7, strength 0.7,
// radius 0.5, five blurs each wider than the last), but:
//  - it starts at a QUARTER of the picture's size, not half: the narrowest blur is several pixels wide, little is lost;
//  - each blur reads two neighbours with one fetch (the GPU's own in-between);
//  - it is never copied over the picture at full size: the last pass reads it.
// AND THE EDGES ARE SMOOTHED (`smooth`): the game had no smoothing at all, so a cube's outline was a staircase on a 1366
// wide laptop. By the GPU's own multisampling, on the world's target alone, so it is paid for once. Not by a filter on
// the finished picture (FXAA, tried): it is a third of the price and turns a line one pixel wide, which is what the ink
// round the cube is, into crumbs. A machine that cannot afford it loses this first (core/quality.ts).
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const THRESHOLD = 0.7, EACH = 0.7 * 0.6; // where glow begins; the strength, times what radius 0.5 makes every blur's share
const RADII = [10, 14, 18, 22]; // each blur's reach in its own pixels; the narrowest of the five is the shrinking itself (`pick`)

const VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const pass = (uniforms: Record<string, THREE.IUniform>, fragmentShader: string) => new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader, depthTest: false, depthWrite: false });

/** One way of a blur `reach` pixels wide: the middle, then pairs of neighbours read between the two. */
function blur(reach: number): THREE.ShaderMaterial {
  const sigma = reach / 3, w = Array.from({ length: reach }, (_, i) => (0.39894 * Math.exp((-0.5 * i * i) / (sigma * sigma))) / sigma);
  let sum = `texture2D(tIn, vUv).rgb * ${w[0].toFixed(6)}`;
  for (let i = 1; i < reach; i += 2) {
    const both = w[i] + (w[i + 1] ?? 0), at = (i * w[i] + (i + 1) * (w[i + 1] ?? 0)) / both;
    sum += ` + (texture2D(tIn, vUv + uStep * ${at.toFixed(5)}).rgb + texture2D(tIn, vUv - uStep * ${at.toFixed(5)}).rgb) * ${both.toFixed(6)}`;
  }
  return pass({ tIn: { value: null }, uStep: { value: new THREE.Vector2() } }, `uniform sampler2D tIn; uniform vec2 uStep; varying vec2 vUv; void main() { gl_FragColor = vec4(${sum}, 1.0); }`);
}

export type Finish = { render(): void; /** `sharp`: picture pixels to a page pixel, so that the glow reaches as far on a sharp phone. */ setSize(width: number, height: number, sharp?: number): void; /** The glow, off on the weakest machines (core/quality.ts). */ glow: boolean; /** Samples a pixel, for the edges: 4, or 0 for none. */ smooth(samples: number): void };

export function createFinish(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): Finish {
  const target = (depthBuffer = false) => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer });
  const world = target(true), bright = target(), sum = target(), levels = RADII.map((r) => ({ across: target(), down: target(), mat: blur(r) }));
  // What is bright, at a quarter: each of the sixteen pixels ASKED ON ITS OWN, then averaged, which is the first blur. Averaged
  // first, as three.js does it, a line one pixel wide glowed where it fell on one row of the average and not where it fell
  // on two: the start line's net shone in patches. CAPPED, which also stops one broken pixel (not a number) from blacking out the frame.
  const pick = pass({ tIn: { value: world.texture } }, `
    uniform sampler2D tIn; varying vec2 vUv;
    void main() {
      ivec2 size = textureSize(tIn, 0), from = ivec2(gl_FragCoord.xy) * STEP; vec3 sum = vec3(0.0);
      for (int i = 0; i < STEP * STEP; i++) {
        vec3 c = min(max(texelFetch(tIn, min(from + ivec2(i % STEP, i / STEP), size - 1), 0).rgb, 0.0), 32.0);
        sum += c * smoothstep(${THRESHOLD}, ${THRESHOLD + 0.01}, dot(c, vec3(0.2126, 0.7152, 0.0722)));
      }
      gl_FragColor = vec4(sum / float(STEP * STEP), 1.0);
    }`);
  pick.defines = { STEP: 4 };
  const add = pass({ tFirst: { value: bright.texture }, ...Object.fromEntries(levels.map((l, i) => [`t${i}`, { value: l.down.texture }])) }, `
    uniform sampler2D tFirst, ${levels.map((_, i) => `t${i}`).join(', ')}; varying vec2 vUv;
    void main() { gl_FragColor = vec4((texture2D(tFirst, vUv).rgb + ${levels.map((_, i) => `texture2D(t${i}, vUv).rgb`).join(' + ')}) * ${EACH.toFixed(4)}, 1.0); }`);
  const last = pass({ tWorld: { value: world.texture }, tGlow: { value: sum.texture }, uGlow: { value: 1 } }, `
    uniform sampler2D tWorld, tGlow; uniform float uGlow; varying vec2 vUv;
    void main() {
      gl_FragColor = vec4(texture2D(tWorld, vUv).rgb + texture2D(tGlow, vUv).rgb * uGlow, 1.0);
      #include <colorspace_fragment>
    }`);
  const quad = new FullScreenQuad();
  const draw = (mat: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null) => { quad.material = mat; renderer.setRenderTarget(to); quad.render(renderer); };
  const self: Finish = {
    glow: true,
    smooth(samples) {
      if (world.samples === samples) return;
      world.dispose(); // it is built anew at the next draw
      world.samples = samples;
    },
    setSize(width, height, sharp = 1) {
      const w = Math.max(8, Math.round(width)), h = Math.max(8, Math.round(height));
      world.setSize(w, h);
      const step = Math.max(4, Math.round(4 * sharp)); // a quarter of the PAGE's size: the blurs below are so many pixels wide
      if (pick.defines!.STEP !== step) (pick.defines!.STEP = step), (pick.needsUpdate = true);
      let gw = Math.ceil(w / step), gh = Math.ceil(h / step);
      bright.setSize(gw, gh);
      sum.setSize(gw, gh);
      levels.forEach((l) => {
        l.across.setSize(gw, gh);
        l.down.setSize(gw, gh);
        (gw = Math.max(1, Math.round(gw / 2))), (gh = Math.max(1, Math.round(gh / 2)));
      });
    },
    render() {
      renderer.setRenderTarget(world);
      renderer.render(scene, camera);
      if (self.glow) {
        draw(pick, bright);
        let from = bright;
        for (const l of levels) {
          l.mat.uniforms.tIn.value = from.texture;
          l.mat.uniforms.uStep.value.set(1 / l.across.width, 0);
          draw(l.mat, l.across);
          l.mat.uniforms.tIn.value = l.across.texture;
          l.mat.uniforms.uStep.value.set(0, 1 / l.across.height);
          draw(l.mat, l.down);
          from = l.down;
        }
        draw(add, sum);
      }
      last.uniforms.uGlow.value = self.glow ? 1 : 0;
      draw(last, null);
    },
  };
  return self;
}
