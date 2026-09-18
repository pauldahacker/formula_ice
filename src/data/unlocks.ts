// Which tracks a player may open. The chain is TRACKS order: the first is always
// open, and each next one opens when the one before it has been MEDALLED - any
// tier, in either mode. Bronze in time trial is beating Professor Ice; bronze in
// survival is the first lap that asks something (tracks.ts). Either counts,
// because the unlock is about the world, not the mode, and a player who switches
// modes should not find the menu re-locked.
//
// Why a medal and not a lap (Paul, 2026-09-09): "get a medal and advance" is one
// loop, and the lap ladder already ends in the medal. The price, measured on
// CrazyGames: about half of first-track starters beat Professor Ice, a third on
// the later maps, against 57-80% who finish a lap. The next-goal line under the
// lap banner exists so the half who miss it know by how much.
//
// Nothing is stored for this. Medalled is read from the records that already
// exist (a saved best lap against the authored ladder, a survival best against
// the lap ladder), so every player who raced before the locks existed keeps what
// they earned, and a record that CrazyGames' account sync brings back unlocks
// with it. A track with its own medal is open regardless of the chain: locking a
// map someone holds a medal on is not a progression, it is a bug.
import { TRACKS } from './tracks';
import type { TrackDef } from './tracks';
import { loadRecord } from './records';
import { loadSurvivalBest } from './survivalrecords';
import { medalFor } from './medals';
import { survivalMedalFor, lapReached } from './survivalmedals';

export type Medalled = (url: string) => boolean;

// The real rule, over local storage. Both ladders are authored on every shipped
// track (tests check the pair), so no network is needed to answer.
export const trackMedalled: Medalled = (url) => {
  const t = TRACKS.find((x) => x.url === url);
  if (!t) return false;
  const rec = loadRecord(url);
  if (rec && t.medals && medalFor(rec.timeMs, t.medals) !== null) return true;
  const sv = loadSurvivalBest(url);
  return sv.metres > 0 && !!t.survivalMedals && survivalMedalFor(lapReached(sv.laps), t.survivalMedals) !== null;
};

// `?unlock=all` on a dev server opens everything, for driving a later map
// without earning it. Never in a build: the param is read only under DEV.
function devOpen(): boolean {
  if (!import.meta.env.DEV || typeof location === 'undefined') return false;
  try {
    return new URLSearchParams(location.search).get('unlock') === 'all';
  } catch {
    return false;
  }
}

// The track that has to be medalled before `track` opens, or null when it is
// open already. `medalled` is injectable so the rule can be tested without a DOM.
export function unlockGate(track: TrackDef, medalled: Medalled = trackMedalled): TrackDef | null {
  const i = TRACKS.findIndex((t) => t.url === track.url);
  if (i <= 0 || devOpen()) return null;
  if (medalled(track.url)) return null;
  const before = TRACKS[i - 1];
  return medalled(before.url) ? null : before;
}

export function isUnlocked(track: TrackDef, medalled: Medalled = trackMedalled): boolean {
  return unlockGate(track, medalled) === null;
}

// How many medals stand between the player and `track`: the unmedalled tracks
// before it in the chain. 0 when open. The tile prints it ("2 medals away"), so
// a locked map says what it costs rather than only that it is shut.
export function medalsAway(track: TrackDef, medalled: Medalled = trackMedalled): number {
  if (isUnlocked(track, medalled)) return 0;
  const i = TRACKS.findIndex((t) => t.url === track.url);
  return TRACKS.slice(0, i).filter((t) => !medalled(t.url)).length;
}

// The first unmedalled track in the chain: where the next medal has to come from.
export function nextToMedal(medalled: Medalled = trackMedalled): TrackDef {
  return TRACKS.find((t) => !medalled(t.url)) ?? TRACKS[TRACKS.length - 1];
}

export function unlockedCount(medalled: Medalled = trackMedalled): number {
  return TRACKS.filter((t) => isUnlocked(t, medalled)).length;
}
