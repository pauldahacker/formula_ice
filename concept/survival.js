// Survival mode - VISUAL CONCEPT ONLY.
//
// Fake physics on a hand-made loop: no real handling, none of the six tracks, no
// recorded trainer. It answers whether the visual language reads, not whether
// the mode is fun. Nothing here is meant to be lifted into src/.
//
//   npm run dev   ->   http://localhost:5173/concept/
import * as THREE from 'three';


const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));

const scene = new THREE.Scene();

scene.background = new THREE.Color(0x0d0505);
scene.fog = new THREE.Fog(0x0d0505, 30, 150);

const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 900);

// ---------------------------------------------------------------------------
// Procedural noise, so the lava needs no texture files.
// ---------------------------------------------------------------------------
function noiseTexture(size, octaves) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const grid = [];
  for (let o = 0; o < octaves; o++) {
    const n = 4 << o;
    const g = new Float32Array(n * n);
    for (let i = 0; i < g.length; i++) g[i] = Math.random();
    grid.push({ n, g });
  }
  const at = ({ n, g }, x, y) => g[(((y % n) + n) % n) * n + (((x % n) + n) % n)];
  const smooth = (t) => t * t * (3 - 2 * t);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let v = 0, amp = 0.5, tot = 0;
      for (const layer of grid) {
        const fx = (x / size) * layer.n, fy = (y / size) * layer.n;
        const x0 = Math.floor(fx), y0 = Math.floor(fy);
        const tx = smooth(fx - x0), ty = smooth(fy - y0);
        const a = at(layer, x0, y0), b = at(layer, x0 + 1, y0);
        const cc = at(layer, x0, y0 + 1), d = at(layer, x0 + 1, y0 + 1);
        v += ((a + (b - a) * tx) + ((cc + (d - cc) * tx) - (a + (b - a) * tx)) * ty) * amp;
        tot += amp; amp *= 0.5;
      }
      v /= tot;
      const i = (y * size + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v * 255;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

const cloud = noiseTexture(256, 5);
const lavatile = noiseTexture(256, 4);

// ---------------------------------------------------------------------------
// Lava ground. Two noise fields, one distorting the lookup of the other, ramped
// through a black-body gradient - the shape of the classic three.js lava demo.
// ---------------------------------------------------------------------------
// A material declaring `fog: true` and including the fog chunks must also carry
// the fog uniforms, or refreshFogUniforms throws on the first render.
const withFog = (u) => Object.assign(THREE.UniformsUtils.clone(THREE.UniformsLib.fog), u);

const lavaUniforms = withFog({
  time: { value: 0 },
  cloud: { value: cloud },
  tile: { value: lavatile },
  heat: { value: 0 },
});

const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(1400, 1400, 1, 1),
  new THREE.ShaderMaterial({
    uniforms: lavaUniforms,
    fog: true,
    vertexShader: `
      varying vec2 vUv;
      #include <fog_pars_vertex>
      void main() {
        vUv = uv * 62.0;
        // Named mvPosition because the fog_vertex chunk below reads exactly
        // that identifier.
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      uniform float time; uniform float heat;
      uniform sampler2D cloud; uniform sampler2D tile;
      varying vec2 vUv;
      #include <fog_pars_fragment>
      void main() {
        vec2 warp = vUv;
        // The classic displacement trick, and the reason this reads as molten
        // rather than as rock: take the DIFFERENCE of two scrolling noise
        // lookups as an offset, then read the lava field through it. The
        // displacement is what makes the surface churn instead of slide.
        //
        // Deliberately soft and low-frequency. A sharper cracked version was
        // tried and reverted - it looked like photographed basalt, which is a
        // different and less characterful thing than what this references.
        vec4 n1 = texture2D(cloud, warp * 0.55 + vec2(time * 0.013, time * 0.009));
        vec4 n2 = texture2D(cloud, warp * 0.90 - vec2(time * 0.008, time * 0.017));
        vec2 off = vec2(n1.r - n2.r) * 0.30;
        float v = texture2D(tile, warp * 0.42 + off + vec2(0.0, time * 0.006)).r;
        v = pow(clamp(v, 0.0, 1.0), 1.6);

        vec3 crust = vec3(0.050, 0.026, 0.030);
        vec3 warmRock = vec3(0.260, 0.085, 0.050);
        vec3 ember = vec3(1.000, 0.300, 0.075);
        vec3 core = vec3(1.000, 0.800, 0.330);

        vec3 col = mix(crust, warmRock, smoothstep(0.14, 0.54, v));
        col = mix(col, ember, smoothstep(0.40, 0.66, v));
        col = mix(col, core, smoothstep(0.68, 0.90, v));
        // Falling behind brings the whole field up, so the world reacts to you.
        col *= 0.88 + heat * 0.85;
        gl_FragColor = vec4(col, 1.0);
        #include <fog_fragment>
      }`,
  })
);
ground.rotation.x = -Math.PI / 2;
ground.position.y = -1.6;
scene.add(ground);

// ---------------------------------------------------------------------------
// Track. A closed loop, sampled to a ribbon whose uv.y carries distance - the
// same trick the real buildRoadGeometry uses, which is what makes the melt line
// a shader uniform instead of new geometry.
// ---------------------------------------------------------------------------
const pts = [];
const R = 78;
for (let i = 0; i < 11; i++) {
  const a = (i / 11) * Math.PI * 2;
  const wob = 1 + 0.30 * Math.sin(a * 3.0) + 0.13 * Math.cos(a * 5.0);
  pts.push(new THREE.Vector3(Math.cos(a) * R * wob, 0, Math.sin(a) * R * wob));
}
const curve = new THREE.CatmullRomCurve3(pts, true, 'catmullrom', 0.5);
const DIV = 900;
const frames = curve.computeFrenetFrames(DIV, true);
const LAP = curve.getLength();

const HALF = 5.4;
const pos = [], uvs = [], idx = [];
for (let i = 0; i <= DIV; i++) {
  const p = curve.getPointAt(i / DIV);
  const n = frames.normals[i % DIV], b = frames.binormals[i % DIV];
  const side = new THREE.Vector3().copy(b).normalize();
  const arc = (i / DIV) * LAP;
  pos.push(p.x - side.x * HALF, p.y - side.y * HALF, p.z - side.z * HALF);
  pos.push(p.x + side.x * HALF, p.y + side.y * HALF, p.z + side.z * HALF);
  uvs.push(0, arc, 1, arc);
  if (i < DIV) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
}
const roadGeo = new THREE.BufferGeometry();
roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
roadGeo.setIndex(idx);
roadGeo.computeVertexNormals();

const roadUniforms = withFog({ hotArc: { value: -40 }, lap: { value: LAP }, time: { value: 0 }, cloud: { value: cloud } });
const road = new THREE.Mesh(roadGeo, new THREE.ShaderMaterial({
  uniforms: roadUniforms,
  fog: true,
  side: THREE.DoubleSide,
  vertexShader: `
    varying vec2 vUv;
    #include <fog_pars_vertex>
    void main() {
      vUv = uv;
      // Named mvPosition because the fog_vertex chunk below reads exactly that.
      vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mvPosition;
      #include <fog_vertex>
    }`,
  fragmentShader: `
    varying vec2 vUv;
    #include <fog_pars_fragment>
    void main() {
      // Plain ice. The melt line that used to be painted here is gone: it read
      // as an unexplained change of surface rather than as danger, and a readout
      // nobody can interpret is worse than none. See the page copy for what that
      // leaves unsolved.
      vec3 ice = vec3(0.115, 0.150, 0.205);
      float edge = smoothstep(0.93, 1.0, abs(vUv.x - 0.5) * 2.0);
      vec3 col = mix(ice, vec3(0.55, 0.80, 0.95), edge * 0.55);
      gl_FragColor = vec4(col, 1.0);
      #include <fog_fragment>
    }`,
}));
scene.add(road);

// ---------------------------------------------------------------------------
// The cube.
// ---------------------------------------------------------------------------
const cubeGroup = new THREE.Group();
const cubeMat = new THREE.MeshPhysicalMaterial({
  color: 0x8ed6ff, metalness: 0, roughness: 0.28,
  transmission: 0.22, thickness: 2.2, ior: 1.31,
  clearcoat: 1, clearcoatRoughness: 0.18,
  flatShading: true,               // facets, so the form reads against the fire
  emissive: 0x2f7fbe, emissiveIntensity: 0.55,
});
const cube = new THREE.Mesh(new THREE.BoxGeometry(3, 3, 3, 3, 3, 3), cubeMat);

// A cold rim light from the cold side of the track, so the cube never sits as a
// flat silhouette on a bright ground.
const rim = new THREE.PointLight(0x9fe4ff, 24, 26);
cubeGroup.add(rim);
cubeGroup.add(cube);

// Meltwater pooling under it, which is the cheapest possible "this is melting".
const puddle = new THREE.Mesh(
  new THREE.CircleGeometry(2.6, 24),
  new THREE.MeshBasicMaterial({ color: 0x6fd2ff, transparent: true, opacity: 0 })
);
puddle.rotation.x = -Math.PI / 2;
puddle.position.y = -1.48;
cubeGroup.add(puddle);
scene.add(cubeGroup);

// Professor Ice. He sits exactly LEAD seconds ahead of the melt, which means
// keeping up with him IS staying alive - the pursuer never has to be drawn. The
// real game already has him: a recorded lap per track, replayed at an eased rate.
const iceMat = new THREE.MeshPhysicalMaterial({
  color: 0xff5fb0, metalness: 0, roughness: 0.35,
  transmission: 0.15, thickness: 1.6, flatShading: true,
  emissive: 0xff5fb0, emissiveIntensity: 0.75,
  transparent: true, opacity: 0.85,
});
const profIce = new THREE.Mesh(new THREE.BoxGeometry(3, 3, 3, 3, 3, 3), iceMat);
scene.add(profIce);
const iceGlow = new THREE.PointLight(0xff5fb0, 10, 30);
scene.add(iceGlow);

scene.add(new THREE.AmbientLight(0xff8a5c, 0.75));
const key = new THREE.DirectionalLight(0xffd9b0, 1.1);
key.position.set(20, 40, 12);
scene.add(key);
const glow = new THREE.PointLight(0xff4a10, 0, 90);
scene.add(glow);

// ---------------------------------------------------------------------------
// State. Distance is measured along the lap, the pursuer runs at a fixed pace,
// and the gap between them is the whole mechanic.
// ---------------------------------------------------------------------------
const PACE = 26;          // pursuer units/sec
const FULL = 30;          // player units/sec at full pace
const EASED = 11;         // units/sec while easing off
const LEAD = 5.0;         // seconds of corridor before melting starts
const MELT_FULL = 7.0;    // seconds at max depth to melt away
const REFREEZE = 16.0;    // slower than melting, on purpose

let dist, hot, melt, over, eased, elapsed;
function reset() {
  dist = 22; hot = -LEAD * PACE; melt = 0; over = false; eased = false; elapsed = 0;
  verdict.classList.remove('on');
}

const $ = (id) => document.getElementById(id);
const gapEl = $('gap'), gapBox = $('gapbox'), meltEl = $('melt'),
      scoreEl = $('score'), stateEl = $('state'), verdict = $('verdict'),
      verdictScore = $('verdict-score'), easeBtn = $('ease');

function setEased(on) {
  if (over) return;
  eased = on;
  easeBtn.classList.toggle('held', on);
  stateEl.textContent = on ? 'easing off — the melt is gaining' : 'holding pace';
}
easeBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); setEased(true); });
addEventListener('pointerup', () => setEased(false));
easeBtn.addEventListener('pointercancel', () => setEased(false));
addEventListener('keydown', (e) => { if (e.code === 'Space') { e.preventDefault(); setEased(true); } });
addEventListener('keyup', (e) => { if (e.code === 'Space') setEased(false); });
$('reset').addEventListener('click', reset);

function place(target, arc, lift) {
  const t = ((arc / LAP) % 1 + 1) % 1;
  const p = curve.getPointAt(t);
  target.position.set(p.x, p.y + lift, p.z);
  return t;
}

const tmp = new THREE.Vector3();
const camPos = new THREE.Vector3();
let last = performance.now();

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;

  if (!over) {
    elapsed += dt;
    dist += (eased ? EASED : FULL) * dt;
    hot += PACE * dt;

    const lagSec = (dist - hot) / PACE;         // seconds of slack
    const depth = Math.max(0, (LEAD - lagSec) / LEAD);
    if (lagSec < 0) melt += (dt / MELT_FULL) * Math.min(1, -lagSec / 2 + 0.4);
    else melt -= (dt / REFREEZE) * (lagSec / LEAD);
    melt = Math.min(1, Math.max(0, melt));
    if (melt >= 1) {
      over = true;
      verdict.classList.add('on');
      verdictScore.textContent = `${Math.round(dist)} m · ${elapsed.toFixed(1)}s`;
      setEased(false);
      stateEl.textContent = 'melted — reset to run again';
    }

    // --- readouts ---
    gapEl.textContent = (lagSec >= 0 ? '+' : '') + lagSec.toFixed(1) + 's';
    gapBox.className = 'hud-gap ' + (lagSec > 2.4 ? 'safe' : lagSec > 0 ? 'warn' : 'hot');
    meltEl.style.height = (melt * 100).toFixed(1) + '%';
    scoreEl.textContent = Math.round(dist);

    // Heat: 0 while comfortably ahead, 1 while melting. Drives world AND page.
    const heat = Math.min(1, Math.max(0, depth * 0.75 + melt * 0.55));
    lavaUniforms.heat.value = heat;
    scene.fog.near = 30 - heat * 18;
    scene.fog.far = 150 - heat * 62;
    scene.fog.color.setHSL(0.038, 0.62 + heat * 0.30, 0.016 + heat * 0.055);
    // Exactly the fog colour, so the ground never ends at a visible line.
    scene.background.copy(scene.fog.color);
    glow.intensity = heat * 26;
    document.documentElement.style.setProperty('--heat', heat.toFixed(3));

    // Brighter the further you have slipped behind him: at pace he is a marker,
    // losing him is what the screen shouts about.
    const chase = Math.min(1, Math.max(0, (LEAD - lagSec) / LEAD));
    iceMat.emissiveIntensity = 0.55 + chase * 1.1;
    iceGlow.intensity = 6 + chase * 26;

    // --- cube form ---
    const m = melt;
    cube.scale.set(1 - m * 0.42, 1 - m * 0.72, 1 - m * 0.42);   // slumps faster than it narrows
    cube.position.y = -m * 0.95;
    cube.rotation.y += dt * 0.6;
    // Cold when intact, ember once it is going.
  cubeMat.emissive.setHSL(
    THREE.MathUtils.lerp(0.56, 0.045, m),   // ice blue -> ember
    THREE.MathUtils.lerp(0.60, 0.95, m),
    THREE.MathUtils.lerp(0.32, 0.50, m)
  );
  cubeMat.emissiveIntensity = 0.55 + m * 0.7;
    cubeMat.roughness = 0.16 + m * 0.5;
    cubeMat.transmission = 0.55 - m * 0.4;
    puddle.material.opacity = m * 0.5;
    puddle.scale.setScalar(0.5 + m * 1.5);
  }

  // --- placement ---
  const t = place(cubeGroup, dist, 1.7);
  // He rides the line you must not fall behind: LEAD seconds clear of the melt.
  place(profIce, hot + LEAD * PACE, 1.7);
  profIce.rotation.y -= dt * 0.5;
  iceGlow.position.copy(profIce.position).setY(profIce.position.y + 1.5);
  lavaUniforms.time.value = now / 1000;
  // The heat still comes from behind, it just is not drawn - the glow marks it.
  glow.position.copy(curve.getPointAt((((hot / LAP) % 1) + 1) % 1)).setY(4);

  // Chase camera, pulled back with speed - the same fix that shipped to main.
  const speedK = over ? 0 : (eased ? 0.35 : 1);
  const ahead = curve.getPointAt(((t + 0.012) % 1 + 1) % 1);
  const behind = curve.getPointAt(((t - 0.028 - speedK * 0.012) % 1 + 1) % 1);
  camPos.set(behind.x, behind.y + 9 + speedK * 2.4, behind.z);
  camera.position.lerp(camPos, 1 - Math.exp(-4 * dt));
  camera.lookAt(tmp.set(ahead.x, ahead.y + 1.5, ahead.z));

  renderer.render(scene, camera);
}

function size() {
  const r = canvas.getBoundingClientRect();
  renderer.setSize(r.width, r.height, false);
  camera.aspect = r.width / Math.max(1, r.height);
  camera.updateProjectionMatrix();
}
addEventListener('resize', size);
new ResizeObserver(size).observe(canvas);

reset();
size();
requestAnimationFrame(frame);
