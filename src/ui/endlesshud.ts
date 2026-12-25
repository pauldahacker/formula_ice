// The endless prototype's own readouts, on top of survival's HUD (sim/endless.ts has the
// rules): the score with its multiplier where the distance was, THE WHITE LINE on the ice
// bar at the size that ends the run, a callout when a pass was close, the one lesson, and
// the card at the end. Dev only, like the mode. Styles: style.css (.en-*).
import { HITS } from '../sim/endless';
import { coinsFor, hpOf } from '../sim/endlessperks';
import { boostsNow } from '../data/endlesssave';
import { COIN } from './stagetext';
import type { EndlessState } from '../sim/endless';
import type { Paid } from '../data/endlesssave';
import type { RunStats } from '../sim/endlessstats';
import { createEndlessEnd } from './endlessend';
import { createEndlessPause } from './endlesspause';

const LESSON_KEY = 'webcube.endlessLine';
const CALL_MS = 800, RULE_MS = 2000; // the banner holds this long after the last thing it announced; longer for the minimum speed, which is words to read
const LESSON_MIN_MS = 900, LESSON_MAX_MS = 4200; // no key skips it sooner; it never holds the run longer

export type EndlessHud = {
  update(s: EndlessState, metres: number): void;
  /** "Close call!" or "Drift!", with the multiplier it built. */
  call(text: string, points?: number | string, kind?: 'close' | 'drift' | 'speed' | 'feat'): void;
  /** A hit that was survived; `left` is how many more the ice can take. The first one ever stops the run and points at the line. */
  hit(left: number): void;
  /** The bar holds `max` cubes' worth of ice (an upgrade): a notch per hit it can take. */
  bar(max: number): void;
  /** Health came back: `ice` in cubes, and the bar now stands at `level` of itself. */
  gain(ice: number, level: number): void;
  /** Health is running out of the bar: it and the edges of the screen pulse orange. */
  drain(on: boolean): void;
  holding(): boolean;
  showResult(run: RunStats, paid: Paid, onRetry: () => void): void;
  reset(): void;
};

export function createEndlessHud(): EndlessHud {
  document.body.classList.add('endless-mode');
  const root = document.querySelector('.sv') as HTMLElement;
  const goal = root.querySelector('.sv-objective'); // survival's own briefing slot, with this mode's words
  const track = root.querySelector('.sv-ice-track') as HTMLElement;
  // THE BAR IS "HEALTH", in points (sim/endlessperks.ts HP): "Ice" told a newcomer nothing. The number stands at its right end.
  root.querySelector('.sv-ice-name')!.textContent = 'Health';
  const hpEl = document.createElement('b');
  hpEl.className = 'en-hp';
  track.after(hpEl);
  // A NOTCH PER HIT LEFT on the ice bar: the bar drops to the next one at each hit, and the last hit empties it.
  // A bigger bar (an upgrade) holds more than three hits: the notches are a hit apart, counted down from the top.
  let notches: HTMLElement[] = [], hitsFull = HITS;
  const words = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six'];
  const setBar = (max: number) => {
    for (const n of notches) n.remove();
    hitsFull = Math.ceil(max * HITS - 1e-9);
    notches = Array.from({ length: hitsFull - 1 }, (_, k) => {
      const line = document.createElement('div');
      line.className = 'en-line';
      line.style.left = ((max - (k + 1) / HITS) / max) * 100 + '%'; // the bar lies along the bottom now: full is its right end
      return track.appendChild(line);
    });
    if (goal) goal.textContent = `Go fast and pass close to score. ${words[hitsFull] ?? hitsFull} hits and you shatter!`;
  };
  const gainEl = document.createElement('div');
  gainEl.className = 'en-gain';
  track.appendChild(gainEl);
  const el = document.createElement('div');
  el.className = 'en';
  el.innerHTML =
    '<div class="en-warn"></div><div class="en-score"><span>Score</span><b>0</b><i class="en-mult">x1</i></div>' +
    '<div class="en-dist"><span>Distance</span><b>0 m</b><i class="en-found"></i></div>' +
    '<div class="en-call"><b></b><i></i></div>' +
    '<div class="en-shade"></div>' +
    '<div class="en-lesson"><i></i><div><b></b><span></span></div></div>';
  root.appendChild(el);
  const q = (s: string) => el.querySelector(s) as HTMLElement;
  const scoreEl = q('.en-score b'), distEl = q('.en-dist b'), foundEl = q('.en-found'), multEl = q('.en-mult'), callEl = q('.en-call'), lesson = q('.en-lesson');
  const end = createEndlessEnd(root), paused = createEndlessPause();
  setBar(1);
  let held = false, heldAt = 0, timer = 0, lastMult = 1, callTimer = 0, lastGrabbed = 0, lastCash = -1, lastHp = -1, boosts = boostsNow();
  let seen = false, draining = false;
  try { seen = localStorage.getItem(LESSON_KEY) === '1'; } catch { /* no storage: shown each page load */ }

  /** A number that floats up from the bar's end: health back in green, health gone in orange. */
  const float = (points: number, level: number) => {
    gainEl.textContent = points > 0 ? `+${points}` : String(points);
    gainEl.classList.toggle('lost', points < 0);
    gainEl.style.left = level * 100 + '%';
    gainEl.classList.remove('en-gained');
    void gainEl.offsetWidth;
    gainEl.classList.add('en-gained');
  };
  const release = () => {
    if (!held || performance.now() - heldAt < LESSON_MIN_MS) return;
    held = false;
    window.clearTimeout(timer);
    document.body.classList.remove('en-teaching');
  };
  for (const type of ['keydown', 'pointerdown'] as const) addEventListener(type, release);

  return {
    update(s, metres) {
      paused.set(s, metres);
      const hp = s.ice > 0 ? Math.max(1, hpOf(s.ice)) : 0;
      if (hp !== lastHp) hpEl.textContent = String((lastHp = hp));
      scoreEl.textContent = Math.round(s.score).toLocaleString('en-US');
      distEl.textContent = Math.floor(metres).toLocaleString('en-US') + ' m'; // the distance, as the result card gives it
      // THE RUN'S COINS SO FAR, all of them, the very sum the end screen pays (Paul, 2026-12-22: "i also want the coins collected
      // display to represent the total cash earned from the race as of now, for clarity"); it was the road's alone. It hops at a coin.
      const cash = coinsFor(s, boosts);
      if (cash !== lastCash) foundEl.innerHTML = `${COIN}+${(lastCash = cash).toLocaleString('en-US')}`;
      if (s.grabbed !== lastGrabbed) {
        foundEl.classList.remove('hop');
        void foundEl.offsetWidth;
        if (s.grabbed) foundEl.classList.add('hop');
        lastGrabbed = s.grabbed;
      }
      if (s.mult !== lastMult) {
        multEl.textContent = 'x' + (Number.isInteger(s.mult) ? s.mult : s.mult.toFixed(2).replace(/0$/, ''));
        multEl.classList.toggle('on', s.mult > 1);
        lastMult = s.mult;
      }
    },
    // A BANNER THAT SWOOSHES BY (Paul, 2026-12-21: "its not clear when landing a successful drift or close call... more in
    // the middle, or more contrasted (maybe in a banner style box, very satisfying, swooshing by maybe)"). It comes in from
    // the left, holds, and leaves to the right. One that lands while it is still up does not send it round again: the
    // words change and it pops, or two close calls on one row were a flicker.
    call(text, points, kind = 'close') {
      (callEl.firstChild as HTMLElement).textContent = text;
      (callEl.lastChild as HTMLElement).textContent = points === undefined ? '' : typeof points === 'number' ? `+${points}` : points;
      callEl.classList.toggle('drift', kind === 'drift');
      callEl.classList.toggle('rule', kind === 'speed');
      const up = callEl.classList.contains('in') || callEl.classList.contains('pop');
      callEl.classList.remove('in', 'pop', 'out');
      void callEl.offsetWidth; // restart the animation
      callEl.classList.add(up ? 'pop' : 'in');
      document.body.classList.add('en-calling'); // the controls plate gives way until the banner has left
      window.clearTimeout(callTimer);
      callTimer = window.setTimeout(() => { callEl.classList.remove('in', 'pop'); callEl.classList.add('out'); callTimer = window.setTimeout(() => document.body.classList.remove('en-calling'), 260); }, kind === 'speed' || kind === 'feat' ? RULE_MS : CALL_MS);
    },
    hit(left) {
      root.classList.remove('en-hit');
      void root.offsetWidth;
      root.classList.add('en-hit');
      float(-hpOf(1 / HITS), Math.max(0, left / hitsFull));
      if (seen) return;
      seen = true;
      try { localStorage.setItem(LESSON_KEY, '1'); } catch { /* shown again next load */ }
      // THE ONE LESSON, at the first hit: the bar has just dropped to a notch, so the notch means something.
      lesson.querySelector('b')!.textContent = `${words[hitsFull] ?? hitsFull} hits and you shatter.`; // his words, both lines (Paul, 2026-12-25)
      lesson.querySelector('span')!.textContent = 'Near misses and drifts give health back.';
      const r = notches[Math.max(0, Math.min(notches.length - 1, notches.length - left))].getBoundingClientRect();
      lesson.style.left = r.left + r.width / 2 + 'px'; // over the notch, pointing down at it
      lesson.style.top = r.top - 10 + 'px';
      held = true;
      heldAt = performance.now();
      document.body.classList.add('en-teaching');
      timer = window.setTimeout(() => { heldAt = 0; release(); }, LESSON_MAX_MS);
    },
    bar: setBar,
    // ICE BACK IS SHOWN (Paul, 2026-12-21: "its also not very visible when getting life back from close calls and drifts"):
    // the bar glows and the share gained floats up over it, where the bar now ends.
    gain(ice, level) {
      float(Math.max(1, hpOf(ice)), level);
      track.classList.remove('en-gained');
      void track.offsetWidth;
      track.classList.add('en-gained');
    },
    drain: (on) => { if (on !== draining) root.classList.toggle('en-draining', (draining = on)); },
    holding: () => held,
    showResult: end.show,
    reset() {
      boosts = boostsNow();
      end.quiet(); // R on the end screen: its punches and coins must not sound over the new run
      document.body.classList.remove('en-over', 'en-teaching', 'en-calling');
      held = false;
      window.clearTimeout(timer);
      window.clearTimeout(callTimer);
      callEl.classList.remove('in', 'pop', 'out');
      lastMult = 0;
    },
  };
}
