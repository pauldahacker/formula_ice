// The boot screen (loading.html, written into the page itself): a still of the endless world, the cube drifting round an 8, and the title
// under it, filling with colour from left to right.
const FILL_S = 0.3; // the last stretch, once everything is ready

// The page's own script (loading.html): it had to run before this file could arrive.
declare global { interface Window { fillTo?: (share: number, seconds: number) => void; fillAt?: () => number; cubeGone?: () => void } }

/** The game is this far along (0..1): the word fills up to `share` over the next `seconds`, and never goes back. */
export function loadingAt(share: number, seconds = 1.2): void {
  window.fillTo?.(share, seconds);
}

/** This page hands over to another, whose own screen goes on from here. */
export function keepLoading(): void {
  try { sessionStorage.setItem('webcube.fill', String(window.fillAt?.() ?? 0)); } catch { /* it starts again */ }
}

/** Whichever page won is on screen: the word fills up, and the screen fades. */
export function hideLoading() {
  const el = document.getElementById('loading');
  if (!el) return;
  loadingAt(1, FILL_S);
  setTimeout(() => el.classList.add('hidden'), FILL_S * 1000);
  setTimeout(() => { el.remove(); window.cubeGone?.(); }, FILL_S * 1000 + 450);
}

// Boot failed: swap the title for a message instead of leaving it up
// forever. Styles are inline for the same reason the screen's are - a failed
// boot may mean the bundled CSS never arrived either. The reload button is the
// honest offer: every observed cause (a stale deploy mid-rollout, a dropped
// connection, a flaky map fetch) is one a reload can actually fix - except a
// machine without WebGL, which gets told so instead.
export function showLoadFailure(message: string) {
  const el = document.getElementById('loading');
  if (!el) return;
  el.classList.remove('hidden');
  window.cubeGone?.();
  el.innerHTML = '';
  const box = document.createElement('div');
  box.style.cssText = 'text-align:center;color:#cfe6f5;font-family:system-ui,sans-serif;padding:24px;max-width:420px;background:rgba(8,12,30,0.82)';
  const line = document.createElement('p');
  line.textContent = message;
  line.style.cssText = 'font-size:16px;line-height:1.5;margin:0 0 18px';
  const retry = document.createElement('button');
  retry.textContent = 'Reload';
  retry.style.cssText =
    'font:600 15px system-ui,sans-serif;color:#0a0716;background:#7fd0ff;border:0;border-radius:8px;padding:10px 26px;cursor:pointer';
  retry.addEventListener('click', () => location.reload());
  box.append(line, retry);
  el.appendChild(box);
}

// True when the browser can hand us a WebGL context at all. Checked before the
// renderer is built so the player without one gets a sentence, not a frozen
// screen: new THREE.WebGLRenderer() throws on these machines.
export function webglAvailable(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return !!(canvas.getContext('webgl2') ?? canvas.getContext('webgl'));
  } catch {
    return false;
  }
}
