// The boot spinner in index.html. Its styles are inline in the HTML so it can
// show before any bundled CSS arrives; this removes it once whichever page won
// is actually on screen.
export function hideLoading() {
  const el = document.getElementById('loading');
  if (!el) return;
  el.classList.add('hidden');
  setTimeout(() => el.remove(), 500);
}

// Boot failed: swap the spinner for a message instead of leaving it spinning
// forever. Styles are inline for the same reason the spinner's are - a failed
// boot may mean the bundled CSS never arrived either. The reload button is the
// honest offer: every observed cause (a stale deploy mid-rollout, a dropped
// connection, a flaky map fetch) is one a reload can actually fix - except a
// machine without WebGL, which gets told so instead.
export function showLoadFailure(message: string) {
  const el = document.getElementById('loading');
  if (!el) return;
  el.classList.remove('hidden');
  el.innerHTML = '';
  const box = document.createElement('div');
  box.style.cssText = 'text-align:center;color:#cfe6f5;font-family:system-ui,sans-serif;padding:0 24px;max-width:420px';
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
// spinner: new THREE.WebGLRenderer() throws on these machines.
export function webglAvailable(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return !!(canvas.getContext('webgl2') ?? canvas.getContext('webgl'));
  } catch {
    return false;
  }
}
