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
import { currentMode, setMode } from '../data/mode';
import type { Mode } from '../data/mode';

// Key order is render order, left to right. Survival sits LEFT (Paul): it is
// the default mode, so the knob rests on the default and toggling right is the
// step away from it, into Time Trial.
const MODES: Record<Mode, { label: string; note: string }> = {
  // Still 'survival' underneath: the menu's Grand Prix is the melt race (data/racemode.ts).
  survival: { label: 'Grand Prix', note: 'Race real players. Leading melts you faster.' },
  trial: { label: 'Time Trial', note: 'Set the fastest lap time.' },
};

const other = (mode: Mode): Mode => (mode === 'trial' ? 'survival' : 'trial');

// The body class the whole ember theme hangs off (style.css). In game main.ts
// sets it; at home it has to follow the toggle, or the menu stays ice-blue
// while the mode underneath it is survival. It is also what colours the button
// itself now - the control wears the theme it selects rather than declaring it.
export function applyModeTheme(): void {
  document.body.classList.toggle('survival-mode', currentMode() === 'survival');
}

export function createModeToggle(onChange?: () => void): HTMLElement[] {
  const bar = document.createElement('div');
  bar.className = 'mode-toggle';
  // One button, so a click anywhere on the track flips it - hitting the label of
  // the mode you are already in and having nothing happen is the one way a
  // segmented control can feel broken.
  const sw = document.createElement('button');
  sw.className = 'mode-switch';
  sw.type = 'button';
  // role=switch rather than a plain button: it has two states and aria-checked is
  // how that gets announced. The label names what "on" means, since the control
  // itself is unlabelled to a screen reader once the knob carries the answer.
  sw.setAttribute('role', 'switch');
  sw.setAttribute('aria-label', 'Grand Prix mode');
  const knob = document.createElement('span');
  knob.className = 'mode-knob';
  sw.appendChild(knob);
  const opts = (Object.keys(MODES) as Mode[]).map((id) => {
    const el = document.createElement('span');
    el.className = 'mode-opt';
    el.textContent = MODES[id].label;
    sw.appendChild(el);
    return { id, el };
  });
  bar.appendChild(sw);
  const note = document.createElement('p');
  note.className = 'mode-note';

  const paint = () => {
    const mode = currentMode();
    sw.classList.toggle('survival', mode === 'survival');
    sw.setAttribute('aria-checked', String(mode === 'survival'));
    for (const o of opts) o.el.classList.toggle('on', o.id === mode);
    note.textContent = MODES[mode].note;
    applyModeTheme();
  };

  // No playSound here: `sw` is a <button>, and oneshots.ts sounds every button in
  // the game on pointerdown. Calling it again gave the toggle two clicks per
  // switch - offset by the gap between pointerdown and click, which is what made
  // it read as a double rather than as one loud one.
  sw.addEventListener('click', () => {
    setMode(other(currentMode()));
    paint();
    onChange?.();
  });

  paint();
  return [bar, note];
}
