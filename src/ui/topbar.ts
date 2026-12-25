// The in-game corner controls: pause always visible, settings sliding out only while paused.
import { iconPause, iconSettings } from './icons';
import { currentMode } from '../data/mode';
import { menuPath } from '../data/racemode';

// In-game top-left controls. While driving only the pause button is up;
// pausing slides out settings. Restart and home are the PANEL's (ui.ts): home was
// a tile there, then back here, and since 2026-12-23 it is the square to the left
// of Continue and Restart, as tall as the two (Paul). Returns a handle so the
// pause KEYS (Esc / P) can keep the icon in sync.
export type TopBarHandlers = {
  onPause: () => void;
  onSettings: () => void;
};
export type TopBar = {
  setPaused(paused: boolean): void;
};

export function createTopBar(h: TopBarHandlers): TopBar {
  const bar = document.createElement('div');
  bar.className = 'top-bar';

  // `.blur()` after each click so Space or Enter (both drift keys) don't re-fire
  // the button they left focused the moment the player reaches for a handbrake.
  // `icon` is trusted inline SVG from icons.ts, never user input.
  function makeButton(className: string, icon: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.className = className;
    btn.innerHTML = icon;
    btn.addEventListener('click', () => {
      onClick();
      btn.blur();
    });
    return btn;
  }

  const pauseBtn = makeButton('ice-btn pause-btn top-bar-pause', iconPause, h.onPause);
  pauseBtn.setAttribute('aria-label', 'Pause');
  // Collapsed to zero width while driving; .open reveals it. Grouped in one
  // wrapper so the whole set slides as a single object rather than four.
  const extra = document.createElement('div');
  extra.className = 'top-bar-extra';
  const settingsBtn = makeButton('ice-btn pause-btn', iconSettings, h.onSettings);
  settingsBtn.setAttribute('aria-label', 'Settings');
  extra.append(settingsBtn);
  extra.inert = true; // starts collapsed, so keep it out of the tab order
  bar.append(pauseBtn, extra);
  document.body.appendChild(bar);

  return {
    setPaused(paused: boolean) {
      // The pause button steps aside while paused rather than turning into a
      // resume button. The pause panel carries its own Continue now, sized and
      // labelled and sitting where the eye already is at the end of reading the
      // board - against which a 52px icon back in the corner is a second way to
      // do the same thing that a player has to notice first. Driving is
      // unchanged: the corner is the pause button and nothing else.
      pauseBtn.classList.toggle('stowed', paused);
      // Out of the tab order with it, or Tab still lands on an invisible button.
      pauseBtn.inert = paused;
      extra.classList.toggle('open', paused);
      // Hidden from the tab order too while collapsed - the icons are visually
      // gone, so focus must not still land on them mid-lap.
      extra.inert = !paused;
    },
  };
}

// Navigate back to the home/landing page (track select). The mode rides along
// (same rule as openTrack): the game page reads ?mode= first, so a trial
// opened by link or by the first-visit drop left storage saying survival, and
// the menu came back with its toggle on the wrong mode (Paul).
export function goHome(): void {
  // menuPath: from the race page, home is index.html beside it, not race.html.
  location.href = menuPath() + '?mode=' + (new URLSearchParams(location.search).has('endless') ? 'endless' : currentMode()); // an endless run goes back to its own section
}
