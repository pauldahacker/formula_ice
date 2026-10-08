// The GRAND PRIX metrics page (grandprix.html). Siblings: overview.html and
// metrics.html (time trial); metricslib.ts is everything they share, and carries
// the guard that keeps the service key out of any build.
//
// WHAT THIS PAGE IS FOR. Grand Prix was tuned on a model and on one real
// measurement of newcomer pace. What the model could not answer is the sections
// here, in the order they matter: does a visit last; do newcomers win their first
// race and at which race do they stop; WHAT DO THEY DO ON THE END SCREEN; how do
// races end; where do icicles settle; and who was just here.
//
// ONE SOURCE, ONE FILTER (rewritten 2026-09-19). The first version read its totals
// from v_races_daily, localhost included, and its per-player sections from the
// events, localhost excluded, so the top of the page and the rest of it disagreed
// about what a race was. Everything about races is now built from the events
// themselves - race_finish and race_quit, where `time_ms` is the three-lap time
// (null on a melt) or ms into the race, and race_position / race_field /
// race_icicles carry the rest (0049) - and everything obeys the Portal box.
import { TIERS, tierOf } from '../sim/raceladder';
import {
  BASE, KEY, TRACK_ORDER, allRows, barsH, daysBars, esc, histogram, median, missing, ms, namesOf, num, parisMidnightParam,
  portalFilter, portalOf, portalOfHost, secs, section, share, startPage, table, tile, trackNameOf, view, when,
} from './metricslib';
import type { Row } from './metricslib';

const filter = portalFilter();
const CHOICES = ['race_again', 'race_next', 'race_menu'] as const;
type Choice = 'again' | 'next' | 'menu' | 'left';
const CHOICE_LABEL: Record<Choice, string> = { again: 'raced again', next: 'next track', menu: 'menu', left: 'left' };

type Race = { user: string; session: string; portal: string; device: string; track: string; day: string; finish: boolean; melted: boolean; quit: boolean; pos: number; field: number; ms: number | null; icicles: number | null; at: string; choice?: Choice; choseAfterMs?: number };

// An exact count without the rows. metricslib's countRows selects `id`, which
// gp_ladder does not have (its key is user_id).
async function countLadder(query: string): Promise<number | null> {
  try {
    const res = await fetch(`${BASE}/rest/v1/gp_ladder?select=user_id${query}`, {
      headers: { apikey: KEY!, authorization: `Bearer ${KEY}`, Prefer: 'count=exact', 'Range-Unit': 'items', Range: '0-0' },
    });
    const total = Number(res.headers.get('content-range')?.split('/')[1]);
    return res.ok && Number.isFinite(total) ? total : null;
  } catch {
    return null;
  }
}

// Races in order, each RESULT (a finish or a melt) carrying what the player did on
// its end screen: the first race_again / race_next / race_menu by the same visit
// before its next result, or 'left' when there is none - the tab was closed.
// A portal's results from BEFORE its first choice event are left without one: that
// build did not send them, and they would all read as 'left'.
function toRaces(rows: Row[]): Race[] {
  const races: Race[] = [];
  const open = new Map<string, Race>(); // session -> its last result, still waiting for a choice
  const choicesLive = new Map<string, string>();
  for (const r of rows) if (CHOICES.includes(r.event) && !choicesLive.has(portalOfHost(r.host))) choicesLive.set(portalOfHost(r.host), String(r.created_at));
  for (const r of rows) {
    const session = String(r.session_id);
    if (CHOICES.includes(r.event)) {
      const last = open.get(session);
      if (last && last.choice === 'left') {
        last.choice = String(r.event).slice(5) as Choice;
        last.choseAfterMs = new Date(String(r.created_at)).getTime() - new Date(last.at).getTime();
      }
      open.delete(session);
      continue;
    }
    const portal = portalOfHost(r.host);
    const result = r.event === 'race_finish';
    const race: Race = {
      user: String(r.user_id), session, portal, device: String(r.device ?? 'unknown'), track: String(r.track_slug ?? ''),
      day: new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date(String(r.created_at))),
      finish: result && r.time_ms !== null, melted: result && r.time_ms === null, quit: !result,
      pos: Number(r.race_position ?? 0), field: Number(r.race_field ?? 0), ms: r.time_ms === null || r.time_ms === undefined ? null : Number(r.time_ms),
      icicles: r.race_icicles === null || r.race_icicles === undefined ? null : Number(r.race_icicles), at: String(r.created_at),
    };
    if (result && (choicesLive.get(portal) ?? '9') <= race.at) race.choice = 'left';
    if (result) open.set(session, race);
    races.push(race);
  }
  return races;
}

function glance(races: Race[], visits: Row[] | null): string {
  const results = races.filter((r) => !r.quit);
  const finished = races.filter((r) => r.finish);
  const byDay = new Map<string, number>();
  for (const r of races) byDay.set(r.day, (byDay.get(r.day) ?? 0) + 1);
  const vs = (visits ?? []).filter((v) => filter.has(portalOf(v.source)));
  // A visit that raced only Grand Prix drove its whole clock there (v_pages filed it under survival until 0050).
  const drove = vs.map((v) => (String(v.mode) === 'grandprix' ? Number(v.active_ms ?? 0) : Number(v.gp_ms ?? 0)));
  return section(
    `Grand Prix at a glance: ${esc(filter.label())}`,
    'Every race that ENDED in the window: crossed the last line, melted out, or was restarted past its first ten seconds (a restart before that is free and is not recorded; nor is a race closed with the tab). "Won" and "podium" are of races run to an end. The visit tiles are visits that started a Grand Prix race; CrazyGames wants ten minutes of play.',
    `<div class="tiles">
      ${tile(num(races.length), 'races ended', `${num(new Set(races.map((r) => r.user)).size)} players`)}
      ${tile(share(finished.length, races.length), 'finished', `${share(races.filter((r) => r.melted).length, races.length)} melted, ${share(races.filter((r) => r.quit).length, races.length)} restarted`)}
      ${tile(share(finished.filter((r) => r.pos === 1).length, results.length), 'won', `${share(finished.filter((r) => r.pos <= 3).length, results.length)} on the podium`)}
      ${tile(visits ? num(vs.length ? vs.reduce((a, v) => a + Number(v.gp_finishes ?? 0), 0) / vs.length : null, 1) : '-', 'results per visit', `${num(vs.length)} visits raced`)}
      ${tile(visits ? secs((median(drove) ?? 0) / 1000) : '-', 'median visit', `driving time. ${share(drove.filter((x) => x >= 600_000).length, drove.length)} drove 10 minutes`)}
    </div>` + daysBars([...byDay].sort().slice(-60).map(([day, n]) => ({ label: day.slice(5), value: n })))
  );
}

// --- The first ten seconds ---------------------------------------------------------
// A NEWCOMER IS DROPPED ON THE GRID, NOT THE MENU (data/trackselect.ts), and on a portal
// that grid did not have the keyboard: an iframe hears no keys until something in it is
// clicked, and there was nothing to click. On Y8, 2026-09-21: 36 visits reached the grid,
// 13 started a race, 22 of the rest were gone inside 15 seconds. The build after that
// asks for the keyboard and, where the browser refuses, says "Click to play"
// (ui/focusgate.ts), counting both moments. THIS SECTION IS THE DECISION: the drop stays
// while newcomers shown the sign start a race about as often as the menu let them open a
// track (88.6% of arrivals, measured in August); if they clearly do not, the menu comes
// back (one line: dropsFirstVisit).
const MENU_OPENED_A_TRACK = 0.886;
function firstSeconds(rows: Row[]): string {
  type Visit = { portal: string; device: string; at: string; dropped: boolean; gate: boolean; clicked: boolean; started: boolean; dropAt?: number; gridAt?: number; shipped: boolean; lastAt: number };
  const visits = new Map<string, Visit>();
  for (const r of rows) {
    const id = String(r.session_id);
    const v = visits.get(id) ?? { portal: portalOfHost(r.host), device: String(r.device ?? 'unknown'), at: String(r.created_at), dropped: false, gate: false, clicked: false, started: false, shipped: false, lastAt: 0 };
    const t = new Date(String(r.created_at)).getTime();
    v.lastAt = Math.max(v.lastAt, t);
    if (r.event === 'first_visit_drop') [v.dropped, v.dropAt] = [true, t];
    if (r.event === 'race_click') v.clicked = true; // the lobby's own click (2026-09-30): the gate's successor for the first one
    if (r.event === 'ready' && v.dropAt !== undefined && v.gridAt === undefined) v.gridAt = t; // the first grid after the drop
    if (r.event === 'starter_pack') v.shipped = true;
    if (r.event === 'focus_gate') v.gate = true;
    if (r.event === 'focus_gate_click') v.clicked = true;
    if (r.event === 'race_start') v.started = true;
    visits.set(id, v);
  }
  // AUTOMATED LOADS: a crawler or a portal's own preview opens the page, sits on the lobby
  // for about ten seconds pressing nothing, and goes - and comes back a minute later as a
  // new guest. Y8, 2026-10-05: four such visits at 06:48, 06:49, 06:50 and 06:51, all 11s
  // to the second. A human who looks and leaves exists too, so one alone is kept; two or
  // more of the same shape within two minutes on one portal are counted apart.
  const all = [...visits.values()].filter((v) => v.dropped && filter.has(v.portal));
  const shape = (v: Visit) => v.gridAt !== undefined && !v.clicked && !v.started && v.lastAt - v.dropAt! <= 13_000;
  const auto = new Set(all.filter((v) => shape(v) && all.some((o) => o !== v && o.portal === v.portal && shape(o) && Math.abs(new Date(o.at).getTime() - new Date(v.at).getTime()) <= 120_000)));
  const dropped = all.filter((v) => !auto.has(v));
  if (!all.length) return '';
  // A portal's build asks for the keyboard from its first focus_gate on; before that it never did.
  const live = new Map<string, string>();
  for (const v of [...visits.values()].sort((a, b) => (a.at < b.at ? -1 : 1))) if (v.gate && !live.has(v.portal)) live.set(v.portal, v.at);
  const asks = (v: Visit) => (live.get(v.portal) ?? '9') <= v.at;
  const keys = dropped.filter((v) => v.device !== 'touch');
  const line = (label: string, set: Visit[], clicks = false): string[] => {
    const started = set.filter((v) => v.started).length;
    const low = set.length >= 20 && started / set.length < MENU_OPENED_A_TRACK - 0.1;
    return [label, num(set.length), clicks ? share(set.filter((v) => v.clicked).length, set.length) : '', `<span class="${low ? 'bad' : ''}">${share(started, set.length)}</span>`];
  };
  const shown = keys.filter((v) => asks(v) && v.gate);
  // DROP TO GRID: from the menu page deciding to send them on, to a race they can drive. 9.3s
  // on Y8 before the first race's opponents shipped with the game (net/starterpack.ts).
  const wait = (set: Visit[]) => median(set.filter((v) => v.gridAt !== undefined).map((v) => (v.gridAt! - v.dropAt!) / 1000));
  const withPack = dropped.filter((v) => v.shipped);
  const lost = dropped.filter((v) => v.gridAt === undefined).length;
  return section(
    'The first ten seconds: does a newcomer start a race?',
    `First-time visitors dropped straight onto the grid, by what stood between them and the keyboard. The number to beat is the menu's: ${Math.round(MENU_OPENED_A_TRACK * 100)}% of arrivals opened a track from it in August. "Sign shown" is the row that decides it - those visitors needed a click either way, and this is how many then raced. A row under 20 visits is an anecdote; red is ten points under the menu on 20 or more. A portal counts as "asking" from the first time its build showed the sign, so its earlier visits are the old build.`,
    `<div class="tiles">
      ${tile(share(dropped.filter((v) => v.started).length, dropped.length), 'of dropped newcomers raced', `${num(dropped.length)} dropped, every device`)}
      ${tile(shown.length ? share(shown.filter((v) => v.started).length, shown.length) : '-', 'raced after the sign', `${num(shown.length)} shown it. The menu: ${Math.round(MENU_OPENED_A_TRACK * 100)}%`)}
      ${tile(share(shown.length, keys.filter(asks).length), 'needed the sign', 'of keyboard newcomers, new build: the browser refused us the keys')}
      ${tile(wait(dropped) === null ? '-' : `${num(wait(dropped), 1)}s`, 'median wait for the grid', `${share(lost, dropped.length)} left before it. With the shipped pack: ${wait(withPack) === null ? '-' : `${num(wait(withPack), 1)}s`} (${num(withPack.length)} visits)`)}
    </div>` +
      table(['newcomers', 'visits', 'clicked the sign', 'started a race'], [
        line('keyboard, old build: never asked for the keys', keys.filter((v) => !asks(v))),
        line('keyboard, new build: the browser gave us the keys', keys.filter((v) => asks(v) && !v.gate)),
        line('keyboard, new build: "Click to play" shown', shown, true),
        line('touch: a tap is the click', dropped.filter((v) => v.device === 'touch')),
        line('automated loads (left out of everything above)', [...auto]),
      ])
  );
}

// --- One player's races, in order ------------------------------------------------
function firstRaces(byUser: Map<string, Race[]>): string {
  const N = 12;
  const reached = Array.from({ length: N }, () => ({ n: 0, won: 0, podium: 0, melted: 0, quit: 0, icicles: 0, withIcicles: 0 }));
  for (const races of byUser.values()) {
    races.slice(0, N).forEach((r, i) => {
      const a = reached[i];
      a.n++;
      if (r.finish && r.pos === 1) a.won++;
      if (r.finish && r.pos <= 3) a.podium++;
      if (r.melted) a.melted++;
      if (r.quit) a.quit++;
      if (r.icicles !== null) {
        a.icicles += r.icicles;
        a.withIcicles++;
      }
    });
  }
  const first = reached[0].n;
  return section(
    "A player's first twelve races",
    'THE NEWCOMER CURVE. Each player\'s races in order, counted from their first IN THE WINDOW (pull the Since box back to the Grand Prix launch to read it honestly). "Still racing" is the drop-off: the row where it halves is where the mode loses people. The game is tuned for a newcomer to WIN race one, and the third track opens after three finishes.',
    first
      ? table(
          ['race', 'players', 'still racing', 'won', 'podium', 'melted', 'restarted', 'avg icicles after'],
          reached.filter((a) => a.n).map((a, i) => [String(i + 1), num(a.n), share(a.n, first), share(a.won, a.n), share(a.podium, a.n), share(a.melted, a.n), share(a.quit, a.n), a.withIcicles ? num(a.icicles / a.withIcicles) : '-'])
        )
      : '<p class="missing">No Grand Prix races in this window yet.</p>'
  );
}

// THE DECISION THE END SCREEN EXISTS TO WIN (race_again / race_next / race_menu,
// dev/race.ts). Cut by what the screen was showing: a mode that loses the players
// it has just beaten has a different problem from one that loses its winners.
function endScreen(byUser: Map<string, Race[]>): string {
  const rows: { race: Race; nth: number }[] = [];
  for (const rs of byUser.values()) rs.forEach((race, i) => race.choice && rows.push({ race, nth: i + 1 }));
  if (!rows.length) return section('The end screen', '', '<p class="missing">No end-screen choices recorded in this window yet: they are sent by builds from 2026-09-19 on.</p>');
  const line = (label: string, set: { race: Race }[]): string[] => {
    const n = set.length;
    const count = (c: Choice) => set.filter((x) => x.race.choice === c).length;
    const waits = set.map((x) => x.race.choseAfterMs).filter((x): x is number => x !== undefined);
    return [label, num(n), share(count('again'), n), share(count('next'), n), share(count('menu'), n), `<span class="${n >= 10 && count('left') > n / 2 ? 'bad' : ''}">${share(count('left'), n)}</span>`, waits.length ? secs((median(waits) ?? 0) / 1000) : '-'];
  };
  const heads = ['', 'results', 'raced again', 'next track', 'menu', 'left', 'median time to choose'];
  const total = rows.length;
  return section(
    'The end screen: what they did next',
    'After every result (a finish or a melt): raced again on the same track (the button, R, or the pause panel), went to the next track, went to the menu - or none of those: the tab was closed or left, which is the number to push down. "Time to choose" runs from the result to the click, so it includes the staged reveal (about 5s, faster after a player\'s fifth race). Results a portal sent before its build carried these events are left out.',
    barsH((['again', 'next', 'menu', 'left'] as Choice[]).map((c) => ({ label: CHOICE_LABEL[c], value: rows.filter((x) => x.race.choice === c).length, sub: share(rows.filter((x) => x.race.choice === c).length, total), color: c === 'left' ? 'var(--ember, #ff7a5c)' : undefined }))) +
      '<h3>By what the screen showed</h3>' +
      table(heads, [
        line('won', rows.filter((x) => x.race.finish && x.race.pos === 1)),
        line('2nd or 3rd', rows.filter((x) => x.race.finish && x.race.pos >= 2 && x.race.pos <= 3)),
        line('4th to 6th', rows.filter((x) => x.race.finish && x.race.pos >= 4)),
        line('melted out', rows.filter((x) => x.race.melted)),
      ]) +
      '<h3>By how many races the player had run</h3>' +
      table(heads, [
        line('first race', rows.filter((x) => x.nth === 1)),
        line('races 2-3', rows.filter((x) => x.nth >= 2 && x.nth <= 3)),
        line('races 4-8', rows.filter((x) => x.nth >= 4 && x.nth <= 8)),
        line('race 9 on', rows.filter((x) => x.nth >= 9)),
      ])
  );
}

function endings(races: Race[]): string {
  const field = Math.max(6, ...races.map((r) => r.field));
  const places = Array.from({ length: field }, (_, i) => ({ label: `${i + 1}`, value: races.filter((r) => r.finish && r.pos === i + 1).length }));
  const quits = races.filter((r) => r.quit && r.ms !== null);
  const bands: [string, number, number][] = [['10-20s', 10, 20], ['20-30s', 20, 30], ['30-45s', 30, 45], ['45-60s', 45, 60], ['60-90s', 60, 90], ['90s+', 90, Infinity]];
  return section(
    'Where races end',
    'Finishing place of every race run to the line, then the two ways not to. Packs are drawn at the player\'s own pace, so a healthy shape leans toward the front and tails off; everything at 1 says the packs are too slow, a pile at the back that they are too fast. Two cubes always melt out of a Snowflake pack and one at Frost, so 5th and 6th are rare there by design. Under it: seconds into the race when a player restarted it (past the free first ten).',
    histogram([...places, { label: 'melted', value: races.filter((r) => r.melted).length }, { label: 'restart', value: races.filter((r) => r.quit).length }]) +
      (quits.length ? '<h3>When they restart</h3>' + histogram(bands.map(([label, lo, hi]) => ({ label, value: quits.filter((r) => r.ms! / 1000 >= lo && r.ms! / 1000 < hi).length })), 'var(--ember, #ff7a5c)') : '')
  );
}

function byTrack(races: Race[]): string {
  const slugs = [...new Set(races.map((r) => r.track))].sort((a, b) => (TRACK_ORDER.get(a) ?? 99) - (TRACK_ORDER.get(b) ?? 99));
  return section(
    'By track',
    'In menu order. Tracks open on races FINISHED (3, 8, 15, 25), so the later ones are only ever seen by players who stayed: their numbers describe keen players, not the track.',
    table(
      ['track', 'players', 'races ended', 'finished', 'melted', 'restarted', 'won', 'avg race'],
      slugs.map((slug) => {
        const s = races.filter((r) => r.track === slug);
        const fin = s.filter((r) => r.finish);
        return [esc(trackNameOf(slug)), num(new Set(s.map((r) => r.user)).size), num(s.length), share(fin.length, s.length), share(s.filter((r) => r.melted).length, s.length), share(s.filter((r) => r.quit).length, s.length), share(fin.filter((r) => r.pos === 1).length, s.filter((r) => !r.quit).length), fin.length ? ms(fin.reduce((a, r) => a + r.ms!, 0) / fin.length) : '-'];
      })
    )
  );
}

function ladderSection(byUser: Map<string, Race[]>, earned: Row[] | null, seeded: (number | null)[]): string {
  const latest = [...byUser.values()].map((rs) => [...rs].reverse().find((r) => r.icicles !== null)?.icicles).filter((x): x is number => x !== undefined && x !== null);
  const earnedBy = TIERS.map((_, i) => (earned ?? []).filter((r) => Number(r.tier) === i).length);
  return section(
    'The ladder',
    'Up to Ice nothing is ever lost: a player climbs by finishing in the top three and stops where they no longer can, so icicles read as the fastest pack they have beaten. Glacier and Blizzard are ranked, with icicles at stake. The bars are each player\'s icicles after their last race in the window, by the rank they fall in. The table is the published rank board (gp_ladder, every portal): EARNED rows have finished a race; SEEDED rows are time-trial players placed by pace who have never raced here. Earned staying at zero while races are being run means submit-gp is refusing them.',
    histogram(TIERS.map((t, i) => ({ label: t.name, value: latest.filter((x) => tierOf(x / 1000).index === i).length }))) +
      (earned === null ? missing('gp_ladder', '0047_gp_ladder.sql') : table(['rank', 'earned on the board', 'seeded from time trial'], TIERS.map((t, i) => [t.name, num(earnedBy[i]), seeded[i] === null ? '-' : num(seeded[i])])))
  );
}

async function players(byUser: Map<string, Race[]>): Promise<string> {
  const rows = [...byUser].map(([user, rs]) => ({ user, rs, last: rs[rs.length - 1] })).sort((a, b) => (a.last.at < b.last.at ? 1 : -1)).slice(0, 40);
  const names = await namesOf(rows.map((r) => r.user));
  return section(
    'Recent players',
    'The 40 players who raced most recently, latest first; every column is their races IN THE WINDOW. "Then" is what they did on their last end screen - "left" on the last row of someone who is still playing only means they have not chosen yet.',
    table(
      ['player', 'portal', 'device', 'races', 'won', 'melted', 'restarted', 'icicles', 'rank', 'tracks', 'first race', 'last race', 'then'],
      rows.map(({ user, rs, last }) => {
        const icicles = [...rs].reverse().find((r) => r.icicles !== null)?.icicles ?? null;
        const lastResult = [...rs].reverse().find((r) => !r.quit);
        return [esc(names.get(user) ?? '(no name yet)'), esc(last.portal), esc(last.device), num(rs.length), share(rs.filter((r) => r.finish && r.pos === 1).length, rs.length), share(rs.filter((r) => r.melted).length, rs.length), share(rs.filter((r) => r.quit).length, rs.length), icicles === null ? '-' : num(icicles), icicles === null ? '-' : tierOf(icicles / 1000).name, String(new Set(rs.map((r) => r.track)).size), when(rs[0].at), when(last.at), lastResult?.choice ? CHOICE_LABEL[lastResult.choice] : '-'];
      })
    )
  );
}

async function render(since: string): Promise<string[]> {
  const from = parisMidnightParam(since);
  // The two heavy reads go one after the other (the statement timeout is 8s and they slow each other); the ladder is cheap.
  const events = await allRows('v_events_clean', `&event=in.(race_finish,race_quit,${CHOICES.join(',')})&created_at=gte.${from}&order=created_at.asc`, 'user_id,session_id,event,track_slug,time_ms,race_position,race_field,race_icicles,host,device,created_at');
  const landing = await allRows('v_events_clean', `&or=(event.in.(first_visit_drop,focus_gate,focus_gate_click,starter_pack,race_click),and(event.in.(race_start,ready),mode.eq.grandprix))&created_at=gte.${from}&order=created_at.asc`, 'session_id,event,host,device,created_at');
  const visits = await allRows('v_visits', `&gp_races=gt.0&started_at=gte.${from}&order=started_at.asc`, 'source,mode,active_ms,gp_ms,gp_finishes');
  const [earned, ...seeded] = await Promise.all([
    view('gp_ladder', '&seeded=eq.false&order=icicles.desc&limit=1000'),
    ...TIERS.map((_, i) => countLadder(`&seeded=eq.true&tier=eq.${i}`)),
  ]);
  if (!events) return [missing('v_events_clean', '0049_event_race_columns.sql')];
  const everyone = toRaces(events);
  filter.fill([...everyone.map((r) => r.portal), ...(landing ?? []).map((r) => portalOfHost(r.host))]); // a portal whose newcomers never raced is still a portal
  const races = everyone.filter((r) => filter.has(r.portal));
  if (!races.length) return [`<p class="missing">No Grand Prix races for ${esc(filter.label())} in this window yet.</p>`, firstSeconds(landing ?? []), ladderSection(new Map(), earned, seeded)];
  const byUser = new Map<string, Race[]>();
  for (const r of races) byUser.set(r.user, [...(byUser.get(r.user) ?? []), r]);
  return [glance(races, visits), firstSeconds(landing ?? []), firstRaces(byUser), endScreen(byUser), endings(races), byTrack(races), ladderSection(byUser, earned, seeded), await players(byUser)];
}

startPage(render);
