// The last lap's gate: a chequered flag banner over the net and a chequered
// stripe across the road, shown only once the player is on the final lap of a
// melt race, so the line that ENDS the race looks nothing like the ones that
// only count a lap. Built on the same gate sample and basis as the net in
// world.ts, so it sits exactly on it.
import * as THREE from 'three';
import { gateSampleIndex } from '../sim/track';
import type { BuiltTrack } from '../sim/track';
import { nearFade } from './nearfade';

const CELL = 0.5; // metres per chequer
const BANNER_BOTTOM = 2.4; // just above the net (2m) and its posts (2.3m)
const BANNER_H = 1.0;
const STRIPE_DEPTH = 1.5;

function chequer(cols: number, rows: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = cols * 8;
  c.height = rows * 8;
  const g = c.getContext('2d')!;
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      g.fillStyle = (x + y) % 2 ? '#111111' : '#e8e8e8';
      g.fillRect(x * 8, y * 8, 8, 8);
    }
  const tex = new THREE.CanvasTexture(c);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// `want` says whether the final lap has begun; the banner only APPEARS while the
// gate is out of the camera's view, so crossing into the last lap never shows
// the gate changing behind you (Paul). Hiding is immediate: that happens on a
// restart, which is a cut anyway.
export type FinishBanner = { update(want: boolean, camera: THREE.Camera): void; hide(): void };

export function createFinishBanner(scene: THREE.Scene, track: BuiltTrack): FinishBanner {
  const s = track.samples[gateSampleIndex(track)];
  const right = s.right.clone().normalize();
  const tangent = s.tangent.clone().normalize();
  const normal = new THREE.Vector3().crossVectors(right, tangent).normalize();
  const forward = new THREE.Vector3().crossVectors(right, normal);
  const along = new THREE.Vector3().crossVectors(normal, right);
  const center = new THREE.Vector3(s.x, s.y, s.z);
  const w = s.width;
  const group = new THREE.Group();

  // Upright banner, facing both ways.
  const bannerMat = new THREE.MeshBasicMaterial({
    map: chequer(Math.max(2, Math.round(w / CELL)), Math.round(BANNER_H / CELL)),
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  nearFade(bannerMat, 5, 14);
  const banner = new THREE.Mesh(new THREE.PlaneGeometry(w, BANNER_H), bannerMat);
  banner.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, normal, forward));
  banner.position.copy(center).addScaledVector(normal, BANNER_BOTTOM + BANNER_H / 2);
  group.add(banner);

  // Flat stripe on the road, lifted and offset so it never z-fights the surface.
  const stripeMat = new THREE.MeshBasicMaterial({
    map: chequer(Math.max(2, Math.round(w / CELL)), Math.round(STRIPE_DEPTH / CELL)),
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const stripe = new THREE.Mesh(new THREE.PlaneGeometry(w, STRIPE_DEPTH), stripeMat);
  stripe.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, along, normal));
  stripe.position.copy(center).addScaledVector(normal, 0.04);
  group.add(stripe);

  group.visible = false;
  scene.add(group);
  const probe = new THREE.Vector3();
  const gateTop = center.clone().addScaledVector(normal, BANNER_BOTTOM);
  const onScreen = (camera: THREE.Camera) => {
    // Either end of the banner or the stripe in the frustum counts as seen.
    for (const side of [-0.5, 0, 0.5]) {
      for (const p of [center, gateTop]) {
        probe.copy(p).addScaledVector(right, side * w).project(camera);
        if (probe.z < 1 && Math.abs(probe.x) <= 1.1 && Math.abs(probe.y) <= 1.1) return true;
      }
    }
    return false;
  };
  return {
    update(want, camera) {
      if (!want) group.visible = false;
      else if (!group.visible && !onScreen(camera)) group.visible = true;
    },
    hide() {
      group.visible = false;
    },
  };
}
