// Inline SVG for the HUD icon buttons. Inline rather than files: no extra
// request, nothing for a CSP to block, and every icon inherits `currentColor`
// so the ice buttons' hover/muted states keep working untouched.
// One 24x24 grid throughout, so every glyph lands on the same optical size -
// which the text glyphs never did (the speaker was a colour emoji that rendered
// differently on every platform).

const OPEN = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">';
const STROKE = 'fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"';

export const iconPause = `${OPEN}<path d="M6 4h4v16H6zM14 4h4v16h-4z" fill="currentColor"/></svg>`;

export const iconPlay = `${OPEN}<path d="M7 4l13 8-13 8z" fill="currentColor"/></svg>`;

// Arc plus the corner of an arrowhead - the standard "rotate" reading.
export const iconRestart =
  `${OPEN}<path d="M20 12a8 8 0 1 1-2.3-5.6" ${STROKE}/>` +
  `<path d="M20 3.5v5h-5" ${STROKE}/></svg>`;

// Two note heads under a beam.
export const iconMusic =
  `${OPEN}<path d="M9 18V5l10-2v13" ${STROKE}/>` +
  `<circle cx="6.5" cy="18" r="3" fill="currentColor"/>` +
  `<circle cx="16.5" cy="16" r="3" fill="currentColor"/></svg>`;

// Cone plus two waves. The muted state paints a red slash over it (.audio-btn).
export const iconSound =
  `${OPEN}<path d="M11 5L6 9H2v6h4l5 4z" fill="currentColor"/>` +
  `<path d="M15.5 8.5a5 5 0 0 1 0 7" ${STROKE}/>` +
  `<path d="M18.5 5a9 9 0 0 1 0 14" ${STROKE}/></svg>`;

export const iconClose = `${OPEN}<path d="M5.5 5.5l13 13M18.5 5.5l-13 13" ${STROKE}/></svg>`;

export const iconHome =
  `${OPEN}<path d="M3 11l9-8 9 8" ${STROKE}/>` +
  `<path d="M5.5 9.5V20h13V9.5" ${STROKE}/></svg>`;

// Six teeth rotated around the centre, so the shape stays symmetric without a
// hand-plotted gear outline.
const TEETH = [0, 60, 120, 180, 240, 300]
  .map((deg) => `<rect x="10.5" y="1.5" width="3" height="5" transform="rotate(${deg} 12 12)"/>`)
  .join('');
export const iconSettings =
  `${OPEN}<g fill="currentColor">${TEETH}</g>` +
  `<circle cx="12" cy="12" r="6" fill="none" stroke="currentColor" stroke-width="2.4"/>` +
  `<circle cx="12" cy="12" r="2.4" fill="currentColor"/></svg>`;
