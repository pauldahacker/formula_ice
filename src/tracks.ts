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
export const TRACKS: TrackDef[] = [
  {
    name: 'Try Not To Drift',
    url: 'maps/track2.json',
    authorTimeMs: 12000,
    medals: { bronze: 14000, silver: 13250, gold: 12500, ice: 11750 },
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
  {
    name: 'Try Not To Drift 2',
    url: 'maps/forkspike.json',
  },
  {
    name: 'Bumpy Slide',
    url: 'maps/bumpyride.json',
    medals: { bronze: 17000, silver: 16250, gold: 15500, ice: 14750 },
  },
];

// The chosen track from the ?track= URL param (set by the home page), or null
// when absent/invalid - in which case main shows the home/landing page.
export function selectedTrack(): TrackDef | null {
  const param = new URLSearchParams(location.search).get('track');
  return TRACKS.find((t) => t.url === param) ?? null;
}

const LAST_KEY = 'webcube.lastTrack';
const VISITED_KEY = 'webcube.visited';

// Where a brand-new visitor lands, skipping the menu entirely - the first thing
// they should meet is a track, not a track list. Icy Corners teaches the drift.
// Resolved against TRACKS so a renamed map falls back to the first track rather
// than redirecting to a dead ?track= param.
export function introTrack(): TrackDef {
  return TRACKS.find((t) => t.url === 'maps/firstreal.json') ?? TRACKS[0];
}

// True only for someone with no webcube data at all. The dedicated key stops the
// redirect firing twice; the broader sweep covers players who predate that key -
// existing itch users have records and settings but no VISITED_KEY, and bouncing
// them onto the intro track would be the opposite of an upgrade.
export function isFirstVisit(): boolean {
  try {
    if (localStorage.getItem(VISITED_KEY)) return false;
    for (let i = 0; i < localStorage.length; i++) {
      if (localStorage.key(i)?.startsWith('webcube.')) return false;
    }
    return true;
  } catch {
    return false; // no storage: never redirect, or we'd loop
  }
}

export function markVisited(): void {
  try {
    localStorage.setItem(VISITED_KEY, '1');
  } catch {
    // storage unavailable - isFirstVisit already refuses to redirect
  }
}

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

export function openTrack(url: string): void {
  try {
    localStorage.setItem(LAST_KEY, url);
  } catch {
    // the choice just won't be remembered
  }
  location.href = location.pathname + '?track=' + encodeURIComponent(url);
}
