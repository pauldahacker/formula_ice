// GRAND PRIX'S PANEL ON THE MENU (Paul, 2026-12-17): where time trial docks its leaderboard,
// Grand Prix says what you hold on the stage in view (the best medal, the best race time)
// and who you race there. It exists so RACE STANDS IN ONE PLACE IN BOTH MODES: with nothing
// here Race took this space in Grand Prix and jumped to the band on the switch to time trial.
// The racers are the stage's fixed pack (net/stagepack.ts fetchStageFields); their times are
// from the middle of the grid, so "you" is NOT ranked among them: a slot is worth 0.35s
// either way, and a list that put a gold medal second would be lying about one of the two.
import { STAGES } from '../sim/stages';
import { loadProgress } from '../data/stageprogress';
import { TRACKS, displayName } from '../data/tracks';
import { fetchStageFields } from '../net/stagepack';
import type { StageRacer } from '../net/stagepack';
import { rowHtml } from './boardhtml';
import { clockText } from './stagetext';
import { escapeHtml } from './format';

export function createStageBoard(): { el: HTMLElement; show(stage: number): void } {
  const el = document.createElement('div');
  el.className = 'track-overlay stage-board';
  const lb = document.createElement('div');
  lb.className = 'track-overlay-lb';
  el.append(lb);
  let fields: StageRacer[][] | null = null;
  let at = 0;
  const paint = () => {
    const p = loadProgress();
    const medal = p.medals[at];
    const best = p.times?.[at] ?? null;
    const racers = fields?.[at] ?? [];
    lb.innerHTML =
      `<div class="tov-title">${escapeHtml(displayName(TRACKS[STAGES[at].track]))}</div>` +
      `<div class="sb-best"><span class="medal ${medal ?? 'none'}${medal ? ' earned' : ''}"></span>` +
      `<span class="sb-medal">${medal ? `${medal[0].toUpperCase()}${medal.slice(1)} medal` : 'No medal'}</span>` +
      `<span class="sb-time"><small>your best</small>${best === null ? '-' : clockText(best)}</span></div>` +
      (racers.length ? `<div class="sb-head">Racers on this stage</div><div class="tov-rows" style="--lb-rank-w:2ch">${racers.map((r, i) => rowHtml(i + 1, r.name, clockText(r.ms), false)).join('')}</div>` : '');
  };
  void fetchStageFields().then((f) => {
    fields = f;
    paint();
  });
  return {
    el,
    show(stage) {
      at = Math.max(0, Math.min(STAGES.length - 1, stage));
      paint();
    },
  };
}
