// Events for what the funnel could not see (audit, 2026-09-30): 59% of newcomers
// with a drivable grid never started and nothing said why, a third of starters
// vanished mid-race with no quit recorded, and a crash left no trace at all.
// No migration: the events policy only bounds lengths (0051).
import { trackEvent } from './analytics';
import type { RaceFields } from './analytics';

// js_error: track_slug carries the message (cut to the policy's 64), time_ms the
// line. A handful per page load: one broken frame must not become a flood.
const MAX_ERRORS = 3;

// Once per page: the race page installs it before its own code runs (dev/race.ts),
// main.ts again for the menu page - a second install would report every error twice.
let installed = false;
export function installErrorEvents(): void {
  if (installed) return;
  installed = true;
  const seen = new Set<string>();
  const report = (message: string, line?: number) => {
    const text = (message || 'unknown').slice(0, 64);
    if (seen.size >= MAX_ERRORS || seen.has(text)) return;
    seen.add(text);
    trackEvent('js_error', text, line);
  };
  addEventListener('error', (e) => report(e.message, e.lineno));
  addEventListener('unhandledrejection', (e) => {
    const r = e.reason as { message?: unknown } | undefined;
    report(`promise: ${typeof r?.message === 'string' ? r.message : String(e.reason)}`);
  });
}

// How long a grid may sit untouched before it counts as idle.
const IDLE_MS = 10000;

/**
 * grid_idle: still on the start screen after IDLE_MS, once per visit to it. In a race
 * that is the LOBBY (race.ts), since the grid itself counts down on its own: a lobby
 * nobody pressed a key in. Whether they DROVE is race_go without race_start.
 * grid_left: the page went away on a grid, time_ms how long it sat there.
 * race_abandon: the page went away mid-race, time_ms how far in (a Home press, a
 * reload, a closed tab: none of them is a restart, so none sent race_quit).
 */
export function watchRace(slug: string, live: () => { ms: number; fields: RaceFields } | null): void {
  const body = document.body;
  let gridAt: number | null = null;
  let idleTimer = 0;
  const sync = () => {
    const onGrid = body.classList.contains('pre-race') && !body.classList.contains('race-over');
    if (onGrid && gridAt === null) {
      gridAt = performance.now();
      // A hidden tab is not a player looking at the grid and not knowing what to do.
      idleTimer = window.setTimeout(() => !document.hidden && trackEvent('grid_idle', slug, IDLE_MS), IDLE_MS);
    } else if (!onGrid && gridAt !== null) {
      gridAt = null;
      clearTimeout(idleTimer);
    }
  };
  new MutationObserver(sync).observe(body, { attributes: true, attributeFilter: ['class'] });
  sync();
  addEventListener('pagehide', () => {
    if (gridAt !== null) {
      trackEvent('grid_left', slug, Math.round(performance.now() - gridAt));
      return;
    }
    const now = live();
    if (now) trackEvent('race_abandon', slug, Math.round(now.ms), now.fields);
  });
}
