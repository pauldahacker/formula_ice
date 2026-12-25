import * as THREE from 'three';
import { gateSampleIndex, pathViews } from '../sim/track';
import { buildRoadGeometry, buildBarrierGeometry } from './trackgeometry';
import { buildJunctionFill } from './junctionfill';
import type { BuiltTrack } from '../sim/track';
import { createTerrain } from './terrain';
import { scatterProps, iglooSpots } from './scatter';
import { scatterScenery, oasisSpots } from './scenery';
import { ICE, EMBER } from './palette';
import type { Palette } from './palette';

// Half-cylinder ice-wall dimensions (world units).
const WALL_HALF_WIDTH = 0.28; // half the rounded base's width
const WALL_HEIGHT = 0.6; // how tall the rounded rail stands

export function createWorld(scene: THREE.Scene, track: BuiltTrack, palette: Palette = ICE, decor = true) {
  // The igloo sites are chosen BEFORE the ground exists, because the ground
  // accommodates them: each site becomes a flat pad blended into the hills
  // (createTerrain), and the igloo then stands on it. Which prop set is the
  // palette's business - the ember world is survival's. `decor` is the dev
  // A/B door (?props=0 in main.ts); menubg passes nothing and gets them,
  // which puts the props behind the home menu too.
  const survivalWorld = palette === EMBER;
  const homes = decor && !survivalWorld ? iglooSpots(track) : [];
  // The lava surface, exactly as main.ts places the lava mesh: props must
  // never stand in it (scatter.ts refuses ground below this).
  let lavaY = -Infinity;
  if (palette.lavaLevel !== undefined) {
    let minY = Infinity;
    for (const smp of track.samples) minY = Math.min(minY, smp.y);
    lavaY = minY - palette.lavaLevel;
  }
  // Built before the road, because the road is painted with the landscape's
  // own texture (below) and so cannot exist before the ground does.
  // DEV look test (?scenery=1, ember world): zoned cartoon scenery in place of the scatter (scenery.ts).
  const toon = import.meta.env.DEV && decor && survivalWorld && (new URLSearchParams(location.search).has('scenery') || new URLSearchParams(location.search).get('endless') === 'road'); // the endless road wears it too
  const oases = toon ? oasisSpots(track) : [];
  const terrain = createTerrain(scene, track, [...homes.map((h) => ({ x: h.x, z: h.z, r: 4.6 * h.scale })), ...oases.map((o) => ({ x: o.x, z: o.z, r: o.r * 2 }))]);
  if (toon) scatterScenery(scene, track, terrain, oases, lavaY);
  else if (decor) scatterProps(scene, track, terrain, survivalWorld, homes, lavaY);
  // One ribbon and one pair of rails per path: a route is continuous along its
  // own path and ends at a junction, where the next one picks up.
  const views = pathViews(track);
  // SAME SURFACE AS THE LAND, darkened. The road samples the baked terrain
  // texture through the landscape's own top-down projection, so it inherits the
  // grain and the sunlight of the ground at exactly the point it crosses it -
  // no seam in finish between tarmac and shoulder. palette.road then multiplies
  // it down, which is what keeps the ribbon readable as road instead of
  // camouflaging it into the hills. Smooth normals (no flatShading) keep the
  // twisted ribbon quads from shading into a zig-zag on banked sections.
  const roadMat = new THREE.MeshStandardMaterial({
    color: palette.road,
    map: terrain.texture,
    side: THREE.DoubleSide,
  });
  for (const view of views) {
    const road = buildRoadGeometry(view);
    terrain.projectUv(road); // replaces the arcLength uv, which nothing here reads
    scene.add(new THREE.Mesh(road, roadMat));
  }
  // ...and a patch over the sliver a fork leaves between its two branches.
  const junctions = buildJunctionFill(track);
  if (junctions) {
    terrain.projectUv(junctions);
    scene.add(new THREE.Mesh(junctions, roadMat));
  }

  // Continuous rounded ice rails down both edges - same frosted-crystal recipe
  // as the player cube: flat-shaded facets and a baked deep-blue-to-frosted
  // gradient (vertexColors, from buildBarrierGeometry). Opaque and glossy - low
  // roughness gives the sharp shine off the light and sky (scene.environment).
  const barrierMat = new THREE.MeshStandardMaterial({
    color: 0xffffff, // hue comes from the baked vertex colors
    vertexColors: true,
    metalness: 0,
    roughness: 0.3,
    flatShading: true,
    envMapIntensity: 2,
    side: THREE.DoubleSide,
  });
  for (const view of views) {
    for (const side of [-1, 1] as const) {
      const rail = new THREE.Mesh(buildBarrierGeometry(view, side, WALL_HALF_WIDTH, WALL_HEIGHT, palette.rail), barrierMat);
      rail.name = 'rail';
      scene.add(rail);
    }
  }

  const ambientLight = new THREE.AmbientLight(palette.ambient, palette.ambientIntensity);
  scene.add(ambientLight);

  const light = new THREE.DirectionalLight(palette.sun, 1);
  light.position.set(5, 10, 5);
  scene.add(light);

  const startLine = createStartLine(scene, track);
  // The light handles ride along for survival's sky journey (main.ts applyHeat
  // recolours them as the sun sets), and the terrain material with them - the
  // baked sand is unlit, so its color multiplier is how dusk reaches the
  // ground. menubg ignores all three.
  return { flashStartLine: startLine.flash, ambientLight, sunLight: light, terrainMat: terrain.material };
}

// Start/finish: a vertical glowing net you drive through - a grid of bright
// icy lines (blooms via the bloom pass), gently breathing. Stands on the gate
// sample (track.ts), a short way ahead of where the cube spawns, so a standing
// start looks AT the line instead of standing on it. Local frame: X across the
// road (right), Y up (surface normal), so the net stands upright across the track.
// Deliberately icy in BOTH worlds: in survival the line is the refreeze, so the
// one cold thing in the desert is the thing that saves you - and cyan on gold
// is the strongest contrast the palette has.
const GATE_HEIGHT = 2;
const GATE_COL_STEP = 2; // spacing of vertical lines
const GATE_ROW_STEP = 1.0; // spacing of horizontal lines

function createStartLine(scene: THREE.Scene, track: BuiltTrack): { flash: (faster: boolean) => void } {
  const s = track.samples[gateSampleIndex(track)];
  const right = s.right.clone().normalize();
  const tangent = s.tangent.clone().normalize();
  const normal = new THREE.Vector3().crossVectors(right, tangent).normalize();
  const forward = new THREE.Vector3().crossVectors(right, normal); // proper basis
  const center = new THREE.Vector3(s.x, s.y, s.z);
  const w = s.width;

  const pts: number[] = [];
  const cols = Math.max(2, Math.round(w / GATE_COL_STEP));
  for (let i = 0; i <= cols; i++) {
    const x = -w / 2 + (w * i) / cols;
    pts.push(x, 0, 0, x, GATE_HEIGHT, 0);
  }
  const rows = Math.max(1, Math.round(GATE_HEIGHT / GATE_ROW_STEP));
  for (let i = 0; i <= rows; i++) {
    const y = (GATE_HEIGHT * i) / rows;
    pts.push(-w / 2, y, 0, w / 2, y, 0);
  }

  const orient = new THREE.Matrix4().makeBasis(right, normal, forward);
  // Lift off the surface so the base line doesn't z-fight the road into dashes.
  const base = center.clone().addScaledVector(normal, 0.03);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pts), 3));
  // Bright + additive so the lines add light over the dark sky and clear the
  // bloom threshold hard - a constant glow.
  const baseColor = new THREE.Color(0xc9faff);
  const flashFaster = new THREE.Color(0x8affc8); // green: a new PB / faster lap
  const flashSlower = new THREE.Color(0xff7a88); // red: slower than the PB
  let flashTarget = flashFaster;
  const material = new THREE.LineBasicMaterial({
    color: baseColor.clone(),
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const net = new THREE.LineSegments(geometry, material);
  net.quaternion.setFromRotationMatrix(orient);
  net.position.copy(base);
  scene.add(net);

  // Black posts at each road edge that the net spans between - a bit taller
  // than the net. Cylinder axis is local Y, which orient maps to the surface
  // normal, so they stand upright even on a banked start.
  const poleHeight = GATE_HEIGHT + 0.3;
  const poleGeo = new THREE.CylinderGeometry(0.18, 0.18, poleHeight, 12);
  // Polished silver: metalness below 1 lets the light silver base color show
  // under the scene lights (pure metal would only mirror the dark night and
  // read black), while low roughness + the aurora envMap keep it shiny.
  const poleMat = new THREE.MeshStandardMaterial({
    color: 0xcbd0d8,
    metalness: 0.75,
    roughness: 0.22,
    envMapIntensity: 2,
  });
  for (const sideX of [-1, 1] as const) {
    const pole = new THREE.Mesh(poleGeo, poleMat);
    pole.quaternion.setFromRotationMatrix(orient);
    pole.position
      .copy(center)
      .addScaledVector(right, (sideX * w) / 2)
      .addScaledVector(normal, poleHeight / 2);
    scene.add(pole);
  }

  // flash() pops the net green (faster) or red (slower) on a lap finish, then
  // eases back to the base glow.
  let flashStart = -Infinity;
  net.onBeforeRender = (renderer) => {
    const t = (performance.now() - flashStart) / 800;
    if (t >= 0 && t < 1) material.color.copy(baseColor).lerp(flashTarget, 1 - t);
    else material.color.copy(baseColor).multiplyScalar(renderer.getRenderTarget()?.samples ? 1.6 : 1); // smoothed (render/finish.ts), its lines are spread over two pixels and fell under the glow's threshold
  };
  return {
    flash: (faster: boolean) => {
      flashTarget = faster ? flashFaster : flashSlower;
      flashStart = performance.now();
    },
  };
}
