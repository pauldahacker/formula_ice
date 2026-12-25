// GOING UNDER: what the world does while the cube is inside a dark tunnel (render/roadtunnel.ts,
// Paul 2026-12-19: "a more underwater feel inside the tunnel, like in the abysses"). The tube's
// walls are painted deep water by its shader; but the road, the cube and the blades inside it
// stayed in full daylight, and the far end of the tube faded to the colour of the SKY. So for
// the draw alone: the fog becomes deep water and closes in, and EVERY light goes down, the cube's own
// pair included (lights are the whole scene's: left on, they lit the road as before; the cube
// still shows, half its colour is its own glow). Put back after the draw, so
// nothing else in the game ever reads the changed values.
import * as THREE from 'three';

const DEEP = new THREE.Color(0x021523), NEAR = 14, FAR = 210, DIM = 0.72;

export type Abyss = { enter(scene: THREE.Scene, depth: number): void; leave(scene: THREE.Scene): void };

export function createAbyss(): Abyss {
  const kept = { color: new THREE.Color(), near: 0, far: 0, on: false };
  let lights: { light: THREE.Light; was: number }[] | null = null;
  return {
    enter(scene, depth) {
      const fog = scene.fog as THREE.Fog | null;
      if (depth <= 0 || !fog) return;
      if (!lights) { lights = []; scene.traverse((o) => { if ((o as THREE.Light).isLight) lights!.push({ light: o as THREE.Light, was: 0 }); }); }
      Object.assign(kept, { near: fog.near, far: fog.far, on: true });
      kept.color.copy(fog.color);
      fog.color.lerp(DEEP, depth);
      fog.near += (NEAR - fog.near) * depth;
      fog.far += (FAR - fog.far) * depth;
      for (const l of lights) { l.was = l.light.intensity; l.light.intensity *= 1 - DIM * depth; }
    },
    leave(scene) {
      const fog = scene.fog as THREE.Fog | null;
      if (!kept.on || !fog) return;
      kept.on = false;
      fog.color.copy(kept.color);
      fog.near = kept.near;
      fog.far = kept.far;
      for (const l of lights ?? []) l.light.intensity = l.was;
    },
  };
}
