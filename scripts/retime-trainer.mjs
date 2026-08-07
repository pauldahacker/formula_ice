// Re-time a Professor Ice lap without driving it again.
//
//   node --experimental-strip-types scripts/retime-trainer.mjs track2 15600
//   node --experimental-strip-types scripts/retime-trainer.mjs track2 --restore
//
// The ghost replays one frame per physics step, so a lap's time IS its frame
// count (timeMs = frames * 1000/120, exact on every shipped asset). Editing
// timeMs alone would make the board's gate disagree with the cube on track, so
// this resamples the frames instead: same racing line, same corners, uniformly
// slower, and the new time falls out of the new frame count.
//
// Physics, grip and mass are untouched, and no stored lap changes - moving the
// gate only changes who is admitted. Players whose best already sits between the
// old and new time join the board the next time they load.
import { readFileSync, writeFileSync, existsSync, copyFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { decodeGhost, encodeGhost } from '../src/net/ghostcodec.ts';

const STEP_MS = 1000 / 120; // one recorded frame per physics step
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const assetPath = (slug) => join(root, 'public', 'tutors', `${slug}_lap1.json`);
// Outside public/ on purpose: Vite copies that folder wholesale into dist, so a
// backup left there would ship to players as dead weight - and hand them the
// trainer lap the gate used to be set to.
const backupPath = (slug) => join(root, 'scripts', 'trainer-laps', `${slug}_lap1.driven.json`);

const [slug, arg] = process.argv.slice(2);
if (!slug || !arg) {
  console.error('usage: retime-trainer.mjs <slug> <targetMs|--restore>');
  process.exit(1);
}

if (arg === '--restore') {
  if (!existsSync(backupPath(slug))) {
    console.error(`no backup for ${slug} - nothing to restore`);
    process.exit(1);
  }
  copyFileSync(backupPath(slug), assetPath(slug));
  const back = JSON.parse(readFileSync(assetPath(slug), 'utf8'));
  console.log(`${slug}: restored to ${(back.timeMs / 1000).toFixed(3)}s (${back.frameCount} frames)`);
  process.exit(0);
}

const targetMs = Number(arg);
if (!Number.isFinite(targetMs) || targetMs <= 0) {
  console.error(`bad target time: ${arg}`);
  process.exit(1);
}

// Always resample from the lap that was actually DRIVEN, never from a previous
// resampling: the codec stores every second step and re-interpolates on decode,
// so each round trip smooths the line a little. Retiming twice from the original
// costs one round trip; chaining them would cost one per attempt.
const source = existsSync(backupPath(slug)) ? backupPath(slug) : assetPath(slug);
const asset = JSON.parse(readFileSync(source, 'utf8'));
const frames = decodeGhost(String(asset.blob)).frames;
if (frames.length === 0) {
  console.error(`${slug}: no frames decoded - wrong format?`);
  process.exit(1);
}

// Frames are positions plus a yaw that accumulates without wrapping (player.ts
// never normalises it), so plain linear interpolation is safe here - it is what
// the codec's own re-expansion does between stored samples.
const newLength = Math.max(2, Math.round(targetMs / STEP_MS));
const resampled = new Array(newLength);
for (let i = 0; i < newLength; i++) {
  const s = (i / (newLength - 1)) * (frames.length - 1);
  const a = Math.min(Math.floor(s), frames.length - 1);
  const b = Math.min(a + 1, frames.length - 1);
  const t = s - a;
  const p = frames[a];
  const q = frames[b];
  resampled[i] = {
    x: p.x + (q.x - p.x) * t,
    y: p.y + (q.y - p.y) * t,
    z: p.z + (q.z - p.z) * t,
    heading: p.heading + (q.heading - p.heading) * t,
  };
}

// Kept so a test can be undone with --restore, and so the source above stays
// the driven lap. Never overwritten once written.
if (!existsSync(backupPath(slug))) {
  mkdirSync(dirname(backupPath(slug)), { recursive: true });
  copyFileSync(assetPath(slug), backupPath(slug));
}

const { b64, frameCount } = encodeGhost({ frames: resampled });
const timeMs = Math.round(frameCount * STEP_MS);
writeFileSync(
  assetPath(slug),
  JSON.stringify({ name: asset.name, timeMs, blob: b64, frameCount }, null, 2)
);

const was = asset.timeMs;
console.log(
  `${slug}: ${(was / 1000).toFixed(3)}s -> ${(timeMs / 1000).toFixed(3)}s ` +
    `(${(((timeMs - was) / was) * 100).toFixed(1)}%, ${asset.frameCount} -> ${frameCount} frames)`
);
console.log(`  update the metrics mirror:  update track_targets set trainer_ms = ${timeMs} where track_slug = '${slug}';`);
