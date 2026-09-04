import * as THREE from 'three';
import { createPlayerObject } from '../render/cube';
import { createAurora } from '../render/aurora';
import { PLAYER_SIZE } from '../core/constants';

// Store-cover renderer: the real in-game ice cube, big and centred, on a solid
// or transparent background, saved as a PNG at exact pixel dimensions. Dev-only
// (main.ts gates it), so none of this ships in the published build.
//
//   ?cube=1                       transparent 1200x1200
//   ?cube=1&w=1920&h=1080         landscape cover
//   ?cube=1&w=800&h=1200          portrait cover
//   ?cube=1&bg=0a0716             solid background instead of transparent
//   &sky=1                        the game's own aurora dome as the background
//   &skyT=8&skyRot=40             which curtain frame / which way it faces
//   &skyPitch=16                  how far down the frame the horizon sits
//   &skyBoost=2&skyH=&skyZ=       curtain brightness, horizon/zenith hex
//   &lookY=1.4                    raise the camera target: horizon drops, so
//                                 more aurora fills the frame
//   &scrim=0.5                    dark wash under the title, for readability
//   &yaw=25&pitch=12&roll=-8      angle it; &zoom=1.2 fills more of the frame
//   &title=FORMULA ICE            big glowing title in the game's own font
//   &titleSize=0.1&titleY=0.16    title size (xwidth) and position (fractions)
//   &trailC=5fb8ff                trail color (hex); &echoes=2&echoGap=0.7 for
//                                 layered echo ribbons at fading opacity
//   &spray=1                      ice-fleck spray along the trail (off by default)

const SPRAY_COLOR = 0xdff2ff; // spray.ts SPRAY_COLOR
const GROUND_Y = -0.5; // the cube's contact patch (PLAYER_SIZE / 2)

// The drift path, shared by the ribbon AND the spray so they follow one curve.
// Shape is all art direction, so every control point is a URL param:
//   headX/headZ where the trail meets the cube (its start, at the cube's base)
//   back        how far the ribbon runs straight back before it starts bending
//   midX/midZ   the corner it swung around
//   tailX/tailZ where it vanishes into the distance
function buildDriftCurve(yawDeg: number, p: URLSearchParams): THREE.CubicBezierCurve3 {
  // The ribbon must LEAVE the cube along the cube's own heading, or its edges can
  // never line up with the cube's bottom corners.
  const yaw = (yawDeg * Math.PI) / 180;
  const back = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
  const head = new THREE.Vector3(Number(p.get('headX') ?? 0.2), GROUND_Y, Number(p.get('headZ') ?? 0.35));
  return new THREE.CubicBezierCurve3(
    new THREE.Vector3(Number(p.get('tailX') ?? 8.0), GROUND_Y, Number(p.get('tailZ') ?? -5.5)),
    new THREE.Vector3(Number(p.get('midX') ?? 1.4), GROUND_Y, Number(p.get('midZ') ?? -5.5)),
    head.clone().addScaledVector(back, Number(p.get('back') ?? 7.8)),
    head
  );
}

//   headW/tailW  ribbon half-width at the cube / at the far tail, as fractions
//                of the cube's half-width (1 = exactly cube-wide at that end).
//   trailC       ribbon color, hex without '#' (defaults to the in-game color).
//   echoes       extra offset ribbons at fading opacity - the layered-swoosh
//   echoGap      look common on store covers. Negative gap flips the side.
function buildDriftTrail(curve: THREE.CubicBezierCurve3, p: URLSearchParams): THREE.Group {
  const headW = Number(p.get('headW') ?? 1.0);
  const tailW = Number(p.get('tailW') ?? 1.0);
  const color = new THREE.Color(`#${p.get('trailC') ?? '5fb8ff'}`);
  const echoes = Number(p.get('echoes') ?? 3);
  const echoGap = Number(p.get('echoGap') ?? 1.2);
  // Racing-line colors from the game itself: rival pink, own-ghost yellow, sky cyan.
  const echoColors = (p.get('echoC') ?? 'ff5fb0,ffd64a,7fd0ff').split(',');
  // Dense same-color multiples hugging the main trail (speed streaks).
  const inner = Number(p.get('inner') ?? 3);
  const innerGap = Number(p.get('innerGap') ?? 0.6);
  const group = new THREE.Group();

  // One flat, crisp-edged ribbon along the curve, its centre shifted sideways
  // by `offset`; alpha fades only along the length.
  // `headFade` kills the ribbon near the cube: echoes are background swooshes,
  // and without it they all pile up under the cube into a muddy clump.
  // Offset blends from offsetStart (at the tail) to offsetEnd (at the cube), so
  // a ribbon can sweep in from one side and cross the main trail mid-drift.
  function makeRibbon(
    offsetStart: number,
    offsetEnd: number,
    widthMul: number,
    alphaMul: number,
    tint: THREE.Color,
    headFade = false
  ): void {
    const STEPS = 96;
    const positions: number[] = [];
    const alphas: number[] = [];
    const indices: number[] = [];
    const up = new THREE.Vector3(0, 1, 0);
    const tangent = new THREE.Vector3();
    const side = new THREE.Vector3();

    for (let i = 0; i <= STEPS; i++) {
      const t = i / STEPS;
      const pt = curve.getPoint(t);
      curve.getTangent(t, tangent);
      side.crossVectors(up, tangent).normalize();
      pt.addScaledVector(side, offsetStart + (offsetEnd - offsetStart) * t);
      // t runs tail (0) -> head (1): blend from tailW out there to headW at the
      // cube, both as fractions of the cube's half-width.
      const half = (PLAYER_SIZE / 2) * (tailW + (headW - tailW) * t) * widthMul;
      positions.push(pt.x - side.x * half, pt.y, pt.z - side.z * half);
      positions.push(pt.x + side.x * half, pt.y, pt.z + side.z * half);
      // Stays readable deep into the distance rather than fading out early.
      let a = Math.pow(t, 0.55) * 0.9 * alphaMul;
      if (headFade) a *= Math.pow(1 - t, 0.5); // peak mid-sweep, gone at the cube
      alphas.push(a, a);
      if (i < STEPS) {
        const o = i * 2;
        indices.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('alpha', new THREE.Float32BufferAttribute(alphas, 1));
    geometry.setIndex(indices);

    const material = new THREE.ShaderMaterial({
      uniforms: { color: { value: tint } },
      vertexShader: `
        attribute float alpha;
        varying float vAlpha;
        void main() {
          vAlpha = alpha;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform vec3 color;
        varying float vAlpha;
        void main() { gl_FragColor = vec4(color, vAlpha); }`,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    group.add(new THREE.Mesh(geometry, material));
  }

  makeRibbon(0, 0, 1, 1, color);
  // Dense main-color streaks tight behind the cube's own trail, on the outside
  // of the turn (offsetting into the C folds the ribbon past a cusp).
  for (let e = 1; e <= inner; e++) {
    makeRibbon(-e * innerGap, -e * innerGap, 0.8, 0.3 * Math.pow(0.78, e - 1), color, true);
  }
  // Rival-colored racing lines: in from the right of frame (positive side at
  // the tail), converging to CROSS the cube's trail mid-drift and finish just
  // outside it - like the ghosts fighting for the same corner.
  for (let e = 1; e <= echoes; e++) {
    const tint = new THREE.Color(`#${echoColors[(e - 1) % echoColors.length]}`);
    // End offsets deep enough that the crossover lands mid-frame, where the
    // ribbons are still bright - near the cube the head-fade dims them anyway.
    makeRibbon(1.0 + e * echoGap, -1.3 * e, 0.6, 0.65 * Math.pow(0.85, e - 1), tint, true);
  }
  return group;
}

// Ice flecks kicked off the cube's base, thrown back along the trail and up.
// Sizes scale with output height so the burst reads the same at any cover size.
function buildSprayBurst(curve: THREE.CubicBezierCurve3, outputHeight: number): THREE.Points {
  const COUNT = 960;
  const positions = new Float32Array(COUNT * 3);
  const sizes = new Float32Array(COUNT);
  const alphas = new Float32Array(COUNT);
  const scale = outputHeight / 800;
  const point = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const side = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  for (let i = 0; i < COUNT; i++) {
    // Flecks kicked up along the drift path itself: sample the SAME curve the
    // ribbon uses (t=1 is the cube), scatter sideways and upward, thicker and
    // brighter near the cube, settling back down along the tail.
    // Starts a step behind the cube so flecks never sit on its front face.
    const d = 0.06 + Math.pow(Math.random(), 0.6) * 0.4; // ~0 at the cube, 0.46 down the tail
    const t = 1 - d;
    curve.getPoint(t, point);
    curve.getTangent(t, tangent);
    side.crossVectors(up, tangent).normalize();
    const lateral = (Math.random() - 0.5) * (0.9 + d * 2.2);
    const lift = Math.random() * (0.35 + d * 3.0);
    positions.set(
      [point.x + side.x * lateral, GROUND_Y + lift, point.z + side.z * lateral],
      i * 3
    );
    sizes[i] = (28 + Math.random() * 95) * scale;
    alphas[i] = (0.35 + Math.random() * 0.55) * (1 - d * 1.2);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('size', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('alpha', new THREE.BufferAttribute(alphas, 1));

  const material = new THREE.ShaderMaterial({
    uniforms: { color: { value: new THREE.Color(SPRAY_COLOR) } },
    vertexShader: `
      attribute float alpha;
      attribute float size;
      varying float vAlpha;
      void main() {
        vAlpha = alpha;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = size * (1.0 / -mv.z);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform vec3 color;
      varying float vAlpha;
      void main() {
        float d = length(gl_PointCoord - vec2(0.5));
        if (d > 0.5) discard;
        gl_FragColor = vec4(color, vAlpha * smoothstep(0.5, 0.0, d));
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  return points;
}

export function renderCubeShot(params: URLSearchParams): void {
  const width = Number(params.get('w')) || 1200;
  const height = Number(params.get('h')) || 1200;
  const bg = params.get('bg'); // hex without '#', or null for transparent
  // bgGrad=innerHex,outerHex paints a radial depth gradient instead of a flat
  // bg: lighter behind the subject, falling off toward the corners.
  const bgGrad = params.get('bgGrad');
  // Turned just off head-on, so it reads as drifting while charging the camera.
  const yaw = Number(params.get('yaw') ?? 28);
  const pitch = Number(params.get('pitch') ?? 4);
  const roll = Number(params.get('roll') ?? -6);
  const zoom = Number(params.get('zoom') ?? 1);

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: true,
    preserveDrawingBuffer: true, // required for toDataURL
  });
  renderer.setPixelRatio(1); // exact output pixels, no DPR scaling
  renderer.setSize(width, height);
  // With a gradient the GL frame stays transparent and the 2D composite paints
  // the background underneath it.
  renderer.setClearColor(bg && !bgGrad ? new THREE.Color(`#${bg}`) : 0x000000, bg && !bgGrad ? 1 : 0);

  const scene = new THREE.Scene();

  // Bake the aurora sky into an environment map so the ice keeps its in-game
  // shine, then drop the sky itself so the background stays clean.
  const skyScene = new THREE.Scene();
  createAurora(skyScene);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(skyScene, 0, 0.1, 1000).texture;
  pmrem.dispose();

  // sky=1 keeps that same sky on screen instead of a flat background: colour
  // behind the cube is what separates the tile from CrazyGames' near-black page.
  // It gets its OWN scene and render pass, so the composite can wash the sky
  // down for contrast without dimming the cube standing in front of it.
  const backdrop = params.get('sky') === '1' ? new THREE.Scene() : null;
  if (backdrop) {
    const dome = createAurora(backdrop, 0, 0, Number(params.get('skyBoost') ?? 3));
    const material = dome.material as THREE.ShaderMaterial;
    // The dome's raw shader writes its uniforms straight to the framebuffer with
    // no sRGB encode, so a color converted to linear on the way in comes out far
    // darker than its hex. Setting them as linear makes skyH/skyZ mean the hex.
    material.uniforms.uHorizon.value.setHex(
      Number.parseInt(params.get('skyH') ?? '2b0f5c', 16), THREE.LinearSRGBColorSpace);
    material.uniforms.uZenith.value.setHex(
      Number.parseInt(params.get('skyZ') ?? '1d1150', 16), THREE.LinearSRGBColorSpace);
    dome.rotation.y = (Number(params.get('skyRot') ?? 0) * Math.PI) / 180;
    // The cover camera looks slightly DOWN, so the horizon would sit near the top
    // edge and the curtains never make the frame. Pitching the whole dome drops
    // the horizon back down without touching how the cube is framed.
    dome.rotation.x = (-Number(params.get('skyPitch') ?? 30) * Math.PI) / 180;
    // A still frame, not whatever second the page happened to load on.
    dome.onBeforeRender = () => {
      material.uniforms.uTime.value = Number(params.get('skyT') ?? 25);
    };
  }

  // Same lighting as the track world, so the cube reads identically.
  // Light the cube harder than the game does when the cover needs it: a
  // translucent pale cube on a lit aurora loses every contrast fight it is in,
  // and a glowing title beside it wins by default.
  //   amb=0.5  fill light      key=1  the sun that makes the edges shine
  scene.add(new THREE.AmbientLight(0xffffff, Number(params.get('amb') ?? 0.5)));
  const light = new THREE.DirectionalLight(0xffffff, Number(params.get('key') ?? 1));
  light.position.set(5, 10, 5);
  scene.add(light);

  const cube = createPlayerObject();
  // Back onto layer 0: cube.ts moves the player onto CUBE_LAYER for its own
  // lighting rig, and a camera that never enables it photographs no cube.
  cube.traverse((o) => o.layers.set(0));
  const body = cube.userData.body as THREE.Mesh;
  body.rotation.set((pitch * Math.PI) / 180, (yaw * Math.PI) / 180, (roll * Math.PI) / 180);
  // Cover-only ice look, the original: frosted matte shell that earns its
  // contrast from a darker background (cubeO/cubeR/cubeE/cubeC as before).
  const shell = body.material as THREE.MeshStandardMaterial;
  shell.opacity = Number(params.get('cubeO') ?? 0.9);
  shell.roughness = Number(params.get('cubeR') ?? 0.9);
  shell.envMapIntensity = Number(params.get('cubeE') ?? 2.2);
  if (params.get('cubeC')) shell.color = new THREE.Color(`#${params.get('cubeC')}`);
  // frozen=1 (default) lays a FROST SKIN over that same cube: a procedural
  // rime texture on a shell a hair larger than the body. SURFACE frost only -
  // internal cracks/bubbles/glints and a glassy shell were tried and vetoed
  // (Paul: revert to the previous cube, frost the surface instead).
  //   frostA=0.85  overall frost strength
  if (params.get('frozen') !== '0') {
    let seed = 41;
    const rand = () => {
      seed = (seed ^ (seed << 13)) >>> 0;
      seed = (seed ^ (seed >>> 17)) >>> 0;
      seed = (seed ^ (seed << 5)) >>> 0;
      return seed / 4294967296;
    };
    const c = document.createElement('canvas');
    c.width = c.height = 512;
    const fx = c.getContext('2d')!;
    fx.fillStyle = '#000';
    fx.fillRect(0, 0, 512, 512);
    // Rime creeping in from the face edges (the canvas border), heaviest at
    // the corners and clearing toward the middle - how frost takes a surface.
    for (let i = 0; i < 150; i++) {
      const edge = Math.floor(rand() * 4);
      const along = rand() * 512;
      const depth = Math.pow(rand(), 2.2) * 185; // hugs the border
      const [x, y] = edge === 0 ? [along, depth] : edge === 1 ? [along, 512 - depth]
        : edge === 2 ? [depth, along] : [512 - depth, along];
      const r = 18 + rand() * 60;
      const g = fx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(255,255,255,${0.35 + rand() * 0.42})`);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      fx.fillStyle = g;
      fx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    // Loose mid-face patches, thinner than the rime - frost is never tidy.
    for (let i = 0; i < 45; i++) {
      const x = rand() * 512, y = rand() * 512;
      const r = 20 + rand() * 50;
      const g = fx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(255,255,255,${0.12 + rand() * 0.2})`);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      fx.fillStyle = g;
      fx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    // Feathery crystal streaks growing inward off the rime.
    fx.lineCap = 'round';
    for (let i = 0; i < 90; i++) {
      const x = rand() * 512, y = rand() * 512;
      const toC = Math.atan2(256 - y, 256 - x) + (rand() - 0.5) * 1.2;
      const len = 18 + rand() * 55;
      const grad = fx.createLinearGradient(x, y, x + Math.cos(toC) * len, y + Math.sin(toC) * len);
      grad.addColorStop(0, `rgba(255,255,255,${0.16 + rand() * 0.24})`);
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      fx.strokeStyle = grad;
      fx.lineWidth = 1 + rand() * 2.2;
      fx.beginPath();
      fx.moveTo(x, y);
      fx.lineTo(x + Math.cos(toC) * len, y + Math.sin(toC) * len);
      fx.stroke();
    }
    // Ice-dust speckle, everywhere but thin - the sparkle in low sun.
    for (let i = 0; i < 500; i++) {
      fx.fillStyle = `rgba(255,255,255,${0.15 + rand() * 0.5})`;
      const s2 = rand() < 0.85 ? 1 : 2;
      fx.fillRect(rand() * 512, rand() * 512, s2, s2);
    }
    const frost = new THREE.Mesh(
      body.geometry,
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        alphaMap: new THREE.CanvasTexture(c),
        transparent: true,
        opacity: Number(params.get('frostA') ?? 0.95),
        roughness: 1,
        metalness: 0,
        envMapIntensity: 0.5,
        depthWrite: false,
      })
    );
    frost.scale.setScalar(1.006); // a skin ON the ice, never z-fighting it
    body.add(frost);
  }
  scene.add(cube);

  // Frame the cube to fill the shorter side of the image.
  // Far plane clears the 500-unit sky dome.
  const camera = new THREE.PerspectiveCamera(35, width / height, 0.1, 2000);
  const fitDistance = 1 / (2 * Math.tan((35 * Math.PI) / 360));
  const aspectPad = width < height ? height / width : 1;
  const distance = (fitDistance * 2.6 * aspectPad) / zoom;
  // Low: we face the cube head-on rather than looking down on it, so it reads as
  // rushing at the viewer. Just high enough for the drift arc to still show.
  camera.position.set(0, Number(params.get('camY') ?? 1.5), distance);
  // Aiming above the cube pitches the camera up, which drops the horizon down
  // the frame and lets the curtains fill the space the title sits in.
  camera.lookAt(0, Number(params.get('lookY') ?? 0), 0);
  // Shift the whole scene toward the bottom-right (fractions of the frame,
  // negative flips) so the stacked title owns the upper-left diagonal.
  const shiftX = Number(params.get('shiftX') ?? 0.14);
  const shiftY = Number(params.get('shiftY') ?? 0.1);
  camera.setViewOffset(width, height, -shiftX * width, -shiftY * height, width, height);

  // One shared drift curve, so the ribbon and the spray follow the same path.
  const driftCurve = buildDriftCurve(yaw, params);
  if (params.get('trail') !== '0') scene.add(buildDriftTrail(driftCurve, params));
  // Spray is opt-in: covers usually read cleaner without it.
  if (params.get('spray') === '1') scene.add(buildSprayBurst(driftCurve, height));

  // Sky first, kept aside: the shared GL canvas is about to be overwritten.
  let skyFrame: HTMLCanvasElement | null = null;
  if (backdrop) {
    // Its own wide lens. The cube's 35mm-ish framing magnifies one small patch
    // of dome into soft blobs; opening the sky up to a near-fisheye brings whole
    // curtains into frame, and nobody reads perspective off a sky.
    const skyCam = camera.clone();
    skyCam.fov = Number(params.get('skyFov') ?? 90);
    skyCam.updateProjectionMatrix();
    renderer.render(backdrop, skyCam);
    skyFrame = document.createElement('canvas');
    skyFrame.width = width;
    skyFrame.height = height;
    skyFrame.getContext('2d')!.drawImage(renderer.domElement, 0, 0);
  }
  renderer.render(scene, camera);

  // Composite canvas: the WebGL frame plus an optional big glowing title in the
  // game's own display font - what's previewed and saved.
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const titleText = params.get('title');
  // Glowing pale text over a bright curtain is unreadable at thumbnail size, so
  // a wash sinks the top of the sky back down. On by default with sky=1.
  const scrim = Number(params.get('scrim') ?? (params.get('sky') === '1' ? 0.15 : 0));
  // The mirror wash at the bottom. A lit sky edge-to-edge leaves the pale cube
  // with nothing to stand against, so the ground it sits on sinks toward black.
  const floor = Number(params.get('floor') ?? (params.get('sky') === '1' ? 0.85 : 0));
  // A band of near-black fading out over `span` pixels from the frame edge at `from`.
  function paintWash(from: number, span: number, alpha: number): void {
    if (alpha <= 0) return;
    const to = from === 0 ? span : from - span;
    const wash = ctx.createLinearGradient(0, from, 0, to);
    wash.addColorStop(0, `rgba(5, 3, 15, ${alpha})`);
    wash.addColorStop(1, 'rgba(5, 3, 15, 0)');
    ctx.fillStyle = wash;
    ctx.fillRect(0, Math.min(from, to), width, span);
  }
  // Speed lines: air tearing past, drawn between the sky and the cube so the cube
  // stays crisp in front of them. This is how a STILL says "fast" - a real motion
  // blur needs a smear, and ghosted copies of a translucent cube read as double
  // vision instead.
  //
  // They follow the SAME curve as the drift trail, projected into screen space:
  // it is the same air the cube just tore through, so straight streaks cutting
  // across a curving trail look like two unrelated pictures.
  //   wind=30        how many streaks (0 = off)
  //   windA=0.9      overall opacity
  //   windW=3        base stroke px at an 800px-tall frame
  //   windSpread=0.5 how far they fan out from the trail, in frame heights
  //   windC=dff2ff   colour, hex without '#'
  //   windSeed=7     re-roll the layout; the same seed always draws the same one
  function paintWindLines(): void {
    const count = Number(params.get('wind') ?? 0);
    if (count <= 0) return;
    const alpha = Number(params.get('windA') ?? 0.9);
    const spread = Number(params.get('windSpread') ?? 0.5) * height;
    const color = params.get('windC') ?? 'dff2ff';
    const rgb = [1, 3, 5].map((i) => parseInt(color.slice(i - 1, i + 1), 16));
    // Deterministic, so a re-render of the same URL is the same picture.
    let seed = Number(params.get('windSeed') ?? 7) * 2654435761;
    const rand = () => {
      seed = (seed ^ (seed << 13)) >>> 0;
      seed = (seed ^ (seed >>> 17)) >>> 0;
      seed = (seed ^ (seed << 5)) >>> 0;
      return seed / 4294967296;
    };

    // The trail's own path in pixels. Projecting through the same camera means
    // the streaks share its perspective: they converge as they run away.
    const SAMPLES = 90;
    const point = new THREE.Vector3();
    const path: { x: number; y: number }[] = [];
    for (let i = 0; i <= SAMPLES; i++) {
      point.copy(driftCurve.getPoint(i / SAMPLES)).project(camera);
      path.push({ x: (point.x * 0.5 + 0.5) * width, y: (-point.y * 0.5 + 0.5) * height });
    }
    // Screen-space normal at each sample, for offsetting a streak off the line.
    const normals = path.map((_, i) => {
      const q = path[Math.min(i + 1, SAMPLES)];
      const r = path[Math.max(i - 1, 0)];
      const tx = q.x - r.x;
      const ty = q.y - r.y;
      const len = Math.hypot(tx, ty) || 1;
      return { x: -ty / len, y: tx / len };
    });

    ctx.save();
    ctx.lineCap = 'round';
    for (let s = 0; s < count; s++) {
      // A slice of the curve, not all of it: streaks of differing length reading
      // at differing depths is what makes it air rather than a fan of ribbons.
      const from = rand() * 0.65;
      const to = Math.min(1, from + 0.25 + rand() * 0.5);
      const i0 = Math.round(from * SAMPLES);
      const i1 = Math.round(to * SAMPLES);
      if (i1 - i0 < 3) continue;
      // Fanned out either side of the trail, thinning with distance from it.
      const bias = rand() * 2 - 1;
      const offset = bias * spread;
      const closeness = 1 - Math.abs(bias);
      const a = alpha * (0.3 + 0.7 * closeness) * (0.35 + rand() * 0.65);
      ctx.lineWidth = Math.max(1, (height / 800) * Number(params.get('windW') ?? 3) * (0.45 + rand() * 1.4));
      const head = { x: path[i0].x + normals[i0].x * offset, y: path[i0].y + normals[i0].y * offset };
      const tail = { x: path[i1].x + normals[i1].x * offset, y: path[i1].y + normals[i1].y * offset };
      // Transparent at both tips, so a streak passes through the frame rather
      // than starting and stopping in mid-air.
      const grad = ctx.createLinearGradient(head.x, head.y, tail.x, tail.y);
      grad.addColorStop(0, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0)`);
      grad.addColorStop(0.35, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${a})`);
      grad.addColorStop(0.75, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${a * 0.75})`);
      grad.addColorStop(1, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0)`);
      ctx.strokeStyle = grad;
      ctx.beginPath();
      ctx.moveTo(head.x, head.y);
      for (let i = i0 + 1; i <= i1; i++) {
        ctx.lineTo(path[i].x + normals[i].x * offset, path[i].y + normals[i].y * offset);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawComposite(): void {
    ctx.clearRect(0, 0, width, height);
    if (bgGrad) {
      const [inner, outer] = bgGrad.split(',');
      const grad = ctx.createRadialGradient(
        width * 0.45, height * 0.38, 0,
        width * 0.45, height * 0.38, Math.max(width, height) * 0.78
      );
      grad.addColorStop(0, `#${inner}`);
      grad.addColorStop(1, `#${outer ?? '05030f'}`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
    }
    if (skyFrame) {
      ctx.drawImage(skyFrame, 0, 0);
      // Both washes bite into the sky only - the cube is drawn after them.
      paintWash(0, height * 0.62, scrim);
      paintWash(height, height * 0.44, floor);
    }
    // Behind the cube: air moves past it, not over it.
    paintWindLines();
    ctx.drawImage(renderer.domElement, 0, 0);
    if (!titleText) return;
    // '|' stacks lines ("formula|ice"), left-aligned, one size for all lines.
    const lines = titleText.split('|');
    const size = Number(params.get('titleSize') ?? 0.15) * width;
    // Centered block, tilted a few degrees (negative = rising to the right,
    // matching the trail's sweep). titleX/titleY move it, titleTilt re-angles.
    const tilt = (Number(params.get('titleTilt') ?? -5) * Math.PI) / 180;
    const yTop = Number(params.get('titleY') ?? 0.07) * height;
    const lineStep = size * 1.04;
    const cy = yTop + (lines.length * lineStep) / 2; // refined below once sized
    // Lines stay LEFT-ALIGNED to each other (same block as before); titleX
    // places the block's centre in the frame (0.5 = middle).
    ctx.font = `bold ${Math.round(size)}px 'Rubik Maps', system-ui, sans-serif`;
    
    // titleFit=1 scales each line so they all end up the SAME width - the
    // stacked-logo lockup. Two words of very different length ("FORMULA" over
    // "ICE") look ragged at one size; matched widths read as one solid mark.
    // Capped, or a one-letter line would grow to absurdity.
    const fit = params.get('titleFit') === '1';
    const naturalW = lines.map((l) => ctx.measureText(l).width);
    const target = Math.max(...naturalW);
    const lineSizes = lines.map((_, i) =>
      fit ? size * Math.min(Number(params.get('titleFitMax') ?? 2.2), target / naturalW[i]) : size
    );
    const lineWidths = lines.map((_, i) => (naturalW[i] * lineSizes[i]) / size);
    const blockW = Math.max(...lineWidths);
    const xLeft = Number(params.get('titleX') ?? 0.5) * width - blockW / 2;
    const cx = xLeft + blockW / 2;
    // Exactly the home-screen title look (.home-title): pale ice-blue fill with
    // a wide soft cyan glow and NO contour - a stroke would also trace Rubik
    // Maps' interior map-details and muddy the frost texture. Pass titleOC to
    // add a dark contour anyway.
    const outlineHex = params.get('titleOC');
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(tilt);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    const xRel = xLeft - cx; // shared left edge, relative to the tilt pivot
    // Each line owns its height when fitted, so the stack is the sum, not a
    // multiple - otherwise a grown line overlaps the one under it.
    const lineSteps = lineSizes.map((s2) => s2 * 1.04);
    const blockH = lineSteps.reduce((a, b) => a + b, 0);

    // Wind streaks: air swiping through the title, in the SAME tilted space so
    // they share its angle. Fixed layout (y/from/len in block fractions, w in
    // font fractions); most sit behind the text, `front` ones swipe over it.
    // wind=0 disables.
    type Streak = { y: number; from: number; len: number; w: number; a: number; front?: boolean };
    const windSpecs: Streak[] = [
      { y: 0.06, from: 0.5, len: 0.75, w: 0.032, a: 0.4 },
      { y: 0.2, from: -0.55, len: 1.15, w: 0.05, a: 0.5 },
      { y: 0.38, from: -0.28, len: 0.6, w: 0.03, a: 0.42 },
      { y: 0.52, from: -0.65, len: 1.6, w: 0.06, a: 0.5, front: true },
      { y: 0.68, from: 0.12, len: 0.85, w: 0.032, a: 0.45 },
      { y: 0.85, from: -0.45, len: 1.05, w: 0.05, a: 0.5 },
      { y: 0.95, from: 0.3, len: 0.95, w: 0.035, a: 0.42, front: true },
    ].slice(0, Math.max(0, Number(params.get('wind') ?? 7)));
    function drawWind(streaks: Streak[]): void {
      ctx.lineCap = 'round';
      ctx.shadowBlur = 0;
      for (const s of streaks) {
        const y = s.y * blockH - blockH / 2;
        const x0 = xRel + s.from * blockW;
        const x1 = x0 + s.len * blockW;
        const grad = ctx.createLinearGradient(x0, y, x1, y);
        grad.addColorStop(0, 'rgba(207, 232, 255, 0)');
        grad.addColorStop(0.55, `rgba(207, 232, 255, ${s.a})`);
        grad.addColorStop(1, 'rgba(207, 232, 255, 0)');
        ctx.strokeStyle = grad;
        ctx.lineWidth = s.w * size;
        ctx.beginPath();
        ctx.moveTo(x0, y);
        ctx.lineTo(x1, y);
        ctx.stroke();
      }
    }

    drawWind(windSpecs.filter((s) => !s.front));
    // titleAlign=right flushes the lines' RIGHT edges instead of their left.
    // Sitting on the left of a frame whose subject is on the right, a flush right
    // edge points the block at the cube; the ragged edge then falls on the frame
    // edge, where nothing has to line up with it.
    const alignRight = params.get('titleAlign') === 'right';
    let yRun = -blockH / 2; // stack from the block's top, in tilted space
    for (let i = 0; i < lines.length; i++) {
      ctx.font = `bold ${Math.round(lineSizes[i])}px 'Rubik Maps', system-ui, sans-serif`;
      const y = yRun + lineSteps[i] / 2;
      yRun += lineSteps[i];
      const x = alignRight ? xRel + (blockW - lineWidths[i]) : xRel;
      ctx.shadowColor = 'rgba(120, 200, 255, 0.7)';
      ctx.shadowBlur = lineSizes[i] * 0.15;
      if (outlineHex) {
        ctx.strokeStyle = `#${outlineHex}`;
        ctx.lineWidth = lineSizes[i] * 0.09;
        ctx.strokeText(lines[i], x, y);
      }
      // titleA dims the whole block. The subject has to out-shout its own label,
      // and at full strength this glowing near-white beats a translucent cube.
      ctx.globalAlpha = Number(params.get('titleA') ?? 1);
      ctx.fillStyle = '#cfe8ff';
      ctx.fillText(lines[i], x, y);
      ctx.fillText(lines[i], x, y); // second pass deepens the glow, like the CSS shadow
      ctx.globalAlpha = 1;
    }
    drawWind(windSpecs.filter((s) => s.front));
    ctx.restore();
  }
  drawComposite();
  // The display font loads async - redraw once it's ready.
  if (titleText) {
    const fontUrl = new URL('../assets/fonts/rubik-maps-latin.woff2', import.meta.url).href;
    const face = new FontFace('Rubik Maps', `url(${fontUrl})`);
    face
      .load()
      .then((f) => {
        document.fonts.add(f);
        drawComposite();
      })
      .catch(() => {}); // fallback font already drawn
  }

  // Size the preview explicitly: `inset:0` + max-width/height distorts the
  // aspect, which would make you judge the composition off a wrong image.
  const fit = Math.min((window.innerWidth * 0.92) / width, (window.innerHeight * 0.82) / height);
  Object.assign(canvas.style, {
    position: 'fixed',
    left: '50%',
    top: '46%',
    transform: 'translate(-50%, -50%)',
    width: `${Math.round(width * fit)}px`,
    height: `${Math.round(height * fit)}px`,
    // Checkerboard shows through where the PNG is transparent.
    background: bg
      ? 'none'
      : 'repeating-conic-gradient(#2a2a33 0% 25%, #1b1b22 0% 50%) 50% / 24px 24px',
  });
  document.body.appendChild(canvas);

  const save = document.createElement('button');
  save.textContent = `Save PNG (${width}x${height})`;
  Object.assign(save.style, {
    position: 'fixed', bottom: '16px', left: '50%', transform: 'translateX(-50%)',
    zIndex: '100', padding: '10px 18px', cursor: 'pointer',
    border: '3px solid #6fbfd8', background: '#7ab7c6', color: '#0c2c3a',
  });
  save.addEventListener('click', () => {
    const a = document.createElement('a');
    a.download = `cube-${width}x${height}.png`;
    a.href = canvas.toDataURL('image/png');
    a.click();
  });
  document.body.appendChild(save);
}
