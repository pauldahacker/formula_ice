// Fire-and-forget funnel events (events table, insert-only RLS): view_home,
// view_track, race_start, lap_finish. Enough to answer "where do players
// drop off?" - the question the itch launch couldn't. Never blocks or throws;
// silently no-ops until the 0004_events migration is applied.
import { currentUserId, guestId, uuid } from './identity';
import { activeMs, visibleMs } from './playtime';
import { currentMode } from '../data/mode';

const BASE = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

// One id per VISIT, not per page load. Picking a track navigates to ?track=<url>,
// so a page-load id put the menu and the track the player chose in two different
// sessions - which made every menu visit look like a bounce and the funnel
// between them impossible to measure. sessionStorage survives same-tab
// navigation and dies with the tab, which is exactly a visit.
const sessionId = (() => {
  try {
    const stored = sessionStorage.getItem('webcube.visit');
    if (stored) return stored;
    const fresh = uuid();
    sessionStorage.setItem('webcube.visit', fresh);
    return fresh;
  } catch {
    return uuid(); // private mode: back to per-load ids rather than no analytics
  }
})();

// The same split the game itself branches on for controls and layout, so the
// numbers line up with what a player actually got. Read per event rather than
// once: a phone that rotates changes the viewport the layout had to survive.
const deviceKind = (): string =>
  matchMedia('(pointer: coarse)').matches ? 'touch' : 'mouse';

// Only these carry load_ms. On view_home / view_track it is how long the bundle
// took to download and run; on `ready` it is how long until the page was usable.
// Elsewhere the same clock is just session age, which would make the column lie.
const TIMED = new Set(['view_home', 'view_track', 'ready']);

/** A Grand Prix result, on race_finish / race_quit (0046). `icicles` is the rating after it, or null when unrated. */
export type RaceFields = { position: number; field: number; icicles: number | null };

// Grand Prix runs on its own page but is 'survival' to data/mode.ts (its code is
// survival's), so the page, not the mode, says which it is.
const eventMode = () => (location.pathname.endsWith('race.html') ? 'grandprix' : currentMode());

export function trackEvent(event: string, trackSlug?: string, timeMs?: number, race?: RaceFields): void {
  if (!BASE || !KEY) return;
  try {
    void fetch(`${BASE}/rest/v1/events`, {
      method: 'POST',
      // Survives the page going away, which is the whole point of the visit-end
      // event below: an ordinary request is cancelled on unload. Not sendBeacon,
      // which can't set the apikey and authorization headers PostgREST needs.
      keepalive: true,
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
        // Which build this came from: without it a lap on CrazyGames, a lap on
        // itch and a lap on localhost during development are the same row, and
        // every funnel silently averages players together with the developer.
        host: location.hostname || null,
        // No user agent on purpose: input kind and window size are what the game
        // adapts to, and they say what a UA string would without fingerprinting.
        device: deviceKind(),
        // Which mode this row belongs to (0046). Read per event, not once: the
        // menu toggle changes it without a page load. Before this every event but
        // the two endings was mode-blind, so "who plays survival" was a guess.
        mode: eventMode(),
        // Only on Grand Prix results, so every other event's body is unchanged.
        ...(race ? { race_position: race.position, race_field: race.field, race_icicles: race.icicles } : {}),
        // Gameplay-only, hidden-page-excluded clock: the one number comparable
        // to the playtime CrazyGames reports. Cumulative, so max() per visit wins.
        active_ms: activeMs(),
        // Same clock without the gameplay gate - menu and loading time included.
        visible_ms: visibleMs(),
        // Since navigation start, so it measures the wait a player actually sat
        // through - the part that happens before any of this code can report.
        load_ms: TIMED.has(event) ? Math.round(performance.now()) : null,
        viewport_w: window.innerWidth || null,
        viewport_h: window.innerHeight || null,
      }),
    }).catch(() => {});
  } catch {
    // analytics must never interrupt play
  }
}

// Without this the last event of a visit is the last lap someone finished, so
// every minute spent reading the board, retuning, or deciding whether to go
// again is invisible - which is why measured playtime is a floor rather than a
// number. Fired on every hide rather than once: durations are max - min, so a
// player who tabs away and comes back simply extends their own visit.
const endVisit = () => trackEvent('session_end');
addEventListener('pagehide', endVisit);
// pagehide is unreliable on mobile, where switching apps only hides the page.
addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') endVisit();
});
