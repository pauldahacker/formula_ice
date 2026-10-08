// Builds public/packs/<slug>-newcomer.json: the five opponents of a player's FIRST race
// on a track, shipped with the game so that race needs no search (src/net/starterpack.ts
// has why). It runs the game's own opponent search against the public leaderboard, at
// the rate a player arriving on that track for the first time is drawn at, and saves
// what came back. Run from the repo root, once per shipped track:
//     node scripts/makepack.mjs            # the first track, at a newcomer's rate
//     node scripts/makepack.mjs 1 0.3      # the second, at a first-race winner's (200 + 80, less the ease)
//     node scripts/makepack.mjs 0 --rivals 15.5,16.5,17.5,18.5,19.7   # ...and the leader's candidate laps (sim/rival.ts)
// --rivals: one real flying lap near each lap time, for the leader to continue with after lap 1.
// Re-run it if that track's `version` changes (the game ignores a pack made for another
// version and searches as before), or to refresh the names.
import { writeFileSync } from 'node:fs';
import { createServer } from 'vite';
const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
globalThis.sessionStorage = globalThis.localStorage;
globalThis.location = new URL('http://localhost/race.html');
const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
const load = (p) => server.ssrLoadModule(p);
const { TRACKS } = await load('/src/data/tracks.ts');
const { fetchEntryField, NEWCOMER_SLOW_SPREAD } = await load('/src/net/ghostfield.ts');
const { fetchTimeDistribution } = await load('/src/net/leaderboard.ts');
const { flyingLap } = await load('/src/sim/racelap.ts');
const { isRolling } = await load('/src/sim/racelaunch.ts');
const { encodeGhost } = await load('/src/net/ghostcodec.ts');
const { packPercentile, freshLadder } = await load('/src/sim/raceladder.ts');
const { packRate } = await load('/src/sim/racepace.ts');
// `--rivals 17,18,19` or `--rivals=17,18,19`; its value is not a positional argument (a run
// that read it as the rate asked the board for a NaN percentile and got an 11.9s "leader").
const argv = process.argv.slice(2);
const flagAt = argv.indexOf('--rivals');
const rivalsArg = argv.find((a) => a.startsWith('--rivals='))?.slice(9) ?? (flagAt >= 0 ? argv[flagAt + 1] : null);
const args = argv.filter((a, i) => !a.startsWith('--') && (flagAt < 0 || i !== flagAt + 1));
if (args[1] !== undefined && !Number.isFinite(Number(args[1]))) throw new Error(`rate is not a number: ${args[1]}`);
const track = TRACKS[Number(args[0] ?? 0)];
const rate = args[1] !== undefined ? Number(args[1]) : packRate(freshLadder());
const at = packPercentile(rate);
const entries = await fetchEntryField(track.url, track.version ?? 1, at, 5, [], NEWCOMER_SLOW_SPREAD);
console.log('percentile', at, 'entries', entries.map((e) => `${e.name} ${(e.timeMs / 1000).toFixed(2)}s${e.flying ? ' (converted)' : ''} frames ${e.recording.frames.length}`));
// THE RIVAL'S CANDIDATES: for each asked lap time, the board's nearest lap, as a FLYING lap
// (a rolling recording already is one; a standing one is converted as the game does).
let rivals;
if (rivalsArg && entries.length === 5) {
  const times = await fetchTimeDistribution(track.url, track.version ?? 1);
  const seen = entries.map((e) => e.userId).filter(Boolean);
  rivals = [];
  for (const want of rivalsArg.split(',').map(Number)) {
    const p = Math.max(0, Math.min(1, times.findIndex((t) => t >= want * 1000) / times.length));
    // Three laps near the time, the first whose flying form really is one: a slow
    // standing lap can end slower than it ever launched, and flyingLap() then leaves it
    // standing - which, joined at the line, would be a rival stopping dead.
    const near = await fetchEntryField(track.url, track.version ?? 1, p, 3, seen, 0.03);
    let e, flying;
    for (const c of near) { const f = c.flying ?? flyingLap(c.recording); if (isRolling(f)) { e = c; flying = f; break; } }
    if (!e) { console.log(`no usable flying lap near ${want}s`); continue; }
    seen.push(e.userId);
    rivals.push({ timeMs: Math.round((flying.frames.length / 120) * 1000), name: e.name, recording: encodeGhost(flying).b64 });
    console.log(`rival near ${want}s: ${e.name}, flying lap ${(flying.frames.length / 120).toFixed(2)}s`);
  }
  // Only laps quicker than the leader's own flying lap: a slower one could never make a race of it.
  const own = (entries[0].flying ?? flyingLap(entries[0].recording)).frames.length / 120;
  console.log(`leader ${entries[0].name}: lap 1 ${(entries[0].timeMs / 1000).toFixed(2)}s, own flying lap ${own.toFixed(2)}s`);
  rivals = rivals.filter((r) => r.timeMs / 1000 < own - 0.2);
  rivals.sort((a, b) => a.timeMs - b.timeMs);
}
if (entries.length === 5) {
  const pack = { track: track.url, version: track.version ?? 1, rate, madeAt: new Date().toISOString().slice(0, 10), entries: entries.map((e, i) => ({ userId: e.userId, name: e.name, timeMs: e.timeMs, recording: encodeGhost(e.recording).b64, flying: e.flying ? encodeGhost(e.flying).b64 : undefined, rivals: i === 0 ? rivals : undefined })) };
  const slug = track.url.split('/').pop().replace(/\.json$/, '');
  const out = `public/packs/${slug}-newcomer.json`;
  writeFileSync(out, JSON.stringify(pack));
  console.log('wrote', out, Math.round(JSON.stringify(pack).length / 1024) + 'KB');
}
await server.close();
