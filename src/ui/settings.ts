import { musicMutedPref, sfxMutedPref } from '../audio/audioprefs';
import { autoAccelPref, keyBindingsPref, DEFAULT_BINDINGS, keyLabel } from '../data/controlprefs';
import type { KeyBindings } from '../data/controlprefs';
import { applyKeyBindings, setKeyAutoAccel } from '../input/input';
import { setSfxMuted } from '../audio/sfx';
import { iconCancel, iconComplete, iconSoundOff, iconSoundOn } from './icons';

// The one settings panel, shared by the home page and the in-game pause bar, so
// there is a single place to look for a preference. Two sections, in the order
// they matter mid-session: audio first (mutes used to be top-bar icons), then
// controls. The audio toggles stay icon-only - a speaker with a red slash reads
// faster than "Sound effects: Off", and it's the same glyph everywhere.
// Touch devices always auto-accelerate and have no keyboard, so they get the
// audio section alone.

// Music is owned by whoever is playing it (menu theme or race music), so the
// caller applies the mute; the preference itself is stored here. onSfxMuted is
// optional - only main.ts needs it, to fold CrazyGames' own mute in on top.
export type SettingsHooks = {
  onMusicMuted: (muted: boolean) => void;
  onSfxMuted?: (muted: boolean) => void;
};

export type Settings = {
  open(): void;
  isOpen(): boolean;
};

export function createSettings(hooks: SettingsHooks): Settings {
  const overlay = document.createElement('div');
  overlay.className = 'settings hidden';
  const panel = document.createElement('div');
  panel.className = 'settings-panel';
  overlay.appendChild(panel);
  // Clicking the dimmed backdrop (not the panel) closes it.
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });

  // Title and the close X on one row: the X is the only way out besides Escape
  // and the backdrop, so it has to stay put while the body below it scrolls.
  const header = document.createElement('div');
  header.className = 'settings-header';
  const title = document.createElement('h2');
  title.className = 'settings-title';
  title.textContent = 'Settings';
  const closeBtn = document.createElement('button');
  closeBtn.className = 'ice-btn pause-btn settings-close';
  closeBtn.innerHTML = iconCancel;
  closeBtn.setAttribute('aria-label', 'Close settings');
  closeBtn.addEventListener('click', () => close());
  header.append(title, closeBtn);
  panel.appendChild(header);

  // Only the sections scroll, so Close stays on screen on a short window - with
  // the whole panel scrolling it was cut off below the fold.
  const body = document.createElement('div');
  body.className = 'settings-body';
  panel.appendChild(body);

  function addSection(name: string): HTMLElement {
    const section = document.createElement('div');
    section.className = 'settings-section';
    const heading = document.createElement('h3');
    heading.className = 'settings-section-title';
    heading.textContent = name;
    section.appendChild(heading);
    body.appendChild(section);
    return section;
  }

  // One audio row: label on the left, an icon toggle on the right that paints
  // itself muted (dimmed + red slash) exactly like the old top-bar buttons.
  // Two glyphs, not one: the artwork carries the state now. It used to be a single
  // icon with a red slash painted over it by CSS (.audio-btn.muted::before), which
  // these drawings would fight - soundoff is already a muted speaker and cancel is
  // already an X, so the slash would be a second "off" laid over the first.
  function addAudioRow(
    parent: HTMLElement,
    label: string,
    icons: { on: string; off: string },
    pref: { get(): boolean; set(on: boolean): void },
    apply: (muted: boolean) => void
  ) {
    const row = document.createElement('div');
    row.className = 'settings-row';
    const labelEl = document.createElement('span');
    labelEl.textContent = label;
    const btn = document.createElement('button');
    btn.className = 'ice-btn pause-btn audio-btn';
    const paint = () => {
      const muted = pref.get();
      // Trusted inline SVG from icons.ts, never user input.
      btn.innerHTML = muted ? icons.off : icons.on;
      btn.classList.toggle('muted', muted);
      btn.setAttribute('aria-label', `${muted ? 'Unmute' : 'Mute'} ${label.toLowerCase()}`);
      btn.setAttribute('aria-pressed', muted ? 'false' : 'true');
    };
    btn.addEventListener('click', () => {
      pref.set(!pref.get());
      apply(pref.get());
      paint();
    });
    paint();
    row.append(labelEl, btn);
    parent.appendChild(row);
  }

  const audio = addSection('Audio');
  addAudioRow(
    audio,
    'Music',
    { on: iconSoundOn, off: iconSoundOff },
    musicMutedPref,
    (muted) => hooks.onMusicMuted(muted)
  );
  addAudioRow(
    audio,
    'Sound effects',
    { on: iconComplete, off: iconCancel },
    sfxMutedPref,
    hooks.onSfxMuted ?? setSfxMuted
  );

  // True while a key button is waiting for its next keypress, so Escape cancels
  // the binding instead of closing the whole panel.
  let listening = false;

  if (!window.matchMedia('(pointer: coarse)').matches) {
    const controls = addSection('Controls');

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

    // One row per action; clicking a key button captures the next keypress.
    // Binding a key already used by another action swaps the two bindings.
    const ACTIONS: [keyof KeyBindings, string][] = [
      ['forward', 'Accelerate'],
      ['back', 'Brake / Reverse'],
      ['left', 'Steer left'],
      ['right', 'Steer right'],
      ['drift', 'Drift'],
    ];
    const keyButtons = new Map<keyof KeyBindings, HTMLButtonElement>();
    const paintKeys = () => {
      const b = keyBindingsPref.get();
      for (const [action, btn] of keyButtons) btn.textContent = keyLabel(b[action]);
    };
    for (const [action, label] of ACTIONS) {
      const row = document.createElement('div');
      row.className = 'settings-row';
      const labelEl = document.createElement('span');
      labelEl.textContent = label;
      const btn = document.createElement('button');
      btn.className = 'ice-btn pause-btn key-btn';
      keyButtons.set(action, btn);
      btn.addEventListener('click', () => {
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
      });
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
  }

  // Escape closes the panel and stops there - it is the pause key now, so left
  // to propagate it would un-pause the game the panel was opened from. Space is
  // swallowed too: it drifts, and a held drift behind a settings panel is not
  // something the player asked for. Capture phase, ahead of main.ts's window
  // handler. Both listeners sit on window, so stopPropagation here never hides a
  // keypress from a rebinding capture - only the panel-level reaction changes.
  function onKeyDown(e: KeyboardEvent) {
    if (e.code === 'Escape') {
      if (listening) return; // the rebind capture cancels itself on Escape
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.code === 'Space') {
      e.preventDefault();
      e.stopPropagation();
    }
  }

  function close() {
    overlay.classList.add('hidden');
    window.removeEventListener('keydown', onKeyDown, true);
  }

  document.body.appendChild(overlay);

  return {
    open() {
      overlay.classList.remove('hidden');
      window.addEventListener('keydown', onKeyDown, true);
    },
    isOpen() {
      return !overlay.classList.contains('hidden');
    },
  };
}
