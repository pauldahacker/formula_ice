// An ink hull: a shape pushed out along its normals, to be drawn inside out in ink
// behind the shape itself (hatparts.ts INK). That is the whole cartoon outline.
import * as THREE from 'three';

/** `geometry` pushed out by `w`. Normals are averaged per POSITION: flat-shaded and merged shapes split theirs, and a hull pushed along split normals opens at every edge. `flip`: the shape's triangles face inward. */
export function hullOf(geometry: THREE.BufferGeometry, w: number, flip = false): THREE.BufferGeometry {
  const pos = geometry.attributes.position as THREE.BufferAttribute;
  const index = geometry.index ? Array.from(geometry.index.array) : Array.from({ length: pos.count }, (_, i) => i);
  const key = (i: number) => `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`;
  const sums = new Map<string, THREE.Vector3>();
  const [a, b, c, n] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let t = 0; t < index.length; t += 3) {
    a.fromBufferAttribute(pos, index[t]);
    b.fromBufferAttribute(pos, index[t + 1]).sub(a);
    c.fromBufferAttribute(pos, index[t + 2]).sub(a);
    n.crossVectors(b, c); // its length is the face's area: big faces weigh more
    for (let k = 0; k < 3; k++) {
      const id = key(index[t + k]);
      sums.set(id, (sums.get(id) ?? new THREE.Vector3()).add(n));
    }
  }
  const out = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    n.copy(sums.get(key(i)) ?? n.set(0, 0, 0)).normalize().multiplyScalar(flip ? -w : w);
    out.set([pos.getX(i) + n.x, pos.getY(i) + n.y, pos.getZ(i) + n.z], i * 3);
  }
  if (flip) for (let t = 0; t < index.length; t += 3) [index[t + 1], index[t + 2]] = [index[t + 2], index[t + 1]];
  const hull = new THREE.BufferGeometry();
  hull.setAttribute('position', new THREE.BufferAttribute(out, 3));
  hull.setIndex(index);
  return hull;
}
