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

// Hand-authored (no source file): a padlock on the 24-grid the others use.
// Locked track tiles wear it over the drawing (tracktile.ts).
export const iconLock = SVG(
  '0 0 24 24',
  '<path d="M7 10V8a5 5 0 0 1 10 0v2h1a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h1zm2 0h6V8a3 3 0 0 0-6 0v2zm3 4a1.5 1.5 0 0 0-.75 2.8V19h1.5v-2.2A1.5 1.5 0 0 0 12 14z"/>'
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

// Two meshed gears (Paul's pick, from svgrepo's gear-svgrepo-com). Replaced
// the three sliders: a gear is the one glyph every player already reads as
// settings.
export const iconSettings = SVG(
  '0 0 355.267 355.267',
  '<path d="M148.856,183.235c0.148-0.072,0.256-0.123,0.42-0.205c0.031-0.015,0.048-0.024,0.078-0.038c4.467-2.184,8.596-4.77,12.502-7.586l8.381,8.381l6.687,6.687l19.302-19.302l-6.63-6.63l-8.381-8.381c7.839-10.87,12.964-23.429,15.099-36.588h21.284v-27.3h-21.233c-2.135-13.235-7.378-25.672-15.201-36.531l0.809-0.809l14.259-14.259l-19.302-19.302l-15.012,15.012c-10.87-7.839-23.429-12.964-36.587-15.099V0H98.015v21.233c-13.23,2.135-25.672,7.378-36.531,15.201L46.42,21.371L27.118,40.673L42.13,55.685c-7.839,10.87-12.964,23.429-15.099,36.588H5.747v27.3H26.98c2.135,13.235,7.378,25.672,15.201,36.531l-15.063,15.063l19.302,19.302l14.305-14.305l0.707-0.707c10.87,7.839,23.429,12.964,36.588,15.099v21.284h27.3v-21.233c8.115-1.311,16.179-3.789,23.951-7.578C149.138,183.096,149,183.163,148.856,183.235z M127.383,138.143c-17.562,8.566-39.378,1.055-47.939-16.507c-1.326-2.719-1.992-4.086-2.289-4.695c0.394,0.804,1.326,2.714,2.289,4.695c-8.566-17.562-1.055-39.378,16.507-47.939c17.562-8.566,39.378-1.055,47.939,16.507C152.456,107.766,144.945,129.577,127.383,138.143z"/><path d="M325.788,277.12c4.157-12.544,5.453-26.04,3.487-39.434l20.245-6.385l-8.207-26.04l-20.285,6.395c-6.205-12.37-15.017-22.569-25.436-30.31l9.825-18.872l-24.218-12.605l-9.82,18.867c-12.544-4.157-26.04-5.453-39.434-3.487l-6.385-20.244l-26.035,8.212l6.395,20.285c-12.37,6.211-22.569,15.017-30.31,25.436l-18.872-9.825l-12.605,24.218l18.867,9.82c-4.157,12.544-5.453,26.04-3.487,39.434l-20.245,6.385l8.207,26.035l19.297-6.083l0.993-0.312c6.211,12.37,15.017,22.569,25.436,30.31l-9.825,18.872l24.218,12.605l5.504-10.573l4.316-8.289c12.544,4.157,26.04,5.458,39.434,3.487l3.538,11.228l2.842,9.016l26.035-8.207l-2.821-8.945l-3.574-11.341c12.37-6.211,22.569-15.017,30.31-25.436l18.872,9.825l12.605-24.218l-12.995-6.764L325.788,277.12z M267.041,277.893c-15.13,12.314-38.011,10.066-50.406-5.105c-12.324-15.114-10.061-38.006,5.084-50.391c15.14-12.308,38.001-10.107,50.417,5.079C284.506,242.57,282.181,265.523,267.041,277.893z"/>'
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
