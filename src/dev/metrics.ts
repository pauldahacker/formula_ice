// Dev-only metrics dashboard (metrics.html). Reads the views from
// supabase/migrations/0007-0012 with the SERVICE key, so it must never reach a
// player: metrics.html is not a build input (vite.config.ts ships index.html
// only), and the guard below makes an accidental production build fail loudly
// rather than hand out the key.
import { TRACKS } from '../data/tracks';

if (import.meta.env.PROD) {
  throw new Error('metrics.html is a local tool - never build or deploy it');
}

const BASE = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_SERVICE_KEY as string | undefined;

const app = document.getElementById('app')!;
const sinceInput = document.getElementById('since') as HTMLInputElement;
const stamp = document.getElementById('stamp')!;

// CrazyGames Basic Launch day - the cut that drops itch and pre-launch history.
const LAUNCH_DAY = '2026-08-06';
sinceInput.value = localStorage.getItem('metrics.since') || LAUNCH_DAY;

// The day the build carrying the in-game hint sequence (drift at the lights,
// lift-off at 25s, pause at 50s), the leaderboard climb animation on a finished
// lap, and the removal of the mid-lap name and next-track prompts went live on
// CrazyGames: 2026-08-10, around 12:00 UTC.
//
// This is the DEPLOY DAY, and the comparison below throws it away rather than
// picking a side for it. Half of it ran the old build and half the new, so
// counting it as "before" flatters the baseline with new-build hours and counting
// it as "since" drags the result down with old-build ones - and on windows this
// short one contaminated day is most of the signal. The first honest day of the
// new build is the day after this one.
const HINTS_DAY = '2026-08-10';

// When the build carrying the pause_open event reached CrazyGames: the first such
// row on the table is 2026-08-12T15:08Z. The pause column below is blank-by-
// absence for everyone older, and a "no" from a player who last raced before this
// means the event did not exist, not that they never paused. Stated as a date
// rather than left as a warning about a build that has since gone out.
const PAUSE_EVENT_LIVE = '2026-08-12 17:08 Paris';

type Row = Record<string, any>;

// Why a view came back null, keyed by view name. A view that was never applied
// and a view that is there and failing are different jobs - apply a migration, or
// fix a query - and for a while both printed "apply migration NNNN", which sent
// you looking for a file already sitting on disk. v_retention_d1 hit its
// statement timeout for days behind that sentence.
const failures = new Map<string, string>();

// PostgREST with the service key. Returns null (rather than throwing) on any
// failure, so one broken section can say what happened and the rest still loads.
async function view(name: string, query = ''): Promise<Row[] | null> {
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
async function countRows(name: string, query = ''): Promise<number | null> {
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

const num = (n: number | null | undefined, digits = 0): string =>
  n === null || n === undefined ? '–' : n.toLocaleString('en-US', { maximumFractionDigits: digits });

const pct = (n: number | null | undefined): string => (n === null || n === undefined ? '–' : `${n}%`);

const secs = (s: number | null | undefined): string => {
  if (s === null || s === undefined || !Number.isFinite(Number(s))) return '–';
  const n = Number(s);
  const m = Math.floor(n / 60);
  return m > 0 ? `${m}m${String(Math.round(n % 60)).padStart(2, '0')}s` : `${Math.round(n)}s`;
};

// Postgres hands these back in UTC. Rendered in Paris time instead, pinned to the
// zone rather than the machine's, so a timestamp on this page always means the
// same clock the game was actually played on.
const PARIS = 'Europe/Paris';

function parisParts(iso: unknown): Record<string, string> | null {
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
function parisMidnightParam(day: string): string {
  const guess = new Date(`${day}T00:00:00Z`);
  const tz = new Intl.DateTimeFormat('en-GB', { timeZone: PARIS, timeZoneName: 'longOffset' })
    .formatToParts(guess)
    .find((p) => p.type === 'timeZoneName')?.value;
  // "GMT+02:00" -> "+02:00". Bare "GMT" is UTC, which has no suffix to strip.
  const offset = tz?.replace('GMT', '') || '';
  return encodeURIComponent(`${day}T00:00:00${offset || 'Z'}`);
}

// "08-06 14:23" - the engaged list spans days, so a bare clock would be unreadable.
const when = (iso: unknown): string => {
  const p = parisParts(iso);
  return p ? `${p.month}-${p.day} ${p.hour}:${p.minute}` : '–';
};

const ms = (v: number | null | undefined): string =>
  v === null || v === undefined ? '–' : `${(v / 1000).toFixed(3)}s`;

const esc = (s: unknown): string =>
  String(s ?? '').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]!);

function tile(value: string, label: string, sub = ''): string {
  return `<div class="tile"><div class="value">${value}</div><div class="label">${label}</div>${
    sub ? `<div class="sub">${sub}</div>` : ''
  }</div>`;
}

function section(title: string, note: string, body: string): string {
  return `<section><h2>${title}</h2><p class="note">${note}</p>${body}</section>`;
}

function missing(name: string, migration: string): string {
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
function barsH(items: { label: string; value: number; sub?: string; color?: string }[]): string {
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
function histogram(items: { label: string; value: number }[], color = 'var(--ice)'): string {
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
function daysBars(items: { label: string; value: number }[]): string {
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
function aggregateGate(daily: Row[], progress: Row[] | null): Row[] {
  const byTrack = new Map<string, Row>();
  for (const r of daily) {
    const e = byTrack.get(r.track_slug) ?? {
      track_slug: r.track_slug,
      display_name: r.display_name,
      trainer_ms: r.trainer_ms,
      players_started: 0,
      players_finished_a_lap: 0,
      beat_trainer: 0,
      earned_a_medal: 0,
    };
    e.players_started += Number(r.players_started ?? 0);
    e.players_finished_a_lap += Number(r.players_finished_a_lap ?? 0);
    e.beat_trainer += Number(r.beat_trainer ?? 0);
    e.earned_a_medal += Number(r.earned_a_medal ?? 0);
    byTrack.set(r.track_slug, e);
  }
  const bests = new Map<string, number[]>();
  for (const r of progress ?? []) {
    if (r.best_ms === null || r.best_ms === undefined) continue;
    const a = bests.get(r.track_slug) ?? [];
    a.push(Number(r.best_ms));
    bests.set(r.track_slug, a);
  }
  const share = (n: number, d: number): number | null => (d ? Math.round((1000 * n) / d) / 10 : null);
  return [...byTrack.values()]
    .map((e): Row => {
      const arr = (bests.get(e.track_slug) ?? []).sort((a, b) => a - b);
      return {
        ...e,
        pct_finished_a_lap: share(e.players_finished_a_lap, e.players_started),
        pct_of_starters_beat_trainer: share(e.beat_trainer, e.players_started),
        pct_of_finishers_beat_trainer: share(e.beat_trainer, e.players_finished_a_lap),
        median_best_ms: arr.length ? arr[Math.floor(arr.length / 2)] : null,
      };
    })
    .sort(byMenuOrder);
}

function table(headers: string[], rows: string[][]): string {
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
const parisToday = (offsetDays = 0): string => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return new Intl.DateTimeFormat('en-CA', { timeZone: PARIS }).format(d); // en-CA gives YYYY-MM-DD
};

// Calendar arithmetic on the date string itself, so it needs no zone: the day after
// '2026-08-13' is '2026-08-14' in any zone that labelled it the 13th.
const dayAfter = (day: string): string => {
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
const TRACK_ORDER = new Map(
  TRACKS.map((t, i) => [t.url.split('/').pop()!.replace(/\.json$/, ''), i] as const)
);

// Anything not in TRACKS - a retired map still holding rows in the database -
// sorts to the end rather than silently to the front.
const byMenuOrder = (a: Row, b: Row): number =>
  (TRACK_ORDER.get(String(a.track_slug)) ?? TRACKS.length) -
  (TRACK_ORDER.get(String(b.track_slug)) ?? TRACKS.length);

const sumOf = (rows: Row[], k: string): number => rows.reduce((a, r) => a + Number(r[k] ?? 0), 0);

// Weighted mean of `k` by `w`. Days are not equal - a day with 12 plays should not
// pull the average as hard as a day with 1,500 - so nothing here is a mean of means.
function weighted(rows: Row[], k: string, w: string): number | null {
  const d = sumOf(rows, w);
  if (!d) return null;
  return rows.reduce((a, r) => a + Number(r[k] ?? 0) * Number(r[w] ?? 0), 0) / d;
}

type Metric = {
  label: string;
  before: number | null;
  since: number | null;
  fmt: (n: number | null) => string;
  // Which direction counts as an improvement. null = context only, never coloured:
  // traffic is not a result, and colouring it invites reading a quiet Tuesday as a
  // regression.
  better: 'up' | 'down' | null;
  note?: string;
};

function metricRows(metrics: Metric[]): string[][] {
  return metrics.map((m) => {
    const { before, since, fmt, better } = m;
    let change = '<span class="dim">–</span>';
    if (before !== null && since !== null && before !== 0) {
      const pct = (100 * (since - before)) / before;
      const cls = better === null ? 'dim' : (pct > 0) === (better === 'up') ? 'good' : 'bad';
      change = `<span class="${cls}">${pct > 0 ? '+' : ''}${pct.toFixed(1)}%</span>`;
    }
    return [
      esc(m.label) + (m.note ? ` <span class="dim">${esc(m.note)}</span>` : ''),
      fmt(before),
      fmt(since),
      change,
    ];
  });
}

// Split every daily series at HINTS_DAY and stand the two halves side by side.
//
// Read it as a smoke alarm, not as a measurement. It is a before/after on live
// traffic with no control group: the two windows are different days of the week
// carrying whatever mix of players CrazyGames sent that day, and the same deploy
// also re-timed every medal, opened the leaderboard to everyone who finishes a
// lap, and deleted the two mid-lap prompts. It can tell you something moved. It
// cannot tell you which change moved it.
function hintsComparison(
  funnel: Row[] | null,
  playtime: Row[] | null,
  retention: Row[] | null,
  nextTrack: { before: number | null; since: number | null },
  since: string
): string {
  const title = 'Before / since the hints + climb animation';
  // Today is a part-day and would drag every average on whichever side it lands.
  const today = parisToday();
  // Strictly either side of the deploy day, which belongs to neither: `<` before,
  // `>` after, and the mixed day itself falls through both filters.
  const before = <T extends Row>(rows: T[], key: string) =>
    rows.filter((r) => String(r[key]) < HINTS_DAY && String(r[key]) >= since);
  const after = <T extends Row>(rows: T[], key: string) =>
    rows.filter((r) => String(r[key]) > HINTS_DAY && String(r[key]) < today);

  if (HINTS_DAY >= today) {
    return section(
      title,
      `Deployed ${HINTS_DAY}. That day is half old build and half new, so it counts for neither side.`,
      `<p class="missing">The first full day of the new build is ${parisToday(1)} - there is nothing to ` +
        `compare until it is over. Everything below is still the old build plus this morning.</p>`
    );
  }

  const fBefore = funnel ? before(funnel, 'day') : [];
  const fSince = funnel ? after(funnel, 'day') : [];
  const pBefore = playtime ? before(playtime, 'day') : [];
  const pSince = playtime ? after(playtime, 'day') : [];
  // D1 needs the whole day AFTER the cohort to have happened, so the last two days
  // are never final - not just today's, which the table below already greys out.
  const rSettled = (rows: Row[]) => rows.filter((r) => String(r.cohort_day) < parisToday(-1));
  const rBefore = retention ? rSettled(before(retention, 'cohort_day')) : [];
  const rSince = retention ? rSettled(after(retention, 'cohort_day')) : [];

  const perDay = (rows: Row[], k: string) => (rows.length ? sumOf(rows, k) / rows.length : null);
  const share = (rows: Row[], k: string) => {
    const players = sumOf(rows, 'players');
    return players ? (100 * sumOf(rows, k)) / players : null;
  };
  const per100 = (n: number | null, rows: Row[]) => {
    const players = sumOf(rows, 'players');
    return n === null || !players ? null : (100 * n) / players;
  };

  const pct1 = (n: number | null) => (n === null ? '–' : `${n.toFixed(1)}%`);
  const metrics: Metric[] = [
    { label: 'players per day', before: perDay(fBefore, 'players'), since: perDay(fSince, 'players'),
      fmt: (n) => num(n, 0), better: null, note: 'context, not a result' },
    { label: 'started a race', before: share(fBefore, 'started_race'), since: share(fSince, 'started_race'),
      fmt: pct1, better: 'up', note: 'of players' },
    { label: 'finished a lap', before: share(fBefore, 'finished_lap'), since: share(fSince, 'finished_lap'),
      fmt: pct1, better: 'up', note: 'of players - what the drift hint is for' },
    { label: 'avg driving time per play', before: weighted(pBefore, 'avg_s', 'played'),
      since: weighted(pSince, 'avg_s', 'played'), fmt: (n) => secs(n), better: 'up',
      note: 'the CrazyGames number' },
    { label: 'avg laps per play', before: weighted(pBefore, 'avg_laps', 'plays'),
      since: weighted(pSince, 'avg_laps', 'plays'), fmt: (n) => num(n, 2), better: 'up' },
    { label: 'D1 retention', before: weighted(rBefore, 'pct_d1', 'new_players'),
      since: weighted(rSince, 'pct_d1', 'new_players'), fmt: pct1, better: 'up',
      note: 'settled cohorts only' },
    { label: 'next-track clicks per 100 players', before: per100(nextTrack.before, fBefore),
      since: per100(nextTrack.since, fSince), fmt: (n) => num(n, 2), better: 'up',
      note: 'the prompt was deleted - pause has to carry this now' },
  ];

  const body = table(['metric', `before (${fBefore.length}d)`, `since (${fSince.length}d)`, 'change'], metricRows(metrics));
  // A single day either side is one weekday against another, and CrazyGames
  // traffic is not flat across the week. Say so rather than let a green +40% on
  // half a day of data read as a result.
  const thin =
    fSince.length < 2 || fBefore.length < 2
      ? `<p class="missing">Windows this short are weekday noise, not signal - ` +
        `${fBefore.length} full day(s) before, ${fSince.length} since. Give it three or four days.</p>`
      : '';
  return section(
    title,
    `Deployed ${HINTS_DAY}: the drift/lift/pause hints, the climb animation on a finished lap, and the ` +
      `removal of the name and next-track prompts. ${HINTS_DAY} itself is thrown away - half of it ran ` +
      `each build - and so is today, which is a part-day. "Before" starts at the Since box above. Expect ` +
      `the first day or two after a deploy to still carry some players on a cached bundle. No control ` +
      `group and several changes shipped together: treat a red row as "go look", not as a verdict.`,
    body + thin
  );
}

async function render() {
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

  // The player-keyed funnel, not the session one: picking a track used to be a
  // page load with a fresh session id, so session percentages compared menu loads
  // against track loads rather than measuring anyone's journey.
  const [
    funnel, visits, gate, gateDaily, progress, top, engaged, playtime, retention,
    load, abandon, devices, sources, byHour, quitLap, conversion, outcome,
  ] = await Promise.all([
      view('v_funnel_users_daily', `&day=gte.${since}&order=day.desc`),
      // Durations still come from the session view: how long a VISIT lasted is a
      // session question, and the player-keyed funnel has no clock in it.
      view('v_funnel_daily', `&day=gte.${since}&order=day.desc`),
      view('v_trainer_gate'),
    // Cohort-dated (0020), so the gate can follow the Since box instead of pooling
    // every wave of arrivals into one all-time number.
    view('v_trainer_gate_daily', `&cohort_day=gte.${since}`),
      view('v_player_progress', `&first_lap_at=gte.${parisMidnightParam(since)}`),
      view('v_top_players', `&last_seen=gte.${parisMidnightParam(since)}&order=last_seen.desc&limit=25`),
      // Same view, the other reading: who drove the most rather than who drove last.
      view('v_top_players', `&last_seen=gte.${parisMidnightParam(since)}&order=laps.desc&limit=25`),
      view('v_playtime_daily', `&day=gte.${since}&order=day.desc`),
      view('v_retention_d1', `&cohort_day=gte.${since}&order=cohort_day.desc`),
      view('v_load_daily', `&day=gte.${since}&order=day.desc`),
    view('v_load_abandon_daily', `&day=gte.${since}&order=day.desc`),
    view('v_devices_daily', `&day=gte.${since}`),
      view('v_sessions_by_source', `&day=gte.${since}`),
      view('v_plays_by_hour', `&day=gte.${since}`),
      // 0029. Pooled across days in the render below rather than fetched pooled:
      // the view is daily so the Since box still governs it, and a per-track
      // distribution split six ways has too few plays per cell to read.
      view('v_quit_lap', `&day=gte.${since}`),
      // 0031. The one figure on this page that is directly comparable to the
      // number CrazyGames scores the game on.
      view('v_gameplay_conversion_daily', `&day=gte.${since}&order=day.desc`),
      // 0040. Per track per day; pooled in the render, because a per-day split of
      // four outcomes across six tracks is too few players per cell to read.
      view('v_trainer_outcome', `&day=gte.${since}`),
    ]);

  // next_track has no daily view - it is one number per window, so it is counted
  // rather than fetched. Clean events, like the funnel it is divided by, or the
  // ratio would be real clicks over a crawler-padded player count.
  // Same cut as the daily series: strictly before the deploy day, strictly after
  // it, and the mixed day itself counted by neither.
  const [nextBefore, nextSince] = await Promise.all([
    countRows('v_events_clean', `&event=eq.next_track&created_at=gte.${parisMidnightParam(since)}&created_at=lt.${parisMidnightParam(HINTS_DAY)}`),
    countRows('v_events_clean', `&event=eq.next_track&created_at=gte.${parisMidnightParam(dayAfter(HINTS_DAY))}&created_at=lt.${parisMidnightParam(parisToday())}`),
  ]);

  const parts: string[] = [];

  // First on the page on purpose: when a build has just gone out, "did it help"
  // is the only question being asked, and it should not be below nine sections.
  parts.push(hintsComparison(funnel, playtime, retention, { before: nextBefore, since: nextSince }, since));

  // --- Gameplay conversion, CrazyGames' own definition -----------------------
  // Second on the page, above the local funnel: this is the figure their quality
  // score actually moves on, and every percentage below it is a proxy for it.
  // The view has been reshaped twice, and each older shape breaks this section in
  // a way that looks like data rather than like a missing migration: without
  // `source` every row filters out and the tiles read "–" as though no one
  // visited; without `device` the split below reads 0% for both touch and mouse
  // while the totals look fine. Name the migration instead.
  const convShape =
    conversion && conversion.length
      ? !('source' in conversion[0])
        ? '0032_conversion_by_source.sql (this is still the 0031 view: it pools every host and counts visits from before the clock existed)'
        : !('device' in conversion[0])
          ? '0033_conversion_by_device.sql (this is the 0032 view: correct overall, but it cannot separate touch from mouse)'
          : null
      : null;
  if (convShape) {
    parts.push(
      section(
        'Gameplay conversion (CrazyGames definition)',
        'Plays of at least 1 minute over visits to the game page.',
        `<p class="missing">v_gameplay_conversion_daily is out of date. Apply supabase/migrations/${esc(convShape)}.</p>`
      )
    );
  } else if (conversion && conversion.length) {
    // CrazyGames only. 0032 splits the view by source because pooling them was
    // wrong twice over: dev sessions load the page constantly and almost never
    // drive for a minute, and itch is a different portal's audience. Their
    // dashboard scores their traffic, so this has to as well.
    const cg = conversion.filter((r) => r.source === 'crazygames');
    const other = conversion.filter((r) => r.source !== 'crazygames');
    const visitsTotal = sumOf(cg, 'visits');
    const playsTotal = sumOf(cg, 'plays');
    const minuteTotal = sumOf(cg, 'plays_1min');
    // Summed then divided, not an average of the daily percentages: a quiet day
    // would otherwise weigh as much as a busy one. Same rule for the device
    // split below - a ratio of sums, never a mean of ratios.
    const rate = visitsTotal ? (100 * minuteTotal) / visitsTotal : null;
    const ofPlays = playsTotal ? (100 * minuteTotal) / playsTotal : null;
    const forDevice = (d: string) => {
      const rows = cg.filter((r) => r.device === d);
      const v = sumOf(rows, 'visits');
      const m = sumOf(rows, 'plays_1min');
      return { visits: v, minute: m, rate: v ? (100 * m) / v : null };
    };
    const touch = forDevice('touch');
    const mouse = forDevice('mouse');
    // Rows now come one per day PER DEVICE, so the daily series has to be folded
    // back before it can be charted or tabulated - otherwise every day appears
    // twice and the bars alternate between two half-height readings.
    const byDay = new Map<string, { visits: number; plays: number; minute: number }>();
    for (const r of cg) {
      const k = String(r.day);
      const acc = byDay.get(k) ?? { visits: 0, plays: 0, minute: 0 };
      acc.visits += Number(r.visits ?? 0);
      acc.plays += Number(r.plays ?? 0);
      acc.minute += Number(r.plays_1min ?? 0);
      byDay.set(k, acc);
    }
    const days = [...byDay.entries()]
      .map(([day, v]) => ({
        day,
        ...v,
        pct: v.visits ? (100 * v.minute) / v.visits : null,
        pctOfPlays: v.plays ? (100 * v.minute) / v.plays : null,
      }))
      .sort((a, b) => (a.day < b.day ? 1 : -1));
    parts.push(
      section(
        'Gameplay conversion (CrazyGames definition)',
        'CrazyGames traffic only. A PLAY is one gameplayStart to gameplayStop, which here means one track ' +
          'opened, so a visit that races three tracks is three plays (0035 - counting it per visit read ~16 ' +
          'points low). A VISIT is one sessionStorage visit id, so browsing the menu and then racing counts ' +
          'once. The clock is theirs: gameplay only, and only while the page is visible. Days before active_ms ' +
          'shipped (2026-08-07 16:19Z) are excluded from both sides. ' +
          'READ THE DESKTOP TILE AGAINST THEIR SCORE, NOT THE MOBILE ONE. The denominator here is visits that ' +
          'LOADED the game - our first event needs the bundle to have run - while theirs counts arrivals at ' +
          'the page. On desktop the game loads with the page and the two nearly agree (74.1% against their ' +
          '70.01% over 2026-08-06..11). On mobile it waits behind their splash until the player taps, and we ' +
          'see only ~56% of the visits they count, so this reads ~73% against their 40.56%. That gap is a ' +
          'denominator we cannot observe, not a measurement error - see migration 0036.',
        `<div class="tiles">
          ${tile(
            rate === null ? '–' : `${rate.toFixed(1)}%`,
            'gameplay conversion',
            `${num(minuteTotal)} plays of 1min+ over ${num(visitsTotal)} visits`
          )}
          ${tile(
            ofPlays === null ? '–' : `${ofPlays.toFixed(1)}%`,
            'of plays that started',
            'of the tracks that were opened, how many held someone a minute. Low here is a first-30-seconds problem; low only on the left is a never-reached-gameplay one'
          )}
          ${tile(
            touch.rate === null ? '–' : `${touch.rate.toFixed(1)}%`,
            'touch (post-load only)',
            `${num(touch.minute)} plays of 1min+ over ${num(touch.visits)} visits that loaded - not comparable to their mobile score`
          )}
          ${tile(
            mouse.rate === null ? '–' : `${mouse.rate.toFixed(1)}%`,
            'mouse (CG-comparable)',
            `${num(mouse.minute)} plays of 1min+ over ${num(mouse.visits)} visits`
          )}
          ${tile(num(visitsTotal), 'CrazyGames visits in range')}
          ${tile(
            num(sumOf(other, 'visits')),
            'visits excluded',
            other.length ? `${[...new Set(other.map((r) => String(r.source)))].join(', ')}` : 'none'
          )}
        </div>` +
          daysBars(
            [...days].reverse().map((r) => ({ label: r.day.slice(5), value: Number(r.pct?.toFixed(1) ?? 0) }))
          ) +
          table(
            ['day', 'device', 'visits', 'plays', 'plays 1min+', 'conversion', 'of plays that started'],
            // Per device, then the day's total - the split is the point, but the
            // pooled row is what compares against their single figure.
            days.flatMap((d) => [
              ...cg
                .filter((r) => String(r.day) === d.day)
                .map((r) => [
                  esc(r.day),
                  esc(r.device),
                  num(r.visits),
                  num(r.plays),
                  num(r.plays_1min),
                  pct(r.pct_gameplay_conversion),
                  pct(r.pct_of_plays),
                ]),
              [
                esc(d.day),
                '<strong>both</strong>',
                `<strong>${num(d.visits)}</strong>`,
                `<strong>${num(d.plays)}</strong>`,
                `<strong>${num(d.minute)}</strong>`,
                `<strong>${d.pct === null ? '–' : d.pct.toFixed(1) + '%'}</strong>`,
                `<strong>${d.pctOfPlays === null ? '–' : d.pctOfPlays.toFixed(1) + '%'}</strong>`,
              ],
            ])
          )
      )
    );
  } else {
    parts.push(
      section(
        'Gameplay conversion (CrazyGames definition)',
        'Plays of at least 1 minute over visits to the game page.',
        // The latest of the three, not 0031: they run in order anyway, and the
        // last one is the shape this section reads.
        missing('v_gameplay_conversion_daily', '0033_conversion_by_device.sql')
      )
    );
  }

  // --- Headline tiles, from the funnel rows in range -------------------------
  if (funnel) {
    // Day rows are per player per day, so a player active on two days counts on
    // both - summing them measures player-days, which is what a daily funnel is.
    const players = funnel.reduce((a, r) => a + Number(r.players ?? 0), 0);
    const opened = funnel.reduce((a, r) => a + Number(r.opened_track ?? 0), 0);
    const started = funnel.reduce((a, r) => a + Number(r.started_race ?? 0), 0);
    const finished = funnel.reduce((a, r) => a + Number(r.finished_lap ?? 0), 0);
    // Added by 0025. Days collected before that migration have no column at all,
    // so this reads 0 for them - the tile says so rather than implying nobody
    // paused. Once the whole window is post-0025 the caveat can go.
    const paused = funnel.reduce((a, r) => a + Number(r.opened_pause ?? 0), 0);
    const share = (n: number) => (players ? `${((100 * n) / players).toFixed(1)}%` : '–');
    // Duration and laps are per visit, so they come from the session view keyed by
    // day. Days before the visit-id fix count page loads, which cuts a menu-then-
    // track visit in two and shortens the average.
    const byDay = new Map((visits ?? []).map((r) => [String(r.day), r]));
    const drives = (visits ?? []).filter((r) => r.avg_driving_session_s);
    const avgDrive = drives.length
      ? drives.reduce((a, r) => a + Number(r.avg_driving_session_s), 0) / drives.length
      : null;
    const avgLaps = drives.length
      ? drives.reduce((a, r) => a + Number(r.avg_laps_when_driving ?? 0), 0) / drives.length
      : null;
    parts.push(
      section(
        'Since ' + since,
        'One player-day per row: a guest id that showed up on a given day, and how far it got.',
        `<div class="tiles">
          ${tile(num(players), 'players')}
          ${tile(share(opened), 'opened a track', `${num(opened)} players`)}
          ${tile(share(started), 'started a race', `${num(started)} players`)}
          ${tile(share(finished), 'finished a lap', `${num(finished)} players`)}
          ${tile(
            share(paused),
            'opened pause',
            paused
              ? `${num(paused)} players - the board, the rival picker and the other maps are all behind it`
              : 'no data before the 0025 migration'
          )}
          ${tile(secs(avgDrive), 'avg driving visit', 'first event to last - not the CG number')}
          ${tile(num(avgLaps, 1), 'laps per driving visit')}
        </div>`
      )
    );

    // --- Playtime, measured the way CrazyGames measures it --------------------
    if (playtime && playtime.length) {
      // Weighted by plays, so a quiet day can't drag the average around.
      const played = playtime.reduce((a, r) => a + Number(r.played ?? 0), 0);
      const avg = played
        ? playtime.reduce((a, r) => a + Number(r.avg_s ?? 0) * Number(r.played ?? 0), 0) / played
        : null;
      // Since 0028 the visible columns carry the same filter as the driving ones,
      // so they weigh the same plays - and the two are finally subtractable. The
      // old all-plays reading lives on in avg_visible_s_all_plays.
      const plays = playtime.reduce((a, r) => a + Number(r.plays ?? 0), 0);
      const avgVisible = played
        ? playtime.reduce((a, r) => a + Number(r.avg_visible_s ?? 0) * Number(r.played ?? 0), 0) / played
        : null;
      const overhead = avg !== null && avgVisible !== null ? avgVisible - avg : null;
      parts.push(
        section(
          'Playtime, the CrazyGames way',
          'Clock runs only between gameplayStart and gameplayStop, and only while the page is visible. ' +
            'Menu time, pauses and tabbed-away minutes are excluded - this is the number to hold against their 10m benchmark. ' +
            'Since 0028 the visible columns count the same plays as the driving ones, so the gap between them is menu and loading ' +
            'rather than the bounce rate it used to be; the old reading is the "incl. bounces" pair.',
          `<div class="tiles">
            ${tile(secs(avg), 'avg driving time per play', `${num(played)} of ${num(plays)} plays reached gameplay`)}
            ${tile(secs(avgVisible), 'avg visible time per play', overhead === null ? 'menu and loading included' : `${secs(overhead)} of it menu and loading`)}
            ${tile(secs(playtime[0]?.median_s), 'median driving, latest day')}
            ${tile(secs(playtime[0]?.longest_s), 'longest play, latest day')}
          </div>` +
            table(
              [
                'day', 'plays', 'reached gameplay', 'driving avg', 'driving median',
                'visible avg', 'visible median', 'driving avg incl. bounces',
                'visible avg incl. bounces', 'longest', 'laps', 'pages',
              ],
              playtime.map((r) => [
                esc(r.day),
                num(r.plays),
                num(r.played),
                secs(r.avg_s),
                secs(r.median_s),
                secs(r.avg_visible_s),
                secs(r.median_visible_s),
                secs(r.avg_s_all_plays),
                secs(r.avg_visible_s_all_plays),
                secs(r.longest_s),
                num(r.avg_laps, 1),
                num(r.avg_pages, 1),
              ])
            )
        )
      );
    } else {
      // Empty is not the same as absent here: the view lands with db push, but
      // stays empty until a deployed build starts sending active_ms.
      parts.push(
        section(
          'Playtime, the CrazyGames way',
          'The only figure comparable to their "average time played per play".',
          playtime
            ? `<p class="missing">View is live but no play has reported active_ms yet - upload a build that sends it.</p>`
            : missing('v_playtime_daily', '0016_playtime.sql')
        )
      );
    }

    // --- Where the session ends (0029) ----------------------------------------
    // The median driving time has not moved through four difficulty changes, so
    // this asks what those changes assumed: at the moment someone leaves, had they
    // just finished a lap or were they part way through one? A quit on the beat
    // after lap_finish is a player who saw the game clearly and passed - answered
    // with a reason to go again. A quit mid-lap is friction. Pooled across the
    // window, because per-track-per-day cells are too thin to read.
    if (quitLap && quitLap.length) {
      type Cell = { plays: number; after: number; mid: number; noLap: number; lapSum: number };
      const cell = (): Cell => ({ plays: 0, after: 0, mid: 0, noLap: 0, lapSum: 0 });
      const byTrack = new Map<string, Cell>();
      const byLap = new Map<number, Cell>();
      const all = cell();
      for (const r of quitLap) {
        const laps = Number(r.laps_done ?? 0);
        const plays = Number(r.plays ?? 0);
        const after = Number(r.ended_after_lap ?? 0);
        const mid = Number(r.ended_mid_lap ?? 0);
        const track = byTrack.get(String(r.track ?? '?')) ?? cell();
        const lap = byLap.get(laps) ?? cell();
        for (const c of [track, lap, all]) {
          c.plays += plays;
          c.after += after;
          c.mid += mid;
          c.lapSum += laps * plays;
          if (laps === 0) c.noLap += plays;
        }
        byTrack.set(String(r.track ?? '?'), track);
        byLap.set(laps, lap);
      }
      // Rounded to a tenth like the SQL-side percentages, so a number that appears
      // in both places reads the same.
      const share = (n: number, d: number): number | null =>
        d ? Math.round((1000 * n) / d) / 10 : null;
      const tracks = [...byTrack.entries()].sort((a, b) => b[1].plays - a[1].plays);
      const laps = [...byLap.entries()].sort((a, b) => a[0] - b[0]);
      const midShare = share(all.mid, all.plays);

      parts.push(
        section(
          'Where the session ends',
          'Final page of each visit, races only. A page that ended in next_track is a player moving on, not leaving, ' +
            'and is excluded - as is session_end, which fires on every tab-away and would otherwise be everyone\'s last event. ' +
            '"Mid-lap" folds in quits from the pause menu; v_quit_point splits those out.',
          `<div class="tiles">
            ${tile(pct(midShare), 'end mid-lap', 'the rest finished a lap and stopped')}
            ${tile(pct(share(all.noLap, all.plays)), 'never completed a lap', 'started a race, left without a circuit')}
            ${tile(num(all.plays), 'endings in range')}
            ${tile(num(all.plays ? all.lapSum / all.plays : null, 1), 'avg laps before leaving')}
          </div>` +
            table(
              ['track', 'endings', 'never finished a lap', 'ended mid-lap', 'ended after a lap', 'avg laps'],
              tracks.map(([name, c]) => {
                const nl = share(c.noLap, c.plays) ?? 0;
                return [
                  esc(name),
                  num(c.plays),
                  `<span class="${nl >= 25 ? 'bad' : 'good'}">${num(c.noLap)} (${pct(share(c.noLap, c.plays))})</span>`,
                  pct(share(c.mid, c.plays)),
                  pct(share(c.after, c.plays)),
                  num(c.plays ? c.lapSum / c.plays : null, 1),
                ];
              })
            ) +
            table(
              ['laps completed', 'endings', 'share', 'ended after the lap', 'ended mid-lap'],
              laps.map(([n, c]) => [
                n >= 10 ? '10+' : String(n),
                num(c.plays),
                pct(share(c.plays, all.plays)),
                num(c.after),
                num(c.mid),
              ])
            )
        )
      );
    } else {
      parts.push(
        section(
          'Where the session ends',
          'Whether the 90-second median is a hook problem or a friction problem.',
          quitLap
            ? `<p class="missing">View is live but no ending has been recorded yet.</p>`
            : missing('v_quit_lap', '0029_quit_point.sql')
        )
      );
    }

    // --- When people play -------------------------------------------------
    // Every hour gets a bar whether or not anyone played in it: gaps are the
    // finding here, and a chart that omits them would put 3am next to 9am and
    // read as though the night were busy.
    if (byHour && byHour.length) {
      const perHour = new Array(24).fill(0);
      const drovePerHour = new Array(24).fill(0);
      for (const r of byHour) {
        const h = Number(r.hour);
        if (h >= 0 && h < 24) {
          perHour[h] += Number(r.plays ?? 0);
          drovePerHour[h] += Number(r.played ?? 0);
        }
      }
      const total = perHour.reduce((a, b) => a + b, 0);
      const peak = perHour.indexOf(Math.max(...perHour));
      // Quietest hour that anyone actually played in - the true zero hours are
      // the middle of the night and saying "4am is quietest" is not a finding.
      const active = perHour.map((v, h) => ({ v, h })).filter((x) => x.v > 0);
      const quiet = active.length ? active.reduce((a, b) => (b.v < a.v ? b : a)).h : null;
      const hh = (h: number) => `${String(h).padStart(2, '0')}:00`;
      parts.push(
        section(
          'When people play',
          'Plays by hour of day, Europe/Paris - the same clock as every other time on this page. ' +
            'One play is one visit\'s driving session, so a track change does not count twice. ' +
            'Reads the whole history in the Since box, including plays from before this chart existed.',
          `<div class="tiles">
            ${tile(hh(peak), 'busiest hour', `${num(perHour[peak])} plays`)}
            ${tile(quiet === null ? '–' : hh(quiet), 'quietest active hour', quiet === null ? '' : `${num(perHour[quiet])} plays`)}
            ${tile(num(total), 'plays in range')}
            ${tile(
              total ? `${Math.round((100 * drovePerHour.reduce((a, b) => a + b, 0)) / total)}%` : '–',
              'reached gameplay',
              'the rest arrived and left'
            )}
          </div>` +
            histogram(perHour.map((v, h) => ({ label: String(h), value: v })))
        )
      );
    } else {
      parts.push(
        section(
          'When people play',
          'Plays by hour of day.',
          byHour
            ? `<p class="missing">View is live but no play falls in this window.</p>`
            : missing('v_plays_by_hour', '0026_plays_by_hour.sql')
        )
      );
    }

    // --- Funnel ---------------------------------------------------------------
    parts.push(
      section(
        'Where people stop',
        'Each bar is players reaching that step. The gap between bars is what that step costs you.',
        barsH([
          { label: 'showed up', value: players },
          { label: 'opened a track', value: opened, sub: share(opened), color: 'var(--ice)' },
          { label: 'started a race', value: started, sub: share(started), color: 'var(--good)' },
          { label: 'finished a lap', value: finished, sub: share(finished), color: 'var(--good)' },
        ])
      )
    );

    // Oldest first: the funnel rows arrive newest-first for the table below.
    const chronological = [...funnel].reverse();
    parts.push(
      section(
        'Players per day',
        `One bar per day since ${since}, counting distinct guest ids that showed up. Follows the Since box above.`,
        daysBars(chronological.map((r) => ({ label: String(r.day).slice(5), value: Number(r.players ?? 0) })))
      )
    );

    parts.push(
      section(
        'By day',
        'Players, not visits: one row per guest id per day. started % was the stand-in for CrazyGames ' +
          'gameplay conversion before there was a real one - use the section at the top of the page for that. ' +
          'This one counts anyone who reached a standing start, however briefly, and divides by players rather ' +
          'than by visits, so it reads several points higher.',
        table(
          ['day', 'players', 'opened', 'started', 'finished', 'opened %', 'started %', 'finished %', 'left from menu', 'avg drive', 'laps'],
          funnel.map((r) => {
            const v = byDay.get(String(r.day));
            return [
              esc(r.day),
              num(r.players),
              num(r.opened_track),
              num(r.started_race),
              num(r.finished_lap),
              pct(r.pct_opened_track),
              pct(r.pct_started_race),
              pct(r.pct_finished_lap),
              num(r.left_from_menu),
              secs(v?.avg_driving_session_s),
              num(v?.avg_laps_when_driving, 1),
            ];
          })
        )
      )
    );
  } else {
    parts.push(section('Funnel', '', missing('v_funnel_users_daily', '0013_funnel_by_player.sql')));
  }

  // --- D1 retention ---------------------------------------------------------
  if (retention) {
    // Today's cohort has no D1 window yet, so its 0 is arithmetic, not a result.
    const today = new Date().toISOString().slice(0, 10);
    parts.push(
      section(
        'Do they come back?',
        'Share of each day\'s new players who fired any event the next day. CrazyGames considers 10-15% strong. ' +
          'Since 0017 the denominator is the clean event stream, so crawlers no longer pad a cohort.',
        table(
          ['cohort', 'new players', 'came back', 'D1'],
          retention.map((r) => {
            const p = Number(r.pct_d1 ?? 0);
            const pending = String(r.cohort_day) >= today;
            const cls = pending ? 'dim' : p >= 10 ? 'good' : 'bad';
            return [
              esc(r.cohort_day),
              num(r.new_players),
              num(r.returned_d1),
              `<span class="${cls}">${pending ? 'window still open' : pct(r.pct_d1)}</span>`,
            ];
          })
        )
      )
    );
  } else {
    parts.push(section('Do they come back?', '', missing('v_retention_d1', '0007_metrics_views.sql')));
  }

  // --- Per-player distributions --------------------------------------------
  if (progress) {
    const byPlayer = new Map<string, { laps: number; tracks: number }>();
    for (const r of progress) {
      const e = byPlayer.get(r.user_id) ?? { laps: 0, tracks: 0 };
      e.laps += Number(r.laps ?? 0);
      e.tracks += 1;
      byPlayer.set(r.user_id, e);
    }
    const players = [...byPlayer.values()];
    const lapBuckets = [
      { label: '1', test: (n: number) => n === 1 },
      { label: '2-4', test: (n: number) => n >= 2 && n <= 4 },
      { label: '5-9', test: (n: number) => n >= 5 && n <= 9 },
      { label: '10-19', test: (n: number) => n >= 10 && n <= 19 },
      { label: '20-49', test: (n: number) => n >= 20 && n <= 49 },
      { label: '50+', test: (n: number) => n >= 50 },
    ].map((b) => ({ label: b.label, value: players.filter((p) => b.test(p.laps)).length }));

    const maxTracks = TRACKS.length;
    const trackBuckets = Array.from({ length: maxTracks }, (_, i) => ({
      label: String(i + 1),
      value: players.filter((p) => p.tracks === i + 1).length,
    }));
    const oneTrack = trackBuckets[0]?.value ?? 0;
    const onePct = players.length ? ((100 * oneTrack) / players.length).toFixed(0) : '–';

    parts.push(
      section(
        'Laps per player',
        `${num(players.length)} players who finished at least one lap. The tail on the right is where playtime comes from.`,
        histogram(lapBuckets)
      )
    );
    parts.push(
      section(
        'Tracks per player',
        `${onePct}% ever finish a lap on only one track — with ${maxTracks} tracks built, that is the cheapest playtime ` +
          `left on the table. Counts tracks with a COMPLETED LAP, not tracks opened: v_player_progress has no row until a ` +
          `lap lands, so someone who opens a second track and bounces off it still counts as one here.`,
        histogram(trackBuckets, 'var(--rival)')
      )
    );
  } else {
    parts.push(section('Per-player', '', missing('v_player_progress', '0007_metrics_views.sql')));
  }

  // --- The trainer gate -----------------------------------------------------
  if (gate) {
    // Cohort-dated when 0020 is applied, all-time otherwise. The difference
    // matters: pooled over every wave, the median tracks arrivals, not the game.
    const dated = Boolean(gateDaily && gateDaily.length);
    // Menu order on both paths: aggregateGate already sorts that way, and the
    // all-time view arrives ordered by traffic from SQL, so it is re-sorted here
    // rather than left to disagree with the cohort-dated table it stands in for.
    const gateRows = dated ? aggregateGate(gateDaily!, progress) : [...gate].sort(byMenuOrder);
    const v2 = gateRows.length > 0 && 'players_started' in gateRows[0];
    parts.push(
      section(
        'The Professor Ice gate',
        'Everything competitive (leaderboard, rivals, pre-race board) is locked behind the trainer time. A median best slower than the trainer is marked red: the typical player never gets through. ' +
          (dated
            ? `Cohorts since ${since} only — set Since to the day a trainer was re-recorded to read the gate under that trainer alone.`
            : 'All-time: apply 0020 to make this follow the Since box.'),
        table(
          v2
            ? ['track', 'started', 'finished a lap', 'beat trainer', '% of starters', '% of finishers', 'medals', 'median best', 'trainer']
            : ['track', 'finished a lap', 'beat trainer', '%', 'medals', 'median', 'trainer'],
          gateRows.map((r) => {
            const median = Number(r.median_best_ms ?? r.median_lap_ms);
            const slow = Number.isFinite(median) && median > Number(r.trainer_ms);
            const medianCell = `<span class="${slow ? 'bad' : 'good'}">${ms(median)}</span>`;
            return v2
              ? [
                  esc(r.display_name),
                  num(r.players_started),
                  `${num(r.players_finished_a_lap)} <span class="dim">${pct(r.pct_finished_a_lap)}</span>`,
                  num(r.beat_trainer),
                  pct(r.pct_of_starters_beat_trainer),
                  pct(r.pct_of_finishers_beat_trainer),
                  num(r.earned_a_medal),
                  medianCell,
                  ms(r.trainer_ms),
                ]
              : [
                  esc(r.display_name),
                  num(r.players_who_finished_a_lap),
                  num(r.beat_trainer),
                  pct(r.pct_beat_trainer),
                  num(r.earned_a_medal),
                  medianCell,
                  ms(r.trainer_ms),
                ];
          })
        ) + (v2 ? '' : `<p class="missing">Showing the old view - apply 0011_trainer_gate_v2.sql for the honest denominator.</p>`)
      )
    );
  } else {
    parts.push(section('The Professor Ice gate', '', missing('v_trainer_gate', '0008_track_targets.sql')));
  }

  // --- Either side of the gate ----------------------------------------------
  // The gate above says how many get through. This says whether the gate is worth
  // having: who it turns away, and whether clearing it changes what a player does
  // next.
  if (outcome && outcome.length) {
    type Bucket = { met: number; gave: number; beat: number; laps: number; other: number; stopped: number };
    const perTrack = new Map<string, Bucket>();
    for (const r of outcome) {
      const k = String(r.display_name ?? r.track_slug);
      const b = perTrack.get(k) ?? { met: 0, gave: 0, beat: 0, laps: 0, other: 0, stopped: 0 };
      b.met += Number(r.finished_a_lap ?? 0);
      b.gave += Number(r.gave_up ?? 0);
      b.beat += Number(r.beat_trainer ?? 0);
      b.laps += Number(r.kept_racing ?? 0);
      b.other += Number(r.moved_on ?? 0);
      b.stopped += Number(r.stopped ?? 0);
      perTrack.set(k, b);
    }
    const ordered = [...perTrack.entries()].sort(
      (a, b) => (TRACK_ORDER.get(a[0]) ?? 99) - (TRACK_ORDER.get(b[0]) ?? 99) || b[1].met - a[1].met
    );
    parts.push(
      section(
        'Either side of the gate',
        'Players who finished a lap and so actually met Professor Ice. "More laps" is another lap on ' +
          'the SAME track after the winning one; "other track" is a different track opened after it. ' +
          'The two overlap - doing both is the best outcome there is - so "carried on" is winners minus ' +
          'stopped rather than the two added. ' +
          'These describe the gate opening in SILENCE: the medal celebration is not deployed yet, so ' +
          'this is the baseline to read the same table against once it is.',
        table(
          ['track', 'met him', 'gave up', 'beat him', 'more laps', 'other track', 'stopped', 'carried on'],
          ordered.map(([name, b]) => {
            // Winners minus stopped, not laps+other, which double-counts anyone
            // who did both.
            const carried = b.beat - b.stopped;
            const gaveShare = b.met ? (100 * b.gave) / b.met : 0;
            return [
              esc(name),
              num(b.met),
              // Red past 45%: at that point the gate is turning away more than it
              // lets through, which is the shape that made the old trainers wrong.
              `<span class="${gaveShare > 45 ? 'bad' : 'dim'}">${b.met ? gaveShare.toFixed(0) : '–'}%</span>`,
              num(b.beat),
              num(b.laps),
              num(b.other),
              num(b.stopped),
              `<span class="${carried / (b.beat || 1) > 0.8 ? 'good' : ''}">${
                b.beat ? ((100 * carried) / b.beat).toFixed(0) : '–'
              }%</span>`,
            ];
          })
        )
      )
    );
  } else {
    parts.push(
      section('Either side of the gate', '', missing('v_trainer_outcome', '0040_trainer_outcome.sql'))
    );
  }

  // --- Device + source split ------------------------------------------------
  const splitBody: string[] = [];
  if (devices && devices.length) {
    const byDevice = new Map<string, { sessions: number; drove: number }>();
    for (const r of devices) {
      const e = byDevice.get(r.device) ?? { sessions: 0, drove: 0 };
      e.sessions += Number(r.sessions ?? 0);
      e.drove += Number(r.drove ?? 0);
      byDevice.set(r.device, e);
    }
    splitBody.push(
      table(
        ['device', 'sessions', 'drove', 'drove %'],
        [...byDevice.entries()].map(([d, v]) => [
          esc(d),
          num(v.sessions),
          num(v.drove),
          v.sessions ? `${((100 * v.drove) / v.sessions).toFixed(1)}%` : '–',
        ])
      )
    );
  } else {
    splitBody.push(missing('v_devices_daily', '0010_events_device.sql (and ship a build that sends it)'));
  }
  if (sources && sources.length) {
    const bySource = new Map<string, number>();
    for (const r of sources) bySource.set(r.source, (bySource.get(r.source) ?? 0) + Number(r.sessions ?? 0));
    splitBody.push(
      barsH([...bySource.entries()].sort((a, b) => b[1] - a[1]).map(([s, n]) => ({ label: s, value: n })))
    );
  }
  parts.push(
    section('Who is playing, and from where', 'Touch vs mouse is the same split the game uses to pick its controls.', splitBody.join(''))
  );

  // --- How long the wait is -------------------------------------------------
  const loadBody: string[] = [];
  if (load && load.length) {
    loadBody.push(
      table(
        ['day', 'device', 'page', 'stage', 'loads', 'median', 'p90', 'over 5s', 'over 10s'],
        load.map((r) => [
          esc(r.day),
          esc(r.device),
          esc(r.page),
          esc(r.stage),
          num(r.loads),
          `${num(r.median_s, 2)}s`,
          `<span class="${Number(r.p90_s) > 10 ? 'bad' : Number(r.p90_s) > 5 ? '' : 'good'}">${num(r.p90_s, 2)}s</span>`,
          num(r.over_5s),
          num(r.over_10s),
        ])
      )
    );
  } else {
    loadBody.push(
      load
        ? `<p class="missing">View is live but nothing has reported load_ms yet - upload a build that sends it.</p>`
        : missing('v_load_daily', '0021_load_time.sql')
    );
  }
  if (abandon && abandon.length) {
    loadBody.push(
      table(
        ['day', 'device', 'pages started', 'reached usable', 'left during load'],
        abandon.map((r) => [
          esc(r.day),
          esc(r.device),
          num(r.pages_started),
          num(r.pages_ready),
          `<span class="${Number(r.pct_left_during_load) > 20 ? 'bad' : 'good'}">${pct(r.pct_left_during_load)}</span>`,
        ])
      )
    );
  }
  parts.push(
    section(
      'How long is the wait?',
      'Milliseconds from navigation start. "bundle" is the JS downloaded and running, "usable" is the menu drawn or the ' +
        'track playable. Players who leave mid-load never report at all, so these are the times of the ones who stayed - ' +
        'read them as a floor. CrazyGames scores mobile gameplay conversion at 37% against desktop 71%, while touch ' +
        'outperforms mouse on every step we can see, so the loss is here.',
      loadBody.join('')
    )
  );

  // --- Most engaged players -------------------------------------------------
  if (engaged) {
    const rows = engaged.filter((r) => Number(r.laps ?? 0) > 0);
    parts.push(
      section(
        'Most engaged players',
        'Ordered by laps driven, among players active since the date above. Laps are all-time per player, ' +
          'so someone who came back after a long break carries their old total in.',
        barsH(
          rows.slice(0, 10).map((r) => ({
            label: String(r.player),
            value: Number(r.laps ?? 0),
            sub: `${num(r.tracks_played)} tracks`,
          }))
        ) +
          table(
            ['player', 'laps', 'tracks', 'cleared', 'medals', 'first seen', 'last seen'],
            rows.map((r) => [
              esc(r.player),
              num(r.laps),
              num(r.tracks_played),
              num(r.tracks_cleared),
              num(r.tracks_with_a_medal),
              esc(when(r.first_seen)),
              esc(when(r.last_seen)),
            ])
          )
      )
    );
  } else {
    parts.push(section('Most engaged players', '', missing('v_top_players', '0012_top_players.sql')));
  }

  // --- Recent players -------------------------------------------------------
  if (top) {
    parts.push(
      section(
        'Recent players',
        'Most recently active first. "(no name yet)" means they never had a score submitted. ' +
          `The pause column is only meaningful for players first seen after ${PAUSE_EVENT_LIVE} - ` +
          'the event did not exist before that, so anyone older reads "no" whatever they did.',
        table(
          ['player', 'laps', 'tracks', 'cleared', 'medals', 'pause', 'first seen', 'last seen'],
          top.map((r) => [
            esc(r.player),
            num(r.laps),
            num(r.tracks_played),
            num(r.tracks_cleared),
            num(r.tracks_with_a_medal),
            // Undefined until 0030 is applied; that reads as "no" too, which the
            // note above covers rather than the cell pretending to know.
            r.opened_pause ? 'yes' : 'no',
            // Dated, not just clocked. The bare HH:MM assumed this list was all
            // from the last few hours, which it is only when the game is busy -
            // on a quiet day the 25 most recent players span several, and two
            // rows reading "14:23" and "15:10" gave no hint they were days apart.
            when(r.first_seen),
            when(r.last_seen),
          ])
        )
      )
    );
  } else {
    parts.push(section('Recent players', '', missing('v_top_players', '0012_top_players.sql')));
  }

  app.innerHTML = parts.join('');
  stamp.textContent = `updated ${new Date().toLocaleTimeString('en-GB', { timeZone: PARIS })} Paris`;
}

document.getElementById('reload')!.addEventListener('click', () => void render());
sinceInput.addEventListener('change', () => void render());
void render();
