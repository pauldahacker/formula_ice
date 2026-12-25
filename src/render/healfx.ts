// ICE COMING BACK, SEEN ON THE CUBE (Paul, 2026-12-22: "perhaps add a mint glow on the cube whenever it regenerates health? or
// maybe green "+" signs surrounding the cube? show me previews"). A close call or a paid drift gives ice back, and only the
// bar at the bottom said so. `?heal=a` the glow, `?heal=b` the plus signs, `?heal=c` both; NONE UNTIL HE PICKS. It rides with
// the cube: at 80 m/s anything left where it was made is behind the camera at once. Strictly cosmetic.
import * as THREE from 'three';
import { PLAYER_SIZE } from '../core/constants';
import { UNDER_BLOOM } from './cubecut';

const GLOW_S = 0.7, PLUS_S = 0.9; // seconds each lasts
// THE SIGNS CLIMB ON BOTH SIDES OF THE CUBE, never over its middle: in a ring round it they stood on the blade ahead, and on
// the coins' tag (ui/cointag.ts).
const SIDE_M = 0.78, RISE_M = 1.15, PLUS_M = 0.34; // how far out, how far they climb, how big
// Each sign's own place: metres further out, higher, how big, and seconds later. Even ones left, odd ones right.
const PLACE = [[0, 0.1, 1, 0], [0.12, 0.35, 0.9, 0.03], [0.5, 0.42, 0.7, 0.05], [0.55, -0.05, 0.75, 0.1], [0.2, -0.3, 0.85, 0.14], [0.02, -0.2, 1, 0.18], [0.75, -0.02, 0.6, 0.22], [0.4, 0.75, 0.65, 0.08]];
const MINT = new THREE.Color(0x4dffa6).multiplyScalar(UNDER_BLOOM + 0.2); // under the bloom, or it is a lamp

const drawn = (size: number, paint: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture => {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  paint(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
};
const halo = () => drawn(128, (g) => {
  const f = g.createRadialGradient(64, 64, 8, 64, 64, 64);
  for (const [at, a] of [[0, 1], [0.4, 0.75], [0.7, 0.25], [1, 0]]) f.addColorStop(at, `rgba(255,255,255,${a})`);
  g.fillStyle = f;
  g.fillRect(0, 0, 128, 128);
});
const plus = () => drawn(64, (g) => { // the ink line round it, as on everything the cube wears
  const cross = (arm: number, half: number) => { g.fillRect(32 - arm, 32 - half, arm * 2, half * 2); g.fillRect(32 - half, 32 - arm, half * 2, arm * 2); };
  g.fillStyle = '#0c2418';
  cross(30, 14);
  g.fillStyle = '#6cff9e';
  cross(24, 8);
});

export type Heal = { go(): void; frame(player: THREE.Object3D, size: number, dt: number): void; reset(): void; /** For a still: held this many seconds in. */ hold: number | null };

export function createHeal(scene: THREE.Scene): Heal {
  const look = new URLSearchParams(location.search).get('heal') ?? '';
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const glows = look === 'a' || look === 'c', signs = look === 'b' || look === 'c';
  const air = new THREE.Sprite(new THREE.SpriteMaterial({ map: glows ? halo() : null, color: MINT, transparent: true, depthWrite: false, fog: false }));
  const skin = new THREE.MeshBasicMaterial({ color: MINT, transparent: true, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  // Its light on the road: without it the halo ended in a straight line where the road begins.
  const pool = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: air.material.map, color: MINT, transparent: true, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
  let coat: THREE.Mesh | null = null;
  const face = signs ? plus() : null;
  const ring = Array.from({ length: signs ? PLACE.length : 0 }, () => new THREE.Sprite(new THREE.SpriteMaterial({ map: face, color: new THREE.Color().setScalar(0.9), transparent: true, depthWrite: false, fog: false })));
  for (const o of [air, pool, ...ring]) (o.visible = false), (o.frustumCulled = false);
  scene.add(air, ...ring);
  let t = Infinity;
  const heal: Heal = {
    hold: null,
    go() { t = 0; },
    reset() { t = Infinity; },
    frame(player, size, dt) {
      t = heal.hold ?? t + dt;
      const k = t < 0.08 ? t / 0.08 : Math.max(0, 1 - (t - 0.08) / (GLOW_S - 0.08)) ** 1.4; // up at once, then away
      air.visible = pool.visible = glows && k > 0;
      if (coat) coat.visible = air.visible;
      if (air.visible) {
        const body = player.userData.body as THREE.Mesh;
        if (!coat) { // on the body, so it is cut and shrinks with it; made from it, and melting with it (render/melt.ts morphs that geometry)
          coat = new THREE.Mesh(body.geometry, skin);
          coat.morphTargetInfluences = body.morphTargetInfluences;
          coat.layers.mask = body.layers.mask;
          body.add(coat);
          player.add(pool); // it lies on the road, so it leans with the cube
        }
        air.position.copy(player.position);
        air.scale.setScalar((2.7 + 0.7 * Math.min(1, t / GLOW_S)) * size);
        pool.position.y = 0.05 - PLAYER_SIZE / 2 * size;
        pool.scale.setScalar(air.scale.x * 1.15);
        air.material.opacity = k;
        pool.material.opacity = 0.8 * k;
        skin.opacity = 0.5 * k;
      }
      ring.forEach((s, i) => {
        const [far, high, big, late] = PLACE[i], age = (t - late) / PLUS_S, side = i % 2 ? 1 : -1;
        s.visible = age > 0 && age < 1;
        if (!s.visible) return;
        const up = calm ? 0.4 : 1 - (1 - age) ** 2, out = side * (SIDE_M + far + 0.15 * up) * (0.6 + 0.4 * size), h = player.rotation.y;
        s.position.set(player.position.x + Math.cos(h) * out, player.position.y - 0.35 + RISE_M * up + high, player.position.z - Math.sin(h) * out);
        s.scale.setScalar(PLUS_M * Math.min(1, age / 0.15) * big);
        s.material.opacity = age < 0.6 ? 1 : 1 - (age - 0.6) / 0.4;
      });
    },
  };
  return heal;
}
