// "FULL WINDOW", FOR AN iPHONE INSIDE ITCH'S PAGE (Paul, 2026-12-25: "full screen does not work" there, and a thumb on the page
// beside the game zooms it). Safari gives a page no full screen on an iPhone, so the game opens in a tab of its own, save and all
// (data/carry.ts). On the menu and on a start line, never while driving. Not on Android or a computer, where itch's own full
// screen button works, nor in the other portals' builds: theirs is the page to be played in.
import { pack } from '../data/carry';

declare const __BUILD_FLAVOR__: string;

function wanted(): boolean {
  if (typeof __BUILD_FLAVOR__ !== 'string' || __BUILD_FLAVOR__ !== 'itch' || window.self === window.top) return false;
  const d = document as Document & { webkitFullscreenEnabled?: boolean };
  return navigator.maxTouchPoints > 0 && !d.fullscreenEnabled && !d.webkitFullscreenEnabled;
}

export function offerFullWindow(): void {
  if (!wanted()) return;
  const a = document.createElement('a');
  a.className = 'ice-btn full-window';
  a.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9V3h6M15 3h6v6M21 15v6h-6M9 21H3v-6" fill="none" stroke="currentColor" stroke-width="3.4"/></svg><span>Full window</span>';
  a.setAttribute('aria-label', 'Full window'); // the smallest menus show the sign alone
  a.target = '_blank';
  a.rel = 'noopener';
  a.href = location.href;
  // A link and not window.open: no pop-up blocker stands in its way. The save is read at the press, as it is by then.
  a.addEventListener('click', () => {
    let save = '';
    try { save = pack(localStorage); } catch { /* no storage: nothing to carry */ }
    a.href = location.href.split('#')[0] + save;
  });
  document.body.append(a);
}
