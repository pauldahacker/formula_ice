// The stage road's words, shared by the menu's stage cards and the race page, so a stage
// is described the same way where you pick it and where you race it (sim/stages.ts).
// No em dash anywhere in here: these are player-visible (CLAUDE.md, Style).
import { STAGES, iceRaceMs } from '../sim/stages';
import type { Medal } from '../sim/stages';
import { TRACKS } from '../data/tracks';

/** The cash coin, where the word "cash" was (scripts/makemedals.mjs draws it; `.coin` in style.css). */
export const COIN = '<i class="coin" role="img" aria-label="coins"></i>';
export const clockText = (ms: number): string => `${Math.floor(ms / 60000)}:${((ms % 60000) / 1000).toFixed(2).padStart(5, '0')}`;
/** What each medal asks for, under its icon. */
export const MEDAL_ASKS: Record<Medal, string> = { bronze: '3rd', silver: '2nd', gold: '1st', ice: 'ice time' };

/** The ice time of stage `stageNo` (1-based), or null on a track with no ice lap. */
export function iceTimeOf(stageNo: number): number | null {
  const stage = STAGES[stageNo - 1];
  const ice = TRACKS[stage.track].medals?.ice;
  return ice ? iceRaceMs(ice, stage.laps) : null;
}

/** The one thing to know before racing stage `stageNo`, given the best medal held on it. */
export function stageGoal(stageNo: number, best: Medal | null): string {
  const ice = iceTimeOf(stageNo);
  const firstMelt = STAGES.findIndex((s) => s.melt) === stageNo - 1;
  if (!best && firstMelt) return 'New: your cube MELTS. Grab snowflakes to refreeze!';
  if (!best) return stageNo < STAGES.length ? 'Finish in the top 3 to open the next stage' : 'The last stage. Finish in the top 3!';
  if (best === 'ice' || (best === 'gold' && !ice)) return 'Every medal won here. Race for coins!';
  return best === 'gold' ? `Win in under ${clockText(ice!)} for the ice medal` : 'Finish 1st for the gold medal';
}
