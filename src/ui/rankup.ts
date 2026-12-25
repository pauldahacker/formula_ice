// THE RANK AT THE END OF AN ENDLESS RUN, beside the score that makes it (Paul, 2026-12-25: "add the rank to the end screen, with a
// very satisfying animation whenever a user reaches a new rank"). Its bar grows with the score's bar and lands with it. A NEW RANK:
// the old badge comes to the middle of the screen, shakes harder and harder, and the new one slams down through it in a flash, a
// ring and splinters of ice; it holds with its name, then flies to its place by the score. The other bars wait for it (UP_S), and
// nothing waits for the player: it takes no clicks, and Retry works all through. Two ranks at once is one show, of the last.
// Transforms and opacity only. Styles: style.css (.en-rank, .rk-up). Reduced motion: the new badge is simply there.
import { standingOf } from '../sim/endlessranks';
import { badge, rankChip } from './rankview';

/** How long a new rank holds the rest of the screen up, in seconds. */
export const UP_S = 2.5;
const SPLINTERS = 14;

/** `at`, `fill`: when the score's bar starts and how long it takes. `up`: there is a new rank to show. */
export function rankAtEnd(before: number, best: number, at: number, fill: number): { chip: string; show: string; up: boolean } {
  const old = standingOf(before), now = standingOf(best), up = now.index > old.index;
  const time = `--d:${at.toFixed(2)}s;--t:${fill}s;--up:${(at + fill + 0.1).toFixed(2)}s`;
  const chips = up ? rankChip(old, 'rk-chip was', old.share, 1) + rankChip(now, 'rk-chip is', 0) : rankChip(now, 'rk-chip', old.share);
  const splinters = Array.from({ length: SPLINTERS }, (_, i) => `<s style="--a:${Math.round((i * 360) / SPLINTERS + (i % 3) * 7)}deg;--far:${1 + (i % 4) * 0.22}"></s>`).join('');
  return {
    up,
    chip: `<div class="en-rank${up ? ' up' : ''}" style="${time}">${chips}</div>`,
    show: up ? `<div class="rk-up ${now.rank.id}" style="${time}"><u class="rk-shade"></u><u class="rk-rays"></u><small>New rank!</small><div class="rk-stage"><u class="rk-ring"></u>${splinters}${badge(old.rank.id, 'was')}${badge(now.rank.id, 'is')}<u class="rk-flash"></u></div><strong>${now.rank.name}</strong></div>` : '',
  };
}
/** Once it is on the page: where the new badge has to fly to. */
export function aimRankUp(root: HTMLElement): void {
  const big = root.querySelector<HTMLElement>('.rk-stage'), seat = root.querySelector<HTMLElement>('.rk-chip.is .rk-badge');
  if (!big || !seat) return;
  const a = big.getBoundingClientRect(), b = seat.getBoundingClientRect();
  big.style.setProperty('--fly', `translate(${(b.left + b.width / 2 - a.left - a.width / 2).toFixed(1)}px, ${(b.top + b.height / 2 - a.top - a.height / 2).toFixed(1)}px) scale(${(b.width / a.width).toFixed(3)})`);
}
