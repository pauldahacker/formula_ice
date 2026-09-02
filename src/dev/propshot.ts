// Prop mockup renderer, dev-only: the props from render/props.ts on a simple
// palette-lit ground, rendered ON DEMAND (no rAF, cubeshot's trick) so a still
// can be pulled from a hidden tab via window.__propshot('ice' | 'ember').
// Throwaway judging harness for the decor work - not a build input.
import * as THREE from 'three';
import { buildCactus } from '../render/props';
import { buildIgloo } from '../render/igloo';
import { createPlayerObject } from '../render/cube';
import { ICE, EMBER } from '../render/palette';

const W = 960;
const H = 540;

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(W, H);
document.body.style.margin = '0';
document.body.appendChild(renderer.domElement);

function shoot(mode: 'ice' | 'ember'): string {
  const p = mode === 'ice' ? ICE : EMBER;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(p.background);
  scene.fog = new THREE.Fog(p.fog, 30, 90);
  scene.add(new THREE.AmbientLight(p.ambient, p.ambientIntensity));
  const sun = new THREE.DirectionalLight(p.sun, 1);
  sun.position.set(1, 1, 1);
  scene.add(sun);
  // Ground: flat, in the terrain's shadow-side colour - close enough to judge
  // how the props sit against the world's palette.
  const [r, g, b] = p.terrainBase;
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(200, 200),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(r / 255, g / 255, b / 255).multiplyScalar(1.35) })
  );
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);

  if (mode === 'ice') {
    const igloo = buildIgloo();
    igloo.position.set(-2.2, -0.15, 0);
    igloo.rotation.y = 0.9;
    scene.add(igloo);
    const parked = createPlayerObject();
    parked.traverse((o) => o.layers.set(0));
    parked.position.set(0.6, 0.5, 2.2);
    parked.rotation.y = 0.7;
    scene.add(parked);
  } else {
    // Three sizes, per Paul: way bigger and smaller ones too.
    for (const [x, z, scale, rot] of [
      [-3.2, -1.5, 2.1, 0.4],
      [0.8, 0.5, 1, 0],
      [3.0, -0.5, 0.45, 2.1],
    ]) {
      const cactus = buildCactus();
      cactus.position.set(x, 0, z);
      cactus.rotation.y = rot;
      cactus.scale.setScalar(scale);
      scene.add(cactus);
    }
  }

  const camera = new THREE.PerspectiveCamera(55, W / H, 0.1, 200);
  camera.position.set(2.5, 1.6, 7.5);
  camera.lookAt(-0.5, 1.1, 0);
  renderer.render(scene, camera);
  return renderer.domElement.toDataURL('image/jpeg', 0.85);
}

(window as unknown as { __propshot: (m: 'ice' | 'ember') => string }).__propshot = shoot;
shoot('ice'); // draw something so the page is not blank
