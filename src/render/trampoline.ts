// THE GIANT JELLYFISH of the secret behind the start line (sim/jellyleap.ts): the sky's own jellyfish (render/jellyfish.ts)
// at eighteen metres round, its crown leaning toward the road, bent on the processor every frame: pushed in where the cube is,
// swelling round the rim as it is, and ringing like a struck drum once it has let go. Not see-through like the sky's: what
// the cube sinks into has to be seen giving way.
import * as THREE from 'three';
import { jellyBell, jellyBody } from './jellyfish';
import { liquid } from './liquid';
import { JELLY_R, type Leap } from '../sim/jellyleap';

const PIT = 0.4, BELL = 0xe0709f, BODY = 0xc4a4ee; // the pit's width, of the radius; both colours under the bloom

export function createTrampoline(): { group: THREE.Group; bend(l: Leap): void } {
  const group = new THREE.Group(), geo = jellyBell(72, 40), at = geo.getAttribute('position') as THREE.BufferAttribute, rest = Float32Array.from(at.array);
  const bell = new THREE.Mesh(geo, liquid({ rim: 0.55, always: true }, { color: BELL, side: THREE.DoubleSide, transparent: true, opacity: 0.66, vertexColors: true }));
  const body = new THREE.Mesh(jellyBody(), liquid({ sway: 0.03, always: true }, { color: BODY, side: THREE.DoubleSide }));
  const tint = new THREE.BufferAttribute(new Float32Array(at.count * 3).fill(1), 3); // the pit goes darker the deeper it is, or a hole in something pink and see-through is not seen
  geo.setAttribute('color', tint);
  for (const m of [body, bell]) { m.frustumCulled = false; m.name = 'roadscenery'; group.add(m); }
  group.scale.setScalar(JELLY_R);
  group.visible = false;
  return {
    group,
    bend(l) {
      const push = l.dent / JELLY_R, swell = push * 0.32, ring = l.rung < 0 ? 0 : Math.exp(-2.6 * l.rung);
      for (let i = 0; i < at.count; i++) {
        const x = rest[i * 3], y = rest[i * 3 + 1], z = rest[i * 3 + 2], r = Math.hypot(x, z);
        const pit = push * Math.exp(-((r / PIT) ** 2)), wave = ring * 0.11 * Math.sin(l.rung * 17 - r * 7) * (1 - r * 0.5), wide = 1 + swell * (1 - Math.max(0, y)) + ring * 0.05 * Math.sin(l.rung * 17 + 2);
        const shade = 1 - 0.75 * Math.min(1, pit * 1.7);
        tint.setXYZ(i, shade, shade * shade, shade);
        at.setXYZ(i, x * wide, y - pit - swell * 0.4 * Math.max(0, y) + wave, z * wide);
      }
      at.needsUpdate = tint.needsUpdate = true;
      geo.computeVertexNormals();
      body.scale.set(1 + swell, 1 - push * 0.25, 1 + swell);
      body.position.y = -push * 0.8; // the stomach is pushed down ahead of the cube
    },
  };
}
