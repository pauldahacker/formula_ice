// TIME TRIAL'S ROAD ON THE MENU (Paul, 2026-12-17: "time trial should adopt the same menu
// now, with skin selection"): the six tracks in the band the stages have (ui/stagecards.ts),
// one in view, an arrow either side. What a tile used to carry is said here: the medals
// with their lap times, the best lap, the next medal, and for a locked track what opens it.
// The leaderboard panel beside it is still ui/trackpreview.ts, unchanged.
import { TRACKS, displayName } from '../data/tracks';
import { loadRecord } from '../data/records';
import { computeTargets, medalFor, MEDAL_ORDER } from '../data/medals';
import { unlockGate, isUnlocked, trackMedalled } from '../data/unlocks';
import { defaultTrack, openTrack } from '../data/trackselect';
import { y8Break } from '../net/y8ads';
import { formatMs } from './format';

export type RoadItem = { kicker: string; name: string; medals: string; goal: string; /** Endless's, where the panel on the right has no room. */ rank?: string; open: boolean; url: string; go(): void };
/** What the band shows, whichever mode it is in. */
export type Road = { length: number; start: number; dot(i: number): { done: boolean; locked: boolean }; item(i: number): RoadItem };

export function trackRoad(): Road {
  return {
    length: TRACKS.length,
    start: Math.max(0, TRACKS.findIndex((t) => t.url === defaultTrack().url)), // where they left off
    dot: (i) => ({ done: trackMedalled(TRACKS[i].url), locked: !isUnlocked(TRACKS[i]) }),
    item(i) {
      const track = TRACKS[i];
      const gate = unlockGate(track);
      const record = loadRecord(track.url);
      const targets = computeTargets([], track.authorTimeMs, track.medals);
      const tiers = targets ? MEDAL_ORDER.filter((t) => targets[t]) : [];
      const rank = record && targets ? MEDAL_ORDER.indexOf(medalFor(record.timeMs, targets) ?? ('' as never)) : -1;
      const next = tiers.find((t) => MEDAL_ORDER.indexOf(t) > rank);
      const medals = tiers
        .map((t) => `<div class="st-slot${MEDAL_ORDER.indexOf(t) <= rank ? ' won' : ''}"><span class="medal ${t}${MEDAL_ORDER.indexOf(t) <= rank ? ' earned' : ''}"></span><span class="st-what">${formatMs(targets![t]!)}</span></div>`)
        .join('');
      const goal = gate
        ? `Locked: win a medal on ${displayName(gate)}`
        : !record
          ? targets ? `Lap under ${formatMs(targets.bronze)} to win a medal` : 'Set a lap time'
          : `Best ${formatMs(record.timeMs)}. ${next ? `${next[0].toUpperCase()}${next.slice(1)} medal: under ${formatMs(targets![next]!)}` : 'Every medal won'}`;
      return { kicker: `Track ${i + 1} of ${TRACKS.length}`, name: displayName(track), medals, goal, open: !gate, url: track.url, go: () => void y8Break('start', 'play').then(() => openTrack(track.url)) };
    },
  };
}
