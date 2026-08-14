// The Controls section of the settings panel: auto-accelerate, the five
// rebindable driving keys, and Reset keys. Split out of settings.ts, which is
// now just the panel shell and its audio rows - this was two thirds of that file
// and none of it is about settings-panel plumbing.
//
// Desktop only, and settings.ts is what enforces that: touch devices always
// auto-accelerate and have no keyboard to rebind.
import { autoAccelPref, keyBindingsPref, DEFAULT_BINDINGS, keyLabel } from '../data/controlprefs';
import type { KeyBindings } from '../data/controlprefs';
import { applyKeyBindings, setKeyAutoAccel } from '../input/input';

export type ControlsSection = {
  // True while a key button is waiting to capture the next keypress. The panel's
  // Escape handler asks, because Escape must cancel the capture rather than
  // close the whole panel out from under it.
  isListening(): boolean;
};

// One row per action; clicking a key button captures the next keypress.
// Binding a key already used by another action swaps the two bindings.
const ACTIONS: [keyof KeyBindings, string][] = [
  ['forward', 'Accelerate'],
  ['back', 'Brake / Reverse'],
  ['left', 'Steer left'],
  ['right', 'Steer right'],
  ['drift', 'Drift'],
];

export function buildControlsSection(controls: HTMLElement): ControlsSection {
  let listening = false;

  const autoRow = document.createElement('div');
  autoRow.className = 'settings-row';
  const autoLabel = document.createElement('span');
  autoLabel.textContent = 'Auto-accelerate';
  const autoBtn = document.createElement('button');
  autoBtn.className = 'ice-btn pause-btn key-btn';
  const paintAuto = () => (autoBtn.textContent = autoAccelPref.get() ? 'On' : 'Off');
  autoBtn.addEventListener('click', () => {
    autoAccelPref.set(!autoAccelPref.get());
    setKeyAutoAccel(autoAccelPref.get());
    paintAuto();
  });
  paintAuto();
  autoRow.append(autoLabel, autoBtn);
  controls.appendChild(autoRow);

  const keyButtons = new Map<keyof KeyBindings, HTMLButtonElement>();
  const paintKeys = () => {
    const b = keyBindingsPref.get();
    for (const [action, btn] of keyButtons) btn.textContent = keyLabel(b[action]);
  };

  // Capture the next keypress for `action`, swapping with whoever holds it.
  function captureInto(action: keyof KeyBindings, btn: HTMLButtonElement): void {
    btn.textContent = 'press a key';
    btn.classList.add('listening');
    listening = true;
    const capture = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      window.removeEventListener('keydown', capture, true);
      btn.classList.remove('listening');
      listening = false;
      // Stored as e.code (physical position) so bindings survive layouts.
      if (e.code !== 'Escape') {
        const b = keyBindingsPref.get();
        for (const other of Object.keys(b) as (keyof KeyBindings)[]) {
          if (other !== action && b[other] === e.code) b[other] = b[action];
        }
        b[action] = e.code;
        keyBindingsPref.set(b);
        applyKeyBindings(b);
      }
      paintKeys();
    };
    window.addEventListener('keydown', capture, true);
  }

  for (const [action, label] of ACTIONS) {
    const row = document.createElement('div');
    row.className = 'settings-row';
    const labelEl = document.createElement('span');
    labelEl.textContent = label;
    const btn = document.createElement('button');
    btn.className = 'ice-btn pause-btn key-btn';
    keyButtons.set(action, btn);
    btn.addEventListener('click', () => captureInto(action, btn));
    row.append(labelEl, btn);
    controls.appendChild(row);
  }
  paintKeys();

  const resetRow = document.createElement('div');
  resetRow.className = 'settings-section-actions';
  const resetBtn = document.createElement('button');
  resetBtn.className = 'ice-btn pause-action';
  resetBtn.textContent = 'Reset keys';
  resetBtn.addEventListener('click', () => {
    keyBindingsPref.set({ ...DEFAULT_BINDINGS });
    applyKeyBindings(keyBindingsPref.get());
    paintKeys();
  });
  resetRow.appendChild(resetBtn);
  controls.appendChild(resetRow);

  return { isListening: () => listening };
}
