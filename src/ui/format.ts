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

// The HUD's own clock, and why there are two time formats here rather than one.
// formatMs above is for prose - a tile, a board row - where "5:30.123" reads
// naturally. formatTime pads the minutes to two digits because the HUD timer is
// rendered as one fixed-width cell PER CHARACTER (Rubik Maps has no tabular
// figures), and an unpadded minute would resize the whole readout every time the
// clock crossed ten minutes. Merging them would break one or the other.

export function formatTime(ms: number): string {
  const minutes = Math.floor(ms / 60000);
  const seconds = Math.floor((ms % 60000) / 1000);
  const millis = Math.floor(ms % 1000);
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}

// Medal targets drop an empty minutes field: four chips have to fit the board's
// width, and "13.500" is unambiguous for a lap time. Falls back to the full
// clock on a track long enough to pass a minute.
export function formatTarget(ms: number): string {
  const full = formatTime(ms);
  return full.startsWith('00:') ? full.slice(3) : full;
}

import { nextTarget } from '../data/medals';
import type { MedalTargets } from '../data/medals';

// "silver: 0.83s away" / "Professor Ice: 1.20s away" - the next unbeaten rung
// and the gap to it. Bronze IS Professor Ice's time (tracks.ts), so it is named
// rather than tiered; a player with no time yet is shown the target itself.
// Shared by the lap banner (main.ts hands it in) and the pause strip (ui.ts).
export function goalLine(bestMs: number | null, targets: MedalTargets): string | null {
  const next = nextTarget(bestMs, targets);
  if (!next) return null;
  const who = next.tier === 'bronze' ? 'Professor Ice' : `<b class="medal-line ${next.tier}">${next.tier}</b>`;
  return bestMs === null ? `${who}: beat ${formatTarget(next.ms)}` : `${who}: ${((bestMs - next.ms) / 1000).toFixed(2)}s away`;
}
