// WHO IS PLAYING (endless.html): Endless and Time Trial, one switch, and the page to open first. metricslib.ts carries the guard that keeps the service key
// out of any build; what the two modes do not share is in modeparts.ts.
//
// REMADE THE DAY IT WAS MADE (Paul, 2026-12-25: "way too much unnecessary info and is styled really poorly,
// unintuitively. Its also slow", and "a clean slate, starting from the moment i upload to reddit"). So: four numbers,
// one chart (where people stop), the visits themselves, and the rest folded away. THE CLEAN SLATE IS A MOMENT, NOT A
// DELETION: "Start fresh now" keeps a time in this browser and nothing before it is asked for. THAT IS ALSO THE SPEED: the
// other pages go through v_events_clean, which walks the whole history on every page of rows; this reads the table itself
// by event and time, which is its index (0004). The view only drops rows from before events carried a host.
import { isPlayed, toVisits } from './endlessruns';
import type { EventRow, ModeName, Visit } from './endlessruns';
import { PARTS } from './modeparts';
import { allRows, BASE, esc, failures, KEY, median, namesOf, num, PARIS, portalFilter, portalOfHost, secs, share, view } from './metricslib';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const app = $('app'), from = $<HTMLInputElement>('from'), undo = $<HTMLButtonElement>('undo'), modes = [...document.querySelectorAll<HTMLButtonElement>('[data-mode]')];
const filter = portalFilter();
const ENDLESS_LIVE = '2026-12-22T00:00:00.000Z'; // no build sent an endless event before it
const EVENTS = 'endless_end,endless_jump,endless_secret,shop_buy,session_end,view_track,ready,race_start,lap_finish';
// Not strangers: Paul, and someone he knows (he said so, 2026-12-25). More are added with the list's "hide" button.
const KNOWN = ['thehacker', 'Guest-67944'];

const read = <T>(key: string, or: T): T => {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? 'null') as T) ?? or;
  } catch {
    return or;
  }
};
const keep = (key: string, value: unknown): void => localStorage.setItem(key, JSON.stringify(value));
const slate = (): string => read('metrics.endlessFrom', ENDLESS_LIVE);
let marks = read<Record<string, boolean>>('metrics.endlessHidden', {}); // a player's id: hidden, or shown against KNOWN
let showHidden = false, mode: ModeName = read<string>('metrics.mode', 'endless') === 'trial' ? 'trial' : 'endless';

const portal = (v: Visit): string => portalOfHost(v.host);
const when = (iso: string): string => new Intl.DateTimeFormat('en-GB', { timeZone: PARIS, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);

function numbers(vs: Visit[]): string {
  const drove = vs.filter((v) => v.starts > 0), finished = vs.filter(PARTS[mode].finished), players = new Set(vs.map((v) => v.user)).size;
  const time = drove.map((v) => v.driveMs / 1000), again = finished.filter(PARTS[mode].again).length;
  const one = (value: string, label: string, sub: string) => `<div><b>${value}</b><span>${label}</span><small>${sub}</small></div>`;
  return `<section><div class="numbers">
    ${one(num(players), players === 1 ? 'player' : 'players', `${num(vs.length)} visits`)}
    ${one(share(drove.length, vs.length), 'started driving', `${drove.length} of ${vs.length} visits`)}
    ${one(share(again, finished.length), PARTS[mode].againTile, `${again} of ${finished.length} who finished a ${PARTS[mode].thing}`)}
    ${one(drove.length ? secs(mean(time)) : '-', 'average play time', drove.length ? `half played under ${secs(median(time))}. Goal: 10m` : 'nobody has driven yet')}
  </div>${players < 20 ? `<p class="few">Only ${players} player${players === 1 ? '' : 's'} so far. The list below says more than the percentages.</p>` : ''}</section>`;
}

function stops(vs: Visit[]): string {
  const steps: [string, (v: Visit) => boolean][] = [['Opened it', () => true], ['Saw the track', (v) => v.loaded || v.starts > 0], ['Started driving', (v) => v.starts > 0], ...PARTS[mode].steps];
  const n = steps.map(([, is]) => vs.filter(is).length), lost = n.map((x, i) => (i ? n[i - 1] - x : 0)), worst = Math.max(...lost);
  return `<section><h2>Where people stop</h2><p>Each bar is the visits that got that far. In orange: where the most people left.</p><div class="steps">${steps.map(([label], i) =>
    `<span>${label}</span><i title="${label}: ${n[i]} of ${n[0]}"><u style="width:${(100 * n[i]) / n[0]}%"></u></i><em>${num(n[i])}${lost[i] > 0 ? `<s${lost[i] === worst ? ' class="worst"' : ''}>${num(lost[i])} left before this</s>` : ''}</em>`).join('')}</div></section>`;
}

const story = (v: Visit): string => (!v.loaded && !v.starts ? 'Left while it was loading' : !v.starts ? 'Saw the track, never drove' : PARTS[mode].story(v) + (v.buys.length ? `, bought ${v.buys.length} thing${v.buys.length > 1 ? 's' : ''}` : ''));
async function list(vs: Visit[], hidden: (v: Visit) => boolean): Promise<string> {
  const others = new Set(vs.filter(hidden).map((v) => v.user)).size;
  const last = vs.filter((v) => showHidden || !hidden(v)).sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 50), names = await namesOf(last.map((v) => v.user));
  const row = (v: Visit) => `<tr class="${hidden(v) ? 'mine' : ''}"><td>${when(v.at)}</td><td>${names.has(v.user) ? esc(names.get(v.user)) : '<span class="dim">no name</span>'}</td><td>${esc(portal(v))}, ${v.device === 'touch' ? 'phone' : 'computer'}</td><td>${story(v)}</td><td class="n">${PARTS[mode].best(v)}</td><td class="n">${v.starts ? secs(v.driveMs / 1000) : ''}</td><td class="n"><button data-user="${esc(v.user)}" data-hide="${hidden(v) ? '' : '1'}" title="${hidden(v) ? 'Count this player again' : 'Not a stranger: leave this player out of the page'}">${hidden(v) ? 'count' : 'hide'}</button></td></tr>`;
  return `<section><h2>Who came</h2><p>Newest first, Paris time. Press "hide" on yourself or a friend to leave them out of the whole page.${others ? ` ${others} hidden. <button class="link" id="show">${showHidden ? 'Put them away' : 'Show them'}</button>` : ''}</p>
    <div class="scroll"><table><thead><tr><th>When</th><th>Player</th><th>Where</th><th>What they did</th><th class="n">${PARTS[mode].bestHead}</th><th class="n">Drove for</th><th></th></tr></thead><tbody>${last.map(row).join('')}</tbody></table></div></section>`;
}

let asked = 0, drawn = 0, rows: EventRow[] = [], known = new Set<string>();
async function draw(): Promise<void> {
  const mine = ++drawn, hidden = (v: Visit) => marks[v.user] ?? known.has(v.user);
  const of = { endless: toVisits(rows, 'endless'), trial: toVisits(rows, 'trial') };
  filter.fill([...of.endless, ...of.trial].filter(isPlayed).map(portal));
  const counted = (m: ModeName) => of[m].filter((v) => filter.has(portal(v)) && !hidden(v));
  for (const b of modes) {
    const m = b.dataset.mode as ModeName;
    b.setAttribute('aria-pressed', String(m === mode));
    b.querySelector('small')!.textContent = num(new Set(counted(m).filter(isPlayed).map((v) => v.user)).size);
  }
  const here = of[mode].filter((v) => filter.has(portal(v)) && isPlayed(v)), all = counted(mode), vs = all.filter(isPlayed), more = vs.length ? PARTS[mode].more(all, vs) : '';
  const html = (vs.length ? numbers(vs) + stops(vs) : `<section class="empty"><h2>Nobody yet</h2><p>No one has opened ${mode === 'trial' ? 'Time Trial' : 'Endless'} since ${when(slate())}, you and your friends left out. Press Refresh to look again.</p></section>`) + (here.length ? await list(here, hidden) : '') + (more ? `<section><details${read('metrics.endlessMore', false) ? ' open' : ''}><summary>More detail</summary>${more}</details></section>` : '');
  if (mine === drawn) app.innerHTML = html; // a newer question was asked meanwhile: its answer is the one to show
}
async function load(): Promise<void> {
  const mine = ++asked, local = new Date(slate());
  from.value = new Date(local.getTime() - local.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  undo.hidden = read('metrics.endlessBefore', '') === '';
  if (!BASE || !KEY) return void (app.innerHTML = '<section class="error">VITE_SUPABASE_URL or VITE_SUPABASE_SERVICE_KEY is missing from .env.local.</section>');
  $('stamp').textContent = 'Loading...';
  const [events, friends] = await Promise.all([
    allRows('events', `&event=in.(${EVENTS})&created_at=gte.${encodeURIComponent(slate())}&order=created_at.asc,id.asc`, 'session_id,user_id,event,track_slug,time_ms,host,device,mode,active_ms,created_at'),
    view('players', `&display_name=in.(${KNOWN.map((n) => encodeURIComponent(`"${n}"`)).join(',')})`),
  ]);
  if (mine !== asked) return;
  $('stamp').textContent = events ? `Updated ${new Date().toLocaleTimeString('en-GB')}` : '';
  if (!events) return void (app.innerHTML = `<section class="error">The database did not answer. ${esc(failures.get('events') ?? '')}</section>`);
  rows = events as EventRow[], known = new Set((friends ?? []).map((p) => String(p.user_id)));
  await draw();
}
function countFrom(at: string, before: string): void {
  keep('metrics.endlessFrom', at), keep('metrics.endlessBefore', before);
  void load();
}

for (const b of modes) b.addEventListener('click', () => (keep('metrics.mode', (mode = b.dataset.mode as ModeName)), void draw()));
$('fresh').addEventListener('click', () => countFrom(new Date().toISOString(), slate()));
undo.addEventListener('click', () => countFrom(read('metrics.endlessBefore', ENDLESS_LIVE), ''));
from.addEventListener('change', () => from.value && countFrom(new Date(from.value).toISOString(), slate()));
$('reload').addEventListener('click', () => void load());
app.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button');
  if (b?.dataset.user) keep('metrics.endlessHidden', (marks = { ...marks, [b.dataset.user]: b.dataset.hide === '1' }));
  else if (b?.id === 'show') showHidden = !showHidden;
  else return;
  void draw();
});
app.addEventListener('toggle', (e) => keep('metrics.endlessMore', (e.target as HTMLDetailsElement).open), true);
void load();
