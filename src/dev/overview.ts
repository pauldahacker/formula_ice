// The OVERVIEW page (overview.html): one screen, the questions that decide things.
// Its siblings metrics.html (time trial) and grandprix.html (Grand Prix) are the
// deep pages; this one answers "how is it going, on which portal, in which mode".
//
// REWRITTEN 2026-09-19 (Paul: "not very readable/logical, some stats looked
// useless"). What went, and why:
//   - the survival-against-time-trial blocks: a 45-row table about a mode no menu
//     leads to any more. Survival visits still count in every total; they have no
//     row of their own.
//   - "What they race, per mode": both tables were EMPTY on real data (the stamp it
//     keys on is three weeks old) under a note about 14,144 rows it left out.
//   - v_retention_by_mode: it times out (57014) on the real event stream, so the one
//     number CrazyGames cares most about printed an error. Day-one return is now
//     counted here, from the visits already fetched - exact, and free.
// What came: the CrazyGames scorecard first (their three numbers, on their
// definitions, for their traffic only, whatever the Portal box says), and the last
// visits, so "somebody was here twenty minutes ago" has an answer on this page.
//
// Built on v_visits (0046/0049): one row per visit with its portal, its mode and
// its driving clock. Per visit rather than per day so distinct players, medians and
// day-one return are exact across the window.
import {
  daysBars, esc, median, missing, namesOf, num, parisMidnightParam, parisToday, portalFilter, portalOf,
  secs, section, share, startPage, table, tile, view, visitsSince, when,
} from './metricslib';
import type { Row } from './metricslib';

const filter = portalFilter();
const MIN10 = 600_000;
const MODE_NAMES: Record<string, string> = { grandprix: 'Grand Prix', trial: 'Time trial', both: 'Both in one visit' };

type Visit = { user: string; day: string; at: string; portal: string; device: string; mode: string; races: number; active: number; gpMs: number; trialMs: number; first: boolean; gpRaces: number; gpResults: number };
function toVisit(r: Row): Visit {
  const mode = String(r.mode).replace(' (inferred)', '');
  const active = Number(r.active_ms ?? 0);
  return {
    user: String(r.user_id), day: String(r.day), at: String(r.started_at), portal: portalOf(r.source), device: String(r.device), mode, races: Number(r.races ?? 0), active,
    // A visit that raced ONE mode drove all of its clock in it, whatever v_pages
    // says: until 0050 that view files Grand Prix time under survival.
    gpMs: mode === 'grandprix' ? active : Number(r.gp_ms ?? 0),
    trialMs: mode === 'trial' ? active : Number(r.trial_ms ?? 0),
    first: !!r.first_visit, gpRaces: Number(r.gp_races ?? 0), gpResults: Number(r.gp_finishes ?? 0),
  };
}

const dayAfterOf = (day: string): string => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};
const mean = (xs: number[]): number | null => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

// DAY-ONE RETURN, counted from the visits. Cohort = a first-ever visit; returned =
// any visit by that browser on the next Paris day. Only SETTLED cohorts: a first
// visit yesterday cannot have returned until today is over.
function dayOne(cohort: Visit[], daysOf: Map<string, Set<string>>): { fresh: number; back: number } {
  const settled = cohort.filter((v) => v.first && v.day <= parisToday(-2));
  return { fresh: settled.length, back: settled.filter((v) => daysOf.get(v.user)?.has(dayAfterOf(v.day))).length };
}
const rate = (d: { fresh: number; back: number }): string => (d.fresh ? `${((100 * d.back) / d.fresh).toFixed(1)}%` : '-');

// One player on one day: CrazyGames' unit for play time.
function playerDays(vs: Visit[]): number[] {
  const acc = new Map<string, number>();
  for (const v of vs) acc.set(`${v.user}|${v.day}`, (acc.get(`${v.user}|${v.day}`) ?? 0) + v.active);
  return [...acc.values()].filter((ms) => ms > 0);
}

// --- CrazyGames: their three numbers ---------------------------------------------
// ALWAYS their traffic alone, whatever the Portal box says: these are the numbers a
// launch is judged on, and pooled with itch they are nobody's.
function crazyGames(cg: Visit[], conv: Row[] | null, daysOf: Map<string, Set<string>>): string {
  if (!cg.length) return section('CrazyGames', '', '<p class="missing">No CrazyGames visits in this window. Pull the Since box back to 2026-08-06 for the Basic Launch.</p>');
  const pd = playerDays(cg);
  const convRows = (conv ?? []).filter((r) => r.source === 'crazygames');
  const convOf = (rows: Row[]) => share(rows.reduce((a, r) => a + Number(r.plays_1min), 0), rows.reduce((a, r) => a + Number(r.visits), 0));
  const d1 = dayOne(cg, daysOf);
  const days = [...new Set(cg.map((v) => v.day))].sort().reverse().slice(0, 14);
  return section(
    'CrazyGames: the three numbers they judge',
    'CrazyGames traffic only, always. <b>Play time</b> is driving time per player per day (the gameplayStart-to-Stop clock, hidden tabs excluded); their own dashboard also counts menus and loading, and read 2m52s for the August launch where this read 2m14s, so expect theirs about a quarter higher. <b>Conversion</b> is their definition, plays of a minute or more over visits (v_gameplay_conversion_daily): it reads 73% over the August launch where they reported 69%, because a visit that left before the game had loaded never reached us. <b>Day-one return</b> counts a browser coming back the next day; an iframe loses its storage more often than their login does, so ours reads low (0.9% against their 1.55% in August). Read all three as trends, and theirs as the verdict.',
    `<div class="tiles">
      ${tile(secs((mean(pd) ?? 0) / 1000), 'avg play time', 'per player per day. Their bar: 10 minutes')}
      ${tile(share(pd.filter((ms) => ms >= MIN10).length, pd.length), 'played 10 minutes', `${num(pd.filter((ms) => ms >= MIN10).length)} of ${num(pd.length)} player-days, median ${secs((median(pd) ?? 0) / 1000)}`)}
      ${tile(conv ? convOf(convRows) : '-', 'gameplay conversion', conv ? `desktop ${convOf(convRows.filter((r) => r.device === 'mouse'))}, touch ${convOf(convRows.filter((r) => r.device === 'touch'))}. Their bar: 80%` : 'v_gameplay_conversion_daily did not answer')}
      ${tile(rate(d1), 'back the next day', `${num(d1.back)} of ${num(d1.fresh)} new players. Their bar: 10-15%`)}
    </div>` +
      table(
        ['day', 'players', 'new', 'avg play time', 'played 10 min', 'conversion', 'new players back next day'],
        days.map((day) => {
          const vs = cg.filter((v) => v.day === day);
          const p = playerDays(vs);
          const d = dayOne(vs, daysOf);
          return [esc(day), num(new Set(vs.map((v) => v.user)).size), num(vs.filter((v) => v.first).length), secs((mean(p) ?? 0) / 1000), share(p.filter((ms) => ms >= MIN10).length, p.length), conv ? convOf(convRows.filter((r) => r.day === day)) : '-', d.fresh ? `${rate(d)} <span class="dim">${num(d.back)}/${num(d.fresh)}</span>` : '<span class="dim">not settled</span>'];
        })
      ) +
      (days.length === 14 ? '<p class="note">The 14 most recent days with CrazyGames traffic.</p>' : '')
  );
}

// --- The window, for the portal in the box ---------------------------------------
function summary(vs: Visit[], since: string): string {
  const raced = vs.filter((v) => v.races > 0);
  const byDay = new Map<string, number>();
  for (const v of vs) byDay.set(v.day, (byDay.get(v.day) ?? 0) + 1);
  return section(
    `Since ${esc(since)}: ${esc(filter.label())}`,
    'A visit is one tab of the game from open to close; a player is one browser. Driving time is the gameplay clock, hidden tabs excluded. The bars are visits per day (the last 60 days of the window).',
    `<div class="tiles">
      ${tile(num(new Set(vs.map((v) => v.user)).size), 'players', `${num(vs.filter((v) => v.first).length)} new`)}
      ${tile(num(vs.length), 'visits', `${share(raced.length, vs.length)} started a race`)}
      ${tile(share(vs.filter((v) => v.active >= 60_000).length, vs.length), 'drove a minute', 'of every visit')}
      ${tile(secs((median(raced.map((v) => v.active)) ?? 0) / 1000), 'median driving time', `per visit that raced, mean ${secs((mean(raced.map((v) => v.active)) ?? 0) / 1000)}`)}
      ${tile(share(raced.filter((v) => v.active >= MIN10).length, raced.length), 'drove 10 minutes', `${num(raced.filter((v) => v.active >= MIN10).length)} visits`)}
    </div>` + daysBars([...byDay].sort().slice(-60).map(([day, n]) => ({ label: day.slice(5), value: n })))
  );
}

// --- Grand Prix against time trial -----------------------------------------------
function modes(vs: Visit[], daysOf: Map<string, Set<string>>): string {
  const other = vs.filter((v) => v.races > 0 && !(v.mode in MODE_NAMES)).length;
  return section(
    'Grand Prix against time trial',
    `A visit's mode is what it raced. THE QUESTION: does Grand Prix hold a player longer than time trial's 1m16s, and bring them back? "Back next day" is day-one return for players whose FIRST visit raced that mode. Visits that raced something else (survival, or rows from before events carried a mode), in the totals above and in no row here: ${num(other)}.`,
    table(
      ['mode', 'players', 'visits', 'new players', 'drove a minute', 'drove 10 min', 'median driving', 'total driving', 'back next day'],
      Object.keys(MODE_NAMES).map((m) => {
        const s = vs.filter((v) => v.mode === m);
        const d = dayOne(s, daysOf);
        return [MODE_NAMES[m], num(new Set(s.map((v) => v.user)).size), num(s.length), num(s.filter((v) => v.first).length), share(s.filter((v) => v.active >= 60_000).length, s.length), share(s.filter((v) => v.active >= MIN10).length, s.length), secs((median(s.map((v) => v.active)) ?? 0) / 1000), secs(s.reduce((a, v) => a + v.active, 0) / 1000), d.fresh ? `${rate(d)} <span class="dim">${num(d.back)}/${num(d.fresh)}</span>` : '-'];
      })
    )
  );
}

function portals(all: Visit[], daysOf: Map<string, Set<string>>): string {
  const names = [...new Set(all.map((v) => v.portal))].sort((a, b) => all.filter((v) => v.portal === b).length - all.filter((v) => v.portal === a).length);
  return section(
    'By portal',
    '"dev" is localhost, phones on the LAN and Netlify previews; "unknown" is rows from before events carried a host. Both are listed here and left out of everything pooled.',
    table(
      ['portal', 'players', 'visits', 'started a race', 'drove a minute', 'median driving', 'raced Grand Prix', 'back next day'],
      names.map((p) => {
        const s = all.filter((v) => v.portal === p);
        const raced = s.filter((v) => v.races > 0);
        return [esc(p), num(new Set(s.map((v) => v.user)).size), num(s.length), share(raced.length, s.length), share(s.filter((v) => v.active >= 60_000).length, s.length), secs((median(raced.map((v) => v.active)) ?? 0) / 1000), share(raced.filter((v) => v.gpRaces > 0).length, raced.length), rate(dayOne(s, daysOf))];
      })
    )
  );
}

async function recent(vs: Visit[]): Promise<string> {
  const last = [...vs].sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 30);
  const names = await namesOf(last.map((v) => v.user));
  return section(
    'The last 30 visits',
    'Most recent first, Paris time. "(no name yet)" has never posted a score or a standing. Results are Grand Prix races run to an end (a finish or a melt).',
    table(
      ['started', 'player', 'portal', 'device', 'raced', 'new', 'races started', 'GP results', 'driving'],
      last.map((v) => [when(v.at), esc(names.get(v.user) ?? '(no name yet)'), esc(v.portal), esc(v.device), esc(MODE_NAMES[v.mode] ?? (v.mode === 'none' ? 'nothing' : v.mode)), v.first ? 'new' : '', num(v.races), v.gpRaces ? num(v.gpResults) : '', secs(v.active / 1000)])
    )
  );
}

async function render(since: string): Promise<string[]> {
  // One after the other: beside the visits, the conversion view pushed both past the statement timeout.
  const rows = await visitsSince(parisMidnightParam(since));
  const conv = await view('v_gameplay_conversion_daily', `&day=gte.${since}&source=eq.crazygames`);
  if (!rows) return [section('Overview', '', missing('v_visits', '0049_event_race_columns.sql'))];
  const all = rows.map(toVisit);
  filter.fill(all.map((v) => v.portal));
  const daysOf = new Map<string, Set<string>>();
  for (const v of all) daysOf.set(v.user, (daysOf.get(v.user) ?? new Set()).add(v.day));
  const vs = all.filter((v) => filter.has(v.portal));
  const parts = [crazyGames(all.filter((v) => v.portal === 'crazygames'), conv, daysOf), summary(vs, since), modes(vs, daysOf)];
  if (!filter.value()) parts.push(portals(all, daysOf));
  parts.push(await recent(vs));
  return parts;
}

startPage(render);
