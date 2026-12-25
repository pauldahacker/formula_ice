// DOES EVERY SCREEN HOLD, ON EVERY WINDOW? (Paul, 2026-12-21: "make sure nothing weird happens on different screen
// sizes for each page/object in my app".) fitcheck.mjs proves ONE screen, the stage end, box by box; this walks the
// rest with a looser net: the menu in both modes (skins, the upgrade, settings), the Grand Prix lobby, a race and
// its pause panel, a time-trial lap and its pause panel, the endless run with every callout up at once, and its end.
// Each is opened in headless Chrome, walked through 29 windows as a mouse page (568x320 to 2560x1440: a window on a
// computer, a portal's embed) and 14 as a touch page (phones and tablets, upright and on their side), and fails on:
//   two runs of words on top of each other; words under a button that is not theirs; two buttons on top of each other;
//   words or a button cut by the window's edge, or wholly past it; words past the edge of their own button;
//   words under ANY painted box that is not theirs, whether or not it takes clicks (most of the HUD takes none).
// THE RACE IS STAGED, not caught (2026-12-21): the ice is held, and the first lesson and the snowflake line are put up
// together and then the lesson alone, because one run found them on each other and the next, by luck, did not.
// It does NOT judge painted boxes against each other (a bar's fill under its label is not a fault), nor anything that
// moves, nor whether a thumb reaches a control. So it does NOT see words standing ON a box that is not theirs (the ice
// bar's "%" was inside the map at 907x510), nor a DRAWING under anything (the speed dial is one: it was under the race
// badge on a phone on its side): those were found by looking at the stills.
//
//   node scripts/screencheck.mjs                    every screen, every size; exit 1 if any is bad
//   node scripts/screencheck.mjs --shots out/       also save a picture of each BAD one
//   ONLY="menu endless" SIZES="1280x633 568x320" node scripts/screencheck.mjs
//
// ITS OWN SERVER, WITH NO KEYS, like fitcheck.mjs: nothing it does reaches the live analytics. It needs Chrome.
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
for (const k of ['VITE_SUPABASE_URL', 'VITE_SUPABASE_PUBLISHABLE_KEY', 'VITE_SUPABASE_SERVICE_KEY']) process.env[k] = '';
const { createServer } = await import('vite');
const PORT = Number(process.env.PORT) || 5196, DEBUG = PORT + 4140; // PORT=5206 ... beside another: several can run at once, a few screens each (ONLY), instead of one long walk
const server = await createServer({ server: { port: PORT, strictPort: true }, logLevel: 'error', cacheDir: 'node_modules/.vite-scripts' });
await server.listen();

const parse = (s) => s.split(' ').map((x) => x.split('x').map(Number));
const MOUSE = parse(process.env.SIZES || '568x320 667x375 740x360 844x390 896x414 600x600 700x500 760x560 761x561 768x1024 820x1180 800x450 800x600 907x510 960x540 1024x576 1024x768 1100x560 1101x561 1180x700 1280x546 1280x633 1280x720 1366x768 1440x900 1600x839 1714x992 1920x1080 2560x1440');
const TOUCH = parse(process.env.SIZES || '320x568 360x640 375x667 390x844 414x896 568x320 667x375 712x292 740x280 812x331 740x360 844x390 896x414 768x1024 1024x768 820x1180 1180x820');
const only = (process.env.ONLY || '').split(' ').filter(Boolean);
const shots = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] || 'screencheck' : null;
if (shots) mkdirSync(shots, { recursive: true });

// A saved player, so no first-visit drop and something in every list: coins, a hat, a medal, an ice bar level, bests.
const SAVE = {
  'webcube.musicMuted': '1', 'webcube.sfxMuted': '1', 'webcube.lastTrack': 'maps/track2.json', 'webcube.endlessLine': '1',
  'webcube.stages': JSON.stringify({ medals: ['gold', 'silver', 'bronze', null, null, null, null], cash: 12761 }),
  'webcube.locker': JSON.stringify({ owned: ['straw', 'jelly'], hat: 'straw' }), // the found hat's ninth square: the longest a section can be
  'webcube.endless': JSON.stringify({ bests: { score: 131000, metres: 13900, closeCalls: 19, drifts: 114, fastS: 754, grabbed: 140 }, bar: 2 }),
};
// In the page: the endless run with its banner, its ice gain and the wrong-way sign all up; and a run ended with big numbers.
const ALL_UP = `(() => { const hold = (el) => { el.style.animation = 'none'; el.style.opacity = '1'; };
  const c = document.querySelector('.en-call'); c.firstChild.textContent = 'Perfect landing!'; c.lastChild.textContent = '+1500'; c.classList.add('pop'); document.body.classList.add('en-calling'); hold(c); /* as ui/endlesshud.ts call() does */
  const g = document.querySelector('.en-gain'); g.textContent = '+4%'; g.style.left = '70%'; hold(g); /* as gain() does: over the bar, where it now ends */
  const t = document.querySelector('.en-grab b'); t.innerHTML = '+10<i class="coin"></i>'; t.className = 'on big'; t.style.transform = 'translate(-50%, -20%)'; hold(t); /* as ui/cointag.ts show() does; the game places it over the cube */
  window.__ui.setWrongWay(true); })()`;
// The endless run's one instruction, with a long run's numbers round it (Paul, 2026-12-24: it must never stand on anything).
const INSTRUCTION = `(() => { document.body.classList.remove('en-calling'); document.querySelector('.en-call').style.opacity = 0; document.querySelector('.en-grab b').style.opacity = 0;
  Object.assign(window.__endless.rules.state, { score: 1234567, mult: 5 }); const c = document.querySelector('.chase-hint'); c.textContent = 'dodge the obstacles'; c.className = 'chase-hint own show'; })()`;
// ...as a newcomer with their first coins has it: the pointer to the shop is up too (ui/endlessend.ts), and nothing else changes.
const END_RUN = `(() => { localStorage.removeItem('webcube.locker'); const was = JSON.parse(localStorage.getItem('webcube.endless')); localStorage.setItem('webcube.endless', JSON.stringify({ ...was, bests: { ...was.bests, score: 52000 }, bar: 0 })); const e = window.__endless, v = window.__viz; Object.assign(e.rules.state, { score: 104450, closeCalls: 123, closeWon: 14100, drifts: 99, driftWon: 12350, picked: 219, grabbed: 123, ice: 1e-9 });
  Object.defineProperty(v.survival.state, 'metres', { get: () => 13120, set() {}, configurable: true }); e.stand(v.playerState, 6, 0.2, 7, 1); })()`;
// In the page: a race with its first lesson (the lap banner's longest line) AND the snowflake line up, as a first race
// has them 2.7s after GO. Staged, because whether a shot lands on them was luck: one run held, the next did not.
// In the page, from GO: the cube stands still for the whole walk and MELTS, so the later sizes were measured through the
// red of a cube about to die, and the pause step on whatever the end of that left. The ice is held at three quarters.
const HOLD_ICE = `window.__ice = setInterval(() => { const s = window.__viz && window.__viz.survival && window.__viz.survival.state; if (s && !s.over && s.melt > 0.25) s.melt = 0.25; }, 100)`;
const RACE_UP = `(() => { const u = window.__ui; u.stickyChase('grab the snowflakes to refreeze', 'own'); u.flashLapText('Drifting melts you faster');
  const b = document.querySelector('.lap-banner'); window.__pin = setInterval(() => { b.classList.add('show'); document.body.classList.add('callout-up'); }, 50); })()`; // callout-up: the plate gives way to a banner, as ui.ts has it
// In the page: the lobby's banner with the longest goal a stage has (ui/stagetext.ts), which a newcomer's first melting stage shows.
const LONG_GOAL = `document.getElementById('race-intro').innerHTML = '<b>Stage 7 of 7: Try Not To Slip</b><br>New: your cube MELTS. Grab snowflakes to refreeze!'`;
const ENDLESS = '/index.html?track=maps/track2.json&mode=survival&endless=road';
const MENU_READY = `document.querySelector('.locker-sq img')`; // the skins are pictured: the cube's module has loaded and drawn them
// `reload`: the page is loaded again AT each size (the menu is cheap to load, and a phone never resizes); the others are
// loaded once and resized, as a desktop window is.
// A screen: a page, then steps. A step may press keys (`tap`: down and up; `hold`: ms held), run `js`, wait, and is then measured at every size.
const SCREENS = [
  { name: 'menu-endless', url: '/index.html?mode=endless', reload: true, wait: 2200, until: MENU_READY, steps: [{ name: 'the band, the bests, the ice bar under the cube' }, { name: 'a skin tried on', js: `document.querySelector('.locker-sq.locked')?.click()`, wait: 500 }] },
  { name: 'menu grand prix', url: '/index.html?mode=survival', reload: true, wait: 2200, until: MENU_READY, steps: [{ name: 'skins and upgrades' }, { name: 'settings', js: `document.querySelector('[aria-label="Settings"]').click()`, wait: 600 }] },
  { name: 'menu time trial', url: '/index.html?mode=trial', reload: true, wait: 2200, until: MENU_READY, steps: [{ name: 'tracks' }, { name: 'a skin tried on', js: `document.querySelector('.locker-sq.locked')?.click()`, wait: 500 }] },
  { name: 'grand prix', url: '/race.html?stage=3', wait: 9000, steps: [{ name: 'lobby' }, { name: 'lobby, the longest goal', js: LONG_GOAL, wait: 300 }, { name: 'race', tap: 'w', js: HOLD_ICE, wait: 9000 }, { name: 'race, lesson and hint up', js: RACE_UP, wait: 600 }, { name: 'race, the lesson alone', js: 'window.__ui.dismissChase()', wait: 500 }, { name: 'paused', tap: 'p', js: 'clearInterval(window.__pin)', wait: 700 }] },
  { name: 'time trial', url: '/index.html?track=maps/track2.json&mode=trial', wait: 8000, steps: [{ name: 'start line' }, { name: 'lap', hold: 1500, wait: 500 }, { name: 'paused', tap: 'p', wait: 700 }] },
  { name: 'endless', url: ENDLESS, wait: 8000, steps: [{ name: 'start line' }, { name: 'run, every callout up', hold: 300, js: ALL_UP, wait: 400 }, { name: 'run, a coin taken', hold: 100, js: 'window.__ui.setWrongWay(false)', wait: 300 }, { name: 'run, the instruction', js: INSTRUCTION, wait: 300 }, { name: 'paused', tap: 'p', wait: 700 }] },
  { name: 'endless end', url: ENDLESS, wait: 8000, steps: [{ name: 'the bars', hold: 2500, js: END_RUN, wait: 8800 }] }, // a run that earns a new rank, shown first (2.5s, ui/rankup.ts); the bars fill one at a time now, then the coins pop: measured once all of it has landed
].filter((s, _, all) => (process.env.GP === '1' || s.name !== 'menu grand prix') && (all.some((o) => o.name === process.env.ONLY) ? s.name === process.env.ONLY /* a whole name is that screen alone: "endless end" ran three */ : !only.length || only.some((o) => s.name.includes(o)))); // Grand Prix is off the dev menu (vite.config.ts): GP=1 checks it

// Runs in the page. A run of words is measured by its INK (the font's box is taller than its capitals), so two lines
// set tight are not a collision.
function measure() {
  const W = innerWidth, H = innerHeight;
  const shown = (el) => { for (let e = el; e && e !== document.documentElement; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity < 0.05) return false; } return true; };
  const name = (el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
  // Clipped away by a scrolling or hidden-overflow ancestor: not on screen, so not a fault (a long list scrolls).
  const clip = (el, b) => { for (let e = el; e && e !== document.body; e = e.parentElement) { const o = getComputedStyle(e); if (o.overflow !== 'visible' || o.overflowY !== 'visible') { const r = e.getBoundingClientRect(); b = [Math.max(b[0], r.left), Math.max(b[1], r.top), Math.min(b[2], r.right), Math.min(b[3], r.bottom)]; } } return b; };
  // BEHIND A PANEL: the thing on top at its middle is a big painted layer it does not belong to (settings over the menu,
  // the pause panel over a race). What is behind a panel is not on screen. (A page layer that takes no clicks is not
  // seen by this: none of this game's panels is one.)
  const behind = (el, b) => {
    for (let top = document.elementFromPoint(Math.min(W - 1, Math.max(0, (b[0] + b[2]) / 2)), Math.min(H - 1, Math.max(0, (b[1] + b[3]) / 2))); top && top !== document.body; top = top.parentElement) {
      if (top === el || top.contains(el) || el.contains(top)) return false;
      const cs = getComputedStyle(top), bg = cs.backgroundColor.match(/[\d.]+/g) || [], r = top.getBoundingClientRect();
      if ((cs.backgroundImage !== 'none' || (bg.length && (bg.length < 4 || +bg[3] > 0.3))) && r.width * r.height > 0.2 * W * H) return true;
    }
    return false;
  };
  // PARTLY UNDER something painted that is not its own: words running under a panel's edge, or under a HUD box.
  // EVERYTHING AT THE POINT, top first, with clicks switched on for the whole page while it is asked (`seeAll`): most
  // of the HUD takes none, and hit testing does not see what takes none. At 360x640 on touch the ice bar stood on the
  // "Use joystick to steer" plate and this passed.
  const painted = (e) => { const cs = getComputedStyle(e), bg = cs.backgroundColor.match(/[\d.]+/g) || []; return cs.backgroundImage !== 'none' || (bg.length && (bg.length < 4 || +bg[3] > 0.3)); };
  const under = (el, x, y) => {
    for (const top of document.elementsFromPoint(Math.min(W - 1, Math.max(0, x)), Math.min(H - 1, Math.max(0, y)))) {
      if (top === el || top.contains(el) || el.contains(top)) return null;
      if (painted(top) && shown(top) && !tints.has(top) && !top.closest('.ghost-tag, #solid-tag')) return name(top); // a ghost's tag rides its cube; the other is a DEV label (dev/race.ts)
    }
    return null;
  };
  // A TINT is not a box: a layer over most of the window that takes no clicks (the red of a cube about to melt).
  const tints = new Set([...document.body.querySelectorAll('*')].filter((e) => { const r = e.getBoundingClientRect(); return r.width * r.height > 0.5 * W * H && getComputedStyle(e).pointerEvents === 'none'; }));
  const seeAll = document.createElement('style');
  seeAll.textContent = '*, *::before, *::after { pointer-events: auto !important; }';
  // A LEANING button's box is wider than the button (skewX): its own width, about its middle.
  const upright = (el, r) => { const lean = r.width - el.offsetWidth; return lean > 2 ? [r.left + lean / 2, r.top, r.right - lean / 2, r.bottom] : [r.left, r.top, r.right, r.bottom]; };
  const items = [], off = [];
  for (const el of document.body.querySelectorAll('*')) {
    if (['CANVAS', 'SCRIPT', 'STYLE', 'BR', 'SVG', 'PATH'].includes(el.tagName.toUpperCase()) || el.closest('[data-fit="skip"], .ghost-tag, #solid-tag') || !shown(el)) continue; // a ghost's tag follows its cube off the screen
    const fs = parseFloat(getComputedStyle(el).fontSize);
    const rects = [];
    let text = '';
    for (const n of el.childNodes) if (n.nodeType === 3 && n.textContent.trim()) {
      const r = document.createRange(); r.selectNodeContents(n);
      for (const q of r.getClientRects()) { const cut = Math.max(0, (q.height - fs * 0.74) / 2); rects.push([q.left, q.top + cut, q.right, q.bottom - cut]); }
      text += n.textContent;
    }
    const button = el.tagName === 'BUTTON';
    // THE WAY OUT OF A PANEL IS SEEN WHOLE WITHOUT A SCROLL. The panel scrolls, so what ran past its end was "clipped, not a fault", and
    // half of Continue on a phone's side passed (Paul found it, 2026-12-25).
    if (button && el.closest('.pause-acts, .en-acts')) { const r = el.getBoundingClientRect(); if (r.top < -1 || r.bottom > H + 1 || r.left < -1 || r.right > W + 1) off.push(`OUT OF REACH  ${name(el)} "${el.textContent.trim()}" [${[r.left, r.top, r.right, r.bottom].map(Math.round)}]`); }
    if (button && el.textContent.trim() && !el.querySelector('img') && el.scrollWidth > el.clientWidth + 1) off.push(`WIDER THAN ITS BUTTON  ${name(el)} "${el.textContent.trim()}" ${el.scrollWidth} in ${el.clientWidth}`);
    if (button) items.push({ el, id: name(el), text: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 24), b: clip(el, upright(el, el.getBoundingClientRect())), button: true });
    if (!rects.length) continue;
    const b = clip(el, [Math.min(...rects.map((r) => r[0])), Math.min(...rects.map((r) => r[1])), Math.max(...rects.map((r) => r[2])), Math.max(...rects.map((r) => r[3]))]);
    items.push({ el, id: name(el), text: text.trim().slice(0, 24), b, button: false });
  }
  // The menu's cube is drawn by the background into an empty box of the page: words and buttons stay out of it.
  for (const el of document.querySelectorAll('.locker-stage')) if (shown(el)) { const r = el.getBoundingClientRect(); items.push({ el, id: 'THE CUBE', text: `${Math.round(r.width)}x${Math.round(r.height)}`, b: [r.left + r.width * 0.2, r.top + r.height * 0.1, r.right - r.width * 0.2, r.bottom - r.height * 0.1], button: true, cube: true }); }
  const live = items.filter((i) => i.b[2] - i.b[0] >= 2 && i.b[3] - i.b[1] >= 2 && i.b[2] > 0 && i.b[3] > 0 && i.b[0] < W && i.b[1] < H && !behind(i.el, i.b)); // on screen at all
  const say = (i) => `${i.id} "${i.text}" [${i.b.map(Math.round)}]`;
  const bad = [...off];
  // ENDLESS'S RANK is on the menu once: the ladder on the right, or the one held in the band (style.css); a tablet had neither.
  if (document.body.matches('.on-home.endless-menu')) { const n = [...document.querySelectorAll('.rk-list, .st-rank')].filter(shown).length; if (n !== 1) bad.push(`THE RANK IS SHOWN ${n} TIMES`); }
  // WHOLLY PAST THE WINDOW: shown, and nobody can see it. (The lobby's "Press any key" line was CUT at 414px tall and
  // passed at 390, where all of it was below the edge.) Not what is parked more than a window away.
  for (const i of items) if (!live.includes(i) && i.b[2] - i.b[0] >= 2 && i.b[3] - i.b[1] >= 2 && (i.b[1] >= H || i.b[3] <= 0 || i.b[0] >= W || i.b[2] <= 0) && i.b[1] < 2 * H && i.b[3] > -H && i.b[0] < 2 * W && i.b[2] > -W) bad.push('PAST THE WINDOW  ' + say(i));
  document.head.append(seeAll); // after `behind`, which is about panels that DO take the clicks
  for (let i = 0; i < live.length; i++) {
    const a = live[i];
    if (a.b[0] < -1 || a.b[1] < -1 || a.b[2] > W + 1 || a.b[3] > H + 1) bad.push('CUT BY THE WINDOW  ' + say(a));
    if (a.cube && (a.b[3] - a.b[1] < 40 || a.b[2] - a.b[0] < 40)) bad.push('TOO SMALL TO SEE  ' + say(a));
    if (!a.cube) for (const x of [a.b[0] + 2, (a.b[0] + a.b[2]) / 2, a.b[2] - 2]) { const by = under(a.el, x, (a.b[1] + a.b[3]) / 2); if (by) { bad.push('PARTLY UNDER ' + by + '  ' + say(a)); break; } }
    const own = !a.button && a.el.closest('button');
    if (own) { const r = own.getBoundingClientRect(); if (a.b[0] < r.left - 1 || a.b[2] > r.right + 1 || a.b[1] < r.top - 1 || a.b[3] > r.bottom + 1) bad.push('PAST ITS BUTTON  ' + say(a)); }
    for (let j = i + 1; j < live.length; j++) {
      const c = live[j];
      if (a.el.contains(c.el) || c.el.contains(a.el)) continue;
      if (Math.min(a.b[2], c.b[2]) - Math.max(a.b[0], c.b[0]) > 2 && Math.min(a.b[3], c.b[3]) - Math.max(a.b[1], c.b[1]) > 2) bad.push('OVERLAP  ' + say(a) + '  X  ' + say(c));
    }
  }
  seeAll.remove();
  return { W, H, n: live.length, bad, coarse: matchMedia('(pointer: coarse)').matches };
}
const MEASURE = `(${measure})()`;

const chrome = spawn(process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--mute-audio', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'screencheck-'))}`, '--no-first-run', '--hide-scrollbars', '--window-size=1280,720', `--remote-debugging-port=${DEBUG}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let badCount = 0, seen = 0;
const kinds = new Map(); // one line per distinct fault, with the sizes it was seen at
try {
  let page;
  for (let i = 0; i < 40 && !page; i++) { await sleep(250); try { page = (await (await fetch(`http://127.0.0.1:${DEBUG}/json`)).json()).find((t) => t.type === 'page'); } catch {} }
  if (!page) throw new Error('Chrome did not start: set CHROME to its path');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const waiting = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && waiting.has(d.id)) { waiting.get(d.id)(d.result); waiting.delete(d.id); } };
  const send = (method, params = {}) => new Promise((r) => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: Object.entries(SAVE).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)},${JSON.stringify(v)});`).join('') });
  const key = (type, k) => send('Input.dispatchKeyEvent', { type, key: k, code: 'Key' + k.toUpperCase(), windowsVirtualKeyCode: k.toUpperCase().charCodeAt(0), nativeVirtualKeyCode: k.toUpperCase().charCodeAt(0) });
  // A PHONE ON ITS SIDE HAS A NOTCH AND A HOME BAR, and the page must fit between them. 712x292 is Paul's own (an iPhone 13 mini in Safari, on
  // itch): a FRAME its page has already moved off the notch, which is told about the notch all the same (ui/safearea.ts). It passed here
  // without them and was broken in his hand (2026-12-25).
  const metrics = async (w, h, touch) => {
    const notch = touch && w > h && h <= 450 && w >= 712 /* the smaller iPhones have none */, framed = w === 712;
    await send('Emulation.setSafeAreaInsetsOverride', { insets: notch ? { top: 0, right: 50, bottom: 21, left: 50 } : {} });
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: touch, ...(framed ? { screenWidth: 812, screenHeight: 375 } : {}) });
  };
  for (const touch of [false, true]) {
    await send('Emulation.setTouchEmulationEnabled', { enabled: touch });
    for (const screen of SCREENS) {
      const sizes = touch ? TOUCH : MOUSE;
      const load = async (w, h) => { await metrics(w, h, touch); await send('Page.navigate', { url: `http://localhost:${PORT}${screen.url}` }); await sleep(screen.wait ?? 6000);
        // A screen may say what it is ready BY (`until`): the menu's skin pictures are drawn after the cube's module loads,
        // and on a busy machine the fixed wait caught the squares still showing their NAMES, over their prices.
        for (let i = 0; screen.until && i < 40; i++) { if ((await send('Runtime.evaluate', { expression: `!!(${screen.until})`, returnByValue: true })).result?.value) break; await sleep(250); }
        if (screen.until) await sleep(300); };
      const act = async (step) => {
        if (step.tap) { await key('keyDown', step.tap); await sleep(60); await key('keyUp', step.tap); }
        if (step.hold) { await key('keyDown', 'w'); await sleep(step.hold); await key('keyUp', 'w'); }
        if (step.js) await send('Runtime.evaluate', { expression: step.js });
        await sleep(step.wait ?? 300);
      };
      if (!screen.reload) await load(touch ? 844 : 1280, touch ? 390 : 720);
      // Loaded once: each step, then every size. Loaded at each size: every size, then each step.
      const plan = screen.reload ? sizes.flatMap((z) => screen.steps.map((step, i) => ({ z, step, fresh: i === 0 }))) : screen.steps.flatMap((step) => sizes.map((z, i) => ({ z, step, first: i === 0 })));
      {
        for (const { z: [w, h], step, fresh, first } of plan) {
          if (fresh) await load(w, h);
          if (fresh || first || screen.reload) await act(step);
          if (!screen.reload) { await metrics(w, h, touch); await sleep(450); }
          const r = (await send('Runtime.evaluate', { expression: MEASURE, returnByValue: true })).result?.value;
          seen++;
          const where = `${screen.name} / ${step.name} (${touch ? 'touch' : 'mouse'})`;
          if (!r || r.bad.length || r.coarse !== touch) badCount++;
          if (!r) console.log(`BAD  ${where} ${w}x${h}: the page gave no answer`);
          else if (r.coarse !== touch) console.log(`BAD  ${where} ${w}x${h}: the page is not a ${touch ? 'touch' : 'mouse'} page`);
          for (const b of r?.bad ?? []) {
            const k = where + '  ' + b.replace(/\[[-\d,]+\]/g, '').replace(/"[^"]*"/g, (t) => t.replace(/[\d,.:]+/g, '#'));
            if (!kinds.has(k)) kinds.set(k, { sizes: [], first: b });
            if (!kinds.get(k).sizes.includes(`${w}x${h}`)) kinds.get(k).sizes.push(`${w}x${h}`);
          }
          if (shots && r?.bad.length) writeFileSync(join(shots, `${where.replace(/[^a-z0-9]+/gi, '_')}-${w}x${h}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
        }
      }
    }
  }
  ws.close();
} finally {
  chrome.kill();
  await server.close();
}
for (const [k, v] of kinds) console.log(`BAD  ${k}\n       e.g. ${v.first}\n       at ${v.sizes.length} sizes: ${v.sizes.slice(0, 14).join(' ')}${v.sizes.length > 14 ? ' ...' : ''}`);
console.log(badCount ? `${badCount} of ${seen} BAD (${kinds.size} distinct faults)` : `all ${seen} hold`);
process.exit(badCount ? 1 : 0);
