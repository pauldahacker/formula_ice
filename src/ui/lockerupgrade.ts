// THE ICE BAR ON THE MENU, UNDER THE CUBE, AND ITS UPGRADE UNDER THE BAR (Paul, 2026-12-22: "the ice bar should appear
// right underneath the ice cube, similar to how it is in-game, and the upgrade button should live under the bar, so that
// we can visibly understand what the ice bar upgrade upgrades before even buying it"). It is the one upgrade ("the ice
// bar as the only upgrade"). Rules: sim/endlessperks.ts; save: data/endlesssave.ts; bought with the hats' coins. DEV
// ONLY, like the endless mode it is for (ui/locker.ts loads it under import.meta.env.DEV), and shown on the ENDLESS
// menu only (style.css `body.endless-menu .locker-bar`): the bar means nothing in the two other modes.
// HISTORY, so it is not rebuilt: a tile under the skins headed "Upgrades (Endless Mode)" (his, 2026-12-21), then the
// bar big in the band with the tile still under the skins (my misreading of "in big... in the home menu").
// The bar lies in a well as long as it can ever be (+50%), a notch per hit it holds, as in a run. WHAT THE NEXT LEVEL
// ADDS LIGHTS UP IN THE WELL WHILE THE BUTTON IS HOVERED, and only then (it was also drawn striped at rest, mine; he:
// "i dont like the striped section that is constantly there... light up when hovering on upgrade is enough"). Bought, the bar GROWS from where it stood, flashes and throws sparks ("a growth animation with sparkles").
// IT IS "HEALTH", IN POINTS, AND THE BUTTON SAYS WHAT IT SELLS (Paul, 2026-12-23): a newcomer tried a skin on and pressed
// "Upgrade", right under the cube wearing it, to buy it; nor did they know what "Ice" was. "+30 Health" cannot be a skin's.
import { BAR_LEVELS, BAR_STEP, BAR_HP, barPrice, hpOf } from '../sim/endlessperks';
import { HITS } from '../sim/endless';
import { loadEndless, buyBarLevel } from '../data/endlesssave';
import { loadProgress } from '../data/stageprogress';
import { COIN } from './stagetext';
import { playSound } from '../audio/oneshots';
import { reportBuy } from '../net/endlessevents';

const share = (level: number): number => ((1 + BAR_STEP * level) / (1 + BAR_STEP * BAR_LEVELS)) * 100;

export function addIceBar(host: HTMLElement, onSpent: () => void): { paint(): void } {
  host.innerHTML = '<div class="em-ice"></div><button class="ice-btn locker-up-buy" data-quiet></button>';
  const bar = host.firstElementChild as HTMLElement, buy = host.lastElementChild as HTMLButtonElement;
  const paint = (from?: number) => {
    const level = loadEndless().bar, price = barPrice(level), cash = loadProgress().cash, max = 1 + BAR_STEP * level;
    const grew = from !== undefined && level > from;
    const notches = Array.from({ length: Math.ceil(max * HITS - 1e-9) - 1 }, (_, k) => `<u style="left:${((max - (k + 1) / HITS) / max) * 100}%"></u>`).join('');
    const sparks = grew ? Array.from({ length: 12 }, (_, k) => `<s style="--a:${k * 30 + 8}deg;--d:${(k % 4) * 50}ms;--r:${34 + (k % 3) * 14}px"></s>`).join('') : '';
    const next = price === null ? '' : `<i class="em-ice-next" style="left:${share(level)}%;width:${share(level + 1) - share(level)}%"></i>`;
    bar.className = 'em-ice' + (grew ? ' grew' : '');
    bar.innerHTML = `<span class="em-ice-name">Health</span><div class="em-ice-well">${next}<div class="em-ice-bar" style="--from:${share(from ?? level)}%;--to:${share(level)}%">${notches}${sparks}</div></div><b class="em-ice-pct">${hpOf(max)}</b>`;
    buy.disabled = price === null || cash < price;
    buy.innerHTML = price === null ? 'Max' : `+${BAR_HP} Health<span>${price}${COIN}</span>`;
    buy.setAttribute('aria-label', price === null ? 'Health is at its highest' : `${BAR_HP} more health: ${price} coins`);
    buy.title = price === null ? '' : cash < price ? `${price - cash} more coins needed` : `Your cube starts each Endless run with ${hpOf(max) + BAR_HP} health`;
  };
  buy.addEventListener('click', () => {
    const from = loadEndless().bar, price = barPrice(from) ?? 0;
    if (!buyBarLevel()) return;
    playSound('coinDrop'); // instead of the button's click, as a skin's Buy does
    reportBuy(`icebar${from + 1}`, price);
    onSpent(); // the cash over the list is the locker's to repaint (it repaints this too, plainly)
    paint(from); // and then the bar grows
  });
  paint();
  return { paint: () => paint() };
}
