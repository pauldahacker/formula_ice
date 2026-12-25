import * as THREE from 'three';
import type { BuiltTrack } from '../sim/track';
import { createWorld } from './world';
import { createAurora } from './aurora';
import { ICE, EMBER, applyPalette } from './palette';
import { menuMode } from '../data/mode';
import { loadMap, buildMap } from '../sim/map';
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
// ONE FRAMING FOR BOTH MODES (Paul, 2026-12-18: "the same perspective as time trial, more
// of sky shown"). It was per mode: Grand Prix looked down the road at the dunes (0.4, the
// original framing) and time trial up at the AURORA, which lives in the upper half of the
// sky dome and at 0.4 never entered the frame at all. 1.1 puts the look target level with
// the camera, splitting the frame between the land below and the sky above.
const LOOK_UP = 1.1;

/** `overlay`: a second pass drawn over the track every frame, by the same renderer (render/menucube.ts). */
export type MenuBackground = { showTrack(url: string): void; overlay(draw: ((renderer: THREE.WebGLRenderer, dt: number) => void) | null): void; dispose(): void };

/** How the camera rides a world that is not a lap: between two samples, round and round, at its own pace and height. */
type Ride = { from: number; to: number; speed: number; back: number; height: number };
type Built = { scene: THREE.Scene; track: BuiltTrack; lookUp: number; ride?: Ride };

// THE ENDLESS MENU SHOWS THE ENDLESS WORLD (Paul 2026-12-22: "the map preview in endless menu background is the same as
// for time trial. it should have its own, the endless world"). It was the first track in time trial's ice, because that
// world took 3s to build; the wall scan that cost it is a grid now (sim/trackedges.ts) and the whole world stands in half
// a second. The camera rides LOW AND QUICKER here, and these four numbers are mine, seen in stills only: at the other
// menus' 25m it would fly through the upper turns of a helix (9m apart) and over the tunnels, and at their 9 m/s a
// 300m tunnel is half a minute of the same picture. It goes round one sequence and is put back, as the game is.
const ROAD_RIDE = { speed: 36, back: 13, height: 6.5 }; // samples a second (18 m/s), metres behind, metres above
const ROAD_LOOK_UP = 0.75;

export function createMenuBackground(): MenuBackground {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  // Shown until the first track finishes loading - the mode's own background,
  // or the survival home flashes time trial's night blue for a beat.
  renderer.setClearColor((menuMode() === 'survival' ? EMBER : ICE).background);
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
    const palette = menuMode() === 'survival' ? EMBER : ICE;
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
    // Stored on the build: the mode this world was built FOR is the one its framing belongs to.
    return { scene, track, lookUp: LOOK_UP };
  }

  // The endless road's world, as the game builds it (core/endlessroad.ts), with the two white lights the game's cube
  // brings to every scene it is in (render/cube.ts lightCube): without them this picture was darker than the run.
  async function buildEndless(): Promise<Built> {
    const road = (await import('../core/endlessroad')).makeEndlessRoad();
    applyPalette(road.palette);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(road.palette.background);
    scene.fog = new THREE.Fog(road.palette.fog, 170, road.view);
    createAurora(scene, road.palette.sky.horizon, road.palette.sky.zenith, road.palette.sky.boost, road.palette.sky.curtain, road.palette.sky.journey);
    road.world(scene, road.built, road.palette);
    const sun = new THREE.DirectionalLight(0xffffff, 1);
    sun.position.set(5, 10, 5);
    scene.add(new THREE.AmbientLight(0xffffff, 0.5), sun);
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(scene, 0, 0.1, 1000).texture;
    pmrem.dispose();
    return { scene, track: road.built, lookUp: ROAD_LOOK_UP, ride: { from: road.from, to: road.to, ...ROAD_RIDE } };
  }

  function showTrack(url: string): void {
    // Keyed by mode too: the same map is two different worlds, and without this
    // the first one built wins forever.
    const endless = menuMode() === 'endless';
    const key = endless ? 'endless' : `${url}|${menuMode() === 'survival'}`;
    wantUrl = key;
    const cached = cache.get(key);
    if (cached) {
      activate(cached);
      return;
    }
    if (endless) {
      void buildEndless().then((built) => { cache.set(key, built); if (wantUrl === key) activate(built); }).catch(() => {});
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
    head = built.ride?.from ?? 0;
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
  let over: ((renderer: THREE.WebGLRenderer, dt: number) => void) | null = null;

  function frame() {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(clock.getDelta(), 0.1);
    if (!active) return;
    const ride = active.ride, back = ride?.back ?? CAM_BACK, height = ride?.height ?? CAM_HEIGHT;
    head += (ride?.speed ?? SAMPLES_PER_SEC) * dt;
    if (ride && head >= ride.to) head -= ride.to - ride.from; // one sequence on, the same road: nothing on screen moves
    sampleAt(active.track, head, here);
    sampleAt(active.track, head + LOOK_AHEAD, ahead);
    // Trail behind and above the road point, aimed a little up the road ahead.
    dir.copy(ahead).sub(here).setY(0);
    if (dir.lengthSq() > 1e-6) dir.normalize();
    // Endless: above the road BEHIND, not behind the road point: straight back off a 37% descent was under the surface.
    if (ride) sampleAt(active.track, head - back * 2, camera.position).addScaledVector(up, height); // samples are 0.5m apart
    else camera.position.copy(here).addScaledVector(dir, -back).addScaledVector(up, height);
    camera.lookAt(ahead.x, ahead.y + height * active.lookUp, ahead.z);
    renderer.render(active.scene, camera);
    over?.(renderer, dt);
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
    overlay: (draw) => (over = draw),
    dispose() {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
      canvas.remove();
      renderer.dispose();
    },
  };
}
