// The two writes: a lap time (with its ghost) and a chosen display name.
// Everything else in net/ reads.
import { encodeGhost } from './ghostcodec';
import type { GhostRecording } from '../render/ghost';
import { authFields } from './identity';
import { BASE, KEY, leaderboardEnabled, trackSlug } from './rest';

export async function submitRun(
  mapUrl: string,
  trackVersion: number,
  timeMs: number,
  ghost: GhostRecording
): Promise<{ improved: boolean; bestMs: number } | null> {
  if (!leaderboardEnabled()) return null;
  try {
    const { b64, frameCount } = encodeGhost(ghost);
    const auth = await authFields();
    const res = await fetch(`${BASE}/functions/v1/submit-score`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: KEY!, ...auth.headers },
      body: JSON.stringify({
        trackSlug: trackSlug(mapUrl), trackVersion, timeMs, ghost: b64, frameCount,
        guestId: auth.guestId, displayName: auth.displayName,
      }),
    });
    if (!res.ok) return null;
    const out = await res.json();
    return { improved: !!out.improved, bestMs: out.best_ms ?? timeMs };
  } catch {
    return null; // never let a failed upload interrupt play
  }
}


// Push a display-name change to every board at once (via the set-name function).
export async function submitName(name: string): Promise<boolean> {
  if (!leaderboardEnabled()) return false;
  try {
    const auth = await authFields();
    const res = await fetch(`${BASE}/functions/v1/set-name`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: KEY!, ...auth.headers },
      body: JSON.stringify({ displayName: name, guestId: auth.guestId }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

