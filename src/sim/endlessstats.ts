// THE END OF AN ENDLESS RUN, AS NUMBERS TO DRAW (Paul, 2026-12-21: "visual stats of the last game, maybe as horizontal
// bars filling up more or less depending on the best score of the metric, focusing on cash [earned] for each, total
// cash earned, and points"). A row per thing that pays: the road, HIGH SPEED (the time spent at it: sim/highspeed.ts,
// 2026-12-22), the close calls, the drifts. Each has what was done, what it scored, the coins it paid, and a bar measured
// against the best ever done of it, and THE COINS TAKEN OFF THE ROAD (`grabbed` of them, worth
// `picked`: sim/endlesscoins.ts; the bar was taken out for an hour and he asked for it back). Pure, tested.
export type RunStats = { score: number; metres: number; closeCalls: number; drifts: number; closeWon: number; driftWon: number; fastS: number; fastMetres: number; fastWon: number; slowWon: number; picked: number; grabbed: number };
export type Bests = { score: number; metres: number; closeCalls: number; drifts: number; fastS: number; grabbed: number };
export const noBests = (): Bests => ({ score: 0, metres: 0, closeCalls: 0, drifts: 0, fastS: 0, grabbed: 0 });
export const BEST_KEYS = ['score', 'metres', 'closeCalls', 'drifts', 'fastS', 'grabbed'] as const;
const num = (n: number) => Math.round(n).toLocaleString('en-US');
/** A row's value in words: metres, a count, or minutes and seconds at high speed. */
export const shown = (id: Row['id'] | 'score', n: number): string => (id === 'fastS' ? `${Math.floor(Math.round(n) / 60)}:${String(Math.round(n) % 60).padStart(2, '0')}` : num(n) + (id === 'metres' ? ' m' : ''));

/** `fill`: the bar, 0 to 1. A best that was beaten fills it, and `mark` is where the old one stood on it. */
export type Bar = { value: number; best: number; fill: number; mark: number | null; isBest: boolean };
export function barOf(value: number, best: number): Bar {
  const isBest = value > best && value > 0;
  return { value, best, fill: value <= 0 ? 0 : isBest ? 1 : value / best, mark: isBest && best > 0 ? best / value : null, isBest };
}
/** `detail`: what stands on the bar, the points it scored or, for high speed, the road covered at it; nothing for coins, which score none. `coins`: for the road, what it pays at the slow rate; for high speed, what high speed ADDED. */
export type Row = Bar & { id: 'metres' | 'fastS' | 'closeCalls' | 'drifts' | 'grabbed'; name: string; points: number; detail: string; coins: number };

/** Whole numbers in the shares of `parts` that add up to `total` exactly: the largest remainders take what is left over. */
export function split(total: number, parts: number[]): number[] {
  const sum = parts.reduce((a, b) => a + b, 0);
  if (sum <= 0) return parts.map(() => 0);
  const exact = parts.map((p) => (total * p) / sum), out = exact.map(Math.floor);
  const order = exact.map((e, i) => [e - out[i], i]).sort((a, b) => b[0] - a[0]);
  for (let k = 0, left = total - out.reduce((a, b) => a + b, 0); k < left; k++) out[order[k % order.length][1]]++;
  return out;
}
/** The rows. `parts`: what each paid before rounding (sim/endlessperks.ts `coinParts`); `coins`, the run's, is shared between them by those. */
export function rowsOf(run: RunStats, bests: Bests, coins: number, parts: number[]): Row[] {
  const points = [Math.max(0, run.score - run.closeWon - run.driftWon), 0, run.closeWon, run.driftWon, 0]; // high speed scores nothing of its own: it is the road's points, paid in full instead of a fifth
  const paid = [...split(coins - run.picked, parts), run.picked]; // what was picked up is told apart, whole; the rows share what the score paid
  const row = (i: number, id: Row['id'], name: string): Row => ({ id, name, ...barOf(Math.round(run[id]), bests[id]), points: Math.round(points[i]), detail: id === 'fastS' ? `${num(run.fastMetres)} m` : id === 'grabbed' ? '' : `${num(points[i])} pts`, coins: paid[i] });
  return [row(0, 'metres', 'Distance'), row(1, 'fastS', 'High speed'), row(2, 'closeCalls', 'Close calls'), row(3, 'drifts', 'Drifts'), row(4, 'grabbed', 'Coins')];
}
/** The bests after this run: each is kept on its own, so a short run with many drifts still sets one. */
export function bestsAfter(run: RunStats, bests: Bests): Bests {
  const out = { ...bests };
  for (const k of BEST_KEYS) out[k] = Math.max(bests[k], Math.round(run[k]));
  return out;
}
