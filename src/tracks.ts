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

// Every ladder is authored so bronze sits a beat harder than that track's Professor Ice
// (15.158 / 15.383 / 34.217) - earning any medal always means you already beat
// the trainer. Ice needs an author time, so only track2 has one for now.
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
    medals: { bronze: 14000, silver: 13250, gold: 12500, ice: 11750 },
  },
  {
    name: 'Try Not To Drift 2',
    url: 'maps/forkspike.json',
    medals: { bronze: 14500, silver: 13750, gold: 13000, ice: 12250 },
  },
  {
    name: 'Bumpy Slide',
    url: 'maps/bumpyride.json',
    medals: { bronze: 17000, silver: 16250, gold: 15500, ice: 14750 },
  },
  {
    name: 'Icy Corners',
    url: 'maps/firstreal.json',
    medals: { bronze: 14500, silver: 13750, gold: 13000, ice: 12250 },
  },
  {
    name: 'Cold Cuts',
    url: 'maps/track3.json',
    medals: { bronze: 31000, silver: 29500, gold: 28000, ice: 26500},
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
