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
import type { SurvivalBest } from '../data/survivalrecords';
import { escapeHtml } from './format';

// One row of the BROWSABLE field - the start-line and pause boards, which run on
// the same scroll window as the time-trial ones (rowwindow.ts) and so use its
// .lb-row markup: the window measures that class to size itself, and matching
// rows are what make the two modes' boards read as the same component. The
// tov-row fragments above stay as they are - they belong to the menu overlay.
// `metres` null is the player's own placeholder row, before they have a run.
export type SvBoardRow = {
  rank: number | null;
  name: string;
  metres: number | null;
  laps: number;
  isUser: boolean;
};

// The whole field as rows, ranked by position - the full fetch arrives in board
// order, so rank is the index and needs no standing round-trip. The player is
// appended last and unranked when the field does not hold them (no run, or an
// unsubmitted local best), same as fetchFullLeaderboard, so the own-row jump
// always has somewhere to land.
export function buildSurvivalRows(
  entries: SurvivalEntry[],
  myName: string,
  best: SurvivalBest | null
): SvBoardRow[] {
  const me = currentUserId();
  const rows: SvBoardRow[] = entries.map((e, i) => ({
    rank: i + 1,
    name: e.name,
    metres: e.metres,
    laps: e.laps,
    isUser: e.userId === me,
  }));
  if (!rows.some((r) => r.isUser))
    rows.push({
      rank: null,
      name: myName,
      metres: best && best.metres > 0 ? best.metres : null,
      laps: best?.laps ?? 0,
      isUser: true,
    });
  return rows;
}

// A slice of the field for the scroll window. `_offset` is part of the window's
// renderer contract; nothing here is clickable, so no row needs its absolute
// index the way the time-trial boards do. Own row only carries the tier tint,
// same single-row rule as everywhere else.
export function survivalLbRowsHtml(
  rows: SvBoardRow[],
  _offset: number,
  targets: SurvivalTargets | null
): string {
  return rows
    .map((r) => {
      const tier =
        r.isUser && r.metres !== null && targets ? survivalMedalFor(lapReached(r.laps), targets) : null;
      return (
        `<div class="lb-row${r.isUser ? ' me' : ''}">` +
        `<span class="lb-rank">${r.rank ?? '—'}</span>` +
        `<span class="lb-name">${escapeHtml(r.name)}</span>` +
        `<span class="lb-time${tier ? ` tier-${tier}` : ''}">` +
        `${r.metres === null ? '—' : `${r.metres} m`}</span></div>`
      );
    })
    .join('');
}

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
