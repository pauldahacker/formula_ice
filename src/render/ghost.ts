import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import {
  PLAYER_SIZE,
  PHYSICS_TIMESTEP,
  BODY_TILT_SMOOTHING,
  SLIP_PEAK_DEG,
  DRIFT_SLIP_PEAK_SCALE,
} from '../core/constants';
import { orientBodyToSurface } from './cube';
import type { PlayerState } from '../sim/player';
import { fitToRoad } from './wallfit';
import { surfaceNormal, followTrackIndex } from '../sim/track';
import { createCubeEffects } from './effects';
import { MELT_SHRINK } from './meltshape';
import type { Mover } from './effects';
import type { MapSystem } from '../sim/map';

// Ghost of the best lap. One frame is captured per physics step, so a
// recording is exactly as deterministic as the sim itself: replaying frame
// [lapStep] always shows where the best run was at the same point on the
// clock, on any machine and at any render rate (the same interpolation
// alpha the player rendering uses smooths between steps).
//
// Recordings are session-only for now - nothing is persisted or uploaded.
// A lap at 120 steps/second is ~4 numbers per step, so even minutes-long
// laps stay tiny in memory.

export type GhostFrame = { x: number; y: number; z: number; heading: number };
export type GhostRecording = { frames: GhostFrame[] };

export type GhostRecorder = {
  reset(): void;
  capture(state: PlayerState): void;
  takeRecording(): GhostRecording;
};

export function createGhostRecorder(): GhostRecorder {
  let frames: GhostFrame[] = [];
  return {
    reset() {
      frames = [];
    },
    capture(state: PlayerState) {
      frames.push({ x: state.x, y: state.y, z: state.z, heading: state.heading });
    },
    takeRecording(): GhostRecording {
      return { frames: frames.slice() };
    },
  };
}

export type Ghost = {
  // Start replaying this recording (called at the start of each lap).
  show(recording: GhostRecording): void;
  swap(recording: GhostRecording): void; // another recording, identical up to this step: trail and hint carry on (sim/rival.ts)
  hide(): void;
  // Move the ghost to the current lap position; alpha is the render
  // interpolation factor between physics steps, same as the player's.
  sync(mapSystem: MapSystem, lapStep: number, alpha: number, delta: number, ox?: number, oz?: number): void; // ox, oz: pushed off its recording (sim/solidpack.ts)
  // Replay speed. 1 is the lap as driven; below 1 stretches it over more of the
  // player's clock, which is how an eased trainer is slowed without re-recording
  // (trainer.ts). Survives show()/hide() - it is a property of the recording
  // being replayed, not of one appearance.
  setRate(rate: number): void;
  setMelt(melt: number): void; // 0..1: a race opponent shrinks as the player does (melt.ts), base planted. Cosmetic.
  // World point just above the cube for a floating name tag, or null when the
  // ghost isn't visible (so the tag hides with it).
  anchor(): THREE.Vector3 | null;
};
// Defaults to the blue "own best" apparition; pass a style for a second,
// visually distinct ghost (e.g. the pink leaderboard rival).
/** `opacity`: time trial's ghosts are a hint at 0.45; a race's rivals are cubes you are fighting: 1, opaque (main.ts). */
export type GhostStyle = { bodyColor?: number; trailColor?: number; opacity?: number };

export function createGhost(scene: THREE.Scene, style: GhostStyle = {}): Ghost {
  // Blue, matching the "you" rows on the boards. The confusion this caused the
  // first time was the TRAIL, not the body: at 0.4 drift opacity against the
  // player's own 0.45 blue trail (0x3E84BD), two near-equal blue ribbons ran
  // down the same road. The body reads fine once the trail stops competing -
  // see trailDriftOpacity below. Warm was tried twice and rejected: gold
  // collides with the gold medal chip, and amber at hue 30 deg sits between
  // bronze (22) and gold (42) and reads as both.
  // Replay speed, see setRate. Held here so it outlives any single show().
  let rate = 1;
  const bodyColor = style.bodyColor ?? 0x5b8cff;
  const trailColorHex = style.trailColor ?? 0x9db8ff;
  // Same rounded silhouette as the player, but a clean translucent apparition -
  // no frost/core/bubbles, which only muddy a see-through object. A wrapper
  // carries the yaw; the body child tilts onto the surface, exactly like the
  // player, so the ghost banks and climbs accurately.
  const wrapper = new THREE.Object3D();
  const geometry = new RoundedBoxGeometry(PLAYER_SIZE, PLAYER_SIZE, PLAYER_SIZE, 2, PLAYER_SIZE * 0.15);
  const material = new THREE.MeshStandardMaterial({
    color: bodyColor,
    transparent: (style.opacity ?? 0.45) < 1, // a race's cubes are opaque, and lit a little from within so the dim cube lights do not leave them dull
    opacity: style.opacity ?? 0.45, emissive: (style.opacity ?? 0.45) < 1 ? 0 : bodyColor, emissiveIntensity: 0.3,
    depthWrite: (style.opacity ?? 0.45) >= 1, // a translucent one never occludes the world or the player
    flatShading: true,
  });
  const body = new THREE.Mesh(geometry, material);
  wrapper.add(body);
  wrapper.visible = false;
  scene.add(wrapper);
  // Melt trail, no shadow (a solid shadow under a translucent ghost reads
  // oddly). Its velocity is synthesized from the recorded frames.
  const trail = createCubeEffects(scene, {
    shadow: false,
    trailColor: new THREE.Color(trailColorHex),
    trailOpacity: 0.05, // fainter than the player's trail
    // Their drift line still reads, but at roughly half the player's 0.45 it
    // can no longer be mistaken for your own - both trails are blue, and at 0.4
    // the two were near-equal ribbons on the same road.
    trailDriftOpacity: 0.22,
    trailLife: 0.6, // and shorter (points fade sooner)
  });
  const ghostNormal = new THREE.Vector3();
  const anchorVec = new THREE.Vector3();
  const mover: Mover = { vx: 0, vz: 0, isSliding: false };
  let ghostHint = 0;
  let recording: GhostRecording | null = null;

  return {
    anchor(): THREE.Vector3 | null {
      if (!wrapper.visible) return null;
      return anchorVec.copy(wrapper.position).setY(wrapper.position.y + PLAYER_SIZE);
    },
    show(rec: GhostRecording) {
      recording = rec;
      wrapper.visible = rec.frames.length > 0;
      ghostHint = 0;
      trail.reset();
    },
    swap(rec: GhostRecording) { recording = rec; },
    hide() {
      recording = null;
      wrapper.visible = false;
      trail.reset();
    },
    setRate(r: number) {
      rate = Number.isFinite(r) && r > 0 ? r : 1;
    },
    setMelt(melt: number) {
      const m = Math.min(1, Math.max(0, melt));
      body.scale.setScalar(1 - m * MELT_SHRINK);
      body.position.y = (-m * MELT_SHRINK * PLAYER_SIZE) / 2;
    },
    sync(mapSystem: MapSystem, lapStep: number, alpha: number, delta: number, ox = 0, oz = 0) {
      if (!recording || !wrapper.visible) return;
      const frames = recording.frames;
      // Where in the recording this step lands. alpha is folded in BEFORE the
      // scaling rather than used as the interpolation factor afterwards: at a
      // rate below 1 a whole player step is a fraction of a recorded one, so the
      // fraction has to come out of the scaled position or the ghost advances in
      // visible stairs instead of gliding.
      const pos = (lapStep + Math.min(Math.max(alpha, 0), 1)) * rate;
      // Ghost has run out its recording (it finished): if we're slower we
      // haven't crossed yet, so hide it rather than let it loiter at the line.
      // show() re-reveals it at the next lap's start.
      if (pos >= frames.length) {
        wrapper.visible = false;
        trail.reset();
        return;
      }
      const i = Math.min(Math.floor(pos), frames.length - 1);
      const j = Math.min(i + 1, frames.length - 1);
      const a = frames[i];
      const b = frames[j];
      const t = i === j ? 0 : pos - i;
      wrapper.position.set(a.x + (b.x - a.x) * t + ox, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t + oz);
      wrapper.rotation.set(0, a.heading + (b.heading - a.heading) * t, 0);

      // Tilt onto the surface, using a local hint so it never disturbs the physics query.
      const track = mapSystem.builtTrack;
      ghostHint = followTrackIndex(track, wrapper.position.x, wrapper.position.z, ghostHint);
      fitToRoad(wrapper.position, wrapper.rotation.y, track, ghostHint); // recordings sank into the walls too
      ghostNormal.copy(surfaceNormal(track, ghostHint, wrapper.position.x, wrapper.position.z));
      orientBodyToSurface(body, wrapper.rotation.y, ghostNormal, 1 - Math.exp(-BODY_TILT_SMOOTHING * delta));

      // Trail: velocity from the two frames being interpolated (zero at the end, where i === j, so the trail stops).
      // Scaled by rate: the gap between two recorded frames is now covered in
      // 1/rate of a physics step, so the ghost is genuinely moving that much
      // slower. Without this the trail (and the drift test below it, which reads
      // the same vector) would describe the lap as it was driven rather than as
      // it is being replayed - a slowed ghost throwing full-speed spray.
      mover.vx = ((b.x - a.x) * rate) / PHYSICS_TIMESTEP;
      mover.vz = ((b.z - a.z) * rate) / PHYSICS_TIMESTEP;
      // Recordings store no drift flag, so recover it the way the sim defines a
      // slide: the angle between where the ghost points and where it moves,
      // past the same threshold that sustains the player's slide.
      const h = wrapper.rotation.y;
      const vForward = mover.vx * -Math.sin(h) + mover.vz * -Math.cos(h);
      const vLateral = mover.vx * Math.cos(h) + mover.vz * -Math.sin(h);
      const slipDeg = Math.atan2(Math.abs(vLateral), Math.abs(vForward)) * (180 / Math.PI);
      mover.isSliding = slipDeg > SLIP_PEAK_DEG * DRIFT_SLIP_PEAK_SCALE;
      trail.update(wrapper, mover, mapSystem, delta);
    },
  };
}
