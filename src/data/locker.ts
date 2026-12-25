// The locker's save (sim/locker.ts): what is owned and what is worn in each section. Its own
// key; the cash it spends is the stage road's (data/stageprogress.ts). Local only, like the road.
import { newLocker, buy, find, wear, bare, readLocker, itemOf } from '../sim/locker';
import type { ItemId, Locker, Slot, Worn } from '../sim/locker';
import { loadProgress, saveProgress } from './stageprogress';

const KEY = 'webcube.locker';

export function loadLocker(): Locker {
  try {
    return readLocker(JSON.parse(localStorage.getItem(KEY) ?? 'null'));
  } catch {
    return newLocker(); // unreadable: an empty locker
  }
}
function save(l: Locker): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(l));
  } catch {
    // storage refused: what is worn lasts the visit
  }
}
/** What to draw on the player's cube and behind it, in any mode. DEV: `?hat=`, `?side=`, `?tail=`, `?trail=` put on an item by its id without owning it (`none`: nothing). */
export function wornNow(): Worn {
  const worn = { ...loadLocker().worn };
  if (!import.meta.env.DEV) return worn;
  const params = new URLSearchParams(location.search);
  for (const [key, slot] of [['hat', 'top'], ['side', 'side'], ['tail', 'tail'], ['trail', 'trail']] as [string, Slot][]) {
    const v = params.get(key), item = itemOf(v ?? '');
    if (v === null) continue;
    if (item?.slot === slot) worn[slot] = item.id;
    else delete worn[slot];
  }
  return worn;
}
/** The hat on the player's cube, if any (the finish screen makes room for it). */
export const wornHat = (): ItemId | null => wornNow().top ?? null;
export function wearItem(id: ItemId): Locker {
  const l = wear(loadLocker(), id);
  save(l);
  return l;
}
export function wearNothing(slot: Slot): Locker {
  const l = bare(loadLocker(), slot);
  save(l);
  return l;
}
/** A secret item found (core/endlesssecret.ts): owned and worn from now on. True the first time. */
export function findItem(id: ItemId): boolean {
  const l = loadLocker(), first = !l.owned.includes(id);
  if (first) save(find(l, id));
  return first;
}
/** Spend the road's cash on it. False when the cash is short (or it is owned): nothing is written. */
export function buyItem(id: ItemId): boolean {
  const p = loadProgress();
  const done = buy(loadLocker(), p.cash, id);
  if (!done) return false;
  saveProgress({ ...p, cash: done.cash });
  save(done.locker);
  return true;
}
