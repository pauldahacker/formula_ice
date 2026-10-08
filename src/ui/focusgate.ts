// "CLICK TO PLAY", when the keyboard is not ours yet.
//
// On a portal the game is an iframe, and an iframe is given the keyboard only once
// something inside it has been CLICKED. While every visit began on the menu that
// never showed: picking a track was the click. Since a first-time visitor is dropped
// straight onto the grid (data/trackselect.ts) there is nothing to click, so W and
// the arrows go to the portal's page - the arrows SCROLL it - and the game looks
// dead. Measured on Y8 the day Grand Prix went up there (2026-09-21): of 36 visits
// that reached the grid, 23 never started a race, nearly all of them gone in 5 to 15
// seconds, every one a keyboard player. (Touch needs no focus: a tap is the click.)
//
// So: ask for focus, which some browsers grant an embedded page and some do not,
// and whenever the document does not have it, say so, over the track. Any click
// anywhere in the frame gives us the keyboard and takes the sign away. It comes back
// if the player clicks out of the frame mid-race, where the same thing is true.
// Both moments are counted (focus_gate / focus_gate_click), so the next read of the
// numbers says how many players needed it.
import { trackEvent } from '../net/analytics';

// A keyboard player only: on touch the first tap on the joystick is the focus.
const keyboardPlayer = () => matchMedia('(hover: hover) and (pointer: fine)').matches;

/** Can this player's keys reach the game right now? False exactly while the sign is up. */
export const keysReachUs = (): boolean => !keyboardPlayer() || document.hasFocus();

export function installFocusGate(): void {
  if (!keyboardPlayer()) return;
  const gate = document.createElement('div');
  gate.id = 'focus-gate';
  gate.hidden = true;
  gate.innerHTML = `<div class="fg-card"><b>Click to play</b><span>then drive with your keyboard</span></div>`;
  document.body.appendChild(gate);
  let counted = false;
  const update = () => {
    // FOCUS TAKEN BY A FRAME INSIDE OUR OWN PAGE (Y8's SDK appends a hidden sign-in
    // iframe to the body a few seconds after each page load, vite.config.ts): keys then
    // go to that frame and hasFocus() still says yes, so no sign would show and the cube
    // would just stop answering. It is our element, so it can be blurred: the keys come
    // straight back, and nobody sees anything.
    const active = document.activeElement;
    if (active instanceof HTMLIFrameElement) {
      active.blur();
      try {
        window.focus();
      } catch {
        // then the gate below says so, as for any other loss
      }
      trackEvent('focus_stolen');
    }
    // The race page's lobby asks for the click itself ("Click to find a race"): one sign, not two.
    const need = !document.hasFocus() && !document.body.classList.contains('race-lobby');
    if (need && gate.hidden && !counted) {
      counted = true; // once a page: a player who alt-tabs ten times is one player
      trackEvent('focus_gate');
    }
    // THE RACE WAITS FOR THE KEYS (Paul, 2026-10-05). A newcomer on Y8 lost the keyboard two
    // seconds after GO and the race ran on without them: the cube coasted into a wall while
    // "Click to play" sat over it. main.ts pauses a live race on keys-lost and resumes it on
    // keys-back, so a stolen focus costs a click and nothing else.
    if (need !== !gate.hidden) document.dispatchEvent(new CustomEvent(need ? 'keys-lost' : 'keys-back'));
    gate.hidden = !need;
  };
  gate.addEventListener('pointerdown', () => {
    trackEvent('focus_gate_click');
    try {
      window.focus();
    } catch {
      // the click itself focuses the frame; this was only belt and braces
    }
    window.setTimeout(update, 0);
  });
  addEventListener('focus', update);
  addEventListener('blur', update);
  try {
    window.focus(); // granted to an embedded page by some browsers, ignored by others
  } catch {
    // never fatal
  }
  // After the browser has had a chance to answer focus(): asked at once, it says no.
  window.setTimeout(update, 300);
}
