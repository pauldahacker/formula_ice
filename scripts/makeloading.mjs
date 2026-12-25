// The loading screen's cube, drawn by the game's own renderer: src/assets/loading/cube.webp (every pose round the 8) and cube.json
// (the way round). `node scripts/makeloading.mjs`: its own keyless server and headless Chrome, a few seconds. Run it again when the
// cube's look changes. aurora.webp beside them is a still of the endless road (3,860m, third world), blades and coins hidden.
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
Object.assign(process.env, { VITE_SUPABASE_URL: '', VITE_SUPABASE_PUBLISHABLE_KEY: '', VITE_SUPABASE_SERVICE_KEY: '' });
const { createServer } = await import('vite');
const PORT = 5194, DEBUG = 9394, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const server = await createServer({ server: { port: PORT, strictPort: true, hmr: false }, logLevel: 'error', cacheDir: 'node_modules/.vite-scripts' });
await server.listen();
const chrome = spawn(process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'makeloading-'))}`, '--no-first-run', `--remote-debugging-port=${DEBUG}`, 'about:blank'], { stdio: 'ignore' });
try {
  let page;
  for (let i = 0; i < 40 && !page; i++) { await sleep(250); try { page = (await (await fetch(`http://127.0.0.1:${DEBUG}/json`)).json()).find((t) => t.type === 'page'); } catch { /* not up yet */ } }
  const ws = new WebSocket(page.webSocketDebuggerUrl), waiting = new Map();
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  ws.onmessage = (m) => { const d = JSON.parse(m.data); waiting.get(d.id)?.(d.result); };
  const send = (method, params) => new Promise((r) => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const ask = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true })).result?.value;
  await send('Page.navigate', { url: `http://localhost:${PORT}/loadshot.html` });
  for (let i = 0; i < 60 && !(await ask('!!window.sheet')); i++) await sleep(250);
  const { image, path } = await ask('sheet()');
  const bytes = Buffer.from(image.split(',')[1], 'base64');
  writeFileSync('src/assets/loading/cube.webp', bytes);
  writeFileSync('src/assets/loading/cube.json', JSON.stringify(path));
  console.log(`cube.webp ${Math.round(bytes.length / 1024)} kB, cube.json ${Math.round(JSON.stringify(path).length / 1024)} kB`);
  ws.close();
} finally {
  chrome.kill();
  await server.close();
}
