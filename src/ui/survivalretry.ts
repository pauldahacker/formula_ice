// How the result screen is dismissed: any key, any tap, or the button.
//
// Its own module because it is a LATCH with three ways in and a set of rules
// about which of them may fire - arming, auto-repeat, the tile exemption, the
// one-shot spend - and survivalresult.ts is a panel that decides what the screen
// says. Nothing here knows what is on it.
export type RetryLatch = {
  /** Arms the screen. `onRetry` fires once, on the first qualifying input. */
  arm(onRetry: () => void): void;
  disarm(): void;
};

/** `retryEl` is the button; `exempt` are the controls that answer this screen
 *  their own way - the next-track tile, the way home - and so must not be eaten
 *  by the any-tap restart. */
export function createRetryLatch(retryEl: HTMLElement, exempt: HTMLElement[]): RetryLatch {
// Any key, any tap. A survival run is half a minute, so the restart loop IS
// the mode and a button is one more target to find before you can play again.
//
// ARMED LATE AND DEAF TO AUTO-REPEAT, both for the same reason: you were
// almost certainly still holding the accelerator at the moment you melted.
// Held keys arrive as repeats, which are ignored, so the screen you just
// earned survives long enough to be read and a FRESH press skips it.
const RETRY_ARM_MS = 600;
let armAt = 0;
let pending: (() => void) | null = null;

function fire(e?: Event) {
  if (e instanceof KeyboardEvent && e.repeat) return;
  // Typing is not a retry. The screen carries a name field now (the ask on the
  // result panel), and every letter of a nickname arrives here as a keydown.
  if (e instanceof KeyboardEvent && e.target instanceof HTMLInputElement) return;
  // A tap on the next-track tile, or on the way home, is a different answer to
  // the same screen and has its own handler. Without this the any-tap restart
  // claimed the pointerdown first and restarted the map you had just chosen to
  // leave - invisible, because the navigation follows on click, but it put the
  // old track back on its start line for the length of the page load.
  if (e instanceof PointerEvent && e.target instanceof Node) {
    const t = e.target;
    if (exempt.some((el) => el.contains(t))) return;
  }
  if (performance.now() < armAt) return;
  const go = pending;
  disarm();
  go?.();
}

function disarm() {
  pending = null;
  removeEventListener('keydown', fire);
  removeEventListener('pointerdown', fire);
}

  retryEl.onclick = () => fire();
  return {
    arm(onRetry) {
      pending = onRetry;
      armAt = performance.now() + RETRY_ARM_MS;
      addEventListener('keydown', fire);
      addEventListener('pointerdown', fire);
    },
    disarm,
  };
}
