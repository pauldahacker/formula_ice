// The HUD's icon glyphs. Inline SVG rather than <img src>: no extra request,
// nothing for a CSP to block, and every glyph inherits currentColor so the ice
// buttons' hover and muted states keep working untouched.
//
// Every one is generated from the artwork in public/*.svg - the
// filename under each export is the source. Their fill="#000000" becomes
// currentColor on the wrapper below, which the children inherit. Do not hand-
// edit the bodies: re-export the SVG and regenerate.

const SVG = (viewBox: string, body: string): string =>
  `<svg viewBox="${viewBox}" fill="currentColor" aria-hidden="true" focusable="false">${body}</svg>`;


// replay.svg
export const iconRestart = SVG(
  '0 0 24 24',
  '<polygon points="4,6 4,5 5,5 5,4 6,4 6,3 16,3 16,4 17,4 17,5 18,5 18,6 19,6 19,5 19,4 21,4 21,10 15,10 15,8 17,8 17,7 16,7 16,6 15,6 15,5 8,5 8,6 7,6 7,7 6,7 6,8 5,8 5,16 6,16 6,17 7,17 7,18 8,18 8,19 15,19 15,18 16,18 16,17 17,17 17,16 18,16 18,15 20,15 20,18 19,18 19,19 18,19 18,20 17,20 17,21 6,21 6,20 5,20 5,19 4,19 4,18 3,18 3,6 "/>'
);

// pause.svg - Two bars.
export const iconPause = SVG(
  '-179.2 -179.2 870.4 870.4',
  '<g><rect y="20.885" width="188.088" height="470.23"/><rect x="323.912" y="20.885" width="188.088" height="470.23"/></g>'
);

// play.svg - Stepped triangle, drawn on the pixel grid like the rest.
export const iconPlay = SVG(
  '0 0 24 24',
  '<path d="M18,11v-1h-1V9h-2V7h-2V5h-2V3H5v18h6v-1v-1h2v-2h2v-2h2v-1h1v-1h1v-2H18z M13,13v2h-2v2H9v2H7V5h2v2h2v2h2v2h2v2H13z"/>'
);

// home.svg
export const iconHome = SVG(
  '0 0 24 24',
  '<path d="M21,7V6h-2V5h-2V4h-2V3H9v1H7v1H5v1H3v1H2v2h1v10H2v2h9v-7h2v7h9v-2h-1V9h1V7H21z M19,19h-4v-7H9v7H5V8h2V7h2V6h2V5h2v1h2v1 h2v1h2V19z"/>'
);

// settings.svg - Three sliders, not a gear.
export const iconSettings = SVG(
  '0 0 24 24',
  '<g><rect x="11" y="2" width="2" height="3"/><rect x="4" y="2" width="2" height="7"/><polygon points="13,8 13,7 11,7 11,8 9,8 9,10 11,10 11,11 13,11 13,10 15,10 15,8 "/><polygon points="6,12 6,11 4,11 4,12 2,12 2,14 4,14 4,15 6,15 6,14 8,14 8,12 "/><rect x="11" y="13" width="2" height="9"/><rect x="4" y="17" width="2" height="5"/><rect x="18" y="19" width="2" height="3"/><rect x="18" y="2" width="2" height="9"/><polygon points="20,14 20,13 18,13 18,14 16,14 16,16 18,16 18,17 20,17 20,16 22,16 22,14 "/></g>'
);

// cancel.svg
export const iconCancel = SVG(
  '0 0 24 24',
  '<path d="M21,5V4h-1V3h-1V2H5v1H4v1H3v1H2v14h1v1h1v1h1v1h14v-1h1v-1h1v-1h1V5H21z M20,17h-3v-2h-2v-2h-2v-2h-2V9H9V7H7V4h10v1h1v1h1 v1h1V17z M6,19v-1H5v-1H4V7h1v2h2v2h2v2h2v2h2v2h2v2h2v1H7v-1H6z"/>'
);

// An x, for close buttons. Hand-drawn on the same 24 grid (no source asset):
// two stepped diagonal bars. iconCancel's no-entry ring read as "forbidden"
// where "close" was meant (Paul's call, 2026-08-31).
export const iconClose = SVG(
  '0 0 24 24',
  '<path d="M3,3h4v4h-4z M5,5h4v4h-4z M7,7h4v4h-4z M9,9h4v4h-4z M11,11h4v4h-4z M13,13h4v4h-4z M15,15h4v4h-4z M17,17h4v4h-4z M17,3h4v4h-4z M15,5h4v4h-4z M13,7h4v4h-4z M11,9h4v4h-4z M9,11h4v4h-4z M7,13h4v4h-4z M5,15h4v4h-4z M3,17h4v4h-4z"/>'
);

// complete.svg - Tick. The sound-effects ON state.
export const iconComplete = SVG(
  '0 0 24 24',
  '<polygon points="20,4 20,6 18,6 18,8 16,8 16,10 14,10 14,12 12,12 12,14 10,14 10,16 9,16 9,17 7,17 7,16 6,16 6,14 4,14 4,13 2,13 2,16 4,16 4,18 6,18 6,20 7,20 7,21 9,21 9,20 10,20 10,18 12,18 12,16 14,16 14,14 16,14 16,12 18,12 18,10 20,10 20,8 22,8 22,4 "/>'
);

// soundon.svg
export const iconSoundOn = SVG(
  '0 0 24 24',
  '<g><polygon points="16,14 17,14 17,10 16,10 16,9 15,9 15,15 16,15 "/><path d="M11,3v1h-1v1H9v1H8v1H7v1H6v1H5v1H4v1H3v2h1v1h1v1h1v1h1v1h1v1h1v1h1v1h1v1h2V3H11z M11,16h-1v-1H9v-1H8v-1H7v-2h1v-1h1V9 h1V8h1V16z"/><polygon points="19,7 19,6 15,6 15,8 17,8 17,9 18,9 18,15 17,15 17,16 15,16 15,18 19,18 19,17 20,17 20,7 "/></g>'
);

// soundoff.svg
export const iconSoundOff = SVG(
  '0 0 24 24',
  '<g><path d="M11,3v1h-1v1H9v1H8v1H7v1H6v1H5v1H4v1H3v2h1v1h1v1h1v1h1v1h1v1h1v1h1v1h1v1h2V3H11z M11,16h-1v-1H9v-1H8v-1H7v-2h1v-1h1V9 h1V8h1V16z"/><polygon points="19,10 19,11 18,11 18,10 16,10 16,12 17,12 17,13 16,13 16,15 18,15 18,14 19,14 19,15 21,15 21,13 20,13 20,12 21,12 21,10 "/></g>'
);

// arrowup.svg - Jump to the top of a board.
export const iconArrowUp = SVG(
  '0 0 24 24',
  '<polygon points="21,17 21,16 21,15 20,15 19,15 19,14 19,13 18,13 17,13 17,12 17,11 16,11 15,11 15,10 15,9 14,9 14,8 13,8 13,7 12,7 11,7 11,8 10,8 10,9 9,9 9,10 9,11 8,11 7,11 7,12 7,13 6,13 5,13 5,14 5,15 4,15 3,15 3,16 3,17 2,17 2,18 2,19 3,19 4,19 5,19 5,18 5,17 6,17 7,17 7,16 7,15 8,15 9,15 9,14 9,13 10,13 11,13 11,12 11,11 12,11 13,11 13,12 13,13 14,13 15,13 15,14 15,15 16,15 17,15 17,16 17,17 18,17 19,17 19,18 19,19 20,19 21,19 22,19 22,18 22,17 "/>'
);

// arrowright.svg - Jump to your own row.
export const iconArrowRight = SVG(
  '0 0 24 24',
  '<polygon points="17,11 17,10 16,10 16,9 14,9 14,7 12,7 12,5 10,5 10,3 8,3 8,2 6,2 6,5 8,5 8,7 10,7 10,9 12,9 12,11 14,11 14,13 12,13 12,15 10,15 10,17 8,17 8,19 6,19 6,22 8,22 8,21 10,21 10,19 12,19 12,18 12,17 14,17 14,16 14,15 16,15 16,14 17,14 17,13 18,13 18,12 18,11 "/>'
);
