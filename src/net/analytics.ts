// Fire-and-forget funnel events (events table, insert-only RLS): view_home,
// view_track, race_start, lap_finish. Enough to answer "where do players
// drop off?" - the question the itch launch couldn't. Never blocks or throws;
// silently no-ops until the 0004_events migration is applied.
import { currentUserId, guestId, uuid } from './identity';

const BASE = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

// One id per page load, so funnels can group a visit's events together.
const sessionId = uuid();

export function trackEvent(event: string, trackSlug?: string, timeMs?: number): void {
  if (!BASE || !KEY) return;
  try {
    void fetch(`${BASE}/rest/v1/events`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        apikey: KEY,
        authorization: `Bearer ${KEY}`,
        prefer: 'return=minimal',
      },
      body: JSON.stringify({
        session_id: sessionId,
        user_id: currentUserId() ?? `guest:${guestId()}`,
        event,
        track_slug: trackSlug ?? null,
        time_ms: timeMs ?? null,
      }),
    }).catch(() => {});
  } catch {
    // analytics must never interrupt play
  }
}
