// Endless: HIGH SPEED ON THE SPEED GAUGE (sim/highspeed.ts). The game's own gauge (ui/ui.ts) is a three-quarter ring with
// the speed in its hole; here it reads to the run's ceiling instead of the game's top speed, and carries a MARK where
// high speed begins with "high speed" in the ring's gap. Under the mark the ring and the words are dim; at or over
// it they are full WHITE and the ring glows (it was green, which means health now). Dev only, like the mode. Styles: style.css (.en-fast*).
// It was the minimum speed's mark, in amber, for a day: that rule is gone (sim/highspeed.ts says why).
const START_DEG = 135, SWEEP_DEG = 270; // the ring's arc, clockwise from the lower left (ui/ui.ts `arc`)

export type EndlessGauge = { /** At high speed, or not. */ fast(on: boolean): void };

/** `top`: the speed that fills the ring; `at`: where high speed begins. */
export function createEndlessGauge(top: number, at: number): EndlessGauge {
  // Built at the first call, not here: the run is made before the game's HUD is (core/main.ts), so there is no gauge yet.
  let speed: HTMLElement | null = null, was: boolean | null = null;
  const build = () => {
    const el = document.querySelector('.speed') as HTMLElement | null, svg = el?.querySelector('svg');
    if (!el || !svg) return null;
    const mark = document.createElementNS('http://www.w3.org/2000/svg', 'line'), a = ((START_DEG + SWEEP_DEG * Math.min(1, at / top)) * Math.PI) / 180;
    mark.setAttribute('class', 'en-fast-mark');
    // Across the ring and a little past it either side (the ring is 20 wide on a radius of 30).
    for (const [k, r] of [['x1', 17], ['x2', 43]] as const) mark.setAttribute(k, String(50 + Math.cos(a) * r));
    for (const [k, r] of [['y1', 17], ['y2', 43]] as const) mark.setAttribute(k, String(50 + Math.sin(a) * r));
    svg.appendChild(mark);
    const label = document.createElement('div');
    label.className = 'en-fast-label';
    label.textContent = 'high speed';
    el.appendChild(label);
    return el;
  };
  return {
    fast(on) {
      if (on === was) return;
      speed ??= build();
      if (speed) speed.classList.toggle('en-fast', (was = on));
    },
  };
}
