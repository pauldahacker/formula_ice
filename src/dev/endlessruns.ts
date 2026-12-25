// THE EVENT STREAM, TURNED INTO VISITS TO ONE MODE (for endlessmetrics.ts). Pure: rows in, visits out, tested in
// tests/run.mjs. A visit is one tab. A run is STARTED at its first input (race_start) and ENDED by its end screen
// (endless_end); a time trial lap is a lap_finish. An endless page says 'endless' in its slug (its `mode` is survival's);
// a time trial page says 'trial' in its mode. Grand Prix is neither, and the old survival is not endless.
import { readRun } from '../net/runslug';
import type { PackedRun } from '../net/runslug';

export type ModeName = 'endless' | 'trial';
export type EventRow = { session_id: string; user_id: string; event: string; track_slug: string | null; time_ms: number | null; host: string | null; device: string | null; mode: string | null; active_ms: number | null; created_at: string };
/** `again`: another run was started after it in the same visit. */
export type Run = PackedRun & { metres: number; at: string; again: boolean };
export type Visit = {
  session: string; user: string; host: string | null; device: string; at: string;
  opened: boolean; loaded: boolean; starts: number; runs: Run[]; laps: { track: string; ms: number }[]; tracks: Set<string>;
  jumps: { landing: string; lip: number }[]; buys: { what: string; price: number }[]; secret: boolean; /** The gameplay clock, in this mode. */ driveMs: number;
};
/** The mode was opened in it, rather than a visit that only ever bought a hat or raced something else. */
export const isPlayed = (v: Visit): boolean => v.opened || v.starts > 0 || v.runs.length > 0 || v.laps.length > 0;

// THE CLOCK (active_ms) starts again at every page load, and the last word of a page (session_end) can reach the server
// after the first word of the next: read plainly, that page would be counted twice. A clock cannot run faster than time,
// so one that jumps past the time since the page's last row belongs to the page before.
type Clock = { now: number; at: number; before: number };
const SLACK_MS = 3000;
function tick(c: Clock, active: number, at: number): number {
  if (active < c.now) {
    [c.before, c.now, c.at] = [c.now, active, at];
    return active;
  }
  if (active - c.now > at - c.at + SLACK_MS && c.before > 0) {
    const late = Math.max(0, active - c.before);
    c.before = Math.max(c.before, active);
    return late;
  }
  const more = active - c.now;
  [c.now, c.at] = [active, at];
  return more;
}

/** `rows` in the order they happened. */
export function toVisits(rows: EventRow[], mode: ModeName): Visit[] {
  const visits = new Map<string, Visit>(), clocks = new Map<string, Clock>();
  for (const r of rows) {
    let v = visits.get(r.session_id);
    if (!v) visits.set(r.session_id, (v = { session: r.session_id, user: r.user_id, host: r.host, device: r.device ?? 'unknown', at: r.created_at, opened: false, loaded: false, starts: 0, runs: [], laps: [], tracks: new Set(), jumps: [], buys: [], secret: false, driveMs: 0 }));
    const at = Date.parse(r.created_at), slug = r.track_slug ?? '';
    if (r.active_ms !== null) {
      const clock = clocks.get(r.session_id) ?? { now: 0, at, before: 0 };
      clocks.set(r.session_id, clock);
      const more = tick(clock, r.active_ms, at);
      if (r.mode === (mode === 'trial' ? 'trial' : 'survival')) v.driveMs += more;
    }
    if (r.event === 'shop_buy') v.buys.push({ what: slug, price: r.time_ms ?? 0 }); // one purse, whatever the mode
    if (mode === 'trial' ? r.mode !== 'trial' : slug !== 'endless' && !r.event.startsWith('endless_')) continue;
    if (r.event === 'view_track') (v.opened = true), v.tracks.add(slug);
    else if (r.event === 'ready' && slug) v.loaded = true; // the menu's own `ready` has no track
    else if (r.event === 'race_start') {
      v.starts++;
      if (v.runs.length) v.runs[v.runs.length - 1].again = true;
    } else if (r.event === 'lap_finish') v.laps.push({ track: slug, ms: r.time_ms ?? 0 });
    else if (r.event === 'endless_jump') v.jumps.push({ landing: slug, lip: r.time_ms ?? 0 });
    else if (r.event === 'endless_secret') v.secret = true;
    else if (r.event === 'endless_end') {
      const run = readRun(slug);
      if (run) v.runs.push({ ...run, metres: r.time_ms ?? 0, at: r.created_at, again: false });
    }
  }
  return [...visits.values()];
}

/** Each player's own things in the order they did them, whatever visit they fell in. */
export function byPlayer<T>(visits: Visit[], of: (v: Visit) => T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const v of visits) if (of(v).length) out.set(v.user, [...(out.get(v.user) ?? []), ...of(v)]);
  return out;
}
