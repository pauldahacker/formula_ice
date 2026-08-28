import * as THREE from 'three';
import type { BuiltTrack } from '../sim/track';
import { createWorld } from './world';
import { createAurora } from './aurora';
import { ICE, EMBER, applyPalette } from './palette';
import { currentMode } from '../data/mode';
import { loadMap } from '../sim/map';
import { buildMap } from '../sim/map';
import type { MapData } from '../sim/map';

// A slow 3D flythrough of a track, rendered full-page behind the home menu.
// Reuses the game's own world builders; a dark overlay on .home (style.css)
// keeps the menu text readable on top. Each track's world is built once and
// cached, so hovering between tiles swaps instantly.

// --- Camera flythrough (tuning) --------------------------------------------
const SAMPLES_PER_SEC = 18; // how fast the camera rides along the track (samples/s; 0.5u each)
const LOOK_AHEAD = 30; // samples ahead the camera aims at
const CAM_BACK = 11; // world units the camera trails behind its road point
const CAM_HEIGHT = 25; // world units the camera floats above the road
// How high the camera aims, as a share of CAM_HEIGHT added to the road ahead.
// PER MODE, because the two worlds keep their production value in different
// places: survival's is the dunes, so its flythrough looks down the road
// (0.4 = the original framing); time trial's is the AURORA, which lives in the
// upper half of the sky dome and at 0.4 never entered the frame at all - the
// menu was rendering the curtains every frame and showing a strip of horizon.
// 1.1 puts the look target level with the camera, splitting the frame between
// mountains below and curtains above.
const LOOK_UP_SURVIVAL = 0.4;
const LOOK_UP_TRIAL = 1.1;

export type MenuBackground = { showTrack(url: string): void; dispose(): void };

type Built = { scene: THREE.Scene; track: BuiltTrack; lookUp: number };

export function createMenuBackground(): MenuBackground {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  // Shown until the first track finishes loading - the mode's own background,
  // or the survival home flashes time trial's night blue for a beat.
  renderer.setClearColor((currentMode() === 'survival' ? EMBER : ICE).background);
  const canvas = renderer.domElement;
  canvas.className = 'menu-bg';
  document.body.appendChild(canvas);

  const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.1, 1000);

  const cache = new Map<string, Built>();
  let active: Built | null = null;
  let wantUrl = ''; // guards against a slow load overwriting a newer hover
  let head = 0; // float sample index the camera rides along

  // The preview is the world you are about to play, not a fixed ice one: pick
  // survival on the toggle and the same six maps fly past as sunlit desert. It
  // is the only place the choice can be SEEN before it is made.
  function build(mapData: MapData): Built {
    const palette = currentMode() === 'survival' ? EMBER : ICE;
    // Mutates TERRAIN_STYLE, which the terrain bake reads - so it has to land
    // before createWorld, exactly as main.ts does it.
    applyPalette(palette);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(palette.background);
    scene.fog = new THREE.Fog(palette.fog, 100, 400);
    const track = buildMap(mapData);
    // The journey pins the flythrough at its day station (heat 0) - without it
    // the preview would miss the sun glow and mid band the game opens on.
    createAurora(scene, palette.sky.horizon, palette.sky.zenith, palette.sky.boost, palette.sky.curtain, palette.sky.journey);
    createWorld(scene, track, palette);
    // Bake the sky + world into an env map so the ice rails reflect like in-game.
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(scene, 0, 0.1, 1000).texture;
    pmrem.dispose();
    // Stored on the build rather than read per frame: currentMode() hits
    // localStorage, and the mode this world was built FOR is the one its
    // framing belongs to.
    const lookUp = currentMode() === 'survival' ? LOOK_UP_SURVIVAL : LOOK_UP_TRIAL;
    return { scene, track, lookUp };
  }

  function showTrack(url: string): void {
    // Keyed by mode too: the same map is two different worlds, and without this
    // the first one built wins forever.
    const key = `${url}|${currentMode()}`;
    wantUrl = key;
    const cached = cache.get(key);
    if (cached) {
      activate(cached);
      return;
    }
    void loadMap(url)
      .then((mapData) => {
        if (wantUrl !== key) return; // a newer hover won the race
        let built = cache.get(key);
        if (!built) {
          built = build(mapData);
          cache.set(key, built);
        }
        activate(built);
      })
      .catch(() => {}); // a failed preview just leaves the last one running
  }

  function activate(built: Built): void {
    if (built === active) return;
    active = built;
    head = 0;
  }

  // Sample the track centerline at a fractional sample index (wrapping the loop).
  function sampleAt(track: BuiltTrack, f: number, out: THREE.Vector3): THREE.Vector3 {
    const n = track.samples.length;
    const g = ((f % n) + n) % n;
    const i = Math.floor(g);
    const t = g - i;
    const a = track.samples[i];
    const b = track.samples[(i + 1) % n];
    return out.set(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t);
  }

  const here = new THREE.Vector3();
  const ahead = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const clock = new THREE.Clock();
  let raf = 0;

  function frame() {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(clock.getDelta(), 0.1);
    if (!active) return;
    head += SAMPLES_PER_SEC * dt;
    sampleAt(active.track, head, here);
    sampleAt(active.track, head + LOOK_AHEAD, ahead);
    // Trail behind and above the road point, aimed a little up the road ahead.
    dir.copy(ahead).sub(here).setY(0);
    if (dir.lengthSq() > 1e-6) dir.normalize();
    camera.position.copy(here).addScaledVector(dir, -CAM_BACK).addScaledVector(up, CAM_HEIGHT);
    camera.lookAt(ahead.x, ahead.y + CAM_HEIGHT * active.lookUp, ahead.z);
    renderer.render(active.scene, camera);
  }
  frame();

  function onResize() {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  }
  window.addEventListener('resize', onResize);

  return {
    showTrack,
    dispose() {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
      canvas.remove();
      renderer.dispose();
    },
  };
}
