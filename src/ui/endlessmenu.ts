// ENDLESS ON THE HOME MENU (Paul, 2026-12-22: "add a section in the home menu for endless mode"): the band and the
// panel the other two modes have (ui/stagecards.ts, ui/stageboard.ts), saying what this mode has to say. There is one
// road, so the band has nothing to walk: where the medals stand it carries the best score and distance (Paul, 2026-12-24: the best high speed came out), and the
// panel on the right is the ranks (ui/rankview.ts), so Race stands where it does in the other modes.
// The wording and the choice of what to show are mine, not his.
import { loadEndless } from '../data/endlesssave';
import { endlessPath } from '../data/mode';
import { shown } from '../sim/endlessstats';
import { TRACKS } from '../data/tracks';
import { standingOf } from '../sim/endlessranks';
import { rankChip, rankLadder } from './rankview';
import type { Road } from './trackroad';

const ROWS: ['score' | 'metres', string][] = [['score', 'Score'], ['metres', 'Distance']];
const said = (id: 'score' | 'metres', n: number): string => (n > 0 ? shown(id, n) : '-');

/** The band's one card. The picture behind it is the first track's until the endless world has one of its own. */
export function endlessRoad(): Road {
  const bests = loadEndless().bests;
  return {
    length: 1,
    start: 0,
    dot: () => ({ done: bests.score > 0, locked: false }),
    item: () => ({
      kicker: '&nbsp;', // he took out "One road, no end" and the goal line under the bests. THEIR LINES ARE KEPT, EMPTY: without them the band was 38px shorter than time trial's, and Race moved when the mode was switched (Paul, 2026-12-24)
      name: 'Endless Road',
      medals: ROWS.map(([id, name]) => `<div class="st-slot won"><b class="st-stat">${said(id, bests[id])}</b><span class="st-what">best ${name.toLowerCase()}</span></div>`).join(''),
      goal: '&nbsp;',
      rank: rankChip(standingOf(bests.score)),
      open: true,
      url: TRACKS[0].url,
      go: () => (location.href = endlessPath()),
    }),
  };
}

/** The panel on the right: the ranks (ui/rankview.ts). It listed the five bests until 2026-12-25; the two that matter are in the band. */
export function createEndlessBoard(): { el: HTMLElement; paint(): void } {
  const el = document.createElement('div');
  el.className = 'track-overlay endless-board';
  const lb = document.createElement('div');
  lb.className = 'track-overlay-lb';
  el.append(lb);
  const paint = () => (lb.innerHTML = rankLadder(loadEndless().bests.score));
  paint();
  return { el, paint };
}
