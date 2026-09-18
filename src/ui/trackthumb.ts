// The tile thumbnail: a cached top-down projection of each circuit, drawn as
// real pixels into a small canvas that CSS then upscales.
import { projectTrack } from './trackmap';
import type { TrackProjection } from './trackmap';

// Built once per track, reused across hovers.
const previewCache = new Map<string, { proj: TrackProjection; start: { x: number; z: number } }>();

export async function getPreview(url: string): Promise<{ proj: TrackProjection; start: { x: number; z: number } }> {
  const cached = previewCache.get(url);
  if (cached) return cached;
  // Imported here rather than at the top: buildMap reaches three.js through
  // track.ts, and that is ~150 kB gzipped the landing page must not download just
  // to draw five SVG thumbnails. Already async, so nothing else has to change.
  const { loadMap, buildMap } = await import('../sim/map');
  const map = await loadMap(url);
  // fitBox: every tile draws into the same square viewBox, so the maps come out
  // the same size instead of each one letterboxing by its own aspect ratio.
  const entry = {
    proj: projectTrack(buildMap(map), 300, 300, 16, true),
    start: { x: map.start.x, z: map.start.z },
  };
  previewCache.set(url, entry);
  return entry;
}

// The tile thumbnail, drawn as pixels rather than as vectors so the circuits sit
// in the same visual language as the pixel-art icons and the rest of the UI.
//
// A canvas, because there is no vector way to get real pixels: `shape-rendering:
// crispEdges` only drops antialiasing at the FINAL resolution, which yields a
// slightly jagged curve rather than blocks. Drawing the road small and letting
// CSS scale it up with image-rendering: pixelated is nearest-neighbour upscaling,
// which is what gives the blocks their hard edges.
//
// The path data goes straight into Path2D - no SVG round-trip through a data URL,
// which would also have meant inlining the road's colours, since an <img> is its
// own document and the stylesheet here cannot reach inside it.

// CSS pixels per drawn pixel. The resolution is derived from this and the box the
// thumbnail actually occupies, rather than being a fixed number, because a fixed
// number does not mean a fixed BLOCK SIZE: at 24 square the same canvas upscaled
// 1.75x on a landing tile and 2.73x in the pause panel, and more again in a small
// embed, so the drawing looked cleanly pixelated in one place and coarse and
// smeared in another. Deriving it keeps a block the same size everywhere.
const THUMB_BLOCK = 2;
// Floor and ceiling on that. Below ~16 a tangled circuit stops being readable at
// all; above ~40 there is no visible pixelation left to pay for.
const THUMB_MIN = 16;
const THUMB_MAX = 40;
// Matches .track-thumb .tov-road in style.css, which is var(--btn-ink) - so this
// has to follow the theme too, or the circuit is drawn in the ice ink whatever
// world it is standing in (2.84:1 on the ember face, against 6.55 on ice).
// Read ONCE off the BODY rather than per tile: the value is a theme constant, the
// theme is set before the landing page builds, and a getComputedStyle per tile is
// what the fixed string was avoiding.
// Body, not documentElement - the ember values live on body.survival-mode and
// only the ice ones are on :root, so reading the root hands back the ice ink in
// both modes, which is the bug this function exists to fix.
// Falls back to the ice ink if the property is missing, which is what it always was.
// Cached, and KEYED ON THE THEME: the home page's mode toggle rebuilds the tiles
// in place, so a value cached on first paint outlives the world it was read from -
// which showed as ember-brown circuits on ice-blue tiles the moment anyone
// switched back. A classList check per paint is free; the getComputedStyle behind
// it runs once per theme, which is what the fixed string was avoiding.
let inkCache: string | null = null;
let inkWasEmber: boolean | null = null;

function thumbInk(): string {
  const ember = document.body.classList.contains('survival-mode');
  if (inkCache === null || inkWasEmber !== ember) {
    inkWasEmber = ember;
    inkCache = getComputedStyle(document.body).getPropertyValue('--btn-ink').trim() || '#0c2c3a';
  }
  return inkCache;
}

// Draws the circuit into `mapEl` and keeps it drawn at the right resolution.
//
// Re-drawn on resize rather than once, because the box is not knowable up front:
// the pause panel's tile is built while the panel is still display:none (zero
// box), tiles change size across breakpoints, and rotating a phone changes them
// again. A ResizeObserver covers all three - including the 0 -> visible step,
// which is what makes the pause tile appear at all.
export function drawPreview(mapEl: HTMLElement, proj: TrackProjection): void {
  const canvas = document.createElement('canvas');
  // Replace only the drawing: a locked tile keeps its padlock in here too
  // (tracktile.ts), inside the thumb so a thumb squeezed to nothing on a short
  // landscape phone takes the lock with it instead of leaving it over the name.
  mapEl.querySelector('canvas')?.remove();
  mapEl.prepend(canvas);

  const paint = () => {
    const box = mapEl.getBoundingClientRect();
    const side = Math.min(box.width, box.height);
    if (side < 1) return; // not laid out yet, or hidden - nothing to size against
    const px = Math.max(THUMB_MIN, Math.min(THUMB_MAX, Math.round(side / THUMB_BLOCK)));
    if (canvas.width === px) return; // same resolution: nothing to redraw
    canvas.width = px;
    canvas.height = px;
    const ctx = canvas.getContext('2d');
    if (!ctx) return; // no 2d context: an empty square beats a broken tile
    // Projection space is proj.w x proj.h; squeeze it into the pixel grid, so
    // every length below is in projection units and scales with it.
    ctx.setTransform(px / proj.w, 0, 0, px / proj.h, 0, 0);
    ctx.strokeStyle = thumbInk();
    // Round joins for the same reason the SVG used them: a hairpin drawn with
    // mitres grows a spike.
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.lineWidth = 22;
    ctx.stroke(new Path2D(proj.ribbonD));

    // Then throw the antialiasing away. This is what makes it PIXEL art rather
    // than a small blurry drawing: canvas antialiases a stroke by definition, so
    // every edge in that little bitmap is a ramp of half-transparent pixels, and
    // blowing it up with image-rendering: pixelated faithfully enlarges the ramp
    // - soft pixels become big soft blocks, which is exactly the mush this was
    // supposed to avoid. Rounding each pixel to fully on or fully off first gives
    // the hard staircase the icons have.
    //
    // Half coverage is the cut: a pixel the stroke covers more than half of
    // belongs to the road. Cheap at this size - the biggest thumb here is 40x40,
    // so 1,600 pixels, once per resize rather than per frame.
    const img = ctx.getImageData(0, 0, px, px);
    const data = img.data;
    for (let i = 3; i < data.length; i += 4) data[i] = data[i] >= 128 ? 255 : 0;
    ctx.putImageData(img, 0, 0);
  };

  paint();
  new ResizeObserver(paint).observe(mapEl);
}

