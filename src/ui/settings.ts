import { musicMutedPref, sfxMutedPref } from '../audio/audioprefs';
import { rollingStartPref } from '../data/controlprefs';
import { setSfxMuted } from '../audio/sfx';
import { iconCancel, iconClose, iconComplete, iconSoundOff, iconSoundOn } from './icons';
import { buildControlsSection } from './keybind';
import { isTrial } from '../data/mode';
import type { ControlsSection } from './keybind';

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
  closeBtn.innerHTML = iconClose;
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

  // Time trial's own section, every device: where a restart puts the cube. SHOWN IN TIME TRIAL ALONE (open(), below; Paul,
  // 2026-12-25): every other mode starts from the line whatever this says, so there it was a switch that did nothing.
  // A labelled toggle, not two restart buttons - the pause panel keeps one
  // Restart and this decides what it does (Paul).
  const trialSection = addSection('Time Trial');
  {
    const row = document.createElement('div');
    row.className = 'settings-row';
    const label = document.createElement('span');
    label.textContent = 'Restart from';
    const btn = document.createElement('button');
    btn.className = 'ice-btn pause-btn key-btn';
    const paint = () => (btn.textContent = rollingStartPref.get() ? 'Rolling start' : 'Start line');
    btn.addEventListener('click', () => {
      rollingStartPref.set(!rollingStartPref.get());
      paint();
    });
    paint();
    row.append(label, btn);
    trialSection.appendChild(row);
  }

  // True while a key button is waiting for its next keypress, so Escape cancels
  // the binding instead of closing the whole panel.
  let controlsSection: ControlsSection | null = null;
  if (!window.matchMedia('(pointer: coarse)').matches) {
    controlsSection = buildControlsSection(addSection('Controls'));
  }

  // Escape closes the panel and stops there - it is the pause key now, so left
  // to propagate it would un-pause the game the panel was opened from. Space is
  // swallowed too: it drifts, and a held drift behind a settings panel is not
  // something the player asked for. Capture phase, ahead of main.ts's window
  // handler. Both listeners sit on window, so stopPropagation here never hides a
  // keypress from a rebinding capture - only the panel-level reaction changes.
  function onKeyDown(e: KeyboardEvent) {
    if (e.code === 'Escape') {
      if (controlsSection?.isListening()) return; // the rebind capture cancels itself on Escape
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
      trialSection.hidden = !isTrial(); // asked each time: the menu's mode is switched under the same panel
      overlay.classList.remove('hidden');
      window.addEventListener('keydown', onKeyDown, true);
    },
    isOpen() {
      return !overlay.classList.contains('hidden');
    },
  };
}
