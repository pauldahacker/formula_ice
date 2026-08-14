// Time and text formatting shared by the tiles and the boards. A leaf - no
// imports - so anything in ui/ can reach it without risking a cycle.

export function formatMs(ms: number): string {
  const total = Math.max(0, ms);
  const m = Math.floor(total / 60000);
  const s = Math.floor((total % 60000) / 1000);
  const millis = Math.floor(total % 1000);
  return `${m}:${s.toString().padStart(2, '0')}.${millis.toString().padStart(3, '0')}`;
}

// Times on the medal chips, compacted the way the pause panel's strip compacts
// them (formatTarget in ui.ts): four chips share the panel's width, which is
// 230px on a small embed, and "0:15.600" does not fit where "15.600" does. A
// minute or more keeps its minutes - those tracks exist.
export function formatChip(ms: number): string {
  const full = formatMs(ms);
  return full.startsWith('0:') ? full.slice(2) : full;
}

export function escapeHtml(s: string): string {
  const div = document.createElement('div');
  div.textContent = s;
  return div.innerHTML;
}

