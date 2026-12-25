// THE NOTCH, COUNTED ONCE. The page keeps clear of a phone's notch by what the browser reports (env(safe-area-inset-*)), and
// Safari reports it to a FRAME too, even one its own page has already moved off the notch: on itch, on Paul's iPhone 13 mini
// held sideways, the 712px frame gave up 50px a side again, and the column under the cube was too narrow for its button
// (2026-12-25). So the style reads --safe-l, --safe-r and --safe-b, and the two sides are nothing where the window is
// already narrower than the screen by as much as the notch takes.
let probe: HTMLElement | null = null;

function settle(): void {
  if (!probe) {
    probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding:0 env(safe-area-inset-right, 0px) 0 env(safe-area-inset-left, 0px)';
    document.body.append(probe);
  }
  const cs = getComputedStyle(probe);
  const sides = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
  // An iPhone's screen is the same two numbers whichever way it is held.
  const across = innerWidth > innerHeight ? Math.max(screen.width, screen.height) : Math.min(screen.width, screen.height);
  const clear = sides > 0 && innerWidth <= across - sides + 2;
  const root = document.documentElement;
  for (const side of ['--safe-l', '--safe-r']) clear ? root.style.setProperty(side, '0px') : root.style.removeProperty(side);
  // A portal lays its own button over a frame's bottom right corner (itch's full screen, 30px): Race stands clear of it.
  root.classList.toggle('framed', window.self !== window.top);
}

/** Once a page, before its first screen is built. */
export function watchSafeArea(): void {
  settle();
  // After a turn Safari gives the new size first and the new insets a moment later.
  addEventListener('resize', () => { settle(); setTimeout(settle, 350); });
}
