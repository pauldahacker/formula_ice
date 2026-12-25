// Builds public/packs/stage-<n>.json: the five FIXED opponents of a stage of the stage
// road (src/sim/stages.ts). A stage is the same race for everyone, so its pack ships with
// the game instead of being searched for. It runs the game's own opponent search against
// the public leaderboard (read-only) at the stage's lap time and lap count, laps two onward
// dealt as the live game deals them (sim/racedirector.ts), and saves what came back.
//     node scripts/makestagepacks.mjs          # every stage
//     node scripts/makestagepacks.mjs 4 6      # only these stages (1-based)
// STAGE ONE HAS A FILE TOO since it became one lap (2026-12-17): the newcomer pack's leader
// answers the player's first lap on lap two, and a one-lap race has none. Re-run a stage if its track's `version`,
// its lap time or its laps change; the search shuffles, so a re-run is a different pack.
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { createServer } from 'vite';
const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
globalThis.sessionStorage = globalThis.localStorage;
globalThis.location = new URL('http://localhost/race.html');
// ITS OWN CACHE: sharing node_modules/.vite with a running dev server re-bundled the
// dependencies under it, and every page of that server then failed to load (504).
const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error', cacheDir: 'node_modules/.vite-scripts' });
const load = (p) => server.ssrLoadModule(p);
const { TRACKS } = await load('/src/data/tracks.ts');
const { STAGES, iceRaceMs } = await load('/src/sim/stages.ts');
const { fetchEntryField } = await load('/src/net/ghostfield.ts');
const { buildRaceRecording } = await load('/src/sim/racelap.ts');
const { encodeGhost, decodeGhost } = await load('/src/net/ghostcodec.ts');
const { fetchTimeDistribution } = await load('/src/net/leaderboard.ts');

// `--fields` alone rewrites the menu's summary from the packs on disk and reads nothing online.
const fieldsOnly = process.argv.includes('--fields');
const asked = process.argv.slice(2).filter((a) => a !== '--fields').map(Number);
const wanted = fieldsOnly ? [] : asked.length ? asked : STAGES.map((_, i) => i + 1);
const secs = (ms) => (ms / 1000).toFixed(2);
for (const n of wanted) {
  const stage = STAGES[n - 1];
  if (!stage) { console.log(`stage ${n}: no pack to make`); continue; }
  const track = TRACKS[stage.track];
  // The stage asks for a lap time (a multiple of the trainer's); the search wants that time's place on the board.
  const wantMs = track.medals.bronze * stage.lap;
  const times = await fetchTimeDistribution(track.url, track.version ?? 1);
  const at = Math.max(0, Math.min(1, times.findIndex((t) => t >= wantMs) / times.length));
  const entries = await fetchEntryField(track.url, track.version ?? 1, at, 5, [], undefined, stage.laps);
  if (entries.length !== 5) { console.log(`stage ${n}: only ${entries.length} opponents came back, nothing written`); continue; }
  // The finishing order of the pack as it will be raced: lap 1 as recorded, then its dealt laps (or its own flying lap).
  const finish = (e) => (buildRaceRecording(e.recording, stage.laps, undefined, undefined, undefined, e.dealt ?? e.flying).finishStep / 120) * 1000;
  const order = entries.map((e) => ({ name: e.name, lap: e.timeMs, race: finish(e), dealt: !!e.dealt })).sort((a, b) => a.race - b.race);
  const ice = track.medals?.ice ? iceRaceMs(track.medals.ice, stage.laps) : null;
  console.log(`stage ${n}: ${track.url.split('/').pop()} x${stage.laps}, laps near ${secs(wantMs)}s (trainer x${stage.lap}, board ${(at * 100).toFixed(0)}%) | gold ${secs(order[0].race)}s silver ${secs(order[1].race)}s bronze ${secs(order[2].race)}s | last ${secs(order[4].race)}s | ice ${ice ? secs(ice) + 's' : '-'} | ${order.every((o) => o.dealt) ? 'dealt' : 'as recorded'}`);
  console.log('   ', order.map((o) => `${o.name} lap ${secs(o.lap)} race ${secs(o.race)}`).join(' | '));
  const pack = {
    stage: n, track: track.url, version: track.version ?? 1, laps: stage.laps, lap: stage.lap, madeAt: new Date().toISOString().slice(0, 10),
    entries: entries.map((e) => ({ name: e.name, timeMs: e.timeMs, recording: encodeGhost(e.recording).b64, flying: e.flying ? encodeGhost(e.flying).b64 : undefined, dealt: e.dealt?.map((d) => encodeGhost(d).b64) })),
  };
  const out = `public/packs/stage-${n}.json`;
  writeFileSync(out, JSON.stringify(pack));
  console.log('    wrote', out, Math.round(JSON.stringify(pack).length / 1024) + 'KB');
}
// THE MENU'S SUMMARY (ui/stageboard.ts): every stage's racers and the race time each finishes
// in, fastest first, from the packs as they are on disk. Rewritten whole on every run.
// FROM THE MIDDLE OF THE GRID: main.ts shuffles the slots every race (0 to 14m back), so a
// cube's finish moves by up to 0.7s from race to race; 7m back is within 0.35s of any of them.
const fields = STAGES.map((stage, i) => {
  const file = `public/packs/stage-${i + 1}.json`;
  if (!existsSync(file)) return [];
  const pack = JSON.parse(readFileSync(file, 'utf8'));
  return pack.entries
    .map((e) => {
      const rec = decodeGhost(e.recording);
      const next = e.dealt ? e.dealt.map(decodeGhost) : e.flying ? decodeGhost(e.flying) : undefined;
      return { name: e.name, ms: Math.round((buildRaceRecording(rec, stage.laps, undefined, { lat: 0, back: 7 }, undefined, next).finishStep / 120) * 1000) };
    })
    .sort((a, b) => a.ms - b.ms);
});
writeFileSync('public/packs/stage-fields.json', JSON.stringify(fields));
console.log('wrote public/packs/stage-fields.json', fields.map((f) => f.length).join(' '));
await server.close();
