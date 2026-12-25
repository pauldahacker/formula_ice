// WHAT THE TWO MODES DO NOT SHARE ON THE PLAYERS PAGE (endlessmetrics.ts): what counts as finishing and as going again, how
// a visit is told in words, and the folded tables. Everything else on that page is one piece of code for both.
import { ITEMS } from '../sim/locker';
import { TRACKS } from '../data/tracks';
import { byPlayer } from './endlessruns';
import type { ModeName, Run, Visit } from './endlessruns';
import { esc, median, num, secs, share, TRACK_ORDER, trackNameOf } from './metricslib';

type Parts = {
  thing: string; againTile: string; bestHead: string;
  finished: (v: Visit) => boolean; again: (v: Visit) => boolean; steps: [string, (v: Visit) => boolean][];
  /** Of a visit that drove. */ story: (v: Visit) => string; best: (v: Visit) => string;
  /** `all` also holds the visits that only bought something; `vs` are the ones that opened the mode. */ more: (all: Visit[], vs: Visit[]) => string;
};
const s = (n: number): string => (n === 1 ? '' : 's');
const lap = (ms: number | null): string => (ms === null ? '' : `${(ms / 1000).toFixed(2)}s`);
/** Professor Ice's time is the bronze (data/tracks.ts). */
const beats = (l: { track: string; ms: number }): boolean => l.ms <= (TRACKS.find((t) => t.url.endsWith(`/${l.track}.json`))?.medals?.bronze ?? 0);
const nth = ['1st', '2nd', '3rd', '4th', '5th'];
const table = (heads: string[], rows: string[][]): string =>
  `<div class="scroll"><table><thead><tr>${heads.map((h, i) => `<th${i ? ' class="n"' : ''}>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td${i ? ' class="n"' : ''}>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;

const wentAgain = (v: Visit): boolean => v.runs.some((r) => r.again);
// The score bands are the rank lines Paul and I settled on (2026-12-25): this says how many players each would hold.
const BANDS: [string, number, number][] = [['Under 5,000', 0, 5e3], ['5,000 to 15,000', 5e3, 15e3], ['15,000 to 40,000', 15e3, 4e4], ['40,000 to 80,000', 4e4, 8e4], ['80,000 to 120,000', 8e4, 12e4], ['Over 120,000', 12e4, Infinity]];
const ENDS: [string, Run['end']][] = [['Hit a fin', 'blade'], ['Missed the jump', 'abyss'], ['Went the wrong way', 'wrongway']];

function bought(all: Visit[]): string {
  const buys = all.flatMap((v) => v.buys), nameOf = (what: string) => ITEMS.find((i) => i.id === what)?.name ?? what.replace(/^icebar(\d+)$/, 'Health upgrade $1');
  const rows = [...new Set(buys.map((b) => b.what))].map((what): [string, number] => [nameOf(what), buys.filter((b) => b.what === what).length]).sort((a, b) => b[1] - a[1]);
  return rows.length ? `<h3>What they bought</h3>${table(['', 'Times'], rows.map(([name, n]) => [esc(name), num(n)]))}` : '';
}
function endlessMore(all: Visit[], vs: Visit[]): string {
  const players = [...byPlayer(vs, (v) => v.runs).values()], runs = players.flat(), jumpers = [...byPlayer(vs, (v) => v.jumps).values()];
  if (!runs.length) return bought(all);
  const by = nth.map((_, i) => players.map((p) => p[i]).filter((r): r is Run => !!r)).filter((x) => x.length);
  const bests = players.map((p) => Math.max(...p.map((r) => r.score))), tries = nth.map((_, i) => jumpers.map((j) => j[i]).filter(Boolean)).filter((x) => x.length);
  return `<h3>Do they get better?</h3>${table(["A player's", 'Players', 'Typical score', 'Typical distance', 'Typical length'], by.map((x, i) => [`${nth[i]} run`, num(x.length), num(median(x.map((r) => r.score))), `${num(median(x.map((r) => r.metres)))} m`, secs(median(x.map((r) => r.seconds)))]))}
    <h3>Best scores</h3>${table(['Score', 'Players', ''], BANDS.map(([label, lo, hi]) => { const n = bests.filter((b) => b >= lo && b < hi).length; return [label, num(n), share(n, bests.length)]; }))}
    <h3>What ended the runs</h3>${table(['', 'Runs', ''], ENDS.map(([label, end]) => { const n = runs.filter((r) => r.end === end).length; return [label, num(n), share(n, runs.length)]; }))}
    ${tries.length ? `<h3>The jump</h3>${table(["A player's", 'Jumps', 'Landed', 'Missed'], tries.map((x, i) => { const miss = x.filter((j) => j.landing === 'miss').length; return [`${nth[i]} try`, num(x.length), share(x.length - miss, x.length), share(miss, x.length)]; }))}` : ''}${bought(all)}`;
}

/** A visit's fastest lap on the track it drove most: laps of different tracks do not compare. */
function bestLap(v: Visit): string {
  const n = (t: string) => v.laps.filter((l) => l.track === t).length, main = [...new Set(v.laps.map((l) => l.track))].sort((a, b) => n(b) - n(a))[0];
  return main ? `${lap(Math.min(...v.laps.filter((l) => l.track === main).map((l) => l.ms)))} <span class="dim">${esc(trackNameOf(main))}</span>` : '';
}
function trialMore(all: Visit[], vs: Visit[]): string {
  const tracks = [...new Set(vs.flatMap((v) => [...v.tracks]))].sort((a, b) => (TRACK_ORDER.get(a) ?? 99) - (TRACK_ORDER.get(b) ?? 99));
  const users = (is: (v: Visit) => boolean) => new Set(vs.filter(is).map((v) => v.user)).size;
  const by = byPlayer(vs, (v) => v.laps), firsts = nth.map((_, i) => [...by.values()].map((ls) => ls.filter((l) => l.track === ls[0].track)).filter((ls) => ls.length > 4).map((ls) => ls[i].ms));
  return `<h3>Track by track</h3>${table(['Track', 'Players', 'Finished a lap', 'Laps', 'Typical best lap', 'Beat Professor Ice'], tracks.map((t) => {
    const opened = users((v) => v.tracks.has(t)), done = users((v) => v.laps.some((l) => l.track === t));
    const bests = [...by.values()].map((ls) => ls.filter((l) => l.track === t).map((l) => l.ms)).filter((ls) => ls.length).map((ls) => Math.min(...ls));
    return [esc(trackNameOf(t)), num(opened), share(done, opened), num(vs.flatMap((v) => v.laps).filter((l) => l.track === t).length), lap(median(bests)), share(users((v) => v.laps.some((l) => l.track === t && beats(l))), done)];
  }))}${firsts[0].length ? `<h3>Do they get faster?</h3><p>On their first track, the ${num(firsts[0].length)} player${s(firsts[0].length)} who did five laps of it.</p>${table(["A player's", 'Typical time'], firsts.map((x, i) => [`${nth[i]} lap`, lap(median(x))]))}` : ''}${bought(all)}`;
}

export const PARTS: Record<ModeName, Parts> = {
  endless: {
    thing: 'run', againTile: 'played again', bestHead: 'Best score',
    finished: (v) => v.runs.length > 0, again: wentAgain,
    steps: [['Finished a run', (v) => v.runs.length > 0], ['Played again', wentAgain], ['Finished 5 runs', (v) => v.runs.length >= 5]],
    story: (v) => (v.runs.length ? `${v.runs.length} run${s(v.runs.length)}${v.secret ? ', found the secret' : ''}` : 'Left in the middle of a run'),
    best: (v) => (v.runs.length ? num(Math.max(...v.runs.map((r) => r.score))) : ''),
    more: endlessMore,
  },
  trial: {
    thing: 'lap', againTile: 'did another lap', bestHead: 'Best lap',
    finished: (v) => v.laps.length > 0, again: (v) => v.laps.length > 1,
    steps: [['Finished a lap', (v) => v.laps.length > 0], ['Did another lap', (v) => v.laps.length > 1], ['Finished 5 laps', (v) => v.laps.length >= 5]],
    story: (v) => {
      const on = new Set(v.laps.map((l) => l.track)).size;
      return v.laps.length ? `${v.laps.length} lap${s(v.laps.length)}${on > 1 ? ` on ${on} tracks` : ''}${v.laps.some(beats) ? ', beat Professor Ice' : ''}` : 'Never finished a lap';
    },
    best: bestLap,
    more: trialMore,
  },
};
