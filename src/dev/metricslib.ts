// Everything both metrics pages are built out of: the service-key fetch, the
// formatters, and the little chart and table primitives.
//
// TWO PAGES, ONE LIBRARY. metrics.html is time trial and survival.html is
// survival, because the two modes share the maps and nothing else - a lap time
// and a distance do not belong in the same table, and a single page carrying both
// spent its first screen making the reader work out which mode each number was
// about. What they DO share is every mechanism in here, so this is the seam: the
// pages own their questions, this owns how anything is fetched or drawn.
//
// Dev-only, like its callers: it holds the SERVICE key, so the guard below has to
// fail an accidental production build rather than hand it out.
import { TRACKS } from '../data/tracks';

if (import.meta.env.PROD) {
  throw new Error('the metrics pages are local tools - never build or deploy them');
}

export const BASE = import.meta.env.VITE_SUPABASE_URL as string | undefined;
export const KEY = import.meta.env.VITE_SUPABASE_SERVICE_KEY as string | undefined;

// CrazyGames Basic Launch day - the cut that drops itch and pre-launch history.
export const LAUNCH_DAY = '2026-08-06';

export const PAUSE_EVENT_LIVE = '2026-08-12 17:08 Paris';

export type Row = Record<string, any>;

// Why a view came back null, keyed by view name. A view that was never applied
// and a view that is there and failing are different jobs - apply a migration, or
// fix a query - and for a while both printed "apply migration NNNN", which sent
// you looking for a file already sitting on disk. v_retention_d1 hit its
// statement timeout for days behind that sentence.
export const failures = new Map<string, string>();

// AT MOST THREE QUERIES AT A TIME. The time-trial page asks for fifteen views at
// once, every one of them a scan of the event stream, and side by side they slow
// each other past the 8s statement timeout: on 2026-09-19 the funnel and the
// conversion view both came back 57014 on a page load that, asked alone, they
// answer in three seconds. So requests queue here, and a timeout is asked once more.
let running = 0;
const waiting: (() => void)[] = [];
async function slot<T>(job: () => Promise<T>): Promise<T> {
  if (running >= 3) await new Promise<void>((go) => waiting.push(go));
  running++;
  try {
    return await job();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

// PostgREST with the service key. Returns null (rather than throwing) on any
// failure, so one broken section can say what happened and the rest still loads.
export async function view(name: string, query = ''): Promise<Row[] | null> {
  const first = await slot(() => viewOnce(name, query));
  return first === null && failures.get(name)?.startsWith('57014') ? slot(() => viewOnce(name, query)) : first;
}

async function viewOnce(name: string, query: string): Promise<Row[] | null> {
  failures.delete(name);
  let res: Response;
  try {
    res = await fetch(`${BASE}/rest/v1/${name}?select=*${query}`, {
      headers: { apikey: KEY!, authorization: `Bearer ${KEY}` },
    });
  } catch (e) {
    failures.set(name, `Could not reach ${BASE} - ${(e as Error).message}`);
    return null;
  }
  // 404 (PGRST205) is the only answer that means "not in the schema cache", i.e.
  // the migration was never applied. Anything else is a view that exists and
  // broke, and Postgres says why - so keep the message rather than a status code.
  if (!res.ok) {
    if (res.status !== 404) {
      const body = (await res.json().catch(() => null)) as Row | null;
      const code = body?.code ? `${body.code}` : `HTTP ${res.status}`;
      failures.set(name, `${code}: ${body?.message ?? res.statusText}`);
    }
    return null;
  }
  return (await res.json()) as Row[];
}

// Row count without the rows: PostgREST puts the exact total in Content-Range, so
// a window of the event stream can be measured with a request that returns one
// row. The daily views cover everything else on this page; next_track has no view
// of its own and does not need one for a single number.
export async function countRows(name: string, query = ''): Promise<number | null> {
  try {
    const res = await fetch(`${BASE}/rest/v1/${name}?select=id${query}`, {
      headers: {
        apikey: KEY!,
        authorization: `Bearer ${KEY}`,
        Prefer: 'count=exact',
        'Range-Unit': 'items',
        Range: '0-0',
      },
    });
    if (!res.ok) return null;
    const total = Number(res.headers.get('content-range')?.split('/')[1]);
    return Number.isFinite(total) ? total : null;
  } catch {
    return null;
  }
}


export const num = (n: number | null | undefined, digits = 0): string =>
  n === null || n === undefined ? '–' : n.toLocaleString('en-US', { maximumFractionDigits: digits });

export const pct = (n: number | null | undefined): string => (n === null || n === undefined ? '–' : `${n}%`);

// Minutes and seconds up to two hours, then hours, then days. The plain m/s form
// was fine while everything here was a lap or a play, and stopped being fine the
// moment a session length landed in a column: a tab left open over a weekend
// printed "8698m23s", which is a number nobody converts in their head.
export const secs = (s: number | null | undefined): string => {
  if (s === null || s === undefined || !Number.isFinite(Number(s))) return '–';
  const n = Number(s);
  if (n >= 86400) return `${Math.floor(n / 86400)}d${Math.round((n % 86400) / 3600)}h`;
  if (n >= 7200) return `${Math.floor(n / 3600)}h${String(Math.round((n % 3600) / 60)).padStart(2, '0')}m`;
  const m = Math.floor(n / 60);
  return m > 0 ? `${m}m${String(Math.round(n % 60)).padStart(2, '0')}s` : `${Math.round(n)}s`;
};

// Postgres hands these back in UTC. Rendered in Paris time instead, pinned to the
// zone rather than the machine's, so a timestamp on this page always means the
// same clock the game was actually played on.
export const PARIS = 'Europe/Paris';

export function parisParts(iso: unknown): Record<string, string> | null {
  if (iso === null || iso === undefined || iso === '') return null;
  const d = new Date(String(iso));
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: PARIS,
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
    .formatToParts(d)
    .reduce<Record<string, string>>((a, p) => ((a[p.type] = p.value), a), {});
}

// Midnight Paris on `day`, as an offset-bearing ISO string.
//
// The Since box holds a bare date, and a bare date sent to PostgREST as a filter
// on a TIMESTAMP column is read as midnight UTC - two hours late in summer, one in
// winter. Every `day=gte.` filter below now compares against a Paris-bucketed
// column (0034), so the timestamp filters beside them have to start at the same
// instant or the two halves of the page disagree about what "since the 13th" means.
//
// The offset is looked up for that specific date rather than hard-coded to +02:00,
// so a Since inside CET gets +01:00 and the last Sunday in October does not shift
// a day's worth of rows.
// Returned URL-ENCODED, because these values only ever go into a query string and
// a raw one is silently wrong there: '+' is the query-string escape for a space,
// so PostgREST received "2026-08-13T00:00:00 02:00" and answered 400 - which the
// fetch helper turns into an empty section rather than an error anyone would see.
// Encoding here rather than at the four call sites keeps it impossible to forget.
export function parisMidnightParam(day: string): string {
  const guess = new Date(`${day}T00:00:00Z`);
  const tz = new Intl.DateTimeFormat('en-GB', { timeZone: PARIS, timeZoneName: 'longOffset' })
    .formatToParts(guess)
    .find((p) => p.type === 'timeZoneName')?.value;
  // "GMT+02:00" -> "+02:00". Bare "GMT" is UTC, which has no suffix to strip.
  const offset = tz?.replace('GMT', '') || '';
  return encodeURIComponent(`${day}T00:00:00${offset || 'Z'}`);
}

// "08-06 14:23" - the engaged list spans days, so a bare clock would be unreadable.
export const when = (iso: unknown): string => {
  const p = parisParts(iso);
  return p ? `${p.month}-${p.day} ${p.hour}:${p.minute}` : '–';
};

export const ms = (v: number | null | undefined): string =>
  v === null || v === undefined ? '–' : `${(v / 1000).toFixed(3)}s`;

export const esc = (s: unknown): string =>
  String(s ?? '').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]!);


export function tile(value: string, label: string, sub = ''): string {
  return `<div class="tile"><div class="value">${value}</div><div class="label">${label}</div>${
    sub ? `<div class="sub">${sub}</div>` : ''
  }</div>`;
}

export function section(title: string, note: string, body: string): string {
  return `<section><h2>${title}</h2><p class="note">${note}</p>${body}</section>`;
}

export function missing(name: string, migration: string): string {
  const failure = failures.get(name);
  if (!failure) {
    return `<p class="missing">${esc(name)} not found - apply supabase/migrations/${migration}.</p>`;
  }
  // 57014 is the statement timeout. Worth naming: it is the one failure that
  // looks like an outage and isn't - the view is fine, it is just too slow to
  // finish, which is a rewrite rather than anything to re-apply or retry.
  const hint = failure.startsWith('57014')
    ? ' The view is applied and too slow to finish - it needs rewriting, not re-applying.'
    : '';
  return `<p class="missing">${esc(name)} failed. ${esc(failure)}.${hint}</p>`;
}

// Horizontal bars, widest first. Used for the funnel, where the point is how much
// each step loses relative to the one above it.
export function barsH(items: { label: string; value: number; sub?: string; color?: string }[]): string {
  const max = Math.max(1, ...items.map((i) => i.value));
  const rowH = 34;
  const labelW = 150;
  const h = items.length * rowH;
  const bars = items
    .map((it, i) => {
      const w = (it.value / max) * (700 - labelW);
      const y = i * rowH;
      return (
        `<text class="axis" x="0" y="${y + 20}">${esc(it.label)}</text>` +
        `<rect x="${labelW}" y="${y + 6}" width="${Math.max(2, w)}" height="18" rx="2" fill="${
          it.color ?? 'var(--ice)'
        }" opacity="0.85"/>` +
        `<text x="${labelW + Math.max(2, w) + 8}" y="${y + 20}">${num(it.value)}${
          it.sub ? ` <tspan class="axis">${esc(it.sub)}</tspan>` : ''
        }</text>`
      );
    })
    .join('');
  return `<svg viewBox="0 0 860 ${h}" role="img">${bars}</svg>`;
}

// Vertical histogram for bucketed counts (laps per player, tracks per player).
export function histogram(items: { label: string; value: number }[], color = 'var(--ice)'): string {
  const max = Math.max(1, ...items.map((i) => i.value));
  const barW = Math.min(64, 820 / Math.max(1, items.length));
  const h = 180;
  const bars = items
    .map((it, i) => {
      const barH = (it.value / max) * (h - 40);
      const x = i * barW;
      return (
        `<rect x="${x + 3}" y="${h - 20 - barH}" width="${barW - 6}" height="${Math.max(1, barH)}" rx="2"
           fill="${color}" opacity="0.85"/>` +
        `<text x="${x + barW / 2}" y="${h - 26 - barH}" text-anchor="middle">${num(it.value)}</text>` +
        `<text class="axis" x="${x + barW / 2}" y="${h - 4}" text-anchor="middle">${esc(it.label)}</text>`
      );
    })
    .join('');
  return `<svg viewBox="0 0 ${Math.max(320, items.length * barW)} ${h}" role="img">${bars}</svg>`;
}

// One bar per day, oldest first. Its own helper rather than histogram(): that one
// caps bar width, which leaves a chart of three days sitting in its left third.
export function daysBars(items: { label: string; value: number }[]): string {
  const w = 860;
  const h = 210;
  const pad = 20;
  const max = Math.max(1, ...items.map((i) => i.value));
  const slot = (w - pad * 2) / Math.max(1, items.length);
  const barW = Math.min(96, slot * 0.68);
  const bars = items
    .map((it, i) => {
      const barH = (it.value / max) * (h - 62);
      const cx = pad + slot * i + slot / 2;
      return (
        `<rect x="${cx - barW / 2}" y="${h - 32 - barH}" width="${barW}" height="${Math.max(1, barH)}"
           rx="3" fill="var(--ice)" opacity="0.85"/>` +
        `<text x="${cx}" y="${h - 38 - barH}" text-anchor="middle">${num(it.value)}</text>` +
        `<text class="axis" x="${cx}" y="${h - 10}" text-anchor="middle">${esc(it.label)}</text>`
      );
    })
    .join('');
  return `<svg viewBox="0 0 ${w} ${h}" role="img">${bars}</svg>`;
}

// Collapses the cohort-dated gate (0020) back to one row per track for the range
// on screen. Counts sum; the median can't, so it comes from the player rows.

export function table(headers: string[], rows: string[][]): string {
  return (
    `<table><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>` +
    `<tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`
  );
}

// Today in Paris, as 'YYYY-MM-DD', matching the views' buckets (0034).
//
// It used to be today in UTC, which was right when the buckets were UTC and wrong
// the moment they stopped being. Between midnight and 02:00 Paris the two differ,
// and everything that compares a view's `day` against "today" - which cohorts have
// settled, whether the new build has a full day yet - would have been reading the
// wrong side of the boundary for those two hours.
export const parisToday = (offsetDays = 0): string => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return new Intl.DateTimeFormat('en-CA', { timeZone: PARIS }).format(d); // en-CA gives YYYY-MM-DD
};

// Calendar arithmetic on the date string itself, so it needs no zone: the day after
// '2026-08-13' is '2026-08-14' in any zone that labelled it the 13th.
export const dayAfter = (day: string): string => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

// Menu order, keyed by slug. The gate table used to sort itself by traffic, which
// meant it reshuffled every time the numbers moved and never lined up with the
// order a player actually meets the tracks in - so reading "does each track hand
// off to the next one" meant re-sorting it by eye every visit. TRACKS is the same
// list the menu renders and the nextTrack chain walks, so it is the right order
// for a page whose whole job is explaining what players do.
export const TRACK_ORDER = new Map(
  TRACKS.map((t, i) => [t.url.split('/').pop()!.replace(/\.json$/, ''), i] as const)
);

// Anything not in TRACKS - a retired map still holding rows in the database -
// sorts to the end rather than silently to the front.
export const byMenuOrder = (a: Row, b: Row): number =>
  (TRACK_ORDER.get(String(a.track_slug)) ?? TRACKS.length) -
  (TRACK_ORDER.get(String(b.track_slug)) ?? TRACKS.length);

export const sumOf = (rows: Row[], k: string): number => rows.reduce((a, r) => a + Number(r[k] ?? 0), 0);

// Weighted mean of `k` by `w`. Days are not equal - a day with 12 plays should not
// pull the average as hard as a day with 1,500 - so nothing here is a mean of means.
export function weighted(rows: Row[], k: string, w: string): number | null {
  const d = sumOf(rows, w);
  if (!d) return null;
  return rows.reduce((a, r) => a + Number(r[k] ?? 0) * Number(r[w] ?? 0), 0) / d;
}

// The page shell: credentials, the Since box, the reload button and the stamp.
//
// Both pages want exactly this and neither wants to own it, and the wiring is the
// part that goes wrong silently - a page that forgets to persist Since resets to
// launch day on every reload, which reads as the data having changed.
export function startPage(render: (since: string) => Promise<string[]>): void {
  const app = document.getElementById('app')!;
  const sinceInput = document.getElementById('since') as HTMLInputElement;
  const stamp = document.getElementById('stamp')!;
  // Shared across both pages on purpose: switching modes keeps the window you
  // were reading, which is the whole point of having two pages rather than one.
  sinceInput.value = localStorage.getItem('metrics.since') || LAUNCH_DAY;

  const run = async () => {
    if (!BASE || !KEY) {
      // Name the one that is actually missing: a fresh checkout copies the service
      // key over by hand and forgets VITE_SUPABASE_URL, which .env.example carries.
      const lines = [
        !BASE && `VITE_SUPABASE_URL=${esc('<https://your-project.supabase.co>')}`,
        !KEY && `VITE_SUPABASE_SERVICE_KEY=${esc('<your service_role key>')}`,
      ].filter(Boolean);
      app.innerHTML =
        `<div class="error">Missing credentials.\n\nAdd to .env.local:\n` +
        `${lines.join('\n')}\n\n` +
        (BASE ? '' : 'The URL is in .env.example, ready to copy. ') +
        (KEY ? '' : 'The key is the "service_role" secret in Supabase → Project Settings → API. ') +
        `.env.local is gitignored, and this page is never part of a build.</div>`;
      return;
    }
    app.innerHTML = '<p class="loading">Loading…</p>';
    const since = sinceInput.value || LAUNCH_DAY;
    localStorage.setItem('metrics.since', since);
    app.innerHTML = (await render(since)).join('');
    stamp.textContent = `updated ${new Date().toLocaleTimeString('en-GB', { timeZone: PARIS })} Paris`;
  };

  document.getElementById('reload')!.addEventListener('click', () => void run());
  sinceInput.addEventListener('change', () => void run());
  void run();
}

// --- Portals ---------------------------------------------------------------------
// The views name a portal from the host (0044's case). Two things they cannot know:
// a phone on the LAN and a Netlify preview are Paul testing, not an audience, and
// they were listed as five "portals" of one or two players each.
const LAN = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;
export const portalOf = (source: unknown): string => {
  const s = String(source ?? '');
  return LAN.test(s) || s.includes('netlify.app') ? 'dev' : s;
};
/** The same naming, from an event's raw host (events carry the host, not the view's `source`). */
export function portalOfHost(host: unknown): string {
  if (host === null || host === undefined || host === '') return 'unknown (pre-0009)';
  const h = String(host);
  if (h === 'localhost' || h === '127.0.0.1') return 'dev';
  if (h.includes('itch.zone') || h.includes('itch.io')) return 'itch';
  for (const p of ['crazygames', 'y8', 'poki']) if (h.includes(p)) return p;
  if (h.includes('ungrounded') || h.includes('newgrounds')) return 'newgrounds';
  if (h.includes('github.io')) return 'github pages';
  return portalOf(h);
}
/** Not an audience: testing, and rows from before events carried a host. */
export const isNoise = (portal: string): boolean => portal === 'dev' || portal.startsWith('unknown');

// The Portal box, shared like Since: '' is every real portal pooled (dev and
// host-less rows left out), a named value is that portal alone.
export function portalFilter(): { value: () => string; label: () => string; has: (portal: string) => boolean; fill: (portals: Iterable<string>) => void } {
  const sel = document.getElementById('source') as HTMLSelectElement;
  sel.value = localStorage.getItem('metrics.source') ?? '';
  sel.addEventListener('change', () => {
    localStorage.setItem('metrics.source', sel.value);
    (document.getElementById('reload') as HTMLButtonElement).click();
  });
  return {
    value: () => sel.value,
    label: () => sel.value || 'every portal (dev left out)',
    has: (portal) => (sel.value ? portal === sel.value : !isNoise(portal)),
    fill(portals) {
      const keep = localStorage.getItem('metrics.source') ?? '';
      for (const p of [...new Set(portals)].sort()) if (![...sel.options].some((o) => o.value === p)) sel.add(new Option(p, p));
      sel.value = [...sel.options].some((o) => o.value === keep) ? keep : '';
    },
  };
}

// Every row of a view, past PostgREST's 1000-row cap. ONE PAGE AT A TIME, on
// purpose: a view is recomputed whole for each page, the database is the
// bottleneck, and pages asked for side by side each ran twice as long - two at once
// took v_visits from 3.6s to 8.3s a page and into the statement timeout (57014,
// measured 2026-09-19). A page that fails is asked for once more before giving up.
// For the one view that is slow AND long, see visitsSince below.
const WAVE = 1;
export async function allRows(name: string, query: string, select = '*', maxPages = 60): Promise<Row[] | null> {
  const page = 1000;
  const get = async (i: number): Promise<Row[] | null> => {
    try {
      const res = await fetch(`${BASE}/rest/v1/${name}?select=${select}${query}`, {
        headers: { apikey: KEY!, authorization: `Bearer ${KEY}`, 'Range-Unit': 'items', Range: `${i * page}-${(i + 1) * page - 1}` },
      });
      if (res.status === 416) return []; // asked past the end
      if (!res.ok) {
        if (res.status !== 404) {
          const body = (await res.json().catch(() => null)) as Row | null;
          failures.set(name, `${body?.code ?? `HTTP ${res.status}`}: ${body?.message ?? res.statusText}`);
        }
        return null;
      }
      return (await res.json()) as Row[];
    } catch (e) {
      failures.set(name, `Could not reach ${BASE} - ${(e as Error).message}`);
      return null;
    }
  };
  failures.delete(name);
  const out: Row[] = [];
  for (let wave = 0; wave * WAVE < maxPages; wave++) {
    const got = await Promise.all(Array.from({ length: WAVE }, (_, k) => get(wave * WAVE + k)));
    for (let k = 0; k < WAVE; k++) {
      const rows = got[k] ?? (await get(wave * WAVE + k)); // once more, with the database to itself
      if (rows === null) return null; // a hole in the middle would be a wrong total: say it failed
      failures.delete(name);
      out.push(...rows);
      if (rows.length < page) return out;
    }
  }
  return out;
}

// Every visit since a day, for the overview. One call to visits_since() (0050) when
// the server has it - the view computed once, about four seconds - and sixteen pages
// of v_visits when it does not (forty). `since` is parisMidnightParam's, still encoded.
export const VISIT_COLUMNS = 'user_id,day,started_at,source,device,mode,races,active_ms,gp_ms,trial_ms,first_visit,gp_races,gp_finishes';
export async function visitsSince(since: string): Promise<Row[] | null> {
  try {
    const res = await fetch(`${BASE}/rest/v1/rpc/visits_since`, {
      method: 'POST',
      headers: { apikey: KEY!, authorization: `Bearer ${KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ since: decodeURIComponent(since) }),
    });
    if (res.ok) return (await res.json()) as Row[];
  } catch {
    // fall through to paging, which reports its own failure
  }
  return allRows('v_visits', `&started_at=gte.${since}&order=started_at.asc`, VISIT_COLUMNS);
}

export const share = (n: number, d: number): string => (d > 0 ? `${Math.round((100 * n) / d)}%` : '-');
export const median = (xs: number[]): number | null => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : null);
export const trackNameOf = (slug: unknown): string =>
  TRACKS.find((t) => t.url.split('/').pop()!.replace(/\.json$/, '') === String(slug))?.name ?? String(slug ?? '-');
/** Display names for a handful of user ids, keyed by id. */
export async function namesOf(ids: string[]): Promise<Map<string, string>> {
  const list = [...new Set(ids)].map((id) => `"${id.replace(/"/g, '')}"`).join(',');
  const found = list ? await view('players', `&user_id=in.(${encodeURIComponent(list)})`) : [];
  return new Map((found ?? []).map((p) => [String(p.user_id), String(p.display_name)]));
}
