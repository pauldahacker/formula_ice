// What a melting ice cube leaves behind: a wet streak down the road.
//
// A spreading pool and rising bubbles were tried here and cut - at speed, from a
// chase camera, they read as artefacts stuck under the cube rather than as
// water. The streak is the part that works, because it is the only one the
// camera sees for more than a frame.
//
// Built from the same materials language as the rest of the world - flat-shaded
// facets, additive glow, baked colour rather than lighting - so it reads as part
// of Formula Ice and not as a particle system bolted on.
//
// PURELY COSMETIC. Nothing here is read by the physics; it is driven from the
// melt fraction after the fact, exactly like the drift trail in effects.ts.
import * as THREE from 'three';

const TRAIL_POINTS = 80;
const TRAIL_SPACING = 0.6; // world units of travel between points

export type MeltWater = {
  /** melt 0..1, and where the cube is right now. */
  update(melt: number, x: number, y: number, z: number, dt: number): void;
  reset(): void;
};

export function createMeltWater(scene: THREE.Scene): MeltWater {
  const group = new THREE.Group();
  scene.add(group);

  // --- the wet streak ----------------------------------------------------
  // A ribbon laid down as the cube travels, fading from the tail. Thicker than
  // the drift trail on purpose: this is the thing that has to say "you are
  // losing" from a chase camera that only looks forward.
  const pts: { x: number; y: number; z: number; age: number }[] = [];
  const trailPos = new Float32Array(TRAIL_POINTS * 2 * 3);
  const trailAlpha = new Float32Array(TRAIL_POINTS * 2);
  const trailGeo = new THREE.BufferGeometry();
  trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPos, 3));
  trailGeo.setAttribute('alpha', new THREE.BufferAttribute(trailAlpha, 1));
  const idx: number[] = [];
  for (let i = 0; i < TRAIL_POINTS - 1; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  trailGeo.setIndex(idx);
  trailGeo.setDrawRange(0, 0);
  const trail = new THREE.Mesh(
    trailGeo,
    new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: { tint: { value: new THREE.Color(0x7fd6ff) }, warm: { value: 0 } },
      vertexShader: `attribute float alpha; varying float vA;
        void main(){ vA = alpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `uniform vec3 tint; uniform float warm; varying float vA;
        void main(){
          // Cold meltwater near the tail, warmer where it just left the cube.
          vec3 c = mix(tint, vec3(1.0, 0.72, 0.42), warm * vA);
          gl_FragColor = vec4(c, vA);
        }`,
    })
  );
  trail.frustumCulled = false;
  group.add(trail);

  let t = 0;
  const up = new THREE.Vector3(0, 1, 0);
  const dir = new THREE.Vector3();
  const side = new THREE.Vector3();

  function rebuildTrail(melt: number) {
    const n = pts.length;
    if (n < 2) {
      trailGeo.setDrawRange(0, 0);
      return;
    }
    // Widens as the cube goes, so the streak itself reports the melt, and
    // TAPERS along its length so it reads as water spreading and thinning
    // behind you rather than as a ribbon of fixed width.
    const width = 0.4 + melt * 1.5;
    for (let i = 0; i < n; i++) {
      const p = pts[i];
      const q = pts[Math.min(i + 1, n - 1)];
      dir.set(q.x - p.x, 0, q.z - p.z);
      if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
      const along = i / (n - 1);
      // Fat at the cube, thinning to nothing at the tail, with a slow wobble so
      // the edge is not a dead straight line.
      const taper = Math.pow(along, 0.55) * (1 + Math.sin(along * 9 + t * 1.4) * 0.14);
      side.crossVectors(dir.normalize(), up).normalize().multiplyScalar(width * taper * 0.5);
      trailPos[i * 6] = p.x - side.x;
      trailPos[i * 6 + 1] = p.y;
      trailPos[i * 6 + 2] = p.z - side.z;
      trailPos[i * 6 + 3] = p.x + side.x;
      trailPos[i * 6 + 4] = p.y;
      trailPos[i * 6 + 5] = p.z + side.z;
      // Newest end brightest, tail fading out.
      const a = along * (1 - p.age) * (0.3 + melt * 0.8);
      trailAlpha[i * 2] = a;
      trailAlpha[i * 2 + 1] = a;
    }
    trailGeo.attributes.position.needsUpdate = true;
    trailGeo.attributes.alpha.needsUpdate = true;
    trailGeo.setDrawRange(0, (n - 1) * 6);
  }

  return {
    update(melt, x, y, z, dt) {
      t += dt;
      group.visible = melt > 0.01;
      if (!group.visible) return;

      // Lay the streak down at a fixed spacing so it does not bunch when slow.
      const last = pts[pts.length - 1];
      if (!last || Math.hypot(x - last.x, z - last.z) > TRAIL_SPACING) {
        pts.push({ x, y: y + 0.02, z, age: 0 });
        if (pts.length > TRAIL_POINTS) pts.shift();
      }
      for (const p of pts) p.age = Math.min(1, p.age + dt * 0.45);
      while (pts.length && pts[0].age >= 1) pts.shift();
      (trail.material as THREE.ShaderMaterial).uniforms.warm.value = melt;
      rebuildTrail(melt);
    },

    reset() {
      pts.length = 0;
      trailGeo.setDrawRange(0, 0);
      group.visible = false;
    },
  };
}
