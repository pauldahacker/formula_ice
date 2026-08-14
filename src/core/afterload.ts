// Resolves once the page has finished loading, for work that must not compete
// with first paint. Not requestAnimationFrame (it runs BEFORE its own paint) and
// not requestIdleCallback (missing on older Safari - the phones this is for).
export function afterLoad(): Promise<void> {
  return new Promise((resolve) => {
    if (document.readyState === 'complete') setTimeout(resolve, 0);
    else addEventListener('load', () => setTimeout(resolve, 0), { once: true });
  });
}
