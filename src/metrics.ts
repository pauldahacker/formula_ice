// Dev-only metrics dashboard (metrics.html). Reads the views from
// supabase/migrations/0007-0012 with the SERVICE key, so it must never reach a
// player: metrics.html is not a build input (vite.config.ts ships index.html
// only), and the guard below makes an accidental production build fail loudly
// rather than hand out the key.
import { TRACKS } from './tracks';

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

// "08-06 14:23" - the engaged list spans days, so a bare clock would be unreadable.
const when = (iso: unknown): string => {
  const p = parisParts(iso);
  return p ? `${p.month}-${p.day} ${p.hour}:${p.minute}` : '–';
};

// "14:23" - the recent list is all from the last few hours.
const clock = (iso: unknown): string => {
  const p = parisParts(iso);
  return p ? `${p.hour}:${p.minute}` : '–';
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
    .sort((a, b) => b.players_started - a.players_started);
}

function table(headers: string[], rows: string[][]): string {
  return (
    `<table><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>` +
    `<tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`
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
    load, abandon, devices, sources,
  ] = await Promise.all([
      view('v_funnel_users_daily', `&day=gte.${since}&order=day.desc`),
      // Durations still come from the session view: how long a VISIT lasted is a
      // session question, and the player-keyed funnel has no clock in it.
      view('v_funnel_daily', `&day=gte.${since}&order=day.desc`),
      view('v_trainer_gate'),
    // Cohort-dated (0020), so the gate can follow the Since box instead of pooling
    // every wave of arrivals into one all-time number.
    view('v_trainer_gate_daily', `&cohort_day=gte.${since}`),
      view('v_player_progress', `&first_lap_at=gte.${since}`),
      view('v_top_players', `&last_seen=gte.${since}&order=last_seen.desc&limit=25`),
      // Same view, the other reading: who drove the most rather than who drove last.
      view('v_top_players', `&last_seen=gte.${since}&order=laps.desc&limit=25`),
      view('v_playtime_daily', `&day=gte.${since}&order=day.desc`),
      view('v_retention_d1', `&cohort_day=gte.${since}&order=cohort_day.desc`),
      view('v_load_daily', `&day=gte.${since}&order=day.desc`),
    view('v_load_abandon_daily', `&day=gte.${since}&order=day.desc`),
    view('v_devices_daily', `&day=gte.${since}`),
      view('v_sessions_by_source', `&day=gte.${since}`),
    ]);

  const parts: string[] = [];

  // --- Headline tiles, from the funnel rows in range -------------------------
  if (funnel) {
    // Day rows are per player per day, so a player active on two days counts on
    // both - summing them measures player-days, which is what a daily funnel is.
    const players = funnel.reduce((a, r) => a + Number(r.players ?? 0), 0);
    const opened = funnel.reduce((a, r) => a + Number(r.opened_track ?? 0), 0);
    const started = funnel.reduce((a, r) => a + Number(r.started_race ?? 0), 0);
    const finished = funnel.reduce((a, r) => a + Number(r.finished_lap ?? 0), 0);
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
      // Visible time weighs every play, including the ones that never drove.
      const plays = playtime.reduce((a, r) => a + Number(r.plays ?? 0), 0);
      const avgVisible = plays
        ? playtime.reduce((a, r) => a + Number(r.avg_visible_s ?? 0) * Number(r.plays ?? 0), 0) / plays
        : null;
      parts.push(
        section(
          'Playtime, the CrazyGames way',
          'Clock runs only between gameplayStart and gameplayStop, and only while the page is visible. ' +
            'Menu time, pauses and tabbed-away minutes are excluded - this is the number to hold against their 10m benchmark.',
          `<div class="tiles">
            ${tile(secs(avg), 'avg driving time per play', `${num(played)} plays that reached gameplay`)}
            ${tile(secs(avgVisible), 'avg visible time per play', 'menu and loading included')}
            ${tile(secs(playtime[0]?.median_s), 'median driving, latest day')}
            ${tile(secs(playtime[0]?.longest_s), 'longest play, latest day')}
          </div>` +
            table(
              [
                'day', 'plays', 'reached gameplay', 'driving avg', 'driving median',
                'visible avg', 'visible median', 'driving avg incl. bounces', 'longest', 'laps', 'pages',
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
        'pct_started_race is the local read of CrazyGames gameplay conversion.',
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
    const gateRows = dated ? aggregateGate(gateDaily!, progress) : gate;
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
        'Most recently active first. "(no name yet)" means they never had a score submitted.',
        table(
          ['player', 'laps', 'tracks', 'cleared', 'medals', 'first seen', 'last seen'],
          top.map((r) => [
            esc(r.player),
            num(r.laps),
            num(r.tracks_played),
            num(r.tracks_cleared),
            num(r.tracks_with_a_medal),
            clock(r.first_seen),
            clock(r.last_seen),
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
