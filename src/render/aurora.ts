import * as THREE from 'three';
import { SKY_VERTEX_SHADER, SKY_FRAGMENT_SHADER } from './skyshader';

// Procedural sky: a gradient dome lit by animated fbm curtains (GLSL in
// skyshader.ts). No textures or assets. Self-contained: createAurora(scene) is
// the only wiring; the dome re-centers on the camera (so the sky feels
// infinitely far) and advances its own clock in onBeforeRender, so main.ts
// needs no per-frame call.
//
// Two skies, one dome. Time trial is the authored night sky and never changes.
// Survival passes a SkyJourney - three keyframes, day / sunset / scorched -
// and setSkyHeat sweeps every uniform between them as the run's heat climbs:
// the sun sets as you melt. Without a journey, setSkyHeat is a no-op, which is
// what keeps time trial (and dev/cubeshot.ts) unable to notice any of this.

export type CurtainColors = { low: number; mid: number; high: number };

// One station of the survival sky, plus the atmosphere that must move with it:
// fog is the horizon's twin (the terrain-edge dissolve depends on it), and the
// scene lights carry the rails and cube through the same sunset the dome shows.
export type SkyKeyframe = {
  horizon: number;
  mid: number; // the third gradient stop - a sunset's magenta belt
  midStrength: number;
  zenith: number;
  curtain: CurtainColors;
  boost: number;
  sunColor: number;
  sunElevation: number; // sin of the sun's height: 0 on the horizon, 1 overhead
  sunStrength: number;
  fog: number;
  background: number;
  ambient: number;
  ambientIntensity: number;
  sun: number; // the directional light
  // Multiplies the baked terrain texture (unlit, so lights can't reach it):
  // white leaves the noon bake alone, tinting down is how the ground falls
  // into dusk with the sky instead of staying noon-lit under a dark dome.
  ground: number;
};

export type SkyJourney = { day: SkyKeyframe; sunset: SkyKeyframe; scorched: SkyKeyframe };

// The default curtain: green low, cyan mid, violet high - the time-trial sky.
export const ICE_CURTAIN: CurtainColors = { low: 0x26ff80, mid: 0x33ccff, high: 0xb34dff };

// Horizon color matches the scene fog so the terrain's far edge dissolves
// into the sky with no seam.
// Zenith is deep but no longer near-black: straight up used to read as a hole
// in the scene rather than a night sky.
// Returns the dome so callers can retune it: the cover renderer freezes uTime
// on a good-looking curtain and pushes uBoost past the in-game level, and
// survival drives the journey off the melt ladder (setSkyHeat).
export function createAurora(
  scene: THREE.Scene,
  horizon = 0x2a0b4d,
  zenith = 0x0b0d22,
  boost = 1,
  curtain: CurtainColors = ICE_CURTAIN,
  journey?: SkyJourney
): THREE.Mesh {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uHorizon: { value: new THREE.Color(horizon) },
      uZenith: { value: new THREE.Color(zenith) },
      uSkyMid: { value: new THREE.Color(0x000000) },
      uSkyMidStrength: { value: 0 },
      uLow: { value: new THREE.Color(curtain.low) },
      uMid: { value: new THREE.Color(curtain.mid) },
      uHigh: { value: new THREE.Color(curtain.high) },
      uBoost: { value: boost },
      uWispy: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunColor: { value: new THREE.Color(0xffffff) },
      uSunStrength: { value: 0 },
    },
    vertexShader: SKY_VERTEX_SHADER,
    fragmentShader: SKY_FRAGMENT_SHADER,
    side: THREE.BackSide,
    depthWrite: false, // never occludes the world
    fog: false,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(500, 48, 24), material);
  dome.renderOrder = 3; // AFTER everything solid, at the far plane (skyshader.ts): drawn first, its curtains were worked out for every pixel and most were painted over
  dome.frustumCulled = false;
  dome.userData.journey = journey;

  const start = performance.now();
  dome.onBeforeRender = (_renderer, _scene, camera) => {
    dome.position.copy(camera.position);
    dome.updateMatrixWorld(true);
    material.uniforms.uTime.value = (performance.now() - start) / 1000;
  };
  scene.add(dome);
  // A journey sky starts at its day station - the mid belt and sun glow only
  // exist as journey state, so without this the first frame would lack them.
  if (journey) setSkyHeat(dome, 0);
  return dome;
}

// The blended state at one heat value - colors are reused scratch objects, so
// read them before the next sample, don't keep them.
export type SkyBlend = {
  horizon: THREE.Color; skyMid: THREE.Color; skyMidStrength: number; zenith: THREE.Color;
  low: THREE.Color; mid: THREE.Color; high: THREE.Color; boost: number;
  sunColor: THREE.Color; sunElevation: number; sunStrength: number;
  fog: THREE.Color; background: THREE.Color;
  ambient: THREE.Color; ambientIntensity: number; sun: THREE.Color; ground: THREE.Color;
};

const scratch: SkyBlend = {
  horizon: new THREE.Color(), skyMid: new THREE.Color(), skyMidStrength: 0, zenith: new THREE.Color(),
  low: new THREE.Color(), mid: new THREE.Color(), high: new THREE.Color(), boost: 0,
  sunColor: new THREE.Color(), sunElevation: 0, sunStrength: 0,
  fog: new THREE.Color(), background: new THREE.Color(),
  ambient: new THREE.Color(), ambientIntensity: 0, sun: new THREE.Color(), ground: new THREE.Color(),
};
const colA = new THREE.Color();
const colB = new THREE.Color();

function lerpHex(out: THREE.Color, a: number, b: number, t: number): THREE.Color {
  return out.copy(colA.setHex(a)).lerp(colB.setHex(b), t);
}

// Where along the journey a heat value sits. The split at 0.55 puts the sunset
// through the mid laps and saves the scorch for the endgame; smoothstep keeps
// both arrivals soft. Heat itself is monotonic within a run (sim/survival.ts),
// so the sun never un-sets.
const SUNSET_AT = 0.55;
function smooth(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
}

export function sampleJourney(journey: SkyJourney, heat: number): SkyBlend {
  const h = Math.min(1, Math.max(0, heat));
  const a = h < SUNSET_AT ? journey.day : journey.sunset;
  const b = h < SUNSET_AT ? journey.sunset : journey.scorched;
  const t = smooth(h < SUNSET_AT ? h / SUNSET_AT : (h - SUNSET_AT) / (1 - SUNSET_AT));
  const s = scratch;
  lerpHex(s.horizon, a.horizon, b.horizon, t);
  lerpHex(s.skyMid, a.mid, b.mid, t);
  s.skyMidStrength = a.midStrength + (b.midStrength - a.midStrength) * t;
  lerpHex(s.zenith, a.zenith, b.zenith, t);
  lerpHex(s.low, a.curtain.low, b.curtain.low, t);
  lerpHex(s.mid, a.curtain.mid, b.curtain.mid, t);
  lerpHex(s.high, a.curtain.high, b.curtain.high, t);
  s.boost = a.boost + (b.boost - a.boost) * t;
  lerpHex(s.sunColor, a.sunColor, b.sunColor, t);
  s.sunElevation = a.sunElevation + (b.sunElevation - a.sunElevation) * t;
  s.sunStrength = a.sunStrength + (b.sunStrength - a.sunStrength) * t;
  lerpHex(s.fog, a.fog, b.fog, t);
  lerpHex(s.background, a.background, b.background, t);
  lerpHex(s.ambient, a.ambient, b.ambient, t);
  s.ambientIntensity = a.ambientIntensity + (b.ambientIntensity - a.ambientIntensity) * t;
  lerpHex(s.sun, a.sun, b.sun, t);
  lerpHex(s.ground, a.ground, b.ground, t);
  return s;
}

// The sun's compass bearing is fixed to the terrain bake's light ([1, y, 0.7]
// in palette.ts, normalized horizontally) so the glow in the sky and the lit
// side of the dunes agree; only the elevation travels.
const SUN_AZIMUTH_X = 0.8192;
const SUN_AZIMUTH_Z = 0.5735;

// 0 is the day as authored, 1 is the scorched end. Driven from
// SurvivalState.heat, so the sky and the melt rate are the same fact told
// twice. Fog, background and scene lights read the same blend in main.ts.
export function setSkyHeat(dome: THREE.Mesh, heat: number): void {
  const journey = dome.userData.journey as SkyJourney | undefined;
  if (!journey) return;
  const s = sampleJourney(journey, heat);
  const u = (dome.material as THREE.ShaderMaterial).uniforms;
  (u.uHorizon.value as THREE.Color).copy(s.horizon);
  (u.uSkyMid.value as THREE.Color).copy(s.skyMid);
  u.uSkyMidStrength.value = s.skyMidStrength;
  (u.uZenith.value as THREE.Color).copy(s.zenith);
  (u.uLow.value as THREE.Color).copy(s.low);
  (u.uMid.value as THREE.Color).copy(s.mid);
  (u.uHigh.value as THREE.Color).copy(s.high);
  u.uBoost.value = s.boost;
  u.uWispy.value = 1; // a journey sky's curtains are always cirrus
  const y = s.sunElevation;
  const k = Math.sqrt(Math.max(0, 1 - y * y));
  (u.uSunDir.value as THREE.Vector3).set(SUN_AZIMUTH_X * k, y, SUN_AZIMUTH_Z * k);
  (u.uSunColor.value as THREE.Color).copy(s.sunColor);
  u.uSunStrength.value = s.sunStrength;
}
