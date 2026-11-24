// YOUR OWN BEST RUN AS A CUBE IN THE PACK (Paul, 2026-10-12). From the second race on
// a track, the player's fastest finished race there is seated in the pack as "your
// best": a personal rival that gets harder exactly as fast as they do. The engine's
// hook, and the cheapest one there is - the frames are captured anyway (core/main.ts).
//
// Stored per track, the ghost codec's way (half the frames, float32, base64): a 50s
// race is about 60 KB, six tracks under half a megabyte. A blocked or full storage
// loses the save and nothing else.
import { encodeGhost, decodeGhost } from '../net/ghostcodec';
import { trackSlug } from '../net/rest';
import type { RaceRecording } from '../sim/racelap';

const key = (url: string) => `race.best.v1:${trackSlug(url)}`;

export function loadBestRun(url: string): RaceRecording | null {
  try {
    const raw = localStorage.getItem(key(url));
    if (!raw) return null;
    const o = JSON.parse(raw) as { finishStep: number; finishMs: number; b64: string };
    const recording = decodeGhost(o.b64);
    if (!recording.frames.length || !(o.finishStep > 0)) return null;
    return { recording, finishStep: o.finishStep, finishMs: o.finishMs, secondLap: o.finishStep, rivalStep: o.finishStep };
  } catch {
    return null;
  }
}

/** Keeps `race` when it is faster than what is stored (or nothing is). True when it was kept. */
export function saveBestRun(url: string, race: RaceRecording): boolean {
  const held = loadBestRun(url);
  if (held && held.finishMs <= race.finishMs) return false;
  try {
    localStorage.setItem(key(url), JSON.stringify({ finishStep: race.finishStep, finishMs: race.finishMs, b64: encodeGhost(race.recording).b64 }));
    return true;
  } catch {
    return false;
  }
}
