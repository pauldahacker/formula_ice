import * as THREE from 'three';

// Procedural night sky: a dark gradient dome lit by animated aurora curtains.
// No textures or assets - just a shader on a sphere. Self-contained:
// createAurora(scene) is the only wiring; the dome re-centers on the camera
// (so the sky feels infinitely far) and advances its own clock in
// onBeforeRender, so main.ts needs no per-frame call.

const VERTEX_SHADER = `
  varying vec3 vDir;
  void main() {
    vDir = position; // dome is centered on the camera, so local dir = world dir
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAGMENT_SHADER = `
  precision highp float;
  varying vec3 vDir;
  uniform float uTime;
  uniform vec3 uHorizon;
  uniform vec3 uZenith;
  uniform vec3 uLow;
  uniform vec3 uMid;
  uniform vec3 uHigh;
  uniform float uBoost;
  uniform float uHeat;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x),
               mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 5; i++) { v += a * noise(p); p *= 2.0; a *= 0.5; }
    return v;
  }

  void main() {
    vec3 dir = normalize(vDir);
    float h = dir.y;

    // Dark base sky: deepest at the zenith, lifting toward the horizon. The
    // exponent keeps the horizon colour through the low and mid sky and only
    // falls to the deep zenith near straight up - at 0.6 the sky was already
    // two thirds black 30 degrees up, so every crest that pitched the camera
    // filled the screen with void.
    vec3 sky = mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 1.5));

    // Aurora above the horizon. A (cos,sin) azimuth loop keeps the curtains
    // seamless all the way around; height drives the vertical streaking.
    float azimuth = atan(dir.z, dir.x);
    vec2 loop = vec2(cos(azimuth), sin(azimuth)) * 2.0;
    float c1 = fbm(loop + vec2(uTime * 0.04, h * 2.5 - uTime * 0.06));
    float c2 = fbm(loop * 1.7 + vec2(-uTime * 0.03, h * 3.5 + uTime * 0.05));
    float curtain = pow(c1, 2.2) * 0.7 + pow(c2, 3.0) * 0.5;
    curtain *= smoothstep(-0.02, 0.5, h) * smoothstep(1.0, 0.3, h);

    // Three-stop gradient up the curtain, nudged by noise. Uniforms rather than
    // constants so a second world can burn where this one glows - the SHAPE of
    // the aurora is the thing worth keeping across both, not its colour.
    float hue = clamp(h * 1.5 + c2 * 0.5, 0.0, 1.0);
    // HEAT BURNS THE CLOUDS, NOT THE SKY BEHIND THEM. Only the low and mid stops
    // - the sand-coloured banks along the horizon - are pushed toward red as the
    // laps mount. The violet at the top is the note held over from the time
    // trial and it has to stay exactly where it started, or the whole dome
    // drifts pink and the world stops being the same place under worse weather.
    // DARK blood red, not a bright one. Heat should close the sky in, and a hot
    // target near full brightness did the opposite: the clouds got redder AND
    // lighter together, so late laps read as the weather clearing.
    vec3 hot = vec3(0.42, 0.02, 0.01);
    vec3 low = mix(uLow, hot, uHeat * 0.95);
    vec3 mid = mix(uMid, hot, uHeat * 0.95);
    vec3 aurora = mix(low, mid, smoothstep(0.0, 0.5, hue));
    aurora = mix(aurora, uHigh, smoothstep(0.5, 1.0, hue));
    // How much of this fragment is cloud rather than high sky - the weight that
    // keeps the extra burn off the violet as well as the extra red.
    float lowness = 1.0 - smoothstep(0.5, 1.0, hue);

    // The base dome goes with them, MULTIPLIED rather than added: scaling green
    // and blue away leaves red standing while the whole band gets darker, which
    // is warmer and heavier at once. Adding red instead only ever lightens.
    // Weighted off the horizon, so the zenith stays the near-black the violet
    // needs to sit against.
    float lowSky = 1.0 - clamp(h, 0.0, 1.0);
    sky = mix(sky, sky * vec3(1.12, 0.4, 0.36), uHeat * lowSky);
    // ...and the curtains DIM as they redden. A furnace at the end of a long run
    // should feel like the air is closing in, not like the sun coming out.
    float burn = 1.0 - uHeat * 0.45 * lowness;
    gl_FragColor = vec4(sky + aurora * curtain * 1.5 * uBoost * burn, 1.0);
  }
`;

// Horizon color matches the scene fog so the terrain's far edge dissolves
// into the sky with no seam.
// Zenith is deep but no longer near-black: straight up used to read as a hole
// in the scene rather than a night sky.
// Returns the dome so callers can retune it: the cover renderer freezes uTime
// on a good-looking curtain and pushes uBoost past the in-game level, and
// survival drives uHeat off the melt ladder (setSkyHeat).
// The default curtain: green low, cyan mid, violet high - the time-trial sky.
export const ICE_CURTAIN: CurtainColors = { low: 0x26ff80, mid: 0x33ccff, high: 0xb34dff };

export type CurtainColors = { low: number; mid: number; high: number };

export function createAurora(
  scene: THREE.Scene,
  horizon = 0x2a0b4d,
  zenith = 0x0b0d22,
  boost = 1,
  curtain: CurtainColors = ICE_CURTAIN
): THREE.Mesh {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uHorizon: { value: new THREE.Color(horizon) },
      uZenith: { value: new THREE.Color(zenith) },
      uLow: { value: new THREE.Color(curtain.low) },
      uMid: { value: new THREE.Color(curtain.mid) },
      uHigh: { value: new THREE.Color(curtain.high) },
      uBoost: { value: boost },
      uHeat: { value: 0 },
    },
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    side: THREE.BackSide,
    depthWrite: false, // never occludes the world; drawn first as a backdrop
    fog: false,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(500, 48, 24), material);
  dome.renderOrder = -1;
  dome.frustumCulled = false;

  const start = performance.now();
  dome.onBeforeRender = (_renderer, _scene, camera) => {
    dome.position.copy(camera.position);
    dome.updateMatrixWorld(true);
    material.uniforms.uTime.value = (performance.now() - start) / 1000;
  };
  scene.add(dome);
  return dome;
}

// 0 is the sky as authored, 1 is the furnace. Driven from SurvivalState.heat, so
// the sky and the melt rate are the same fact told twice.
export function setSkyHeat(dome: THREE.Mesh, heat: number): void {
  const mat = dome.material as THREE.ShaderMaterial;
  mat.uniforms.uHeat.value = Math.min(1, Math.max(0, heat));
}
