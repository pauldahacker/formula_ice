// THE LIQUID LOOK of the endless road's world (Paul, 2026-12-19: "the rounded and liquid
// looking shapes are what im after... shapes and things that could never exist in the real
// world"). One material factory: a lit, smooth surface with a pale rim where it turns away
// from the eye (what makes a ball read as a drop of something), that can WOBBLE (its skin
// swells and settles, each instance out of step), RISE (each instance drifts up its own
// column and comes round again, shrinking to nothing at both ends), TURN slowly on itself, or
// be GLASS (only the rim is there: a bubble). `flow.value` is the clock, in seconds; the world advances it.
// Everything lit stays under the bloom (render/roadscenery.ts `dim`): the rim adds at most 0.3.
// AND EVERY LIQUID BELONGS TO THE WORLD THE RUN IS IN (render/roadworlds.ts, Paul 2026-12-21: each pass of the road
// "should feel like we have entered new worlds"): its colour is TURNED round the wheel by the world's angle, the rim
// shows a neighbouring colour (a soap bubble's sheen), BANDS of another colour can run along a tube like something
// pumped through it, it can SWAY from its foot like weed in a current, and each world STANDS A DIFFERENT TWO THIRDS of
// what there is: an instance carries the draw of the 90m square it stands in (`aCell`, render/roadscenery.ts) and
// swells out of nothing or back into it as one world turns into the next. So the same stretch of road is never set
// with the same things twice running.
import * as THREE from 'three';
import { worldNow } from './roadworlds';

export const flow = { value: 0 };

export type Liquid = { /** Radians a second each instance turns about its own upright, out of step with the others. */ spin?: number; wobble?: number; /** Metres an instance climbs before it comes round, and metres a second. */ rise?: [number, number]; glass?: boolean; rim?: number;
  /** Bands of a neighbouring colour along the geometry's u (round a ring, along a tube): how many, running. */ bands?: number; /** Leans from its foot (y = 0) by this share of its height, to and fro. */ sway?: number;
  /** Draws in from the rim (y = 0) toward the crown by this share, in beats: a jellyfish's bell. */ pulse?: number; /** Bends side to side along its length (z) as it goes: a fish. */ swim?: number;
  /** Stays in every world (the sea's mounds, the tunnels' drops): otherwise each world stands its own two thirds. */ always?: boolean };

export const KEEP = 0.66; // the share of the squares a world stands things in
const TURN = 'vec3 turnHue(vec3 c, float a) { const vec3 k = vec3(0.57735); return c * cos(a) + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - cos(a)); }';

// ONE SHADER FOR ALL OF THEM, each look a set of numbers handed to it (2026-12-23). The numbers used to be written into the
// shader's text, and three.js shares one compiled shader between materials whose `onBeforeCompile` reads the same: the
// first liquid drawn lent its look to every other, so no fish swam, no weed swayed and no drop rose.
export function liquid(look: Liquid = {}, extra: THREE.MeshLambertMaterialParameters = {}): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({ ...(look.glass ? { transparent: true, depthWrite: false } : {}), ...extra });
  const [climb, rate] = look.rise ?? [0, 0];
  if (look.bands) mat.defines = { ...mat.defines, USE_UV: '' }; // the bands run along u
  mat.userData = { climb, wobble: look.wobble ?? 0, sway: look.sway ?? 0, spin: look.spin ?? 0, swim: look.swim ?? 0, worlds: !look.always }; // what render/sight.ts must know to tell where it can be
  const numbers = {
    uSpin: look.spin ?? 0, uWobble: look.wobble ?? 0, uSway: look.sway ?? 0, uPulse: look.pulse ?? 0, uSwim: look.swim ?? 0, uAlways: look.always ? 1 : 0,
    uClimb: climb, uRate: climb ? rate / climb : 0, uBands: (look.bands ?? 0) * 6.2832, uRim: look.rim ?? 0.3, uGlass: look.glass ? 1 : 0,
  };
  const own = Object.fromEntries(Object.entries(numbers).map(([k, value]) => [k, { value }]));
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, own, { uFlow: flow, uWorldA: worldNow.a, uWorldB: worldNow.b, uWorldMix: worldNow.mix, uTurn: worldNow.turn });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uFlow, uWorldA, uWorldB, uWorldMix, uSpin, uWobble, uSway, uPulse, uSwim, uAlways, uClimb, uRate;\nattribute float aCell;\nvarying float vPhase;')
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        #ifdef USE_INSTANCING
          float phase = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453);
        #else
          float phase = 0.0;
        #endif
        float turn = uSpin == 0.0 ? 0.0 : uFlow * uSpin * (0.6 + 0.8 * phase) + phase * 6.283;
        mat2 turned = mat2(cos(turn), sin(turn), -sin(turn), cos(turn));
        objectNormal.xz = turned * objectNormal.xz;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        transformed.xz = turned * transformed.xz;
        transformed += normal * uWobble * (sin(uFlow * 1.1 + phase * 40.0 + position.y * 3.0) + sin(uFlow * 0.7 + position.x * 4.0 + phase * 9.0));
        float lean = uSway * position.y * position.y;
        transformed.x += lean * sin(uFlow * 0.6 + phase * 30.0 + position.y * 1.4);
        transformed.z += lean * sin(uFlow * 0.45 + phase * 17.0 + position.y * 1.1);
        float beat = 0.5 + 0.5 * sin(uFlow * 1.7 + phase * 30.0);
        transformed.xz *= 1.0 - uPulse * beat * beat * (1.0 - clamp(position.y, 0.0, 0.8) / 0.8);
        transformed.x += uSwim * sin(uFlow * 5.0 + position.z * 2.4 + phase * 30.0) * (0.25 + abs(position.z - 0.6));
        vPhase = phase;
        transformed *= max(uAlways, mix(step(fract(aCell + uWorldA * 0.61803), ${KEEP}), step(fract(aCell + uWorldB * 0.61803), ${KEEP}), uWorldMix));
        float along = fract(uFlow * uRate + phase);
        if (uClimb != 0.0) transformed *= sin(along * 3.14159);`)
      .replace('#include <project_vertex>', `vec4 mvPosition = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          mvPosition = instanceMatrix * mvPosition;
        #endif
        mvPosition = modelMatrix * mvPosition;
        mvPosition.y += along * uClimb;
        mvPosition = viewMatrix * mvPosition;
        gl_Position = projectionMatrix * mvPosition;`);
    // CLAMPED, or the screen flashes black: two unit vectors can dot a hair past 1, pow of a negative is not a number, and
    // one such pixel through the bloom's blur is the whole frame (measured: 19 black frames in 3,539, none with this hidden).
    const rim = 'pow(clamp(1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition))), 0.0, 1.0), 2.2)';
    // Turned colours are CLAMPED to 0..1: a turn round the wheel can leave a channel under 0, and the rim's sum must stay under the bloom.
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uFlow, uTurn;\nuniform float uBands, uRim, uGlass;\nvarying float vPhase;\n${TURN}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        #ifdef USE_UV
          float band = 0.5 + 0.5 * sin(vUv.x * uBands - uFlow * 1.3 + vPhase * 20.0);
        #else
          float band = 0.0;
        #endif
        diffuseColor.rgb = clamp(turnHue(diffuseColor.rgb, uTurn + band * band * 1.9), 0.0, 1.0);`)
      .replace('#include <opaque_fragment>', `float rimmed = ${rim};
        outgoingLight += rimmed * uRim * (clamp(turnHue(diffuseColor.rgb, 1.2), 0.0, 1.0) + 0.3);
        if (uGlass > 0.5) diffuseColor.a = mix(0.05, 0.7, rimmed) + band * 0.14; // bands show through glass a little: a bell's stripes
        #include <opaque_fragment>`);
  };
  return mat;
}
