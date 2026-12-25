// The endless prototype's save: the best of each thing a run is measured by (sim/endlessstats.ts) and the ice bar's
// level (sim/endlessperks.ts). Its own key; the coins it earns and spends are the stage road's
// (data/stageprogress.ts), which are the hats' too. Local only, and DEV only like the mode: nothing here is sent anywhere.
import { cleanLevel, buyBar, shopNews, coinsFor, coinParts, boostsOf } from '../sim/endlessperks';
import type { Boosts } from '../sim/endlessperks';
import { noBests, bestsAfter, BEST_KEYS } from '../sim/endlessstats';
import type { Bests, RunStats } from '../sim/endlessstats';
import { loadProgress, saveProgress } from './stageprogress';
import { loadLocker } from './locker';
import { itemOf } from '../sim/locker';

const KEY = 'webcube.endless';
export type EndlessSave = { bests: Bests; bar: number };

export function loadEndless(): EndlessSave {
  let o: { bests?: Record<string, unknown>; bar?: unknown } | null = null;
  try { o = JSON.parse(localStorage.getItem(KEY) ?? 'null'); } catch { /* unreadable: a new save */ }
  const bests = noBests();
  for (const k of BEST_KEYS) if (Number.isFinite(Number(o?.bests?.[k]))) bests[k] = Math.max(0, Number(o?.bests?.[k]));
  return { bests, bar: cleanLevel(o?.bar) };
}
function save(s: EndlessSave): void {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage refused: it lasts the visit */ }
}
/** What the next run starts with: the bar bought, and (when cosmetics carry effects) what is worn. */
export const boostsNow = (): Boosts => boostsOf(loadEndless().bar);

/** `bests` are the ones the run was up against, before it. */
export type Paid = { coins: number; cash: number; bests: Bests; /** What each row paid, before rounding. */ parts: number[] };
/** A run has ended: its coins go to the wallet and each best it beat is kept. Call ONCE a run. */
export function bankRun(run: RunStats): Paid {
  const s = loadEndless(), p = loadProgress();
  const coins = coinsFor(run, boostsOf(s.bar));
  if (coins > 0) saveProgress({ ...p, cash: p.cash + coins });
  save({ ...s, bests: bestsAfter(run, s.bests) });
  return { coins, cash: p.cash + coins, bests: s.bests, parts: coinParts(run, boostsOf(s.bar)) };
}
/** A found hat was not bought: whoever has only that has still not seen the shop. */
export const shopIsNews = (): boolean => shopNews(loadEndless().bar, loadLocker().owned.filter((id) => !itemOf(id)?.secret).length, loadProgress().cash);
/** One level more of the ice bar, paid from the wallet. False when the cash is short or it is at its cap: nothing is written. */
export function buyBarLevel(): boolean {
  const s = loadEndless(), p = loadProgress();
  const done = buyBar(s.bar, p.cash);
  if (!done) return false;
  saveProgress({ ...p, cash: done.cash });
  save({ ...s, bar: done.level });
  return true;
}
