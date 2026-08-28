// The drift-boost bar - a small green fill stuck to the cube's right side,
// positioned every frame from main.ts (updateBoostBar). No label: it sits ON
// the cube, so what it belongs to is never in question. Its own module, not
// part of the survival HUD: the drift mechanic is shared physics, so the bar
// shows in BOTH modes and must not ride the survival-only .sv layer.

export type BoostBar = {
  /** Glued to the cube each frame. `x`/`yCenter` are the cube's screen
   *  position (px); `h` is the cube's projected screen height (px) - the bar
   *  spans exactly the cube, so it shrinks as the cube melts or recedes;
   *  `frac` is 0..1 of full boost; `show` hides it when off-screen or the run
   *  is over. */
  set(x: number, yCenter: number, h: number, frac: number, show: boolean): void;
};

export function createBoostBar(): BoostBar {
  const el = document.createElement('div');
  el.className = 'boost-bar hidden';
  el.innerHTML = `<div class="boost-fill"></div>`;
  document.body.appendChild(el);
  const fill = el.querySelector('.boost-fill') as HTMLElement;

  return {
    set(x, yCenter, h, frac, show) {
      el.classList.toggle('hidden', !show);
      if (!show) return;
      el.style.height = h.toFixed(1) + 'px';
      el.style.transform = `translate3d(${x}px, ${yCenter - h / 2}px, 0)`;
      fill.style.height = (frac * 100).toFixed(1) + '%';
    },
  };
}
