// The OVERVIEW page (overview.html): one screen, the questions that decide
// things. Its siblings metrics.html (time trial) and survival.html (survival) are
// the deep pages, kept for when a number here needs explaining; this page never
// duplicates their investigations, it answers "how is it going, and which mode".
//
// Everything is built on v_visits (0046): one row per visit with its portal, its
// mode and its driving clock. Fetched per visit rather than per day so distinct
// players and medians are exact across the window - a daily roll-up counts a
// player once per day and cannot give a median at all. Paged, because PostgREST
// stops at 1000 rows and a month of visits is more than that.
import { TRACKS } from '../data/tracks';
import {
  BASE, KEY, TRACK_ORDER, daysBars, esc, failures, missing, num, parisMidnightParam, parisToday,
  secs, section, startPage, table, tile, view,
} from './metricslib';
import type { Row } from './metricslib';

const MODES = ['grandprix', 'survival', 'trial', 'both'] as const;
const trackName = (slug: string): string =>
  TRACKS.find((t) => t.url.split('/').pop()!.replace(/\.json$/, '') === slug)?.name ?? slug;
const share = (n: number, d: number): string => (d ? `${((100 * n) / d).toFixed(0)}%` : '–');
const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

// view() with paging: Range headers, 1000 at a time, until a short page.
async function allRows(name: string, query: string): Promise<Row[] | null> {
  const out: Row[] = [];
  const page = 1000;
  for (let from = 0; ; from += page) {
    let res: Response;
    try {
      res = await fetch(`${BASE}/rest/v1/${name}?select=*${query}`, {
        headers: { apikey: KEY!, authorization: `Bearer ${KEY}`, 'Range-Unit': 'items', Range: `${from}-${from + page - 1}` },
      });
    } catch (e) {
      failures.set(name, `Could not reach ${BASE} - ${(e as Error).message}`);
      return null;
    }
    if (!res.ok) {
      if (res.status === 416) return out; // asked past the end: the previous page was exactly full
      if (res.status !== 404) {
        const body = (await res.json().catch(() => null)) as Row | null;
        failures.set(name, `${body?.code ?? `HTTP ${res.status}`}: ${body?.message ?? res.statusText}`);
      }
      return null;
    }
    const rows = (await res.json()) as Row[];
    out.push(...rows);
    if (rows.length < page) return out;
  }
}

// The portal filter. '' is every real portal pooled with dev left out, which is
// the reading that means "the audience"; a named source is that portal alone.
const sourceSel = document.getElementById('source') as HTMLSelectElement;
sourceSel.value = localStorage.getItem('metrics.source') ?? '';
sourceSel.addEventListener('change', () => {
  localStorage.setItem('metrics.source', sourceSel.value);
  (document.getElementById('reload') as HTMLButtonElement).click();
});
function fillSources(sources: Set<string>): void {
  const keep = sourceSel.value;
  for (const s of [...sources].sort()) {
    if (![...sourceSel.options].some((o) => o.value === s)) sourceSel.add(new Option(s, s));
  }
  sourceSel.value = [...sourceSel.options].some((o) => o.value === keep) ? keep : '';
}
const inScope = (source: string): boolean => (sourceSel.value ? source === sourceSel.value : source !== 'dev');

type Visit = { user: string; day: string; source: string; mode: string; inferred: boolean; races: number; laps: number; melts: number; active: number | null; ms: Record<string, number>; first: boolean; gpRaces: number; gpFinishes: number };
const toVisit = (r: Row): Visit => ({
  user: String(r.user_id),
  day: String(r.day),
  source: String(r.source),
  mode: String(r.mode).replace(' (inferred)', ''),
  inferred: String(r.mode).endsWith('(inferred)'),
  races: Number(r.races ?? 0),
  laps: Number(r.laps ?? 0),
  melts: Number(r.melts ?? 0),
  active: r.active_ms === null || r.active_ms === undefined ? null : Number(r.active_ms),
  ms: { grandprix: Number(r.gp_ms ?? 0), survival: Number(r.survival_ms ?? 0), trial: Number(r.trial_ms ?? 0), untagged: Number(r.untagged_ms ?? 0) },
  gpRaces: Number(r.gp_races ?? 0),
  gpFinishes: Number(r.gp_finishes ?? 0),
  first: !!r.first_visit,
});

// The numbers every block repeats, over one list of visits. `clock` picks which
// time to read: the whole visit, or one mode's pages within it.
const whole = (v: Visit): number | null => v.active;
function stats(vs: Visit[], clock: (v: Visit) => number | null = whole) {
  const drove = vs.filter((v) => v.races > 0);
  const timed = drove.map(clock).filter((ms): ms is number => ms !== null);
  return {
    visits: vs.length,
    players: new Set(vs.map((v) => v.user)).size,
    fresh: vs.filter((v) => v.first).length,
    drove: drove.length,
    min1: vs.filter((v) => (clock(v) ?? 0) >= 60000).length,
    under1: timed.filter((ms) => ms < 60000).length,
    timed: timed.length,
    medianS: median(timed.map((ms) => ms / 1000)),
    avgS: timed.length ? timed.reduce((a, b) => a + b, 0) / 1000 / timed.length : null,
    bands: [60000, 300000, 600000, Infinity].map((hi, i, a) => timed.filter((ms) => ms >= (a[i - 1] ?? 0) && ms < hi).length),
    laps: vs.reduce((a, v) => a + v.laps, 0),
    melts: vs.reduce((a, v) => a + v.melts, 0),
  };
}

async function render(since: string): Promise<string[]> {
  const [visitsRaw, retention, tracks, gpRaces] = await Promise.all([
    allRows('v_visits', `&started_at=gte.${parisMidnightParam(since)}&order=started_at.asc`),
    view('v_retention_by_mode', `&cohort_day=gte.${since}&cohort_day=lt.${parisToday()}`),
    view('v_tracks_by_mode_daily', `&day=gte.${since}`),
    view('v_races_daily', `&day=gte.${since}`),
  ]);
  if (!visitsRaw) return [section('Overview', '', missing('v_visits', '0046_event_mode.sql'))];
  fillSources(new Set(visitsRaw.map((r) => String(r.source))));
  const all = visitsRaw.map(toVisit);
  const vs = all.filter((v) => inScope(v.source));
  const t = stats(vs);
  const scope = sourceSel.value || 'every portal, dev left out';
  const parts: string[] = [];

  // --- Grand Prix: is it holding players? ---------------------------------------
  // Races per visit and time per visit are the question Grand Prix was built to
  // answer (against survival's 95s median visit, 2026-09). Visits that raced it:
  const gpVisits = vs.filter((v) => v.gpRaces > 0);
  const gpRows = (gpRaces ?? []).filter((r) => inScope(String(r.source)));
  const sumOf2 = (k: string) => gpRows.reduce((a, r) => a + Number(r[k] ?? 0), 0);
  const finished = sumOf2('finished');
  const melted = sumOf2('melted');
  const quit = sumOf2('quit');
  const ended = finished + melted + quit;
  parts.push(
    section(
      'Grand Prix',
      'race_finish and race_quit (0046). A race that was started and neither finished nor restarted - the tab ' +
        'closed mid-race - is in the races count and in no ending. Visit time is the Grand Prix pages only.',
      gpVisits.length || gpRows.length
        ? `<div class="tiles">
            ${tile(num(gpVisits.length), 'visits raced', `${num(new Set(gpVisits.map((v) => v.user)).size)} players`)}
            ${tile(num(gpVisits.length ? gpVisits.reduce((a, v) => a + v.gpRaces, 0) / gpVisits.length : null, 1), 'races per visit', `${num(gpVisits.length ? gpVisits.reduce((a, v) => a + v.gpFinishes, 0) / gpVisits.length : null, 1)} results per visit`)}
            ${tile(secs(median(gpVisits.map((v) => v.ms.grandprix / 1000))), 'median visit', 'Grand Prix pages only')}
            ${tile(share(finished, ended), 'races finished', `${share(melted, ended)} melted, ${share(quit, ended)} restarted`)}
            ${tile(share(sumOf2('podiums'), finished), 'podium finishes', `${share(sumOf2('wins'), finished)} wins`)}
          </div>` +
          table(
            ['track', 'players', 'finished', 'melted', 'quit', 'avg race', 'quit after'],
            gpRows.reduce((acc: Row[], r) => {
              const hit = acc.find((a) => a.track_slug === r.track_slug);
              if (!hit) acc.push({ ...r });
              else for (const k of ['players', 'finished', 'melted', 'quit']) hit[k] = Number(hit[k]) + Number(r[k]);
              return acc;
            }, [])
              .sort((a, b) => (TRACK_ORDER.get(String(a.track_slug)) ?? 99) - (TRACK_ORDER.get(String(b.track_slug)) ?? 99))
              .map((r) => [
                esc(trackName(String(r.track_slug))),
                num(Number(r.players)),
                num(Number(r.finished)),
                num(Number(r.melted)),
                num(Number(r.quit)),
                secs(r.avg_race_ms === null ? null : Number(r.avg_race_ms) / 1000),
                secs(r.avg_quit_after_ms === null ? null : Number(r.avg_quit_after_ms) / 1000),
              ])
          )
        : gpRaces
          ? '<p class="missing">No Grand Prix races in this window yet.</p>'
          : missing('v_races_daily', '0046_event_mode.sql')
    )
  );

  // --- THE number: driving time per mode ---------------------------------------
  // Page time, not visit time (v_pages): a visit that toggled modes is split at
  // the page it toggled on, so "both" visits land in both columns exactly.
  const total = (m: string) => vs.reduce((a, v) => a + v.ms[m], 0);
  const sMs = total('survival');
  const tMs = total('trial');
  const untagged = total('untagged');
  const inMode = (m: string) => vs.filter((v) => v.ms[m] > 0).map((v) => v.ms[m] / 1000);
  const byDay = new Map<string, { s: number; t: number }>();
  for (const v of vs) {
    const d = byDay.get(v.day) ?? { s: 0, t: 0 };
    d.s += v.ms.survival;
    d.t += v.ms.trial;
    byDay.set(v.day, d);
  }
  parts.push(
    section(
      'Time spent: survival against time trial',
      'Gameplay clock only, hidden tabs excluded, attributed to the mode of the page it ran on. Median is per ' +
        `visit that drove that mode at all. Driving time on pages with no mode stamp and no ending: ${secs(untagged / 1000)}.`,
      `<div class="tiles">
        ${tile(secs(sMs / 1000), 'survival', `${share(sMs, sMs + tMs)} of driving time`)}
        ${tile(secs(tMs / 1000), 'time trial', `${share(tMs, sMs + tMs)} of driving time`)}
        ${tile(secs(median(inMode('survival'))), 'median survival visit', `${num(inMode('survival').length)} visits drove survival`)}
        ${tile(secs(median(inMode('trial'))), 'median time trial visit', `${num(inMode('trial').length)} visits drove time trial`)}
      </div>` +
        table(
          ['day', 'survival', 'time trial', 'survival share'],
          [...byDay.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([day, d]) => [esc(day), secs(d.s / 1000), secs(d.t / 1000), share(d.s, d.s + d.t)])
        )
    )
  );

  // --- The window in seven numbers -------------------------------------------
  const played = (m: string) => new Set(vs.filter((v) => v.mode === m || v.mode === 'both').map((v) => v.user));
  const bothUsers = [...played('survival')].filter((u) => played('trial').has(u)).length;
  const bounced = vs.filter((v) => v.mode === 'none').length;
  parts.push(
    section(
      `Since ${since}: ${esc(scope)}`,
      'A visit is one tab of the game from open to close; a player is one browser. "Drove a minute" is the ' +
        'CrazyGames conversion: visits with 60s or more of gameplay, hidden-tab time excluded.',
      `<div class="tiles">
        ${tile(num(t.players), 'players', `${num(t.fresh)} first ever visits`)}
        ${tile(num(t.visits), 'visits', `${num(bounced)} never started a race`)}
        ${tile(share(t.drove, t.visits), 'started a race', `${num(t.drove)} visits`)}
        ${tile(share(t.min1, t.visits), 'drove a minute', `${num(t.min1)} visits, of every visit`)}
        ${tile(secs(t.medianS), 'median driving time', `per visit that raced, mean ${secs(t.avgS)}`)}
        ${tile(share(t.under1, t.timed), 'quit under a minute', 'of visits that started a race')}
        ${tile(num(bothUsers), 'played both modes', `${num(played('survival').size)} survival, ${num(played('trial').size)} trial`)}
      </div>` + daysBars(dailyVisits(vs))
    )
  );

  // --- Mode split ------------------------------------------------------------
  const inferred = vs.filter((v) => v.inferred).length;
  const unknown = vs.filter((v) => v.mode === 'unknown').length;
  parts.push(
    section(
      'Survival against time trial',
      `A visit's mode is what it raced; "both" switched mid-visit, and its bands read the whole visit while the ` +
        `survival and trial rows read only that mode's pages. Visits before the mode stamp (0046) are read ` +
        `from their endings: inferred that way, ${num(inferred)}; started a race and ended nothing, so unplaceable, ` +
        `${num(unknown)}. The bands split visits that raced by how long they drove.`,
      table(
        ['mode', 'players', 'visits', 'first visits', 'drove a minute', 'quit under 1m', '1-5m', '5-10m', 'over 10m', 'median', 'laps', 'melts'],
        MODES.map((m) => {
          const s = stats(vs.filter((v) => v.mode === m), m === 'both' ? whole : (v) => v.ms[m]);
          return [
            esc(m), num(s.players), num(s.visits), num(s.fresh), share(s.min1, s.visits),
            `<span class="${s.timed && s.under1 > s.timed / 2 ? 'bad' : ''}">${share(s.under1, s.timed)}</span>`,
            num(s.bands[1]), num(s.bands[2]), num(s.bands[3]), secs(s.medianS), num(s.laps), num(s.melts),
          ];
        })
      )
    )
  );

  // --- Day-one return, by the mode of the first visit --------------------------
  if (retention) {
    const byMode = new Map<string, { fresh: number; back: number }>();
    for (const r of retention) {
      if (!inScope(String(r.source))) continue;
      const m = String(r.mode).replace(' (inferred)', '');
      const acc = byMode.get(m) ?? { fresh: 0, back: 0 };
      acc.fresh += Number(r.new_players ?? 0);
      acc.back += Number(r.returned_d1 ?? 0);
      byMode.set(m, acc);
    }
    parts.push(
      section(
        'Do they come back the next day, by where they landed',
        'Cohort = first ever visit, keyed to the mode it raced. Today is left out: nobody can have returned yet.',
        table(
          ['first visit was', 'new players', 'back next day', 'rate'],
          [...MODES, 'none', 'unknown']
            .filter((m) => byMode.has(m))
            .map((m) => [esc(m), num(byMode.get(m)!.fresh), num(byMode.get(m)!.back), share(byMode.get(m)!.back, byMode.get(m)!.fresh)])
        )
      )
    );
  } else parts.push(section('Do they come back', '', missing('v_retention_by_mode', '0046_event_mode.sql')));

  // --- Portals, only when pooled ---------------------------------------------
  if (!sourceSel.value) {
    const sources = [...new Set(all.map((v) => v.source))].sort();
    parts.push(
      section(
        'By portal',
        'Dev is listed here and nowhere else on the page. The survival share is of visits that raced.',
        table(
          ['portal', 'players', 'visits', 'started a race', 'drove a minute', 'median driving', 'survival share'],
          sources.map((src) => {
            const ss = all.filter((v) => v.source === src);
            const s = stats(ss);
            const raced = ss.filter((v) => v.races > 0);
            const surv = raced.filter((v) => v.mode === 'survival' || v.mode === 'both').length;
            return [esc(src), num(s.players), num(s.visits), share(s.drove, s.visits), share(s.min1, s.visits), secs(s.medianS), share(surv, raced.length)];
          })
        )
      )
    );
  }

  // --- Tracks per mode ---------------------------------------------------------
  if (tracks) {
    type Acc = { races: number; finishes: number; players: number };
    const per = new Map<string, Map<string, Acc>>();
    for (const r of tracks) {
      if (!inScope(String(r.source))) continue;
      const m = String(r.mode);
      const slugs = per.get(m) ?? new Map<string, Acc>();
      const acc = slugs.get(String(r.track_slug)) ?? { races: 0, finishes: 0, players: 0 };
      acc.races += Number(r.races ?? 0);
      acc.finishes += Number(r.finishes ?? 0);
      acc.players += Number(r.players ?? 0); // per day, so a repeat player counts again tomorrow
      slugs.set(String(r.track_slug), acc);
      per.set(m, slugs);
    }
    // Survival's rate is a share (a race ends in one melt or a quit); trial's is
    // a ratio, since one race can finish several laps.
    const rowsFor = (m: string, rate: (f: number, r: number) => string) =>
      [...(per.get(m) ?? new Map<string, Acc>()).entries()]
        .sort((a, b) => (TRACK_ORDER.get(a[0]) ?? 99) - (TRACK_ORDER.get(b[0]) ?? 99))
        .map(([slug, a]) => [esc(trackName(slug)), num(a.races), num(a.players), num(a.finishes), rate(a.finishes, a.races)]);
    const stray = [...(per.get('unknown') ?? new Map()).values()].reduce((n: number, a: Acc) => n + a.races, 0);
    parts.push(
      section(
        'What they race, per mode',
        'Races are race_start events; the finish is the ending each mode owns, so the last column is laps ' +
          'per race for trial and melts per race for survival. Player-days, not distinct players: someone who ' +
          `raced a map on two days counts twice. Races before the mode stamp, left out with their endings: ${num(stray)}.`,
        `<h3>Survival</h3>` + table(['track', 'races', 'player-days', 'melts', 'melts per race'], rowsFor('survival', share)) +
          `<h3>Time trial</h3>` + table(['track', 'races', 'player-days', 'laps', 'laps per race'], rowsFor('trial', (f, r) => (r ? num(f / r, 1) : '–')))
      )
    );
  } else parts.push(section('What they race', '', missing('v_tracks_by_mode_daily', '0046_event_mode.sql')));

  return parts;
}

function dailyVisits(vs: Visit[]): { label: string; value: number }[] {
  const byDay = new Map<string, number>();
  for (const v of vs) byDay.set(v.day, (byDay.get(v.day) ?? 0) + 1);
  return [...byDay.entries()].sort().map(([day, n]) => ({ label: day.slice(5), value: n }));
}

startPage(render);
