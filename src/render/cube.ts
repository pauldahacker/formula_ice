// lint-exempt:size 2 lines over, and the overrun is the frosted-material comment block.
// The ice cube as a THING YOU SEE: its geometry, the frosted material, the
// tilt that keeps it flat on a banked surface, and the render-time interpolation
// between physics steps.
//
// Split from sim/player.ts, which is now pure simulation - no THREE import, no
// scene, nothing that a headless re-simulation of a lap could not run. That
// boundary is worth defending: PlayerState is re-simulatable by contract, and
// leaving mesh code in the same file is how that quietly stops being true.
import { fitToRoad } from './wallfit';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { PLAYER_SIZE, BODY_TILT_SMOOTHING } from '../core/constants';
import { surfaceNormal } from '../sim/track';
import type { MapSystem } from '../sim/map';
import { lerp } from '../core/mathutil';
import { snapCamera } from './chasecamera';
import { resetPlayerState } from '../sim/player';
import { icePaint, facet } from './cubepaint';
import type { PlayerState, Start } from '../sim/player';

// ---------------------------------------------------------------------------
// Rendering: everything below draws the state and never affects physics.
// ---------------------------------------------------------------------------

// Deterministic pseudo-noise from a 3D position (layered sines). Used to
// jitter the cube's vertices: coincident vertices get identical offsets (so
// the mesh stays watertight even where the geometry duplicates vertices),
// and every load produces the same chunk of ice.
function frostJitter(x: number, y: number, z: number): number {
  const s =
    Math.sin(x * 31.7 + y * 47.3 + z * 12.1) + Math.sin(x * 71.9 - z * 53.7 + y * 23.3) * 0.5;
  return s / 1.5;
}

// The cube lives on its OWN LIGHTING LAYER, and this is the number of it.
//
// It is made of ice in both worlds. Lit by the scene's own lights it took the
// palette with everything else, so in survival it came out clay-orange - and
// the drift trail, which stays icy because it is ice melting off the cube,
// then looked like it belonged to a different object entirely.
//
// Layers rather than a second material: a light only touches objects whose
// layers it shares, so moving the cube off layer 0 takes it out of the ember
// ambient and sun in one move and leaves every other object exactly as it was.
// The camera has to be told to draw the layer as well (main.ts).
export const CUBE_LAYER = 1;

export function createPlayerObject(): THREE.Object3D {
  const player = new THREE.Object3D();
  // Stylized ice: a rounded box with enough segments to carve, each vertex
  // nudged radially by noise - flat shading then shows slightly uneven
  // crystalline facets instead of machine-perfect planes.
  const geometry = new RoundedBoxGeometry(PLAYER_SIZE, PLAYER_SIZE, PLAYER_SIZE, 5, PLAYER_SIZE * 0.12);
  const positions = geometry.attributes.position as THREE.BufferAttribute;
  // The crystal relief is also BAKED INTO VERTEX COLORS: hollows get deep
  // glacial blue, raised crystals get frosty white. Lighting alone can't
  // show the facets on faces turned away from the directional light (they
  // only receive flat ambient), and a single uniform color reads as pastel
  // plastic - the baked gradient keeps the surface icy from every angle.
  const colors = new Float32Array(positions.count * 3);
  const hollowColor = new THREE.Color(0x3f93c4); // deep glacial blue
  const crystalColor = new THREE.Color(0xf2fbff); // frosty white
  const vertexColor = new THREE.Color();
  const vertex = new THREE.Vector3();
  for (let i = 0; i < positions.count; i++) {
    vertex.fromBufferAttribute(positions, i);
    const len = vertex.length();
    if (len < 1e-6) continue;
    const noise = frostJitter(vertex.x, vertex.y, vertex.z); // -1..1
    // Rim detection: a face-interior vertex sits at the boundary on exactly
    // one axis; edge vertices on two; corners on three. Damping their jitter
    // keeps the silhouette calm while the faces stay crystalline.
    // 0 = perfectly clean edges, 1 = edges as carved as the faces.
    const EDGE_CARVING = 0.2;
    const half = PLAYER_SIZE / 2;
    const rim = PLAYER_SIZE * 0.12; // matches the corner radius above
    let rimAxes = 0;
    if (Math.abs(vertex.x) > half - rim) rimAxes++;
    if (Math.abs(vertex.y) > half - rim) rimAxes++;
    if (Math.abs(vertex.z) > half - rim) rimAxes++;
    const edgeDamp = rimAxes >= 2 ? EDGE_CARVING : 1;
    const bump = noise * PLAYER_SIZE * 0.07 * edgeDamp;
    vertex.multiplyScalar((len + bump) / len);
    positions.setXYZ(i, vertex.x, vertex.y, vertex.z);
    vertexColor.copy(hollowColor).lerp(crystalColor, (noise + 1) / 2);
    colors[i * 3] = vertexColor.r;
    colors[i * 3 + 1] = vertexColor.g;
    colors[i * 3 + 2] = vertexColor.b;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  // The paint is cubepaint.ts: clean tones over the baked colours above, one per facet.
  const outerCube = new THREE.Mesh(facet(geometry), icePaint());
  player.add(outerCube);


  // Cloudy core: a faint sharp-edged haze inside the faceted shell - the
  // contrast is what reads as freezer ice.
  const innerMaterial = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 1,
    transparent: true,
    opacity: 0.38, 
    depthWrite: false, // don't fight the transparent shell for pixel ordering
  });
  const innerCube = new THREE.Mesh(
    new THREE.BoxGeometry(PLAYER_SIZE, PLAYER_SIZE, PLAYER_SIZE),
    innerMaterial
  );
  innerCube.scale.setScalar(0.7);

  const bubbles = new THREE.Group();
  const bubbleMaterial = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.35,
    depthWrite: false,
  });
  for (let i = 0; i < 20; i++) {
    const bubble = new THREE.Mesh(
      new THREE.SphereGeometry(0.01 + Math.random() * 0.02),
      bubbleMaterial
    );
    bubble.position.set(
      (Math.random() - 0.5) * PLAYER_SIZE * 0.7,
      (Math.random() - 0.5) * PLAYER_SIZE * 0.7,
      (Math.random() - 0.5) * PLAYER_SIZE * 0.7
    );
    bubbles.add(bubble);
  }

  player.userData.body = outerCube;
  outerCube.add(innerCube);
  outerCube.add(bubbles);

  player.traverse((o) => o.layers.set(CUBE_LAYER));
  return player;
}

// The white lights that replace the scene's tinted pair for the cube alone.
// Matched to the ICE palette's ambient and sun, so time trial is pixel-for-
// pixel what it was and only survival sees any difference.
export function lightCube(scene: THREE.Scene, camera: THREE.Camera): void {
  camera.layers.enable(CUBE_LAYER);
  const ambient = new THREE.AmbientLight(0xffffff, 0.5);
  ambient.layers.set(CUBE_LAYER);
  scene.add(ambient);
  const sun = new THREE.DirectionalLight(0xffffff, 1);
  sun.position.set(5, 10, 5);
  sun.layers.set(CUBE_LAYER);
  scene.add(sun);
}

// Lights obey layers; the environment map does not - every PBR material samples
// it, so the ember sky still washed orange over the ice through reflections
// after the lights were dealt with. Survival gives that up; time trial keeps it,
// where the blue sky in that map is part of how the cube looks.
export function muteCubeEnvironment(player: THREE.Object3D): void {
  player.traverse((o) => {
    const mat = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
    if (mat && 'envMapIntensity' in mat) mat.envMapIntensity = 0;
  });
}

export function resetPlayer(
  player: THREE.Object3D,
  state: PlayerState,
  start: Start,
  camera?: THREE.Camera
) {
  resetPlayerState(state, start);
  player.position.set(state.x, state.y, state.z);
  player.rotation.set(0, state.heading, 0);
  (player.userData.body as THREE.Mesh | undefined)?.quaternion.identity();
  if (camera) snapCamera(camera, player);
}


const UP = new THREE.Vector3(0, 1, 0);
const normalVec = new THREE.Vector3();
const flatForward = new THREE.Vector3();
const surfaceForward = new THREE.Vector3();
const negSurfaceForward = new THREE.Vector3();
const surfaceRight = new THREE.Vector3();
const tiltMatrix = new THREE.Matrix4();
const targetBodyQuat = new THREE.Quaternion();
const inverseYawQuat = new THREE.Quaternion();

// Rolls/pitches a body mesh to sit flush on the surface: builds the target
// orientation from the surface normal and heading, converts it to the body's
// local frame (the body is a child of an object yawed by headingY), and eases
// toward it by slerpT. Purely cosmetic; shared by the player and the ghost.
export function orientBodyToSurface(
  body: THREE.Object3D,
  headingY: number,
  normal: THREE.Vector3,
  slerpT: number
) {
  flatForward.set(-Math.sin(headingY), 0, -Math.cos(headingY));
  surfaceForward.copy(flatForward).addScaledVector(normal, -flatForward.dot(normal)).normalize();
  surfaceRight.crossVectors(surfaceForward, normal).normalize();
  negSurfaceForward.copy(surfaceForward).negate();
  tiltMatrix.makeBasis(surfaceRight, normal, negSurfaceForward);
  targetBodyQuat.setFromRotationMatrix(tiltMatrix);
  inverseYawQuat.setFromAxisAngle(UP, headingY).invert();
  targetBodyQuat.premultiply(inverseYawQuat);
  body.quaternion.slerp(targetBodyQuat, slerpT);
}

// Copies the sim state onto the render object, blended between the previous
// and current physics step by alpha (how far we are into the next step).
const AIR_TIP = 0.6; // how much of its flight's slope the cube tips by, in the air

export function syncPlayerObject(
  player: THREE.Object3D,
  state: PlayerState,
  mapSystem: MapSystem,
  alpha: number,
  renderDelta: number
) {
  const t = Math.min(Math.max(alpha, 0), 1);
  player.position.set(
    lerp(state.prevX, state.x, t),
    lerp(state.prevY, state.y, t),
    lerp(state.prevZ, state.z, t)
  );
  player.rotation.set(0, lerp(state.prevHeading, state.heading, t), 0);

  const body = player.userData.body as THREE.Mesh | undefined;
  if (!state.lastTrackQuery) return;
  if (state.air) { // in the air (sim/jump.ts): no road to be fitted to or to lie on; the cube tips with its flight, nose up then nose down
    const speed = Math.hypot(state.vx, state.vz) || 1, tip = (state.air.vy / speed) * AIR_TIP;
    normalVec.set((-state.vx / speed) * tip, 1, (-state.vz / speed) * tip).normalize();
    if (body) orientBodyToSurface(body, player.rotation.y, normalVec, 1 - Math.exp(-BODY_TILT_SMOOTHING * renderDelta));
    return;
  }
  fitToRoad(player.position, player.rotation.y, mapSystem.builtTrack, state.lastTrackQuery.index); // drawn inside the wall, not in it
  if (!body) return;
  normalVec.copy(
    surfaceNormal(mapSystem.builtTrack, state.lastTrackQuery.index, player.position.x, player.position.z)
  );
  orientBodyToSurface(body, player.rotation.y, normalVec, 1 - Math.exp(-BODY_TILT_SMOOTHING * renderDelta));
}

