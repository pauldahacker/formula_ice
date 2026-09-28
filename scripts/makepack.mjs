// Builds public/packs/<slug>-newcomer.json: the five opponents of a player's FIRST race
// on a track, shipped with the game so that race needs no search (src/net/starterpack.ts
// has why). It runs the game's own opponent search against the public leaderboard, at
// the rate a player arriving on that track for the first time is drawn at, and saves
// what came back. Run from the repo root, once per shipped track:
//     node scripts/makepack.mjs            # the first track, at a newcomer's rate
//     node scripts/makepack.mjs 1 0.3      # the second, at a first-race winner's (200 + 80, less the ease)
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
const { encodeGhost } = await load('/src/net/ghostcodec.ts');
const { packPercentile, freshLadder } = await load('/src/sim/raceladder.ts');
const { packRate } = await load('/src/sim/racepace.ts');
const track = TRACKS[Number(process.argv[2] ?? 0)];
const rate = process.argv[3] !== undefined ? Number(process.argv[3]) : packRate(freshLadder());
const at = packPercentile(rate);
const entries = await fetchEntryField(track.url, track.version ?? 1, at, 5, [], NEWCOMER_SLOW_SPREAD);
console.log('percentile', at, 'entries', entries.map((e) => `${e.name} ${(e.timeMs / 1000).toFixed(2)}s${e.flying ? ' (converted)' : ''} frames ${e.recording.frames.length}`));
if (entries.length === 5) {
  const pack = { track: track.url, version: track.version ?? 1, rate, madeAt: new Date().toISOString().slice(0, 10), entries: entries.map((e) => ({ userId: e.userId, name: e.name, timeMs: e.timeMs, recording: encodeGhost(e.recording).b64, flying: e.flying ? encodeGhost(e.flying).b64 : undefined })) };
  const slug = track.url.split('/').pop().replace(/\.json$/, '');
  const out = `public/packs/${slug}-newcomer.json`;
  writeFileSync(out, JSON.stringify(pack));
  console.log('wrote', out, Math.round(JSON.stringify(pack).length / 1024) + 'KB');
}
await server.close();
