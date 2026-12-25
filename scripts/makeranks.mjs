// DRAWS ENDLESS'S RANK BADGES (sim/endlessranks.ts): six SVG files in src/assets/ranks/, which style.css puts on `.rk-badge`.
// Paul picked them over five rounds of pictures on the real menu (2026-12-25). His rules: the FIRST rank is already a badge worth
// having (a star with icicles rising from behind it), a rank gets better by colour, points and light and NOT by more icicles, none
// point down or lie in front of the star, the last is rich and not pale, and gold is the last one's alone. node scripts/makeranks.mjs
import { writeFileSync, mkdirSync } from 'node:fs';

const INK = '#0b1a2b', TURN = Math.PI * 2;
// Each material from its shadow to its highlight.
const SILVER = ['#435568', '#7f94a6', '#bccdd9', '#f0f7fb', '#ffffff'], ICE = ['#0b4fa8', '#1d86dc', '#45c0f5', '#a4ecff', '#ffffff'];
const DEEP = ['#10277c', '#1c4fc4', '#3f8bf0', '#8fd2ff', '#f0fbff'], RICH = ['#0a2f9c', '#1668e0', '#2fa8ff', '#8fe6ff', '#ffffff'];
const WHITE = ['#4aa7ea', '#8fdcfb', '#d3f6ff', '#ffffff', '#ffffff'], VIOLET = ['#4312a8', '#7434ee', '#a56cff', '#e2caff', '#ffffff'];
const METAL = ['#3d5268', '#7c95aa', '#bcd0de', '#f2f9fd', '#ffffff'], GOLD = ['#6a3604', '#b86e0c', '#f2b01e', '#ffe07a', '#fffbe2'];

const f = (n) => (+n).toFixed(1);
const rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const mix = (a, b, t) => { const B = rgb(b); return '#' + rgb(a).map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, '0')).join(''); };
const tone = (ramp, t) => { const at = Math.max(0, Math.min(0.9999, t)) * (ramp.length - 1), i = Math.floor(at); return mix(ramp[i], ramp[i + 1], at - i); };
/** `r` from (0, y) at an angle clockwise from straight up; the third number is height toward the eye. */
const polar = (a, r, y = 0) => [Math.sin(a) * r, y - Math.cos(a) * r, 0];
const line = (p) => p.map((q) => `${f(q[0])} ${f(q[1])}`).join('L');
const poly = (p, fill, extra = '') => `<path d="M${line(p)}Z" fill="${fill}" ${extra}/>`;
const inked = (p, w) => `<path d="M${line(p)}Z" fill="${INK}" stroke="${INK}" stroke-width="${w}" stroke-linejoin="round"/>`;

let defs = '', made = 0;
const stops = (s) => s.map(([o, c, a = 1]) => `<stop offset="${o}" stop-color="${c}" stop-opacity="${a}"/>`).join('');
function radial(s, y, r) {
  const id = 'g' + made++;
  defs += `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="0" cy="${y}" r="${r}" >${stops(s)}</radialGradient>`;
  return `url(#${id})`;
}
function linear(s, a, b) {
  const id = 'g' + made++;
  defs += `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${f(a[0])}" y1="${f(a[1])}" x2="${f(b[0])}" y2="${f(b[1])}">${stops(s)}</linearGradient>`;
  return `url(#${id})`;
}
// Light: from the top left, toward the eye. A facet is one flat tone, by the way it faces.
const LIGHT = (() => { const v = [-0.55, -0.7, 0.62], n = Math.hypot(...v); return v.map((x) => x / n); })();
function facet(p, ramp, bias = 0) {
  const [a, b, c] = p, u = b.map((v, i) => v - a[i]), w = c.map((v, i) => v - a[i]);
  let n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
  if (n[2] < 0) n = n.map((v) => -v);
  const long = Math.hypot(...n) || 1, lit = n.reduce((s, v, i) => s + (v / long) * LIGHT[i], 0), c1 = tone(ramp, lit * 0.72 + 0.22 + bias);
  return poly(p, c1, `stroke="${c1}" stroke-width=".7" stroke-linejoin="round"`);
}
const fan = (p, centre, ramp, bias) => p.map((q, i) => facet([centre, q, p[(i + 1) % p.length]], ramp, bias)).join('');
const starShape = (r, k, y, turn = 0) => Array.from({ length: 10 }, (_, i) => polar(turn + (i * TURN) / 10, i % 2 ? r * k : r, y));
/** The star, five-pointed; with `rim`, set in a star of that metal. */
function star(r, ramp, { rim = null, outline = 6 } = {}) {
  const shape = starShape(r, 0.47, 6), body = inked(shape, outline);
  return rim ? body + fan(shape, [0, 6, r * 0.5], rim) + star(r * 0.76, ramp, { outline: 2.5 }) : body + fan(shape, [0, 6, r * 0.42], ramp, 0);
}
/** Points between the star's own, behind it; none at the bottom, where nothing may hang. */
function points(r, ramp) {
  const shape = starShape(r, 0.5, 6, TURN / 10);
  shape[4] = [0, 6 + r * 0.5, 0];
  return inked(shape, 6) + fan(shape, [0, 6, r * 0.3], ramp, 0.02);
}
/** One icicle from (x, y), leaning `deg` from upright: three long faces and a cut tip, lit on the side the light is on. */
function icicle(x, y, deg, length, w, ramp, bias = 0) {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), q = (u, v) => [x + u * c + v * s, y + u * s - v * c];
  const top = length * 0.76, tip = q(w * 0.1, length), foot = [-w, -w * 0.34, w * 0.52, w].map((u) => q(u, 0));
  const neck = [[-w, 0.98], [-w * 0.34, 0.86], [w * 0.52, 0.9], [w, 1.04]].map(([u, t]) => q(u, top * t)), away = deg > 12;
  const long = away ? [[0.05, 0.38], [0.16, 0.55], [0.34, 0.78]] : [[0.3, 0.78], [0.16, 0.55], [0.03, 0.34]], cut = away ? [0.6, 0.82, 0.95] : [0.98, 0.82, 0.58];
  const face = (p, m) => poly(p, m, `stroke="${m.startsWith('#') ? m : 'none'}" stroke-width=".5"`);
  return inked([foot[0], neck[0], tip, neck[3], foot[3]], 5.5)
    + [0, 1, 2].map((i) => face([foot[i], neck[i], neck[i + 1], foot[i + 1]], linear([[0, tone(ramp, long[i][0] + bias)], [1, tone(ramp, long[i][1] + bias)]], q(0, 0), q(0, top)))).join('')
    + [0, 1, 2].map((i) => face([neck[i], neck[i + 1], tip], tone(ramp, cut[i] + bias))).join('')
    + poly([q(-w * 0.16, top * 0.42), q(-w * 0.16, top * 0.74), q(w * 0.1, top * 0.7), q(w * 0.1, top * 0.36)], '#fff', 'opacity=".35"');
}
/** The four icicles of every rank: two out to the sides, two up. Their feet are hidden behind the star. */
const four = (side, upper, grow = 0, bias = 0) => [[44, 82 + grow, 14, side], [19, 92 + grow * 1.2, 10, upper]]
  .map(([deg, length, x, ramp]) => [-1, 1].map((s) => icicle(s * x, 34, s * deg, length, 11.5, ramp, bias)).join('')).join('');
const glow = (y, r, c, a) => `<circle cx="0" cy="${y}" r="${r}" fill="${radial([[0, c, a], [0.45, c, a * 0.55], [1, c, 0]], y, r)}"/>`;
const glint = (r, size) => poly(Array.from({ length: 8 }, (_, i) => polar((i * TURN) / 8, i % 2 ? size * 0.2 : size)).map((p) => [p[0] - r * 0.17, p[1] + 6 - r * 0.2]), '#fff');
const beams = (n, c, a) => Array.from({ length: n }, (_, i) => {
  const t = TURN / n / 2 + (i * TURN) / n, tip = polar(t, i % 2 ? 97 * 0.78 : 97, 2);
  return poly([polar(t - TURN / 4, 11, 2), tip, polar(t + TURN / 4, 11, 2)], linear([[0, c, a], [1, c, 0]], [0, 2], tip));
}).join('');
const plain = (ramp, light) => glow(6, 46, light, 0.7) + star(46, ramp) + glint(46, 8);

// Each: what glows behind, the badge, and how it sits in its square.
const RANKS = {
  snowflake: () => [glow(0, 98, '#39b6ff', 0.35), four(ICE, DEEP) + plain(SILVER, '#9fe8ff'), 1.06, 9],
  frost: () => [glow(0, 98, '#39b6ff', 0.6), four(ICE, DEEP, 3) + plain(ICE, '#9fe8ff'), 1.05, 10],
  ice: () => [glow(0, 98, '#8a5cff', 0.7), four(VIOLET, VIOLET, 6) + plain(ICE, '#d9c8ff'), 1.04, 11],
  glacier: () => [glow(0, 98, '#8a5cff', 0.95), four(ICE, DEEP, 10) + points(62, WHITE) + plain(VIOLET, '#d9c8ff'), 1.03, 12],
  avalanche: () => [glow(0, 98, '#8a5cff', 0.95), four(VIOLET, VIOLET, 14) + points(66, WHITE) + glow(6, 46, '#d9c8ff', 0.7) + star(46 * 1.1, ICE, { rim: METAL }) + glint(46, 8), 1.03, 12],
  blizzard: () => [glow(0, 98, '#7a4dff', 1) + glow(0, 80, '#8f6bff', 0.8) + beams(16, '#e6dcff', 0.8),
    icicle(0, 34, 0, 122, 12, VIOLET, -0.1) + four(VIOLET, VIOLET, 14, -0.1) + glow(4, 76, '#6fd0ff', 0.6) + points(65, GOLD) + star(46 * 1.14, RICH, { rim: GOLD }) + glint(46, 12), 1, 14],
};
mkdirSync('src/assets/ranks', { recursive: true });
for (const [id, draw] of Object.entries(RANKS)) {
  defs = ''; made = 0;
  const [behind, badge, scale, down] = draw();
  writeFileSync(`src/assets/ranks/${id}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-100 -100 200 200"><defs>${defs}</defs>${behind}<g transform="translate(0 ${down}) scale(${scale})">${badge}</g></svg>`);
}
console.log('wrote', Object.keys(RANKS).map((id) => `src/assets/ranks/${id}.svg`).join(' '));
