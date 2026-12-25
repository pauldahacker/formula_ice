// DOES THE STAGE END SCREEN FIT, ON EVERY WINDOW? Measured, not looked at (Paul, 2026-12-18:
// he was sent a still with the result on top of the cube and a banner on top of the result,
// and asked for maths). For each result (a win, a podium, fourth, last, a melt, the last stage)
// it opens the faked end screen in headless Chrome, walks 35 window sizes from a 320px phone
// to a 2560px desktop, and at each one takes the box of every painted element and every run
// of text. It fails on: two boxes that overlap, anything past the window's edge, words
// outside their button or plate, and a cube (with its tallest hat) that does not fit the span
// between the standings and the band (render/finishaim.ts; the page reports the box it asked
// the camera for).
//
//   node scripts/fitcheck.mjs                 every case, every size; exit 1 if any is bad
//   node scripts/fitcheck.mjs --shots out/    also save a picture of each, the cube's box drawn
//   SIZES="1280x633 568x320" CASES="stage=1&finish=2" node scripts/fitcheck.mjs
//
// ITS OWN SERVER, WITH NO KEYS: the page is served with the Supabase settings blanked, so
// nothing it does reaches the live analytics, and from its own dependency cache, so a dev
// server running beside it is not broken (makestagepacks.mjs has that story). It needs
// Chrome (CHROME=/path/to/chrome elsewhere than a Mac). It cannot see anything MOVE.
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
for (const k of ['VITE_SUPABASE_URL', 'VITE_SUPABASE_PUBLISHABLE_KEY', 'VITE_SUPABASE_SERVICE_KEY']) process.env[k] = '';
const { createServer } = await import('vite');
const PORT = 5197;
const server = await createServer({ server: { port: PORT, strictPort: true }, logLevel: 'error', cacheDir: 'node_modules/.vite-scripts' });
await server.listen();

const SIZES = (process.env.SIZES || '320x568 360x640 375x667 390x844 414x896 420x800 568x320 667x375 740x360 844x390 896x414 600x600 700x500 760x560 761x561 768x1024 820x1180 800x450 800x600 907x510 960x540 1024x576 1024x768 1100x560 1101x561 1180x700 1280x546 1280x633 1280x720 1366x768 1440x900 1600x839 1714x992 1920x1080 2560x1440').split(' ').map((s) => s.split('x').map(Number));
const CASES = (process.env.CASES || 'stage=1&finish=1&hat=witch stage=1&finish=2 stage=3&finish=3&hat=witch stage=3&finish=4&hat=witch stage=3&finish=melt&hat=santa stage=7&finish=1&hat=straw stage=2&finish=6').split(' ');
const shots = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] || 'fitcheck' : null;
if (shots) mkdirSync(shots, { recursive: true });

// Runs in the page. A text run's box is the font's content area, taller than its ink, so the
// empty share above the capitals and under the baseline is taken off; a backdrop (over 80% of
// the window) is not a box; an element and its own container are not a collision.
function measure() {
  const W = innerWidth, H = innerHeight;
  const shown = (el) => { for (let e = el; e && e !== document.documentElement; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity < 0.05) return false; } return true; };
  const name = (el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
  const items = [];
  for (const el of document.body.querySelectorAll('*')) {
    if (['CANVAS', 'SCRIPT', 'STYLE', 'BR'].includes(el.tagName) || el.dataset.fit === 'skip' || !shown(el)) continue;
    const cs = getComputedStyle(el);
    const rects = [];
    let text = '';
    // A text run's box is the font's content area, taller than its ink: the empty share above the capitals and under the baseline is taken off.
    const fs = parseFloat(cs.fontSize);
    for (const n of el.childNodes) if (n.nodeType === 3 && n.textContent.trim()) { const r = document.createRange(); r.selectNodeContents(n); for (const q of r.getClientRects()) rects.push({ left: q.left, right: q.right, top: q.top + 0.12 * fs, bottom: q.bottom - 0.05 * fs }); text += n.textContent.trim() + ' '; }
    const bg = cs.backgroundColor.match(/[\d.]+/g) || [];
    const painted = cs.backgroundImage !== 'none' || (bg.length && (bg.length < 4 || +bg[3] > 0.05)) || (parseFloat(cs.borderTopWidth) > 0 && cs.borderTopStyle !== 'none' && !/, 0\)$/.test(cs.borderTopColor));
    if (painted) rects.push(el.getBoundingClientRect());
    if (!rects.length) continue;
    const b = [Math.min(...rects.map((r) => r.left)), Math.min(...rects.map((r) => r.top)), Math.max(...rects.map((r) => r.right)), Math.max(...rects.map((r) => r.bottom))];
    if (b[2] - b[0] < 1 || b[3] - b[1] < 1) continue;
    if ((b[2] - b[0]) * (b[3] - b[1]) > 0.8 * W * H) continue; // a backdrop
    items.push({ el, id: name(el), text: text.trim().slice(0, 30), b: b.map(Math.round), painted });
  }
  const cube = (document.body.dataset.cube || '').split(',').map(Number);
  if (cube.length === 6) items.push({ el: null, id: 'CUBE', text: 'room ' + cube[4], b: [cube[2], cube[0], cube[3], cube[1]] });
  const hits = [];
  const off = [];
  const cover = (a, b) => Math.min(a.b[2], b.b[2]) - Math.max(a.b[0], b.b[0]) > 2 && Math.min(a.b[3], b.b[3]) - Math.max(a.b[1], b.b[1]) > 2;
  for (let i = 0; i < items.length; i++) {
    const a = items[i];
    if (a.b[0] < -1 || a.b[1] < -1 || a.b[2] > W + 1 || a.b[3] > H + 1) off.push(`${a.id} "${a.text}" [${a.b}]`);
    // Words must also stay inside the button or plate they are written on.
    const box = a.el && a.text ? a.el.closest('button, .leaderboard, .eb-band') : null;
    if (box) { const r = box.getBoundingClientRect(); const inset = box.tagName === 'BUTTON' ? 8 : 2; if (a.b[0] < r.left + inset || a.b[2] > r.right - inset || a.b[1] < r.top - 1 || a.b[3] > r.bottom + 1) off.push(`SPILLS ${a.id} "${a.text}" [${a.b}] out of ${name(box)} [${[r.left, r.top, r.right, r.bottom].map(Math.round)}]`); }
    for (let j = i + 1; j < items.length; j++) {
      const c = items[j];
      if (a.el && c.el && (a.el.contains(c.el) || c.el.contains(a.el))) continue;
      if (cover(a, c)) hits.push(`${a.id} "${a.text}" [${a.b}]  X  ${c.id} "${c.text}" [${c.b}]`);
    }
  }
  return { W, H, n: items.length, cube, hits, off };
}
const MEASURE = `(${measure})()`;
const BOX = `(()=>{document.getElementById('fitbox')?.remove();const c=(document.body.dataset.cube||'').split(',').map(Number);const d=document.createElement('div');d.id='fitbox';d.dataset.fit='skip';d.style.cssText='position:fixed;z-index:999;pointer-events:none;border:1px dashed #0f0;left:'+c[2]+'px;top:'+c[0]+'px;width:'+(c[3]-c[2])+'px;height:'+(c[1]-c[0])+'px';document.body.append(d)})()`;

const chrome = spawn(process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--mute-audio', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'fitcheck-'))}`, '--no-first-run', '--hide-scrollbars', '--window-size=1280,720', '--remote-debugging-port=9335', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0, seen = 0;
try {
  let page;
  for (let i = 0; i < 40 && !page; i++) { await sleep(250); try { page = (await (await fetch('http://127.0.0.1:9335/json')).json()).find((t) => t.type === 'page'); } catch {} }
  if (!page) throw new Error('Chrome did not start: set CHROME to its path');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const waiting = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && waiting.has(d.id)) { waiting.get(d.id)(d.result); waiting.delete(d.id); } };
  const send = (method, params = {}) => new Promise((r) => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  // Silent, and not a first visit: the menu's drop would send the page somewhere else.
  await send('Page.addScriptToEvaluateOnNewDocument', { source: "for (const [k, v] of [['webcube.musicMuted', '1'], ['webcube.sfxMuted', '1'], ['webcube.lastTrack', 'maps/track2.json']]) localStorage.setItem(k, v);" });
  for (const c of CASES) {
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: `http://localhost:${PORT}/race.html?${c}` });
    await sleep(11000); // the pack, the faked finish, and the end screen's beats
    for (const [w, h] of SIZES) {
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
      await sleep(900); // the page asks for the cube's place four times a second
      const r = (await send('Runtime.evaluate', { expression: MEASURE, returnByValue: true })).result?.value;
      seen++;
      const fits = !!r && r.cube.length === 6 && r.cube[4] >= 0;
      const ok = !!r && !r.hits.length && !r.off.length && fits;
      if (!ok) bad++;
      console.log(`${ok ? 'ok  ' : 'BAD '} ${c} ${w}x${h}` + (r ? `  ${r.n} boxes  cube ${r.cube[1] - r.cube[0]}px tall, ${r.cube[4]}px to spare, camera x${(r.cube[5] / 100).toFixed(2)}` : '  the page gave no answer'));
      for (const x of r?.hits ?? []) console.log('     overlap:', x);
      for (const x of r?.off ?? []) console.log('     outside:', x);
      if (shots) {
        await sleep(1500); // the camera glides to its place
        await send('Runtime.evaluate', { expression: BOX });
        writeFileSync(join(shots, `${c.replace(/[^a-z0-9]+/gi, '_')}-${w}x${h}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
      }
    }
  }
  ws.close();
} finally {
  chrome.kill();
  await server.close();
}
console.log(bad ? `${bad} of ${seen} BAD` : `all ${seen} fit`);
process.exit(bad ? 1 : 0);
