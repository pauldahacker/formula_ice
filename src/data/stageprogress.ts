// The stage road's save: the best medal on each stage, and the cash (sim/stages.ts).
// Its own key, beside the ladder's and never mixed with it: the ladder is to be hidden,
// then removed, and this must not care.
import { MEDALS, STAGES, newProgress, nextToPlay, stageOpen } from '../sim/stages';
import type { Medal, Progress } from '../sim/stages';
import { loadLadder, trackOpen } from './racemode';
import { TRACKS } from './tracks';

const KEY = 'webcube.stages';

export function loadProgress(): Progress {
  const p = newProgress();
  try {
    const o = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { medals?: unknown[]; cash?: unknown; times?: unknown[] } | null;
    if (!o) return p;
    // Read stage by stage: a table that grew or shrank since the save keeps what still fits.
    STAGES.forEach((_, i) => {
      const m = o.medals?.[i];
      if (MEDALS.includes(m as Medal)) p.medals[i] = m as Medal;
      const t = Number(o.times?.[i]);
      if (o.times?.[i] != null && Number.isFinite(t) && t > 0) p.times![i] = Math.round(t);
    });
    if (Number.isFinite(o.cash) && Number(o.cash) > 0) p.cash = Math.floor(Number(o.cash));
  } catch {
    // unreadable: a fresh road
  }
  return p;
}

export function saveProgress(p: Progress): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    // storage refused (private mode, a full quota): the race still counted on screen
  }
}

// DEV: `?coins=N` on any page sets the coins to N, once (Paul, 2026-12-21: "how to max out coins link"), to look at the locker and
// the endless upgrade with a full purse. It is taken out of the address so a reload does not set them again. Nothing else in the save moves.
if (import.meta.env.DEV && typeof location !== 'undefined') {
  const url = new URL(location.href), n = Number(url.searchParams.get('coins'));
  if (url.searchParams.has('coins') && Number.isFinite(n) && n >= 0) {
    saveProgress({ ...loadProgress(), cash: Math.floor(n) });
    url.searchParams.delete('coins');
    history.replaceState(null, '', url);
  }
}

// NOBODY LOSES A TRACK: a player from the rank ladder had tracks open there, and the road
// would lock them all again. So a stage is open by the road's own rule OR because its
// track was open on their ladder. No medal is invented for it: the stage is simply there.
export function roadOpen(i: number, p: Progress = loadProgress()): boolean {
  if (stageOpen(i, p)) return true;
  const ladder = loadLadder();
  return i < STAGES.length && ladder.races > 0 && trackOpen(STAGES[i].track, ladder);
}
/** The stage "play" means, 0-based: the first open one without a medal, else the furthest open. */
export const currentStage = (p: Progress = loadProgress()): number => nextToPlay(p, (i) => roadOpen(i, p));

/** The race page for stage `n` (1-based), beside whichever page this is. A FILE, never a folder (itch). */
export function stagePath(n: number): string {
  const dir = location.pathname.replace(/[^/]*$/, '');
  return `${dir}race.html?stage=${n}&track=${encodeURIComponent(TRACKS[STAGES[n - 1].track].url)}&mode=survival&unlock=all`;
}
