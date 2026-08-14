// Regenerate src/icons.ts from the artwork in public/. Scripted so the polygon
// point lists (arrowup alone is ~400 chars of coordinates) cannot pick up a
// transcription error, and so re-running it after the artwork changes is one
// command rather than an afternoon of copying.
import { readFileSync, writeFileSync } from 'node:fs';

const root = '/Users/juliettebena/webcube';

// Every one of these files puts fill="#000000" on the <svg> and leaves its
// children to inherit, so swapping the root fill for currentColor is all it takes
// to make the whole glyph follow the button's colour. Children are copied through
// untouched - paths, polygons and rects alike.
// `pad` grows the viewBox around the artwork without touching the artwork, which
// is how a glyph drawn edge-to-edge is brought down to the optical size of the
// ones drawn with their own margins. Expressed as a fraction of the source box:
// 0.1 puts a 10% gutter on every side.
function inline(file, pad = 0) {
  const svg = readFileSync(`${root}/public/${file}.svg`, 'utf8');
  let viewBox = svg.match(/viewBox="([^"]+)"/)[1].trim();
  if (pad) {
    const [x, y, w, h] = viewBox.split(/[\s,]+/).map(Number);
    const px = w * pad;
    const py = h * pad;
    viewBox = `${x - px} ${y - py} ${w + px * 2} ${h + py * 2}`;
  }
  const body = svg
    .slice(svg.indexOf('>', svg.indexOf('<svg')) + 1, svg.lastIndexOf('</svg>'))
    .replace(/<!--[\s\S]*?-->/g, '')
    // Some exports carry their fill in a <style> block keyed on a class (pause.svg
    // does: .st0{fill:#000000}). The block goes, so the class it names must go with
    // it - left behind it is dead markup that any future .st0 rule could hijack,
    // and the glyph would stop following the button's colour.
    .replace(/<style[\s\S]*?<\/style>/g, '')
    .replace(/\s*class="[^"]*"/g, '')
    .replace(/\s+/g, ' ')
    .replace(/> </g, '><')
    .trim();
  return { viewBox, body };
}

const ICONS = [
  ['iconRestart', 'replay'],
  // Heavily padded: the two bars are drawn to the very edges of their 512 box -
  // 100% of its width, 92% of its height - where every other glyph sits at 75-83%
  // with its own margin. Two solid slabs also carry far more ink than an outline
  // at the same footprint, so matching the others geometrically still read as
  // oversized; 0.35 takes the bars to ~54% of the box, which is where they stop
  // shouting next to the play triangle they swap with on the same button.
  ['iconPause', 'pause', 'Two bars.', 0.35],
  ['iconPlay', 'play', 'Stepped triangle, drawn on the pixel grid like the rest.'],
  ['iconHome', 'home'],
  ['iconSettings', 'settings', 'Three sliders, not a gear.'],
  // One export, two jobs: the settings panel's close button and the sound-effects
  // OFF state are the same drawing, so there is nothing to gain from a second name.
  ['iconCancel', 'cancel'],
  ['iconComplete', 'complete', 'Tick. The sound-effects ON state.'],
  ['iconSoundOn', 'soundon'],
  ['iconSoundOff', 'soundoff'],
  ['iconArrowUp', 'arrowup', 'Jump to the top of a board.'],
  ['iconArrowRight', 'arrowright', 'Jump to your own row.'],
];

let out =
  `// The HUD's icon glyphs. Inline SVG rather than <img src>: no extra request,\n` +
  `// nothing for a CSP to block, and every glyph inherits currentColor so the ice\n` +
  `// buttons' hover and muted states keep working untouched.\n` +
  `//\n` +
  `// Every one is generated from the artwork in public/*.svg - the\n` +
  `// filename under each export is the source. Their fill="#000000" becomes\n` +
  `// currentColor on the wrapper below, which the children inherit. Do not hand-\n` +
  `// edit the bodies: re-export the SVG and regenerate.\n\n` +
  `const SVG = (viewBox: string, body: string): string =>\n` +
  `  \`<svg viewBox="\${viewBox}" fill="currentColor" aria-hidden="true" focusable="false">\${body}</svg>\`;\n\n` +
  '';

for (const [name, file, note, pad] of ICONS) {
  const { viewBox, body } = inline(file, pad);
  out += `\n// ${file}.svg${note ? ` - ${note}` : ''}\n`;
  out += `export const ${name} = SVG(\n  '${viewBox}',\n  '${body.replace(/'/g, "\\'")}'\n);\n`;
  console.log(`${name.padEnd(16)} <- ${file}.svg  (${viewBox}, ${body.length} chars)`);
}

writeFileSync(`${root}/src/icons.ts`, out);
console.log('\nwrote src/icons.ts');
