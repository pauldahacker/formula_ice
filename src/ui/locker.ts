// THE LOCKER ON THE MENU (sim/locker.ts): the cube in the middle of the menu, both modes,
// and to its left what it can wear (Paul, 2026-12-17): small dark squares of one size, each
// with its item pictured inside and its name on hover. IN SECTIONS (Paul, 2026-12-21: tops,
// sides, tails, trails; one worn in each): a row of tabs over the squares, one section shown
// at a time. An owned item is worn at a click; one not owned is greyed with its price, TRIED
// ON at a click (seeing it on your cube is the reason to want it) and an offer under the
// list (its price, big, over a big Buy) sells it; leaving the section without buying puts back what was worn there. A trail's
// square is a swatch of its colours, and the trail itself is drawn under the cube (render/menutrail.ts).
// THE CASH STANDS OVER THE LIST (Paul 2026-12-18), a coin and the number: it is what the list
// is bought with. The cube itself is drawn by the menu background behind this page
// (render/menucube.ts): `.locker-stage` is an empty box that marks where.
import { SLOTS, itemOf, owns, shownIn } from '../sim/locker';
import type { ItemId, Slot, Worn } from '../sim/locker';
import { loadLocker, wearItem, wearNothing, buyItem } from '../data/locker';
import { loadProgress } from '../data/stageprogress';
import { trailSwatch } from '../render/trailskins';
import { COIN } from './stagetext';
import { ENDLESS_OPEN } from '../data/mode';
import { playSound } from '../audio/oneshots';
import { reportBuy } from '../net/endlessevents';
import type { MenuBackground } from '../render/menubg';

export function createLocker(onSpent: () => void): { el: HTMLElement; attach(bg: MenuBackground): void } {
  const el = document.createElement('div');
  el.className = 'locker';
  el.innerHTML = `<div class="locker-stage"></div><div class="locker-bar"></div><div class="locker-items"><div class="locker-cash"></div><div class="locker-tabs">${SLOTS.map((s) => `<button class="locker-tab" data-slot="${s.slot}">${s.name}</button>`).join('')}</div><div class="locker-grid"></div><i class="locker-more"></i><div class="locker-offer idle"><div class="locker-worn"></div><div class="locker-price"></div><button class="ice-btn locker-buy" data-quiet>Buy</button></div></div>`;
  const q = <T extends HTMLElement>(s: string) => el.querySelector(s) as T;
  const stage = q('.locker-stage'), grid = q('.locker-grid'), cashEl = q('.locker-cash'), buy = q<HTMLButtonElement>('.locker-buy'), more = q('.locker-more'), offer = q('.locker-offer'), priceEl = q('.locker-price'), wornEl = q('.locker-worn');

  let tab: Slot = 'top';
  let shown: Worn = { ...loadLocker().worn }; // on the cube now: worn, and in the open section perhaps one being tried on
  let wear: ((worn: Worn) => void) | null = null;
  let ups: { paint(): void } | null = null; // endless's health bar under the cube (ui/lockerupgrade.ts), which is bought with the same coins
  let thumbs: Partial<Record<ItemId, string>> = {}; // until they are drawn, a square says its name
  const picture = (id: ItemId, name: string) => (itemOf(id)?.slot === 'trail' ? `<i class="locker-trail" style="background:${trailSwatch(id)}"></i>` : thumbs[id] ? `<img src="${thumbs[id]}" alt="" draggable="false">` : `<span>${name}</span>`);
  const square = (id: ItemId | null, name: string, price?: number) =>
    `<span class="locker-cell" data-name="${name}"><button class="ice-btn locker-sq${(shown[tab] ?? null) === id ? ' on' : ''}${price ? ' locked' : ''}" data-id="${id ?? ''}" aria-label="${name}">` +
    `${id === null ? '<i class="locker-none"></i>' : picture(id, name)}${price ? `<small>${price}${COIN}</small>` : ''}</button></span>`; // a price is a number and the coin, wherever it stands

  // How far down a phone's list is: a slim bar beside it, there only when some of it is out of sight.
  const scrolled = () => {
    const hidden = grid.scrollHeight - grid.clientHeight;
    more.classList.toggle('on', hidden > 2);
    more.style.setProperty('--size', String(grid.clientHeight / grid.scrollHeight));
    more.style.setProperty('--at', String(hidden > 2 ? grid.scrollTop / hidden : 0));
  };
  grid.addEventListener('scroll', scrolled, { passive: true });
  addEventListener('resize', scrolled);
  function paint() {
    const locker = loadLocker();
    const cash = loadProgress().cash;
    for (const b of el.querySelectorAll<HTMLElement>('.locker-tab')) b.classList.toggle('on', b.dataset.slot === tab);
    const sold = shownIn(locker, tab);
    grid.classList.toggle('nine', sold.length > 7); // the found hat makes a ninth square
    grid.innerHTML = square(null, SLOTS.find((s) => s.slot === tab)!.none) + sold.map((i) => square(i.id, i.name, owns(locker, i.id) ? undefined : i.price)).join('');
    const on = shown[tab], trying = on && !owns(locker, on) ? itemOf(on) : null;
    offer.classList.toggle('idle', !trying); // keeps its place: the list does not move when it shows
    if (grid.scrollHeight > grid.clientHeight + 1) grid.querySelector('.locker-sq.on')?.scrollIntoView({ block: 'nearest' }); // on a phone's shelf the list scrolls, and the offer takes its lowest row
    buy.disabled = !trying || cash < trying.price;
    cashEl.innerHTML = `${COIN}<b>${cash}</b>`;
    // THE OFFER (Paul, 2026-12-22: "most people also don't see the very small buy and price button... the buy box should
    // only show 'Buy', with the price in relatively big on top of it, written 500 <coin>"): the price, big, over a big Buy.
    priceEl.innerHTML = `${trying?.price ?? 0}${COIN}`; // never empty: the hidden offer keeps its full height, or the squares rose 27px when it showed (Paul 2026-12-22: "it pushes the cosmetics up")
    // With nothing to sell, a phone's shelf says what is worn there (Paul, 2026-12-25: the empty place under the squares was "a bit weird").
    const mine = itemOf(on ?? '');
    wornEl.innerHTML = mine ? `<b>${mine.name}</b><span>Wearing</span>` : '<span>Tap a skin to try it on</span>';
    priceEl.classList.toggle('short', !!trying && cash < trying.price);
    buy.title = trying && cash < trying.price ? `${trying.price - cash} more coins needed` : '';
    wear?.(shown);
    ups?.paint();
    scrolled();
  }
  el.addEventListener('click', (e) => {
    const t = (e.target as HTMLElement).closest('.locker-tab') as HTMLElement | null;
    if (t) {
      tab = t.dataset.slot as Slot;
      shown = { ...loadLocker().worn }; // what was only tried on in the section left behind comes off
      grid.scrollTop = 0;
      return paint();
    }
    const b = (e.target as HTMLElement).closest('.locker-sq') as HTMLElement | null;
    if (!b) return;
    const id = itemOf(b.dataset.id ?? '')?.id ?? null;
    if (id === null) wearNothing(tab);
    else if (owns(loadLocker(), id)) wearItem(id);
    shown = { ...loadLocker().worn, ...(id ? { [tab]: id } : {}) };
    paint();
  });
  buy.addEventListener('click', () => {
    const on = shown[tab];
    if (!on || !buyItem(on)) return;
    playSound('coinDrop'); // a coin dropped, INSTEAD of the button's click (`data-quiet`): Paul 2026-12-22, "coin-drop should be used when buying an object"
    reportBuy(on, itemOf(on)?.price ?? 0);
    onSpent();
    paint();
  });
  paint();
  // The health bar under the cube and its upgrade under the bar, on the endless menu, where the mode is open (ui/lockerupgrade.ts).
  if (ENDLESS_OPEN) void import('./lockerupgrade').then((m) => (ups = m.addIceBar(q('.locker-bar'), () => { onSpent(); paint(); })));
  return {
    el,
    attach(bg) {
      void Promise.all([import('../render/menucube'), import('../render/hatthumb')]).then(([m, t]) => {
        const cube = m.createMenuCube(stage);
        wear = cube.wear;
        bg.overlay(cube.draw);
        thumbs = t.gearThumbs();
        paint();
      });
    },
  };
}
