// The leaderboard fragments the home overlay renders: a row, the medal ladder,
// the list and your own pinned line. HTML strings rather than elements because
// the overlay replaces the whole block on every hover, so one innerHTML beats
// building and discarding dozens of nodes.
//
// Names come from the board, so everything user-supplied goes through escapeHtml.
import { currentUserId } from '../net/identity';
import { medalFor, MEDAL_ORDER } from '../data/medals';
import type { MedalTargets, MedalTier } from '../data/medals';
import { loadTrainer } from '../data/trainer';
import type { Trainer } from '../data/trainer';
import type { LeaderboardEntry } from '../net/leaderboard';
import { formatMs, formatChip, escapeHtml } from './format';

// Ditto for the trainer: the asset carries a whole ghost recording (20-40KB) and
// the menu wants two fields off it, so hovering a tile twice must not refetch.
const trainerCache = new Map<string, Promise<Trainer | null>>();

export function trainerFor(url: string): Promise<Trainer | null> {
  let pending = trainerCache.get(url);
  if (!pending) {
    pending = loadTrainer(url).catch(() => null);
    trainerCache.set(url, pending);
  }
  return pending;
}

// `tier` is only ever passed for the player's own row - see the tier-colour
// rules in style.css for why the colour doesn't run down the whole column.
// `value` arrives FORMATTED - a lap time from one board, a distance from the
// other. The row itself has no opinion about which: rank, name, number, and the
// medal tint on the player's own line are the same three columns either way.
export function rowHtml(
  rank: number,
  name: string,
  value: string,
  isMe: boolean,
  tier: MedalTier | null = null
): string {
  return (
    `<div class="tov-row${isMe ? ' me' : ''}"><span class="tov-rank">${rank}</span>` +
    `<span class="tov-name">${escapeHtml(name)}</span>` +
    `<span class="tov-time${tier ? ` tier-${tier}` : ''}">${value}</span></div>`
  );
}

// What there is to chase on this track, under the board when there is one and in
// place of it when there isn't. Everything here resolves offline, which is the
// point: an empty panel is the same hollowness that leaves a first-time player
// with nothing to aim at. Professor Ice leads while they are still the target;
// once the player has beaten the trainer that row is just clutter, so it goes.
export function ladderHtml(
  targets: MedalTargets | null,
  bestMs: number | null,
  trainer: { name: string; timeMs: number } | null,
  status: string | null,
  footer: boolean
): string {
  // Under a board, medals only: the board is already showing who to chase, and a
  // panel two tiles tall cannot hold ten legible rows plus five more underneath.
  // With no board, Professor Ice stands in as the one opponent there is.
  //
  // Hardest first, top to bottom: ice, gold, silver, bronze, then Professor Ice.
  // The board above this runs fastest-at-top, and the ladder used to run the
  // other way, so the panel held two columns of times reading in opposite
  // directions. Reversed, every time in the panel gets faster as the eye moves
  // up - and the trainer, whose time is slower than bronze by construction,
  // belongs at the bottom of that column rather than the top.
  const showTrainer = !footer && trainer !== null && (bestMs === null || bestMs >= trainer.timeMs);
  const note = status ? `<div class="tov-note">${status}</div>` : '';
  // Nothing authored to chase yet: the note alone, and nothing at all under a
  // board that's already showing times.
  if (!targets && !showTrainer) return note;
  const earned = targets && bestMs !== null ? medalFor(bestMs, targets) : null;
  const earnedRank = earned === null ? -1 : MEDAL_ORDER.indexOf(earned);

  // Under a board, the tiers go in one horizontal strip instead of four stacked
  // rows. Four rows cost 85px of a panel whose whole inner height is 261px at the
  // smallest size that still shows it - which is why the board could not fit its
  // ten rows AND the player's own row underneath them. The strip costs about 30px
  // and says the same thing: the chip carries the tier (its colour is the key the
  // rows above already use) and the time is what you are actually reading.
  // Slowest to fastest, left to right - the same order and the same object as the
  // pause panel's medal strip, so the two read as one component.
  if (footer && targets) {
    const chips = MEDAL_ORDER.filter((t) => targets[t])
      .map((t) => {
        const won = MEDAL_ORDER.indexOf(t) <= earnedRank;
        return (
          `<span class="tov-chip${won ? ' won' : ''}">` +
          `<span class="medal ${t}${won ? ' earned' : ''}"></span>` +
          `<span class="tov-chip-time">${formatChip(targets[t]!)}</span></span>`
        );
      })
      .join('');
    return `<div class="tov-ladder tov-footer tov-strip">${chips}</div>`;
  }

  const goals = targets
    ? // filter() already copied the array, so reversing it can't disturb the
      // canonical MEDAL_ORDER that every other medal strip reads.
      MEDAL_ORDER.filter((t) => targets[t])
        .reverse()
        .map(
          (t) =>
            `<div class="tov-row tov-goal${MEDAL_ORDER.indexOf(t) <= earnedRank ? ' won' : ''}">` +
            `<span class="medal ${t}${MEDAL_ORDER.indexOf(t) <= earnedRank ? ' earned' : ''}"></span>` +
            `<span class="tov-name">${t}</span>` +
            `<span class="tov-time">${formatMs(targets[t]!)}</span></div>`
        )
        .join('')
    : '';
  const gate = showTrainer
    ? `<div class="tov-row tov-goal tov-trainer"><span class="medal trainer"></span>` +
      `<span class="tov-name">${escapeHtml(trainer!.name)}</span>` +
      `<span class="tov-time">${formatMs(trainer!.timeMs)}</span></div>`
    : '';
  return `<div class="tov-ladder${footer ? ' tov-footer' : ''}">${goals}${gate}${note}</div>`;
}

// The top ten, and nothing else. Your own row (mineHtml) and the medal strip are
// both pinned outside the scroll box, so this list is free to scroll without
// taking either of them with it.
export function rowsHtml(rows: LeaderboardEntry[], targets: MedalTargets | null): string {
  const me = currentUserId();
  // The strip is right under this list, so the colour has its key on screen.
  const tierFor = (ms: number) => (targets ? medalFor(ms, targets) : null);
  return rows
    .map((r, i) => {
      const isMe = r.userId === me;
      return rowHtml(i + 1, r.name, formatMs(r.timeMs), isMe, isMe ? tierFor(r.timeMs) : null);
    })
    .join('');
}

// The player's own row, when they rank below the ten above it. Pinned outside the
// scroll box like the medal strip, and for the same reason: it is the one row in
// this panel that is about the person reading it, and on a short panel it was the
// first thing the ten rows pushed out of sight. The ··· stays as the marker that
// the ranks jump here rather than continuing.
export function mineHtml(
  rows: LeaderboardEntry[],
  mine: { rank: number; timeMs: number; name: string } | null,
  targets: MedalTargets | null
): string {
  if (!mine) return '';
  const me = currentUserId();
  if (rows.some((r) => r.userId === me)) return ''; // already up there, in the top ten
  const tier = targets ? medalFor(mine.timeMs, targets) : null;
  return (
    `<div class="tov-mine"><div class="tov-gap">···</div>` +
    `${rowHtml(mine.rank, mine.name, formatMs(mine.timeMs), true, tier)}</div>`
  );
}

