// Liquid lava: one large plane the whole world sits in, so the low ground reads
// as molten pools and the terrain becomes rock standing out of it.
//
// This is a SURFACE, not a texture baked into the landscape. An earlier version
// tinted the terrain's own baked texture with a lava ramp; it looked like
// painted rock, because the thing that makes lava read as liquid is that it
// MOVES. Here the surface is displaced by two scrolling noise fields reading
// through each other, which is the classic trick and the reason it churns rather
// than slides.
//
// Both noise fields are generated on a canvas at load - no texture files ship.
import * as THREE from 'three';

// Value noise with a few octaves, tiling, as a canvas texture.
function noiseTexture(size: number, octaves: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const layers: { n: number; g: Float32Array }[] = [];
  for (let o = 0; o < octaves; o++) {
    const n = 4 << o;
    const g = new Float32Array(n * n);
    for (let i = 0; i < g.length; i++) g[i] = Math.random();
    layers.push({ n, g });
  }
  const at = (l: { n: number; g: Float32Array }, x: number, y: number) =>
    l.g[(((y % l.n) + l.n) % l.n) * l.n + (((x % l.n) + l.n) % l.n)];
  const smooth = (t: number) => t * t * (3 - 2 * t);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let v = 0;
      let amp = 0.5;
      let tot = 0;
      for (const l of layers) {
        const fx = (x / size) * l.n;
        const fy = (y / size) * l.n;
        const x0 = Math.floor(fx);
        const y0 = Math.floor(fy);
        const tx = smooth(fx - x0);
        const ty = smooth(fy - y0);
        const a = at(l, x0, y0);
        const b = at(l, x0 + 1, y0);
        const cc = at(l, x0, y0 + 1);
        const d = at(l, x0 + 1, y0 + 1);
        const top = a + (b - a) * tx;
        const bot = cc + (d - cc) * tx;
        v += (top + (bot - top) * ty) * amp;
        tot += amp;
        amp *= 0.5;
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

export type Lava = { update(seconds: number): void };

export function createLava(scene: THREE.Scene, size: number, level: number): Lava {
  // A material declaring fog: true and including the fog chunks must ALSO carry
  // the fog uniforms, or three.js throws on the first render when it tries to
  // refresh them.
  const uniforms = Object.assign(THREE.UniformsUtils.clone(THREE.UniformsLib.fog), {
    time: { value: 0 },
    cloud: { value: noiseTexture(256, 5) },
    tile: { value: noiseTexture(256, 4) },
  });

  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(size, size, 1, 1),
    new THREE.ShaderMaterial({
      uniforms,
      fog: true,
      vertexShader: `
        varying vec2 vUv;
        #include <fog_pars_vertex>
        void main() {
          // Tiled hard, so the molten cells are road-scale rather than one
          // enormous smear across the whole plain.
          vUv = uv * 62.0;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: `
        uniform float time;
        uniform sampler2D cloud;
        uniform sampler2D tile;
        varying vec2 vUv;
        #include <fog_pars_fragment>
        void main() {
          vec2 warp = vUv;
          // The DIFFERENCE of two scrolling lookups becomes an offset, and the
          // lava field is read through it. That displacement is what makes the
          // surface churn instead of slide - a straight scroll reads as a
          // moving photograph.
          vec4 n1 = texture2D(cloud, warp * 0.55 + vec2(time * 0.013, time * 0.009));
          vec4 n2 = texture2D(cloud, warp * 0.90 - vec2(time * 0.008, time * 0.017));
          vec2 off = vec2(n1.r - n2.r) * 0.30;
          float v = texture2D(tile, warp * 0.42 + off + vec2(0.0, time * 0.006)).r;
          v = pow(clamp(v, 0.0, 1.0), 1.6);
          // The reference's second displaced lookup, the one that does the
          // brightening, kept separate from the one that picks the colour.
          float p = texture2D(cloud, warp * 0.70 + off * 1.4 + vec2(time * 0.010, -time * 0.007)).r;
          // HOW HARD IT BURNS. This was 0.35 + p * 1.15, which drove the red
          // channel to 3.17 at a peak - past the spill threshold of 2.0, so the
          // hottest lava went white, and past the bloom pass's 0.7 luminance, so it
          // glowed as well. A molten sheet that is white and blooming everywhere
          // has no hot spots left to read; it is just a bright floor. At this range
          // the peak lands at 1.55 red, which still clips to full red on screen but
          // never spills and never blooms.
          p = 0.30 + p * 0.72;

          // Follows the reference's STRUCTURE rather than a hand-picked ramp,
          // because that structure is what keeps the hue red.
          //
          //   temp = color * (p * 2) + (color * color - 0.1)
          //   if (temp.r > 1) temp.bg += clamp(temp.r - 2, 0, 100)
          //
          // The red channel saturates ALONE and only spills into green and blue
          // once it passes 2.0, so the surface stays red-orange everywhere and
          // whitens only at genuine peaks. A ramp that interpolates toward a pale
          // colour instead reaches yellow far too early and reads as gold, which
          // is exactly what the previous version did.
          //
          // There is no lavatile.jpg here, so the base colour is built from the
          // noise across a narrow RED-DOMINANT band - deep oxblood to orange,
          // never past it. All the brightness comes from the maths below.
          //
          // The band was (0.36,0.045,0.012) -> (0.85,0.22,0.025), which put even
          // the COLDEST lava at 1.22 red - above full brightness, so the troughs
          // were as saturated as the veins and the surface read as one flat sheet.
          // Dropped here so the range on screen is 0.12 to 1.55 instead of 1.22 to
          // 3.17: the hollows go back to dark crust and the churn becomes visible.
          vec3 base = mix(vec3(0.26, 0.032, 0.009), vec3(0.62, 0.16, 0.02), v);

          vec3 col = base * (p * 2.0) + (base * base - 0.1);
          // The spill, in the same order and with the same thresholds.
          if (col.r > 1.0) { col.gb += clamp(col.r - 2.0, 0.0, 100.0); }
          if (col.g > 1.0) { col.rb += col.g - 1.0; }
          if (col.b > 1.0) { col.rg += col.b - 1.0; }
          col = max(col, vec3(0.0));
          gl_FragColor = vec4(col, 1.0);
          #include <fog_fragment>
        }`,
    })
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = level;
  // Drawn before the terrain so rock standing in it wins the depth test cleanly.
  mesh.renderOrder = -1;
  scene.add(mesh);

  return {
    update(seconds) {
      uniforms.time.value = seconds;
    },
  };
}
