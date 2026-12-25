// The coins on the endless road, as things to see (sim/endlesscoins.ts says where): THE GAME'S OWN COIN (src/assets/coin.svg,
// scripts/makemedals.mjs), its golds, its rim, its diamond and its ink line, stood on edge and turning, a wave down the
// line. A taken one is gone at once: the tag over the cube says it
// was won (ui/cointag.ts). Unlit on purpose: seven worlds and an abyss light the road,
// and a coin has to be a coin in all of them; the golds are held under the bloom. Seen in stills only.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { LAST_WORTH, type Coin } from '../sim/endlesscoins';

const R = 0.85, THICK = 0.24, INK = 0.08, STANDS = 1.15; // metres; how high its middle is over the road
const TURN = 2.8; // radians a second
const HELD = 0.86; // the golds at this share of the drawing's: at full they shone

// Rim, face, ring, inner face, diamond's edge, diamond. The one that closes a line is worth the most and is PURPLE (Paul).
const GOLD = [0xd98a0c, 0xffc21f, 0x5f3200, 0xffa90f, 0x5f3200, 0xfff0a0], PURPLE = [0x5a1cb8, 0xa64dff, 0x2a0a56, 0x7f2be6, 0x2a0a56, 0xf3deff];
function coinGeometry(paint: number[]): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, hex: number) => {
    const c = new THREE.Color(hex).multiplyScalar(HELD), n = g.attributes.position.count;
    g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [c.r, c.g, c.b]).flat(), 3));
    parts.push(g);
  };
  add(new THREE.CylinderGeometry(R, R, THICK, 28, 1, true).rotateX(Math.PI / 2), paint[0]);
  for (const face of [0, Math.PI]) {
    const disc = (r: number, up: number, hex: number, sides = 28) => add(new THREE.CircleGeometry(r, sides).translate(0, 0, THICK / 2 + up).rotateY(face), hex);
    disc(R, 0, paint[1]);
    disc(R * 0.78, 0.006, paint[2]);
    disc(R * 0.72, 0.012, paint[3]);
    disc(R * 0.44, 0.018, paint[4], 4);
    disc(R * 0.36, 0.024, paint[5], 4);
  }
  return mergeGeometries(parts);
}

export type RoadCoins = { show(coins: Coin[]): void; frame(): void };

export function createRoadCoins(scene: THREE.Scene, most = 260): RoadCoins {
  const [body, five] = [GOLD, PURPLE].map((paint) => new THREE.InstancedMesh(coinGeometry(paint), new THREE.MeshBasicMaterial({ vertexColors: true }), most));
  const ink = new THREE.InstancedMesh(new THREE.CylinderGeometry(R + INK, R + INK, THICK + INK * 2, 28).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x2a1600, side: THREE.BackSide }), most);
  for (const m of [body, five, ink]) (m.frustumCulled = false), (m.count = 0), (m.name = 'coins'), scene.add(m);
  let list: Coin[] = [];
  const m = new THREE.Matrix4(), at = new THREE.Vector3(), turn = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0);
  return {
    show(coins) { list = coins.slice(0, most); },
    frame() {
      const now = performance.now();
      body.count = five.count = ink.count = 0;
      list.forEach((c, i) => {
        if (c.taken) return;
        turn.setFromAxisAngle(up, Math.atan2(c.tx, c.tz) + (now / 1000) * TURN - i * 0.5);
        m.compose(at.set(c.x, c.y + STANDS, c.z), turn, one);
        for (const mesh of [c.worth === LAST_WORTH ? five : body, ink]) mesh.setMatrixAt(mesh.count++, m);
      });
      for (const mesh of [body, five, ink]) mesh.instanceMatrix.needsUpdate = true;
    },
  };
}
