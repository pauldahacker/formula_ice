// The boot spinner in index.html. Its styles are inline in the HTML so it can
// show before any bundled CSS arrives; this removes it once whichever page won
// is actually on screen.
export function hideLoading() {
  const el = document.getElementById('loading');
  if (!el) return;
  el.classList.add('hidden');
  setTimeout(() => el.remove(), 500);
}
