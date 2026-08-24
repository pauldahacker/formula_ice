// The survival board's fragments: its rows, the player's own pinned line and the
// lap ladder under them.
//
// Split from boardhtml.ts, which outgrew 200 lines holding both. What they share
// is rowHtml - rank, name, number, and a medal tint on your own line, which is
// the same three columns whichever mode fills them - so that stays there and is
// imported here. What differs is everything around it: metres instead of a time,
// a ladder counting laps, and no trainer row, because Professor Ice has never
// driven a survival run and there is no ghost for a survival player to chase.
import { currentUserId } from '../net/identity';
import { MEDAL_ORDER } from '../data/medals';
import type { SurvivalEntry } from '../net/survivalboard';
import { survivalMedalFor, lapReached } from '../data/survivalmedals';
import type { SurvivalTargets } from '../data/survivalmedals';
import { rowHtml } from './boardhtml';

export function survivalRowsHtml(rows: SurvivalEntry[], targets: SurvivalTargets | null): string {
  const me = currentUserId();
  const tierFor = (laps: number) => (targets ? survivalMedalFor(lapReached(laps), targets) : null);
  return rows
    .map((r, i) => {
      const isMe = r.userId === me;
      return rowHtml(i + 1, r.name, `${r.metres} m`, isMe, isMe ? tierFor(r.laps) : null);
    })
    .join('');
}

// The lap ladder as the panel's footer strip. Only the strip form: survival has
// no trainer row to stand in when the board is empty - Professor Ice has never
// driven a survival run - so the tall stacked variant above has nothing extra to
// say here, and the ladder reads the same under a board or over an empty one.
export function survivalLadderHtml(targets: SurvivalTargets | null, bestLaps: number | null): string {
  if (!targets) return '';
  const earned = bestLaps === null ? null : survivalMedalFor(lapReached(bestLaps), targets);
  const earnedRank = earned === null ? -1 : MEDAL_ORDER.indexOf(earned);
  const chips = MEDAL_ORDER.filter((t) => targets[t] !== undefined)
    .map((t) => {
      const won = MEDAL_ORDER.indexOf(t) <= earnedRank;
      return (
        `<span class="tov-chip${won ? ' won' : ''}">` +
        `<span class="medal ${t}${won ? ' earned' : ''}"></span>` +
        `<span class="tov-chip-time">Lap ${targets[t]}</span></span>`
      );
    })
    .join('');
  return `<div class="tov-ladder tov-footer tov-strip">${chips}</div>`;
}

export function survivalMineHtml(
  rows: SurvivalEntry[],
  mine: { rank: number; metres: number; laps: number; name: string } | null,
  targets: SurvivalTargets | null
): string {
  if (!mine) return '';
  const me = currentUserId();
  if (rows.some((r) => r.userId === me)) return ''; // already up there, in the top ten
  const tier = targets ? survivalMedalFor(lapReached(mine.laps), targets) : null;
  return (
    `<div class="tov-mine"><div class="tov-gap">···</div>` +
    `${rowHtml(mine.rank, mine.name, `${mine.metres} m`, true, tier)}</div>`
  );
}
