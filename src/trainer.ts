// The house pace-setter shipped with each track (public/tutors/<slug>_lap1.json).
// Baked into the build, never fetched from the leaderboard: a first-time player
// must have an opponent even when the board is empty or the network is blocked.
//
// The STANDING-start lap is the trainer, on every lap and as the leaderboard
// gate. It's a strong lap driven from a standstill, so a player who is flying by
// lap 2 can realistically beat its time - which is the point, since that time is
// what lets them onto the board. A _lap2.json (flying) asset is only a fallback
// for a track that has no standing lap authored yet.
import { decodeGhost, encodeGhost } from './net/ghostcodec';
import { trackSlug } from './net/leaderboard';
import type { GhostRecording } from './ghost';

export type Trainer = { name: string; timeMs: number; recording: GhostRecording };

// Baked into each asset at export time - one recurring persona across all tracks.
export const TRAINER_NAME = 'Professor Ice';

async function loadLap(slug: string, lap: 1 | 2): Promise<Trainer | null> {
  try {
    const res = await fetch(`tutors/${slug}_lap${lap}.json`);
    if (!res.ok) return null;
    const asset = await res.json();
    const timeMs = Math.round(Number(asset.timeMs));
    const recording = decodeGhost(String(asset.blob ?? ''));
    if (!Number.isFinite(timeMs) || timeMs <= 0 || recording.frames.length === 0) return null;
    return { name: String(asset.name ?? TRAINER_NAME), timeMs, recording };
  } catch {
    return null; // missing, or the dev server served its index.html fallback
  }
}

export async function loadTrainer(mapUrl: string): Promise<Trainer | null> {
  const slug = trackSlug(mapUrl);
  return (await loadLap(slug, 1)) ?? (await loadLap(slug, 2));
}

// Dev-only authoring tool (main.ts binds it to G): downloads the current best
// lap as a trainer asset. Drop it into public/tutors/ as <slug>_lap1.json.
export function exportTrainer(mapUrl: string, timeMs: number, recording: GhostRecording, name = TRAINER_NAME): void {
  const { b64, frameCount } = encodeGhost(recording);
  const blob = new Blob([JSON.stringify({ name, timeMs: Math.round(timeMs), blob: b64, frameCount }, null, 2)], {
    type: 'application/json',
  });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${trackSlug(mapUrl)}_lap.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}
