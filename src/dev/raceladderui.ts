// The rating ladder's storage and drawing for race.html. Dev only. The rules
// live in sim/raceladder.ts; this is localStorage and DOM.
import { TIERS, points } from '../sim/raceladder';
import { createRankTile } from '../ui/ranktile';
import { iconArrowRight, iconLock } from '../ui/icons';
import type { Outcome } from '../sim/raceladder';
import { playSound, playSoundFor } from '../audio/oneshots';

// A NEW TIER TAKES THE CARD. The panel's "Promoted to" line was the only sign,
// and a line in a side panel reads as a stat, not a level. So the moment the
// points cross the boundary, the whole card is taken over: a cold flash, the
// new tier's name slammed in large in its own colour, shards of it breaking
// outward, and the refreeze sound - then it clears and the panel keeps the
// tier colour and a glow for as long as the card is up.
// How long the takeover has the screen. What follows it on the card (the new
// track line, below) waits on this same number.
const PROMOTION_MS = 3200;
function celebratePromotion(card: HTMLElement, panel: HTMLElement, tierName: string, tierCls: string): void {
  const burst = document.createElement('div');
  burst.className = `rl-promotion ${tierCls}`;
  const shards = Array.from({ length: 18 }, (_, i) => {
    const a = (i / 18) * Math.PI * 2;
    const r = 150 + (i % 3) * 45;
    return `<i style="--dx:${(Math.cos(a) * r).toFixed(0)}px;--dy:${(Math.sin(a) * r * 0.6).toFixed(0)}px;--rot:${(a * 57).toFixed(0)}deg"></i>`;
  }).join('');
  burst.innerHTML = `<div class="rl-flash"></div><div class="rl-shards">${shards}</div>` +
    `<div class="rl-ribbon"><span class="rl-kicker">promoted</span><span class="rl-tier">${tierName}</span></div>`;
  // On the result layer, not the card: the card is scaled to fit small windows,
  // and a transformed parent would shrink this full-screen moment with it.
  (card.parentElement ?? card).appendChild(burst);
  panel.classList.add('rl-glow');
  playSoundFor('freeze', 1400);
  window.setTimeout(() => playSound('gate'), 180);
  window.setTimeout(() => burst.classList.add('out'), 2600);
  window.setTimeout(() => burst.remove(), PROMOTION_MS);
}

export { loadLadder, saveLadder } from '../data/racemode';

// How many races get the end screen at its full, readable pace (see paintOutcome). The
// page holds the card back less after them too (race.ts).
export const FULL_SHOW_RACES = 5;
export const isBrief = (racesRun: number): boolean => racesRun > FULL_SHOW_RACES;

const tierClass = (rank: number) => `tier-${TIERS[rank].name.toLowerCase()}`;

// The result card's ladder panel: tier and points counting from the old rating
// to the new, the bar moving with them, a promotion or demotion line, and what
// this race did for the map chain.
export function paintOutcome(
  host: HTMLElement,
  o: Outcome | null,
  map: { nextName: string | null; nextOpen: boolean; /** The rank that opens the next track, said on the locked button. */ nextRank: string; /** How many tracks this race opened. */ unlocked: number; /** Where they finished, for the breakdown's first line. */ place: number; dnf: boolean },
  onNext: (() => void) | null
): (onActions?: () => void) => void {
  if (!o) {
    document.getElementById('rr-unlocked')?.setAttribute('hidden', ''); // nothing is won unrated
    document.getElementById('rr-next')?.setAttribute('hidden', '');
    host.className = '';
    host.innerHTML = `<div class="rl-note">unrated race (?p set)</div>`;
    document.getElementById('rr-won')?.replaceChildren();
    // Nothing to stage: the whole card at once.
    return (onActions) => {
      host.closest('.card')?.classList.add('show-rank', 'show-actions');
      onActions?.();
    };
  }
  host.className = tierClass(o.fromTier);
  // The menu's own rank tile (ui/ranktile.ts), arrows and all, so a rank looks
  // the same where you earn it as where you read it (Paul).
  const tile = createRankTile();
  tile.show(o.from, o.fromTier);
  host.innerHTML = o.medal
    ? `<div class="rl-medal"><span class="medal ${o.medal} earned"></span><span class="medal-line ${o.medal}">${o.medal} medal!</span></div>`
    : '';
  host.prepend(tile.el);
  // THE NEXT TRACK is one of the card's actions (race.html #rr-next), not part of
  // this panel: labelled by where it goes rather than by the track's name, which is
  // just a word until you know the game (Paul). Locked, it stays in its place,
  // greyed, saying what it needs. The button outlives the race, so its handler is
  // assigned, never added.
  const next = document.getElementById('rr-next') as HTMLButtonElement | null;
  if (next) {
    next.hidden = map.nextName === null;
    next.disabled = !map.nextOpen;
    // The arrow AFTER the words (New opponents has its loop before them): open, it
    // points on; locked, it is the padlock the menu's tiles wear.
    // ...and the track's name beside it on hover (race.html .rr-tip), where Race again says what it does.
    next.innerHTML =
      `<span class="rr-lbl">${map.nextOpen ? 'Next track' : `Next track: reach ${map.nextRank}`}</span>${map.nextOpen ? iconArrowRight : iconLock}` +
      (map.nextName ? `<span class="rr-tip">${map.nextName}</span>` : '');
    next.setAttribute('aria-label', map.nextName ? `Next track: ${map.nextName}` : 'Next track');
    next.onclick = map.nextOpen && onNext ? () => (next.blur(), onNext()) : null;
  }
  // TRACKS JUST OPENED (a new rank's) are said beside "Menu", pulsing: the menu is where a new track
  // is chosen, so the news belongs with the way there. A line, not a button. Hidden
  // here and shown by the sequence below, AFTER the promotion has had the screen
  // (Paul): up from the start, it was old news by the time the rank that won it
  // was announced.
  const won = document.getElementById('rr-unlocked');
  if (won) won.hidden = true;
  const wonLine = won?.querySelector('span');
  if (wonLine) wonLine.textContent = map.unlocked > 1 ? `${map.unlocked} new tracks unlocked!` : 'New track unlocked!';

  // THE END SCREEN IN THREE BEATS (Paul): everything at once was a card to be read;
  // in turn, each thing gets looked at.
  //   1. the result alone, centred: the finishing order, your row climbing into it,
  //      and under it what the race was worth (#rr-won);
  //   2. the board slides left as this panel comes in from the right (.show-rank),
  //      the number hands over to the tile, the bar goes green or red and runs, and a
  //      new rank comes AFTER the bar has been seen at its end - then the takeover,
  //      and the tile turns over behind its flash;
  //   3. the buttons (.show-actions), once the rank has settled - after the takeover,
  //      when there is one, along with the track it opened.
  // The page skips to 3 on a click (race.ts), and R restarts at any point.
  //
  // RETURNED, NOT STARTED. The card is held back two seconds after the line so the
  // finish shot plays on a clean screen (race.ts), and this used to start counting
  // at the line: the whole thing ran behind a hidden card, which then faded in on
  // a bar already full and a promotion already firing. Nobody ever saw it (Paul).
  // The page calls this when the card is actually up.
  const card = host.closest('.card') as HTMLElement | null;
  // WHERE THE ICICLES CAME FROM, ONE LINE AT A TIME (Paul). A win worth 174 said as
  // one number was a number to take on trust; said as the finish and then the margin,
  // each landing under the last with the same small pop, it is things the player did. The total comes last, and only when there was more
  // than one part to add up. The beat lasts as long as it has lines to show.
  const wonEl = document.getElementById('rr-won');
  const d = points(o.to) - points(o.from);
  const signed = (n: number) => `${n < 0 ? '-' : '+'}${Math.abs(n)}`;
  const place = (n: number) => (n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`);
  // BELOW THE PODIUM IN THE CLIMB NOTHING MOVES, and the line says what would have
  // (sim/raceladder.ts): "finished 4th" beside a zero is a verdict, "top 3 to advance"
  // is a target, and the button under it is the same race again.
  const parts: { n: number; label: string }[] = [{ n: d - o.bonus, label: map.dnf ? 'melted out' : `finished ${place(map.place)}` }];
  if (o.bonus > 0) parts.push({ n: o.bonus, label: 'winning margin' });
  if (o.retry) parts[0].label += ': top 3 to advance';
  const tone = (n: number) => (n > 0 ? 'up' : n < 0 ? 'down' : '');
  if (wonEl) {
    wonEl.className = '';
    wonEl.innerHTML =
      parts.map((p) => `<div class="rr-line ${tone(p.n)}"><b>${signed(p.n)}</b><span>${p.label}</span></div>`).join('') +
      (parts.length > 1 ? `<div class="rr-line rr-total ${tone(d)}"><b>${signed(d)}</b><span>icicles</span></div>` : '');
    if (parts.length === 1) wonEl.querySelector('.rr-line')?.classList.add('rr-total'); // one part: it IS the total
  }
  // ...AND THE SAME LINES STAY, SMALL, UNDER THE TILE (race.html .rl-receipt). The pops under
  // the board last as long as a moment should; nobody could finish reading four of them
  // (Paul), and the answer was not a longer end screen. The record waits in the panel.
  const receipt = document.createElement('div');
  receipt.className = 'rl-receipt';
  receipt.innerHTML =
    parts.map((p) => `<div class="${tone(p.n)}"><span>${p.label}</span><b>${signed(p.n)}</b></div>`).join('') +
    (parts.length > 1 ? `<div class="total ${tone(d)}"><span>this race</span><b>${signed(d)}</b></div>` : '');
  tile.el.after(receipt);
  const lines = wonEl ? [...wonEl.querySelectorAll<HTMLElement>('.rr-line')] : [];
  // THE FULL SHOW IS FOR THE FIRST FEW RACES, THEN IT GETS OUT OF THE WAY. Paced to be
  // read, the card took ~7.5s from the line to the buttons, every race, at the moment
  // the player decides whether to go again - fine while it is all new, a toll once it
  // is not. After FULL_SHOW_RACES the same beats play at a glance's pace (~4s): every
  // number still lands and the bar still runs, only faster. A PROMOTION ALWAYS GETS ITS
  // FULL TIME, whenever it comes: it is rare, and it is the payoff.
  const brief = isBrief(o.ladder.races);
  const WON_AT_MS = brief ? 450 : 800; // the climb up the board is 700, and overlaps when brief
  const LINE_MS = brief ? 170 : 480; // between one line landing and the next
  const READ_MS = brief ? 500 : 1100; // the last line, read, before the board moves
  const BOARD_MS = WON_AT_MS + LINE_MS * Math.max(0, lines.length - 1) + READ_MS;
  const SLIDE_MS = brief ? 380 : 520;
  const COUNT_MS = brief && !o.promoted ? 550 : 900;
  const BAR_HOLD_MS = 450; // a rank changing: always the full hold
  const SETTLE_MS = brief ? 250 : 700;
  return (onActions) => {
    const actions = () => {
      card?.classList.add('show-actions');
      onActions?.();
    };
    lines.forEach((line, i) => window.setTimeout(() => line.classList.add('on'), WON_AT_MS + LINE_MS * i));
    window.setTimeout(() => {
      card?.classList.add('show-rank');
      window.setTimeout(() => {
        tile.animate(o.from, o.to, () => {
          window.setTimeout(() => {
            host.className = tierClass(o.toTier); // before the takeover, which adds its glow to this
            // Not over a race they have already restarted into: the takeover is a sound as well.
            const up = !(host.closest('#race-result') as HTMLElement | null)?.hidden;
            if (o.promoted && card && up) celebratePromotion(card, host, o.promoted, tierClass(o.toTier));
            window.setTimeout(() => tile.settle(), o.promoted ? 250 : 0);
            // The takeover holds 2.6s and is gone by 3.2s (celebratePromotion): the buttons,
            // and the track it opened, are the next thing, once the screen is the card's again.
            window.setTimeout(() => {
              if (won && map.unlocked > 0) won.hidden = false;
              actions();
            }, o.promoted ? PROMOTION_MS : 0);
          }, o.promoted ? BAR_HOLD_MS : SETTLE_MS);
        }, { from: o.fromTier, to: o.toTier, ms: COUNT_MS });
      }, SLIDE_MS);
    }, BOARD_MS);
  };
}
