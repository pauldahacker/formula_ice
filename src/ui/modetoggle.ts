// The home page's Time Trial / Survival switch.
//
// Above the track grid rather than on a tile, because it changes what all six
// tracks ARE - the same maps played by different rules - and a per-tile control
// would say the opposite.
import { currentMode, setMode } from '../data/mode';
import type { Mode } from '../data/mode';
import { playSound } from '../audio/sfx';

// The body class the whole ember theme hangs off (style.css). In game main.ts
// sets it; at home it has to follow the toggle, or the menu stays ice-blue
// while the mode underneath it is survival.
export function applyModeTheme(): void {
  document.body.classList.toggle('survival-mode', currentMode() === 'survival');
}

export function createModeToggle(onChange?: () => void): HTMLElement[] {
  // Mode toggle. Above the grid rather than inside a tile, because it changes
  // what ALL six tracks are - the same maps played by different rules - and a
  // per-tile control would say the opposite.
  //
  // Reloading is deliberate: the mode is read once when the game builds its
  // scene, so switching it here and letting the next tile click carry it is both
  // simpler and impossible to get out of step.
  const modes: [Mode, string, string][] = [
    ['trial', 'Time Trial', 'Set a lap time. Medals, ghosts and the leaderboard.'],
    ['survival', 'Survival', 'Keep up with Professor Ice or melt. Prototype - nothing is saved.'],
  ];
  const modeBar = document.createElement('div');
  modeBar.className = 'mode-toggle';
  const modeNote = document.createElement('p');
  modeNote.className = 'mode-note';
  const paintModes = () => {
    const active = currentMode();
    for (const btn of modeBar.querySelectorAll('button')) {
      btn.classList.toggle('on', btn.dataset.mode === active);
      btn.setAttribute('aria-pressed', String(btn.dataset.mode === active));
    }
    modeNote.textContent = modes.find(([id]) => id === active)?.[2] ?? '';
  };
  for (const [id, label] of modes) {
    const btn = document.createElement('button');
    btn.className = 'ice-btn mode-btn';
    btn.dataset.mode = id;
    btn.textContent = label;
    btn.addEventListener('click', () => {
      if (currentMode() === id) return;
      setMode(id);
      playSound('button');
      paintModes();
      applyModeTheme();
      onChange?.();
    });
    modeBar.appendChild(btn);
  }
  paintModes();
  applyModeTheme();
  return [modeBar, modeNote];
}
