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
  // Seconds to add to the shipped trainer lap, in ms. The recording is replayed
  // that much slower (trainer.ts) and `bronze` below must match the eased time,
  // because beating Professor Ice IS bronze.
  trainerEaseMs?: number;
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
// Order is the menu, the nextTrack chain AND the metrics page's track tables
// (src/metrics.ts derives its sort from this array), so it decides both where a
// player who just finished their first lap is sent and the order every report
// reads in. The menu is a 3-wide grid, so index 3 is the first tile of row two.
//
// Ranked by the share of starters who finish a lap, with the two long laps last.
//
// Slot two decides most of this list's value: it is where nextTrack sends anyone
// who finishes a lap on Try Not To Drift, and that track alone has 4,577 of the
// ~8,000 starters in the game. Measured over the players who did move on from it,
// the second track they landed on is worth wildly different amounts:
//
//   Try Not To Drift 2   206 players   12.0 laps each
//   Icy Corners          193            5.4
//   Bumpy Slide           54            8.5
//   Cold Cuts             34            2.2
//
// So Try Not To Drift 2 holds slot two - twice Icy Corners, and it is 15.8s
// against slot one's 15.6s on a near-identical map, the smallest possible step for
// someone who has just finished their first lap ever. Bumpy Slide briefly had the
// slot by accident (it inherited it when Snow Splits moved out) and asks for a
// longer, bumpier lap at the exact moment a newcomer is deciding whether to carry
// on. Note the confound runs the safe way: TNTD2's sample took the default,
// Bumpy Slide's actively chose it from the menu - the more motivated group - and
// still drove fewer laps.
//
// Snow Splits is last until it has a board worth judging it on: 33.7s, no rivals
// and an interpolated ladder is the wrong thing to point the handoff at.
export const TRACKS: TrackDef[] = [
  {
    name: 'Try Not To Drift',
    url: 'maps/track2.json',
    authorTimeMs: 12000,
    // trainer 15.600 as driven, 17.600 as replayed.
    trainerEaseMs: 2000,
    medals: { bronze: 17600, silver: 14000, gold: 13250, ice: 12000 },
  },
  {
    name: 'Try Not To Drift 2',
    url: 'maps/forkspike.json',
    // trainer 15.809 as driven, 17.809 as replayed.
    trainerEaseMs: 2000,
    medals: { bronze: 17809, silver: 14750, gold: 13500, ice: 12250 },
  },
  {
    name: 'Bumpy Slide',
    url: 'maps/bumpyride.json',
    // trainer 18.400 as driven, 20.400 as replayed. This was the tightest gate of
    // the six - 29.2% - on the track fewest starters finish a lap on, which is
    // exactly the note the old comment here left: ease the trainer, and the
    // ladder follows by construction.
    trainerEaseMs: 2000,
    medals: { bronze: 20400, silver: 17750, gold: 16250, ice: 14750 },
  },
  {
    name: 'Icy Corners',
    url: 'maps/firstreal.json',
    // trainer 16.900 as driven, 18.900 as replayed.
    trainerEaseMs: 2000,
    medals: { bronze: 18900, silver: 15000, gold: 13500, ice: 12250 },
  },
  {
    name: 'Cold Cuts',
    url: 'maps/track3.json',
    // trainer 36.200 as driven, 38.200 as replayed.
    trainerEaseMs: 2000,
    medals: { bronze: 38200, silver: 32500, gold: 29750, ice: 26000 },
  },
  {
    // Named in the tracks table too (0023) - keep the two in step.
    name: 'Snow Splits',
    url: 'maps/track6.json',
    // trainer 33.703, and ice authored at a flat 25s.
    //
    // Silver and gold are the one pair on this page NOT placed against a real
    // distribution: the board is empty, so there are no percentiles to read. They
    // are interpolated between the two authored ends instead, on Cold Cuts' shape
    // - the only other long lap here - which spends its widest step on
    // bronze->silver and tightens after it: 3.203 / 2.750 / 2.750 against Cold
    // Cuts' 3.700 / 2.750 / 3.750.
    //
    // Sanity check on ice: 25s is 26% under this trainer, against 23% on Try Not
    // To Drift and 28% on Cold Cuts, so it asks about what the other top tiers
    // ask. Re-derive the middle two from the real board once it passes a few
    // hundred times - they are a placeholder shape, not a measurement.
    medals: { bronze: 33703, silver: 30500, gold: 27750, ice: 25000 },
  },
];
