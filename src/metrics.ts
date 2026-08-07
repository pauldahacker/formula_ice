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

// PostgREST with the service key. Returns null (rather than throwing) when a view
// is missing, so a page section can say "run migration NNNN" and the rest loads.
async function view(name: string, query = ''): Promise<Row[] | null> {
  const res = await fetch(`${BASE}/rest/v1/${name}?select=*${query}`, {
    headers: { apikey: KEY!, authorization: `Bearer ${KEY}` },
  });
  if (!res.ok) return null;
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

function missing(migration: string): string {
  return `<p class="missing">View not found - apply supabase/migrations/${migration}.</p>`;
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

function table(headers: string[], rows: string[][]): string {
  return (
    `<table><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>` +
    `<tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`
  );
}

async function render() {
  if (!BASE || !KEY) {
    app.innerHTML =
      `<div class="error">Missing credentials.\n\nAdd to .env.local:\n` +
      `VITE_SUPABASE_SERVICE_KEY=${esc('<your service_role key>')}\n\n` +
      `It is the "service_role" secret in Supabase → Project Settings → API. ` +
      `.env.local is gitignored, and this page is never part of a build.</div>`;
    return;
  }

  app.innerHTML = '<p class="loading">Loading…</p>';
  const since = sinceInput.value || LAUNCH_DAY;
  localStorage.setItem('metrics.since', since);

  // The player-keyed funnel, not the session one: picking a track used to be a
  // page load with a fresh session id, so session percentages compared menu loads
  // against track loads rather than measuring anyone's journey.
  const [funnel, visits, gate, progress, top, devices, sources] = await Promise.all([
    view('v_funnel_users_daily', `&day=gte.${since}&order=day.desc`),
    // Durations still come from the session view: how long a VISIT lasted is a
    // session question, and the player-keyed funnel has no clock in it.
    view('v_funnel_daily', `&day=gte.${since}&order=day.desc`),
    view('v_trainer_gate'),
    view('v_player_progress', `&first_lap_at=gte.${since}`),
    view('v_top_players', `&last_seen=gte.${since}&order=last_seen.desc&limit=25`),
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
          ${tile(secs(avgDrive), 'avg driving visit', 'first event to last, CG benchmark 10m')}
          ${tile(num(avgLaps, 1), 'laps per driving visit')}
        </div>`
      )
    );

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
    parts.push(section('Funnel', '', missing('0013_funnel_by_player.sql')));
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
        `${onePct}% never open a second track — with ${maxTracks} tracks built, that is the cheapest playtime left on the table.`,
        histogram(trackBuckets, 'var(--rival)')
      )
    );
  } else {
    parts.push(section('Per-player', '', missing('0007_metrics_views.sql')));
  }

  // --- The trainer gate -----------------------------------------------------
  if (gate) {
    const v2 = gate.length > 0 && 'players_started' in gate[0];
    parts.push(
      section(
        'The Professor Ice gate',
        'Everything competitive (leaderboard, rivals, pre-race board) is locked behind the trainer time. A median best slower than the trainer is marked red: the typical player never gets through.',
        table(
          v2
            ? ['track', 'started', 'finished a lap', 'beat trainer', '% of starters', '% of finishers', 'medals', 'median best', 'trainer']
            : ['track', 'finished a lap', 'beat trainer', '%', 'medals', 'median', 'trainer'],
          gate.map((r) => {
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
    parts.push(section('The Professor Ice gate', '', missing('0008_track_targets.sql')));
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
    splitBody.push(missing('0010_events_device.sql (and ship a build that sends it)'));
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
            esc(String(r.first_seen).slice(11, 16)),
            esc(String(r.last_seen).slice(11, 16)),
          ])
        )
      )
    );
  } else {
    parts.push(section('Recent players', '', missing('0012_top_players.sql')));
  }

  app.innerHTML = parts.join('');
  stamp.textContent = `updated ${new Date().toLocaleTimeString()}`;
}

document.getElementById('reload')!.addEventListener('click', () => void render());
sinceInput.addEventListener('change', () => void render());
void render();
