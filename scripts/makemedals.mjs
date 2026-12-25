// DRAWS THE MEDALS (Paul, 2026-12-18: "for now they are only squares, and look very bad").
// The art is code: four SVG files in src/assets/medals/, which style.css puts on `.medal`.
// Two sets, both original drawings in the cube's cartoon line (flat fills, one dark keyline,
// two-tone facets):
//     node scripts/makemedals.mjs              # COINS: a star coin in a laurel, on a ribbon, with wings (what ships: he picked them)
//     node scripts/makemedals.mjs emblems      # EMBLEMS: a shield, wings, a flame with a 1, a frost star
//     node scripts/makemedals.mjs emblems dir  # written somewhere else, to look at
// The ice medal is the frost star in both. Change a shape here and re-run; nothing else knows the art.
// THE CASH COIN is drawn here too (src/assets/coin.svg, `.coin` in style.css): the symbol that
// stands where the word "cash" was. A thick coin seen from above its edge, ridged, stamped with the cube.
import { writeFileSync, mkdirSync } from 'node:fs';
const f = (n) => Number(n.toFixed(2));
const pt = (cx, cy, R, deg) => [f(cx + R * Math.cos((deg * Math.PI) / 180)), f(cy + R * Math.sin((deg * Math.PI) / 180))];
const poly = (pts) => pts.map((p) => p.join(',')).join(' ');
const SW = 4;
// A five-point star in facets: each arm is two triangles, one light, one dark.
function star(cx, cy, R, r, light, dark, line, sw = SW, rot = -90) {
  const out = [], inn = [];
  for (let i = 0; i < 5; i++) { out.push(pt(cx, cy, R, rot + i * 72)); inn.push(pt(cx, cy, r, rot + 36 + i * 72)); }
  let s = '';
  for (let i = 0; i < 5; i++) {
    const prev = inn[(i + 4) % 5];
    s += `<polygon points="${poly([[cx, cy], prev, out[i]])}" fill="${dark}"/>`;
    s += `<polygon points="${poly([[cx, cy], out[i], inn[i]])}" fill="${light}"/>`;
  }
  const ring = []; for (let i = 0; i < 5; i++) ring.push(out[i], inn[i]);
  return s + `<polygon points="${poly(ring)}" fill="none" stroke="${line}" stroke-width="${sw}" stroke-linejoin="round"/>`;
}
// A blade: from a base point, `len` long at `deg`, bulging `up` to one side and `down` to the other.
function blade(x, y, len, deg, up, down, fill, line, sw = SW) {
  const d = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)], n = [-d[1], d[0]];
  const tip = [x + d[0] * len, y + d[1] * len], mid = [x + d[0] * len * 0.45, y + d[1] * len * 0.45];
  const a = [mid[0] + n[0] * up, mid[1] + n[1] * up], b = [mid[0] - n[0] * down, mid[1] - n[1] * down];
  return `<path d="M${f(x)} ${f(y)} Q${f(a[0])} ${f(a[1])} ${f(tip[0])} ${f(tip[1])} Q${f(b[0])} ${f(b[1])} ${f(x)} ${f(y)}Z" fill="${fill}" stroke="${line}" stroke-width="${sw}" stroke-linejoin="round"/>`;
}
const mirror = (inner) => inner + `<g transform="translate(120 0) scale(-1 1)">${inner}</g>`;
function coin(cx, cy, r, p, id) {
  const ri = r * 0.74;
  return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${p.rim}" stroke="${p.line}" stroke-width="${SW}"/>` +
    `<path d="M${f(cx - r * 0.86)} ${f(cy - r * 0.34)} A${r * 0.92} ${r * 0.92} 0 0 1 ${f(cx - r * 0.2)} ${f(cy - r * 0.9)}" fill="none" stroke="${p.rimLight}" stroke-width="3.5" stroke-linecap="round"/>` +
    `<clipPath id="${id}"><circle cx="${cx}" cy="${cy}" r="${f(ri)}"/></clipPath>` +
    `<circle cx="${cx}" cy="${cy}" r="${f(ri)}" fill="${p.faceShade}"/>` +
    `<circle cx="${cx}" cy="${f(cy - r * 0.2)}" r="${f(ri * 1.06)}" fill="${p.face}" clip-path="url(#${id})"/>` +
    `<circle cx="${cx}" cy="${cy}" r="${f(ri)}" fill="none" stroke="${p.line}" stroke-width="3"/>` +
    star(cx, cy, r * 0.5, r * 0.215, p.starLight, p.star, p.line, 2.5);
}
const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">${body}</svg>`;
const P = {
  bronze: { line: '#55230f', rim: '#b65c36', rimLight: '#e09a70', face: '#cc7347', faceShade: '#a34f2c', star: '#6b2c17', starLight: '#8f4226', deco: '#c0693f', decoLight: '#e39a6c', decoDark: '#8a3f22' },
  silver: { line: '#4c5260', rim: '#c3c9d4', rimLight: '#ffffff', face: '#e4e8ee', faceShade: '#b4bbc9', star: '#666c7a', starLight: '#8b92a0', deco: '#c3c9d4', decoLight: '#eef1f6', decoDark: '#8f97a8' },
  gold: { line: '#8a4f00', rim: '#f6b31c', rimLight: '#fff0a0', face: '#ffd640', faceShade: '#f0a416', star: '#a55f08', starLight: '#cf8a12', deco: '#ffd23a', decoLight: '#fff0a0', decoDark: '#f0a416' },
};
// BRONZE: a coin in a laurel.
function bronze() {
  const p = P.bronze; let side = '';
  for (let k = 0; k < 4; k++) {
    const th = 58 - k * 31, [x, y] = pt(60, 62, 44, th), tan = th - 90;
    side += blade(x, y, 13, tan - 55, 10, 10, p.deco, p.line, 2.5);
    side += blade(x, y, 19, tan + 38, 13, 13, p.decoLight, p.line, 2.5);
  }
  const [tx, ty] = pt(60, 62, 44, -62);
  side += blade(tx, ty, 18, -62 - 90 + 4, 13, 13, p.decoLight, p.line, 2.5);
  const stem = `<path d="M${pt(60, 62, 44, 80).join(' ')} A44 44 0 0 0 ${pt(60, 62, 44, -60).join(' ')}" fill="none" stroke="${p.line}" stroke-width="3" stroke-linecap="round"/>`;
  return svg(mirror(stem + side) + coin(60, 62, 30, p, 'b'));
}
// SILVER: a coin on a ribbon.
function silver() {
  const p = P.silver;
  const tail = `<polygon points="70,66 116,74 106,87 115,101 72,95" fill="${p.deco}" stroke="${p.line}" stroke-width="${SW}" stroke-linejoin="round"/>` +
    `<polygon points="74,70 110,77 104,86 86,84" fill="${p.decoLight}"/>` +
    `<polygon points="72,95 84,96 80,106" fill="${p.decoDark}" stroke="${p.line}" stroke-width="3" stroke-linejoin="round"/>`;
  return svg(mirror(tail) + coin(60, 56, 36, p, 's'));
}
// GOLD: a coin with wings.
function gold() {
  const p = P.gold; let w = '';
  const feathers = [[58, 27, 14, 12], [27, 39, 20, 13], [-5, 45, 22, 13], [-37, 45, 22, 11]]; // lowest first, so the top ones lie over
  for (const [deg, len, up, down] of feathers) {
    const [x, y] = pt(60, 60, 16, deg);
    w += blade(x, y, len, deg, up, down, p.deco, p.line);
    const [hx, hy] = pt(60, 60, 31, deg - 4);
    w += blade(hx, hy, len - 20, deg - 3, 1, down * 0.7, p.decoLight, 'none', 0);
  }
  return svg(mirror(w) + coin(60, 60, 30, p, 'g'));
}
// ICE: a frost star on a fan of ice shards.
function ice() {
  const line = '#17477c'; let s = '';
  const shards = [[-90, 60, 15], [-131, 54, 13], [-49, 54, 13], [-168, 50, 12], [-12, 50, 12], [150, 42, 12], [30, 42, 12], [112, 36, 11], [68, 36, 11]];
  for (const [deg, len, w] of shards.slice().reverse()) {
    const c = [60, 66], tip = pt(60, 66, len, deg), a = pt(60, 66, len * 0.5, deg - w * 2.1), b = pt(60, 66, len * 0.5, deg + w * 2.1);
    s += `<polygon points="${poly([c, a, tip, b])}" fill="#3f9fe6" stroke="${line}" stroke-width="${SW}" stroke-linejoin="round"/>`;
    s += `<polygon points="${poly([c, a, tip])}" fill="#8fd8ff"/>`;
    s += `<polygon points="${poly([c, a, tip, b])}" fill="none" stroke="${line}" stroke-width="${SW}" stroke-linejoin="round"/>`;
  }
  s += star(60, 68, 33, 14.5, '#f6feff', '#b4e6ff', line);
  s += `<path d="M49 58 L57 55.5" stroke="#fff" stroke-width="3" stroke-linecap="round"/>`;
  return svg(s);
}
// ---- SET B: emblems, one drawing per medal ----
const half = (pts, fill) => `<polygon points="${poly(pts)}" fill="${fill}"/>`;
// BRONZE: a copper shield with a star, leaves behind it.
function bShield() {
  const p = P.bronze; let side = '';
  for (const [deg, len] of [[16, 46], [-16, 52], [-47, 56]]) { const [x, y] = pt(60, 66, 14, deg); side += blade(x, y, len - 14, deg, 16, 16, deg === -16 ? '#f0b184' : '#dd8a57', p.line); }
  const shield = 'M28 30 H92 V64 Q92 92 60 108 Q28 92 28 64 Z', inner = 'M37 39 H83 V63 Q83 85 60 97 Q37 85 37 63 Z';
  return svg(mirror(side) + `<path d="${shield}" fill="${p.rim}" stroke="${p.line}" stroke-width="${SW}" stroke-linejoin="round"/>` +
    `<clipPath id="bs"><path d="${inner}"/></clipPath><path d="${inner}" fill="${p.face}"/><rect x="60" y="30" width="40" height="80" fill="${p.faceShade}" clip-path="url(#bs)"/>` +
    `<path d="${inner}" fill="none" stroke="${p.line}" stroke-width="3" stroke-linejoin="round"/>` +
    `<path d="M33 36 H52" stroke="${p.rimLight}" stroke-width="3.5" stroke-linecap="round"/>` + star(60, 64, 19, 8.2, p.decoLight, p.star, p.line, 2.5));
}
// SILVER: steel wings and an arrowhead.
function bWings() {
  const p = { line: '#3d4a60', deco: '#b7c4d8', decoLight: '#f0f5fb', decoDark: '#8394ad' }; let w = '';
  for (const [deg, len, up, down] of [[40, 30, 14, 12], [12, 44, 20, 13], [-16, 52, 22, 13], [-44, 50, 22, 11]]) {
    const [x, y] = pt(60, 66, 8, deg);
    w += blade(x, y, len, deg, up, down, p.deco, p.line);
    const [hx, hy] = pt(60, 66, 22, deg - 4);
    w += blade(hx, hy, len - 20, deg - 3, 1, down * 0.7, p.decoLight, 'none', 0);
  }
  const tip = [60, 22], l = [36, 100], m = [60, 84], r = [84, 100];
  return svg(mirror(w) + half([tip, l, m], '#f4f8fc') + half([tip, m, r], '#93a3ba') +
    `<polygon points="${poly([tip, r, m, l])}" fill="none" stroke="${p.line}" stroke-width="${SW}" stroke-linejoin="round"/>` +
    `<polygon points="${poly([[60, 44], [52, 76], [60, 70]])}" fill="#c9d4e3"/>`);
}
// GOLD: a crest of flame with a 1 on it.
function bFlame() {
  const line = '#8a3a00';
  const flame = [[60, 6], [70, 28], [84, 16], [86, 42], [102, 34], [96, 68], [86, 92], [60, 110], [34, 92], [24, 68], [18, 34], [34, 42], [36, 16], [50, 28]];
  const core = flame.map(([x, y]) => [f(60 + (x - 60) * 0.62), f(66 + (y - 66) * 0.66)]);
  const tail = `<polygon points="80,60 116,54 108,68 114,82 82,84" fill="#f0a416" stroke="${line}" stroke-width="${SW}" stroke-linejoin="round"/><polygon points="84,63 110,58 105,67 90,69" fill="#ffd640"/>`;
  const one = [[51, 54], [63, 44], [69, 44], [69, 86], [77, 86], [77, 97], [47, 97], [47, 86], [57, 86], [57, 61], [51, 65]];
  return svg(mirror(tail) + `<polygon points="${poly(flame)}" fill="#ffd23a" stroke="${line}" stroke-width="${SW}" stroke-linejoin="round"/>` +
    `<polygon points="${poly([[60, 6], [70, 28], [84, 16], [86, 42], [102, 34], [96, 68], [86, 92], [60, 110]])}" fill="#f7b21e"/>` +
    `<polygon points="${poly(flame)}" fill="none" stroke="${line}" stroke-width="${SW}" stroke-linejoin="round"/>` +
    `<polygon points="${poly(core)}" fill="#e2481a" stroke="${line}" stroke-width="3" stroke-linejoin="round"/>` +
    `<polygon points="${poly(one)}" fill="#fff3b0" stroke="${line}" stroke-width="3.5" stroke-linejoin="round"/>`);
}
// THE COIN: a top face (an ellipse), the edge under it with its ridges, a raised rim, and a
// small cube face stamped in the middle. Tilted a little: it was dropped, not placed.
function cashCoin() {
  const line = '#5f3200', cx = 60, rx = 50, ry = 33, top = 47, drop = 20;
  const front = (x, cy) => cy + ry * Math.sqrt(Math.max(0, 1 - ((x - cx) / rx) ** 2));
  let ridges = '';
  for (let x = 20; x <= 100; x += 10) ridges += `<path d="M${x} ${f(front(x, top) + 5)} V${f(front(x, top + drop) - 3.5)}" stroke="${line}" stroke-width="3.5" stroke-linecap="round"/>`;
  const body = `<path d="M${cx - rx} ${top} V${top + drop} A${rx} ${ry} 0 0 0 ${cx + rx} ${top + drop} V${top} Z" fill="#d98a0c" stroke="${line}" stroke-width="5" stroke-linejoin="round"/>`;
  const face = `<ellipse cx="${cx}" cy="${top}" rx="${rx}" ry="${ry}" fill="#ffc21f" stroke="${line}" stroke-width="5"/>` +
    `<ellipse cx="${cx}" cy="${top}" rx="${rx - 12}" ry="${ry - 9}" fill="#ffa90f" stroke="${line}" stroke-width="3.5"/>` +
    `<path d="M${cx - 30} ${top + 7} A${rx - 14} ${ry - 11} 0 0 1 ${cx - 6} ${top - 20}" fill="none" stroke="#ffe27a" stroke-width="4" stroke-linecap="round"/>` +
    `<polygon points="${cx},${top - 13} ${cx + 19},${top} ${cx},${top + 13} ${cx - 19},${top}" fill="#fff0a0" stroke="${line}" stroke-width="3.5" stroke-linejoin="round"/>` +
    `<polygon points="${cx},${top - 13} ${cx + 19},${top} ${cx},${top}" fill="#ffd95a"/>` +
    `<polygon points="${cx},${top - 13} ${cx + 19},${top} ${cx},${top + 13} ${cx - 19},${top}" fill="none" stroke="${line}" stroke-width="3.5" stroke-linejoin="round"/>` +
    `<path d="M${cx - 44} ${top - 6} A${rx - 4} ${ry - 4} 0 0 1 ${cx - 14} ${top - 28}" fill="none" stroke="#fff3b0" stroke-width="4" stroke-linecap="round"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="8 16 106 86"><g transform="rotate(-14 60 60) translate(0 6)">${body}${ridges}${face}</g></svg>`; // cropped to the coin: it sits in a line of text
}
const SETS = {
  emblems: { bronze: bShield(), silver: bWings(), gold: bFlame(), ice: ice() },
  coins: { bronze: bronze(), silver: silver(), gold: gold(), ice: ice() },
};
const set = SETS[process.argv[2] ?? 'coins'];
if (!set) throw new Error('emblems or coins');
const dir = process.argv[3] ?? 'src/assets/medals';
mkdirSync(dir, { recursive: true });
for (const [tier, art] of Object.entries(set)) writeFileSync(`${dir}/${tier}.svg`, art);
writeFileSync(`${dir}/../coin.svg`, cashCoin());
console.log('wrote', Object.keys(set).map((t) => `${dir}/${t}.svg`).join(' '), `${dir}/../coin.svg`);
