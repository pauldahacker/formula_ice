// The home page's Time Trial / Survival switch.
//
// Above the track grid rather than on a tile, because it changes what all six
// tracks ARE - the same maps played by different rules - and a per-tile control
// would say the opposite.
//
// A SWITCH, not a button and not a pair of them. The pair had to answer which of
// the two was selected and neither answer was free: dimming the other made a live
// option look disabled, and a ring around the live one was a third colour
// belonging to neither world. One plain button fixed that and bought a new
// problem - a wide rectangle in the button palette is exactly what the nickname
// INPUT looks like, so it read as something to type in.
//
// A track with a knob in it answers both. Both modes are on screen, so it is
// visibly a choice rather than a value; the knob's position says which is live
// and its colour says what that world looks like; and the slide on click is what
// teaches the control, which no static affordance can do.
// THREE MODES where endless is open (data/mode.ts ENDLESS_OPEN; Paul, 2026-12-22: "add a third toggle before 'Grand
// Prix', endless should be the first mode newcomers visit i feel, so should appear first"). Still one well with one
// knob; a click on a label goes THERE, and a click on the label already lit goes to the next, so no click does nothing.
import { menuMode, setMode, MENU_MODES } from '../data/mode';
import type { MenuMode } from '../data/mode';

// Render order is MENU_MODES' order, left to right: the default first.
const MODES: Record<MenuMode, { label: string; note: string }> = {
  endless: { label: 'Endless', note: 'How far can you go?' },
  // Still 'survival' underneath: the menu's Grand Prix is the melt race (data/racemode.ts).
  survival: { label: 'Grand Prix', note: 'Race real players, stage by stage. Win medals!' },
  trial: { label: 'Time Trial', note: 'How fast can you go?' },
};

// The body classes the menu's look hangs off (style.css). In game main.ts sets
// survival-mode; at home it has to follow the toggle, or the menu stays ice-blue
// while the mode underneath it is survival. `endless-menu` is the third mode's.
export function applyModeTheme(): void {
  document.body.classList.toggle('survival-mode', menuMode() === 'survival');
  document.body.classList.toggle('endless-menu', menuMode() === 'endless');
}

// The side menu's own layout (style.css, "A PHONE ON ITS SIDE").
const stacked = matchMedia('(max-height: 520px) and (min-aspect-ratio: 1/1)');

export function createModeToggle(onChange?: () => void): HTMLElement[] {
  const bar = document.createElement('div');
  bar.className = 'mode-toggle';
  const sw = document.createElement('button');
  sw.className = 'mode-switch';
  sw.type = 'button';
  sw.classList.toggle('three', MENU_MODES.length === 3);
  const knob = document.createElement('span');
  knob.className = 'mode-knob';
  sw.appendChild(knob);
  const opts = MENU_MODES.map((id) => {
    const el = document.createElement('span');
    el.className = 'mode-opt';
    el.dataset.mode = id;
    el.textContent = MODES[id].label;
    sw.appendChild(el);
    return { id, el };
  });
  bar.appendChild(sw);
  const note = document.createElement('p');
  note.className = 'mode-note';

  const paint = () => {
    const mode = menuMode();
    sw.classList.toggle('survival', mode === 'survival');
    sw.style.setProperty('--at', String(MENU_MODES.indexOf(mode))); // where the knob sits, in knob widths
    sw.setAttribute('aria-label', `Mode: ${MODES[mode].label}. Click to change`);
    for (const o of opts) o.el.classList.toggle('on', o.id === mode);
    note.textContent = MODES[mode].note;
    applyModeTheme();
  };

  // No playSound here: `sw` is a <button>, and oneshots.ts sounds every button in
  // the game on pointerdown. Calling it again gave the toggle two clicks per
  // switch - offset by the gap between pointerdown and click, which is what made
  // it read as a double rather than as one loud one.
  sw.addEventListener('click', (e) => {
    const now = menuMode(), asked = (e.target as HTMLElement).closest<HTMLElement>('.mode-opt')?.dataset.mode as MenuMode | undefined;
    if (asked === now && stacked.matches) return; // two buttons there, one lit: pressing the lit one asks for nothing
    // The label clicked; the lit one, the keyboard, or the well between labels: the next along.
    setMode(asked && asked !== now ? asked : MENU_MODES[(MENU_MODES.indexOf(now) + 1) % MENU_MODES.length]);
    paint();
    // On a phone's side menu the modes are BUTTONS, one over the other, and the one that lights up wobbles (style.css, `swapped`). The other world is built
    // after the wobble has begun: building it stops the page for a moment, and an animation already under way goes on without it.
    sw.classList.remove('swapped');
    void sw.offsetWidth;
    sw.classList.add('swapped');
    requestAnimationFrame(() => setTimeout(() => onChange?.(), 0));
  });

  paint();
  return [bar, note];
}
