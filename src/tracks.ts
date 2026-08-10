// The playable tracks, shown on the home page. Add an entry per map you author
// (closed-loop maps in public/maps). Rename freely. Bump `version` whenever a
// map's shape changes so its leaderboard starts fresh (must match tracks.version
// in the DB); defaults to 1.
// authorTimeMs is your own best on the map - it becomes the "ice" medal target
// and the fallback seed for bronze/silver/gold on boards too small to derive
// percentiles from. Update it whenever you beat yourself.
// `medals` overrides the derived targets entirely (see medals.ts). Author it once
// the track has a trainer, so the ladder can be placed relative to Professor Ice instead
// of to whoever happens to be on the board; leave it off to keep deriving.
export type TrackDef = {
  name: string;
  url: string;
  version?: number;
  authorTimeMs?: number;
  // `ice` is optional: a track without an author time simply shows three medals.
  medals?: { bronze: number; silver: number; gold: number; ice?: number };
};

// BRONZE IS THE TRAINER TIME. Beating Professor Ice is the first medal, exactly,
// on every track - so the ghost you race from your first lap is also the first
// thing you win. The ladder used to run the other way: bronze was authored 1.3s
// to 5.2s FASTER than that track's trainer, so every medal sat above a bar two
// thirds of finishers never cleared. Measured 2026-08-10, that ladder paid out
// to 11-17% of the players who set a time, and its top tier to 0.7-2.3%.
//
// Silver/gold/ice are placed at shares of each track's real distribution rather
// than by a flat multiplier, because the tracks don't spread the same way - Icy
// Corners loses 1.9s between bronze and silver where Bumpy Slide loses 0.65s.
// Targets, and what each earned on the board the day they were set:
//   bronze = the trainer      29-46%
//   silver ~ top 18%          16-20%
//   gold   ~ top 7%           6-8%
//   ice    ~ top 2%, or the author's own best where there is one    1-2%
// Re-derive them (scripts read scores directly) whenever a trainer is re-recorded
// or a map's shape changes - a stale bronze here silently re-locks the ladder.
// medalFor compares with <=, so a lap that ties the trainer takes bronze; the
// leaderboard's "beat the trainer" is strictly faster. A 1ms disagreement, left
// alone because the generous side of it is the right one for a first medal.
//
// Order is the menu AND the nextTrack chain, so it decides where a player who
// just finished their first lap is sent. Ranked by the share of starters who
// finish a lap: 80.8 / 80.5 / 68.3 / 62.0 / 58.4. Icy Corners used to be second
// and lost ~38% of its starters before a lap; Cold Cuts is a 36s lap and belongs
// last, whatever else changes.
export const TRACKS: TrackDef[] = [
  {
    name: 'Try Not To Drift',
    url: 'maps/track2.json',
    authorTimeMs: 12000,
    // trainer 15.600 - ice is the author time, which 1.3% of the board is under.
    medals: { bronze: 15600, silver: 14000, gold: 13250, ice: 12000 },
  },
  {
    name: 'Try Not To Drift 2',
    url: 'maps/forkspike.json',
    // trainer 15.809
    medals: { bronze: 15809, silver: 14750, gold: 13500, ice: 12250 },
  },
  {
    name: 'Bumpy Slide',
    url: 'maps/bumpyride.json',
    // trainer 18.400 - the tightest bronze of the five at 28.6%, because this is
    // also the track fewest starters finish a lap on. Ease the trainer here
    // before touching the ladder: the two move together by construction now.
    medals: { bronze: 18400, silver: 17750, gold: 16250, ice: 14750 },
  },
  {
    name: 'Icy Corners',
    url: 'maps/firstreal.json',
    // trainer 16.900
    medals: { bronze: 16900, silver: 15000, gold: 13500, ice: 12250 },
  },
  {
    name: 'Cold Cuts',
    url: 'maps/track3.json',
    // trainer 36.200
    medals: { bronze: 36200, silver: 32500, gold: 29750, ice: 26000 },
  },
];

// The chosen track from the ?track= URL param (set by the home page), or null
// when absent/invalid - in which case main shows the home/landing page.
export function selectedTrack(): TrackDef | null {
  const param = new URLSearchParams(location.search).get('track');
  return TRACKS.find((t) => t.url === param) ?? null;
}

const LAST_KEY = 'webcube.lastTrack';

// What the home page's PLAY button opens: where the player last raced, or the
// first track for a newcomer.
export function defaultTrack(): TrackDef {
  let url: string | null = null;
  try {
    url = localStorage.getItem(LAST_KEY);
  } catch {
    // storage unavailable - fall through to the first track
  }
  return TRACKS.find((t) => t.url === url) ?? TRACKS[0];
}

// The track after this one, wrapping at the end. 87% of players only ever drive
// the track they landed on, so "what's next" has to be a named place rather than
// a trip back to a menu they have no reason to open.
export function nextTrack(current: TrackDef): TrackDef {
  const i = TRACKS.findIndex((t) => t.url === current.url);
  return TRACKS[(i + 1) % TRACKS.length];
}

export function openTrack(url: string): void {
  try {
    localStorage.setItem(LAST_KEY, url);
  } catch {
    // the choice just won't be remembered
  }
  location.href = location.pathname + '?track=' + encodeURIComponent(url);
}
