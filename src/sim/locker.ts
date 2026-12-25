// THE LOCKER's rules, pure (Paul, 2026-12-17: the cube on the menu, "customizable with all
// items owned"). Items are bought with the stage road's cash (sim/stages.ts). IN SECTIONS,
// ONE WORN PER SECTION (Paul, 2026-12-21: "sides (butterfly wings, shark side fins, magic
// wand), tops (current hats + fairy hat + shark fin), and tails (shark tail, lizard tail,
// piggy tail), and trails"; he named no trail: the three here are mine). Then "2 more of each
// category you think i would like, maybe part of a set" (2026-12-22): the cat and the dragon,
// mine (render/gear.ts). Plain strings, no
// three: the shapes are render/hats.ts and render/gear.ts, the trails render/trailskins.ts.
// NO ITEM CARRIES AN EFFECT YET (his plan: some will, for the endless mode).
// PRICES: THE CHEAP ONES ARE PAUL'S (2026-12-22: "an object can be bought after most newcomers' first games"; the
// cheapest top 150, side 300, tail 250, trail 250, and straw 150, santa 300, cat ears 450, witch 650, whiskers 300,
// wand 450, shark fins 800, lizard 250, pig 450, wake 250). "Some skins must cost much more than other, like": his
// message stopped there, so the rest were my first guesses. FROM 650 UP THEY ROSE (2026-12-24, his: "make the prices higher
// for cosmetics? about proportional to how much we are affecting currency"): a close call and a drift pay more, which is
// about +10% to a newcomer's run and +30% to a good one, so under 500 nothing moved, 650 to 900 went up a fifth, the rest by 30%.
export type Slot = 'top' | 'side' | 'tail' | 'trail';
export const SLOTS: { slot: Slot; name: string; none: string }[] = [
  { slot: 'top', name: 'Tops', none: 'No hat' }, { slot: 'side', name: 'Sides', none: 'Nothing' },
  { slot: 'tail', name: 'Tails', none: 'No tail' }, { slot: 'trail', name: 'Trails', none: 'Plain trail' },
];
export type ItemId = 'straw' | 'witch' | 'santa' | 'fairy' | 'sharkfin' | 'catears' | 'horns' | 'jelly' | 'wings' | 'sharkfins' | 'wand' | 'whiskers' | 'dragonwings' | 'sharktail' | 'lizardtail' | 'pigtail' | 'cattail' | 'dragontail' | 'rainbow' | 'fairydust' | 'wake' | 'yarn' | 'fire';
export type Item = { id: ItemId; slot: Slot; name: string; price: number; /** Never sold, and not on the menu until it is owned: found (core/endlesssecret.ts). */ secret?: true };
export const ITEMS: Item[] = [
  { id: 'straw', slot: 'top', name: 'Straw hat', price: 150 },
  { id: 'witch', slot: 'top', name: 'Witch hat', price: 800 },
  { id: 'santa', slot: 'top', name: 'Santa hat', price: 300 },
  { id: 'fairy', slot: 'top', name: 'Fairy hat', price: 1450 },
  { id: 'sharkfin', slot: 'top', name: 'Shark fin', price: 1700 },
  { id: 'catears', slot: 'top', name: 'Cat ears', price: 450 },
  { id: 'horns', slot: 'top', name: 'Dragon horns', price: 1550 },
  { id: 'jelly', slot: 'top', name: 'Jellyfish', price: 0, secret: true },
  { id: 'wings', slot: 'side', name: 'Butterfly wings', price: 1550 },
  { id: 'sharkfins', slot: 'side', name: 'Shark side fins', price: 950 },
  { id: 'wand', slot: 'side', name: 'Magic wand', price: 450 },
  { id: 'whiskers', slot: 'side', name: 'Whiskers', price: 300 },
  { id: 'dragonwings', slot: 'side', name: 'Dragon wings', price: 1800 },
  { id: 'sharktail', slot: 'tail', name: 'Shark tail', price: 1300 },
  { id: 'lizardtail', slot: 'tail', name: 'Lizard tail', price: 250 },
  { id: 'pigtail', slot: 'tail', name: 'Piggy tail', price: 450 },
  { id: 'cattail', slot: 'tail', name: 'Cat tail', price: 850 },
  { id: 'dragontail', slot: 'tail', name: 'Dragon tail', price: 1450 },
  { id: 'rainbow', slot: 'trail', name: 'Rainbow trail', price: 1950 },
  { id: 'fairydust', slot: 'trail', name: 'Fairy dust trail', price: 1100 },
  { id: 'wake', slot: 'trail', name: 'Ocean wake trail', price: 250 },
  { id: 'yarn', slot: 'trail', name: 'Yarn trail', price: 950 },
  { id: 'fire', slot: 'trail', name: 'Fire trail', price: 1700 },
];
export type Worn = Partial<Record<Slot, ItemId>>;
export type Locker = { owned: ItemId[]; worn: Worn };
export const newLocker = (): Locker => ({ owned: [], worn: {} });
export const itemOf = (id: string): Item | null => ITEMS.find((i) => i.id === id) ?? null;
export const owns = (l: Locker, id: ItemId): boolean => l.owned.includes(id);

/** Buy and wear it. Null when it is already owned or the cash is short: nothing changes. */
export function buy(l: Locker, cash: number, id: ItemId): { locker: Locker; cash: number } | null {
  const item = itemOf(id);
  if (!item || item.secret || owns(l, id) || cash < item.price) return null;
  return { locker: { owned: [...l.owned, id], worn: { ...l.worn, [item.slot]: id } }, cash: cash - item.price };
}
/** A secret item, found: owned and worn. */
export const find = (l: Locker, id: ItemId): Locker => wear(owns(l, id) ? l : { ...l, owned: [...l.owned, id] }, id);
/** What a section shows: all that is sold, and the secrets already found. */
export const shownIn = (l: Locker, slot: Slot): Item[] => ITEMS.filter((i) => i.slot === slot && (!i.secret || owns(l, i.id)));
/** Wear an owned item in its section. Asking for one not owned changes nothing. */
export function wear(l: Locker, id: ItemId): Locker {
  const item = itemOf(id);
  return item && owns(l, id) ? { ...l, worn: { ...l.worn, [item.slot]: id } } : l;
}
/** Nothing worn in a section. */
export function bare(l: Locker, slot: Slot): Locker {
  const worn = { ...l.worn };
  delete worn[slot];
  return { ...l, worn };
}
/** A stored locker, read back: only what exists and is owned is kept. `hat` is the save from before the sections. */
export function readLocker(o: { owned?: unknown; worn?: unknown; hat?: unknown } | null): Locker {
  const l = newLocker();
  if (!o) return l;
  const owned = Array.isArray(o.owned) ? o.owned : [];
  l.owned = ITEMS.map((i) => i.id).filter((id) => owned.includes(id));
  const worn: Record<string, unknown> = { ...(typeof o.worn === 'object' && o.worn ? (o.worn as Record<string, unknown>) : {}), ...(typeof o.hat === 'string' ? { top: o.hat } : {}) };
  for (const { slot } of SLOTS) { const item = itemOf(String(worn[slot] ?? '')); if (item && item.slot === slot && l.owned.includes(item.id)) l.worn[slot] = item.id; }
  return l;
}
