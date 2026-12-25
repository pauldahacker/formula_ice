// Draws the endless road with the game's own code and reports on it; writes samples for a plot.
// node scripts/roadprobe.mjs out.json [seed] ; SEEDS=40 lists which seeds are refused and why.
import { writeFileSync } from 'node:fs';
import { createServer } from 'vite';
const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error', cacheDir: 'node_modules/.vite-scripts' });
const load = (p) => server.ssrLoadModule(p);
try {
  const { buildRoad, draw, tangle } = await load('/src/sim/endlessroad.ts');
  const { buildMap } = await load('/src/sim/map.ts');
  if (process.env.SEEDS) for (let s = 1; s <= +process.env.SEEDS; s++) console.log(s, tangle(draw(s)) ?? 'ok');
  const road = buildRoad(+(process.argv[3] ?? 1));
  console.log('seed', road.seed, 'pieces', road.pieces.length, 'period', road.period.toFixed(0), 'shift', road.shift.x.toFixed(0), road.shift.z.toFixed(0), 'lead', road.lead.toFixed(0), 'ahead', road.ahead.toFixed(0), 'points', road.map.track.length);
  console.log(road.pieces.map((p) => (p.turn !== undefined ? `${p.turn > 0 ? 'L' : 'R'}${Math.abs(p.turn).toFixed(0)}r${p.r.toFixed(0)}` : `S${p.len.toFixed(0)}`) + (p.dy ? `${p.dy > 0 ? '+' : ''}${p.dy.toFixed(0)}` : '') + (p.roll ? '~' : '') + (p.twist ? '@' : '') + `w${p.width}`).join(' '));
  const t0 = Date.now();
  const built = buildMap(road.map);
  const S = built.samples;
  console.log('samples', S.length, 'built in', Date.now() - t0, 'ms');
  let maxGrade = 0, minY = 1e9, maxY = -1e9, open = 0, minW = 1e9, maxW = 0;
  for (let i = 0; i + 1 < S.length; i++) {
    const a = S[i], b = S[i + 1];
    maxGrade = Math.max(maxGrade, Math.abs(b.y - a.y) / Math.hypot(b.x - a.x, b.z - a.z));
    minY = Math.min(minY, a.y); maxY = Math.max(maxY, a.y); minW = Math.min(minW, a.width); maxW = Math.max(maxW, a.width);
    if (a.leftWallOpen || a.rightWallOpen) open++;
  }
  if (process.env.OPEN) {
    const { walk } = await load('/src/sim/endlessroad.ts');
    const W = walk(road.pieces, 5), runs = [];
    S.forEach((a, i) => { if (!(a.leftWallOpen || a.rightWallOpen)) return; const m = i * 0.5 - road.lead, last = runs[runs.length - 1]; if (last && m - last[1] < 3) last[1] = m; else runs.push([m, m, a.leftWallOpen ? 'L' : 'R', a.y.toFixed(0)]); });
    let at = 0; const ends = road.pieces.map((q) => (at += q.turn !== undefined ? Math.abs(q.turn) * Math.PI * q.r / 180 : q.len));
    for (const r of runs) { const k = ends.findIndex((e) => e > ((r[0] % road.period) + road.period) % road.period); console.log('open', r[0].toFixed(0), r[1].toFixed(0), r[2], 'y', r[3], 'piece', k, JSON.stringify(road.pieces[k]).slice(0, 110)); }
  }
  console.log('grade max', (maxGrade * 100).toFixed(1) + '%', 'y', minY.toFixed(1), maxY.toFixed(1), 'width', minW.toFixed(1), maxW.toFixed(1), 'open-wall samples', open);
  writeFileSync(process.argv[2], JSON.stringify({ s: S.filter((_, i) => i % 4 === 0).map((s) => [s.x, s.z, s.y]), lead: road.lead, period: road.period }));
} finally { await server.close(); }
