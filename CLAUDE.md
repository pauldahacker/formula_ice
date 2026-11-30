# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

# Formula Ice

A browser ice-cube racing game with two modes off one codebase: **Time Trial**
(laps against the clock, ghosts, medals) and **Grand Prix** (three-lap races
against real players' recorded laps, where your cube melts, with a rank ladder).
Grand Prix is what the menu shows where Survival used to be; **Survival** (melt
management, a distance score, its own leaderboard) is still in the code and is
what Grand Prix is built on, but no menu leads to it any more. Three.js + TypeScript + Vite, no framework,
no UI library. Ships to CrazyGames (with their SDK) and to itch/Y8 (without it).
Leaderboards, ghosts and metrics run on Supabase.

```bash
npm run dev          # vite dev server
npm run build        # tsc && vite build      -> dist/        (CrazyGames, SDK included)
npm run zip:nosdk    # build + zip            -> dist-nosdk/  (itch/Y8, SDK stripped)
npm test             # headless checks, no framework, no new deps
npm run lint         # file/function size, with reasoned exemptions
npm run check        # lint + types + tests, i.e. what CI runs
```

CI (`.github/workflows/ci.yml`) runs lint, types, tests and both builds on push.
It deliberately does not deploy: shipping to CrazyGames is a manual upload, and
during Basic Launch each update starts a measurement window, so that should be a
decision rather than a side effect of merging.

## Layout

`src/` is grouped by what the code is FOR, not by what it is.

| folder | job |
|---|---|
| `core/` | boot, the game loop, shared constants, scalar helpers |
| `sim/` | deterministic simulation: physics, the road, lap validation |
| `render/` | everything three.js: cube, world, terrain, sky, effects, ghosts, camera |
| `ui/` | all DOM: HUD, menu, settings, minimap |
| `input/` | keyboard and touch, merged into one `moveInput` |
| `audio/` | music, sfx, and their prefs |
| `data/` | the track registry, records, preferences, the trainer asset loader |
| `net/` | Supabase: analytics, leaderboard, identity, playtime, the CrazyGames SDK seam |
| `dev/` | tooling, **not shipped - except Grand Prix's page** (`race.ts`, `raceladderui.ts`), which still lives here from its prototype days and IS a build input |

## Two modes, one entry point

`index.html` → `core/main.ts` runs **both** modes; which one is decided at runtime,
never at build time.

- **`src/data/mode.ts` is the single source of truth.** `currentMode()` resolves
  `?mode=` → `localStorage['webcube.mode']` → `'survival'`. Survival is the default
  for anyone who has never chosen, because CrazyGames measures average play time and
  only survival's retry loop has no natural stopping point — the reasoning is on
  `DEFAULT_MODE`. A stored `'trial'` still wins; it is a real choice, not an absence.
  `setMode()`
  writes storage *and* rewrites an existing `?mode=` via `history.replaceState`, so a
  deep-linked toggle isn't a no-op. `isTrial()` guards the time-trial paths.
- **`src/ui/modetoggle.ts`** is the home-page switch; `applyModeTheme()` toggles
  `body.survival-mode`, which drives the whole ember theme in `style.css`.
- **The survival rule lives in `src/sim/survival.ts`.** You melt continuously from the
  start (`MELT_FULL_S`); snowflakes on the road and the start/finish line refreeze you;
  each completed lap ramps the melt rate and re-lays a harder flake layout, up to the
  track's top medal rung. **Score is metres travelled; the medal is the lap you reached.**
  No time, no ghost, no rival.
- **Survival is a parallel stack, on purpose** — its own `survival_scores` table,
  `submit-survival` edge function, `net/survivalboard.ts`, `data/survivalmedals.ts`,
  `data/survivalrecords.ts` and the `ui/survival*.ts` files. It never reuses a
  time-trial write path, so a year of records is safe from any survival change. Removing
  survival is deleting those files, not untangling flags.
- `render/melt.ts` + `meltshape.ts`, `lava.ts`, `contrail.ts`, `aurora.ts` are the
  survival visuals and are **strictly cosmetic** — they never feed back into physics.

## Grand Prix

`race.html` -> `dev/race.ts` is a second page. It fetches a pack of opponents,
hands it to the game through a seam, and then imports `core/main.ts` **in survival
mode** - the same loop, physics, melt and flakes. `data/mode.ts` still says
`'survival'`; analytics says `'grandprix'` by looking at the page
(`net/analytics.ts`).

- **The seam is `sim/meltrace.ts` (`MeltRaceField`).** `race.ts` owns the numbers
  and the DOM (HUD, end screen); `main.ts` owns the loop and reads the field every
  step. It is null on `index.html`, so none of this runs there. `entries` is
  replaced, never mutated, to hand over a new pack: `main.ts` re-seats it on the
  next restart, reusing the ghost cubes. **There is no page reload between races**
  - there was, and it put a loading screen at the moment players decide to go again.
- **Opponents are time-trial laps** (`net/ghostfield.ts`), drawn in slices of lap
  time around a target pace, then CHOSEN ON RACE TIME (`sim/packpick.ts`, Paul
  2026-11-30): each slice keeps three usable laps and one cube is taken nearest each
  evenly spaced three-lap race. By lap time, packs at 300 icicles and below finished
  4-8s apart; by race time, 1-2s. The newcomer slow spread is 0.08 (was 0.2).
- **Laps 2 and 3 are DEALT** (`sim/racedirector.ts`, Paul 2026-11-30: "the leading
  cube should get overtaken"). Each cube kept its own flying lap, so the lap-1 leader won
  15 live packs of 15. Now each keeps its lap 1 and is dealt two different real flying
  laps from the ones the search downloaded (`FieldEntry.dealt`), so its finish lands on
  a target in an order that is not lap 1's: 3-6 pairs of ten change places and the lap-1
  leader is caught 4 races in 5. Losers fade on lap 3, gainers charge. No deal possible
  (a thin pool) and the pack races as recorded. Shipped first-race packs are not dealt. A pack is ALWAYS five: fast players' best laps are
  rolling-start laps, which used to be refused and left the top ranks with grids of
  3, 1 and 0. They are given a synthetic standing launch (`sim/racelaunch.ts`) and
  used as recorded for laps two and three. **Every cube on the grid has the same
  engine**: that launch follows `player.ts`'s own law (the push fades toward
  `MAX_SPEED`), and a ghost in a slot further back (`sim/racegrid.ts`) is its own
  recording from `back` metres behind, never slid forward to catch up. The first
  versions did neither and the pack out-dragged the player off the line; a test
  drives the real physics and holds the ghosts to it.
- **A race recording is lap 1 + flying laps + a cool-down lap, seams blended**
  (`sim/racelap.ts`). Ask `finishStep`, never `frames.length`, whether a ghost has
  finished. Frames a grid slot or a seam moved are put back on the road
  (`roadFollower`): they kept their recorded height and sank 3.4m on track2.
- **The economy is `sim/raceladder.ts` + `sim/racepace.ts`, all pure and tested.**
  Icicles (`rating` x 1000) are the visible ladder AND the pace of the pack you are
  given. TWO ZONES (Paul, 2026-09-21): **the climb** (Snowflake, Frost, Ice) - finish
  in the TOP THREE and Paul's by-rank table pays and the next pack is a little
  faster; finish lower, melt or quit and NOTHING is lost and the SAME pack is raced
  again (recordings drive the same race every time: a boss fight you can retry, with
  no search between attempts). **Ranked** (Glacier, Blizzard): the whole table,
  losses and all, a new pack every race. His reasoning: a rank you can lose asks a
  focus a two-minute web visit does not have, but with nothing at stake the top
  means nothing. It replaced a hidden Elo-style `pace` and a pull toward it - do not
  bring them back to fix inflation: icicles cannot rise above skill when you only
  climb by beating a pack drawn at them.
- **Nobody is walled**: every third miss on the run draws the next pack a step
  slower (`ease`, capped at 150 icicles, a step given back per podium), quietly. A
  new ladder starts with 50 of it, which is the measured newcomer first pack.
- **A rank, once reached, is never lost**: icicles stop at its line. There are no
  demotions; `DEMOTION_BUFFER` survives only as the server's tolerance for ladders
  stored under the old rule. Do not derive a rank from `rating` alone in UI: use
  `rankOf`.
- **No wall at the top, a fade.** Past the fastest pack (`PACK_CEILING`, 980) what a
  race PAYS fades to nothing over 400 icicles (`topTaper`); what it costs does not.
  The server said "at most 1000" in two places that refuse QUIETLY (the `gp_ladder`
  check and the events insert policy on `race_icicles`); 0051 lifts both.
- **The grid is measured from the player's spawn** (`sim/racegrid.ts` `slotFromSpawn`),
  not from a recording's first frame: a rolling lap begins wherever that player
  crossed the line, up to 9m to one side of the spawn and past it.
- **Each track opens on a WIN on the track before it** (`sim/racetracks.ts`, Paul
  2026-11-30), read off the ladder's best medal there; the first is open to anyone. It
  was races finished; a ladder stored under that rule keeps what it had (`opened`,
  counted once on load), so nobody loses a track.
- **Race flakes are a refill every few seconds, not four a lap** (`sim/raceflakes.ts`
  `rowFractions`, Paul 2026-11-27): the bar is seconds, so rows are spaced by seconds
  of a RACING lap (`RACE_PACE_MS`, each board's 22nd percentile; spaced on bronze,
  Bumpy Slide came out a fifth harder than the rest), the line counted as one. The
  spacing is the rank's (`meltrank.ts` `rowEveryS`): 3.0s in the climb, 3.6s from Ice,
  where the melt rate also rises (x1, x1.2, x1.4). Snowflake and Frost are 0.85 and
  0.93 (were 0.7 and 0.78; 8 of 86 newcomers melted in race one at the old rate),
  except a ladder's FIRST TWO RACES, which keep the old rate (`ruleForRank(rank, races)`).
  **A flake reaches 2/15 of the road it sits on** (`flakeReach`, never under 1.8m) and
  is drawn that much bigger, so a row covers ~80% of any road: at a fixed 1.8m a row
  was a gate on a 13m road and three dots on a 30m one. A row inside a fork is laid on
  EVERY branch (`acrossFork`); before, Snow Splits had half its rows on the road you
  did not take. `main.ts` re-lays the rows when the rank's spacing changes.
- **Two prompts in both modes** (`main.ts`): "press W to accelerate" on the controls
  plate (`ui.flashGoHint`, phase `go`) when the clock has run 1.5s with no forward
  input, and "Wrong way!" (`sim/wrongway.ts`, `ui.setWrongWay`) while VELOCITY, not
  the nose, runs against the road's tangent for 0.7s, never while reversing (velocity
  against the nose).
- **Who melts out of the pack is decided, not rolled** (`sim/packmelt.ts`): the two
  slowest at Snowflake, one at Frost, none above; everyone else is capped below 1.
  Ghosts are not charged for drifting - a recording cannot tell a drift from a wall
  scrape. For the player, drift melt is `isDrifting` (slide AND drift charge), never
  `isSliding`, which wall grinding also sets. The HUD bar uses the same test.
- **The rank board is a server copy, never read back into the game**
  (`net/gpboard.ts`, `ui/rankboard.ts`, table `gp_ladder`, function `submit-gp`). A
  failed submit costs a place on a board and nothing else. Time-trial players are
  SEEDED onto it by pace (`gp_seed_from_time_trial()`, re-runnable, deliberately
  not a trigger on `scores`); a veteran's first visit adopts their seeded PACE and
  starts their icicles at Frost. **`supabase/functions/_shared/gpcheck.ts` repeats
  the client's ladder constants** because it runs on the server; a test loads it
  and holds the two together. Change a rank line, the buffer or a payout cap and
  that test tells you to change both.
- **An applied migration that is edited afterwards does nothing, silently.** 0046
  grew its race columns and `v_races_daily` after it had been pushed, so the server
  never had them, every `race_finish`/`race_quit` was refused (42703) and analytics
  fails soft: no Grand Prix result was recorded until 0049 re-ran the missing half.
  When a view or column "should exist", ask the server, not the file.
- **Never edit a migration that has been applied.** `supabase migration list` and
  `supabase db push --dry-run` are read-only and say what the server has; a change
  to an applied file is a new file (0048 exists because 0047 was already pushed).
  Game functions deploy with `--no-verify-jwt`: the game calls them with the
  publishable key, not a login, and without the flag every call is a 401.
- **A first-time visitor skips the menu and starts in the first Grand Prix race**
  (`data/trackselect.ts` `dropsFirstVisit`, redirect in `core/boot.ts`): every
  device, every portal, CrazyGames included - Paul's explicit call, over the August
  history in that file's comments (both CrazyGames rejections followed an
  every-device drop onto the old survival start line). `dropsFirstVisit` is the one
  switch if a review turns on the first screen again, OR if the metrics page's "first ten
  seconds" says newcomers shown "Click to play" race clearly less often than the menu let
  them (`ui/focusgate.ts`: on a portal an unclicked iframe hears no keys, and the drop left
  nothing to click - 28% of dropped Y8 newcomers started a race before the gate existed); `vite.config.ts`'s preload
  condition mirrors it. Clear `webcube.lastTrack` to see the drop again.
- **The first race on each of the first two tracks ships with the game**
  (`net/starterpack.ts`, `public/packs/<slug>-newcomer.json`, made by
  `node scripts/makepack.mjs <index> <rate>` with the game's own search; each file
  carries the pack rate it was drawn at and is used only by a player arriving within
  `PACK_TOLERANCE` of it). The second track's pack exists because half the players
  stopped after race one, having pressed "Next track" into a page load and a search;
  the end screen prefetches it. A first visit used to load the menu page, hop to the race page
  and then search the leaderboard before building anything: 8-9s to a drivable grid
  on Y8, and a quarter of visits gone before it. A ladder with no race run yet, on the
  first track (decided from the ladder, never from a flag: a sessionStorage note
  left during the hop was lost by half of Y8's newcomers) skips the search AND the
  wait for a veteran's seed (it cannot be
  one; a portal login still can, so the seed is adopted late, before the first
  finish). The pack is for ONE version of the first track: bump the track and a test
  tells you to re-run the script; until then the game searches, as before.
- **Your own best run races in the pack** (`data/bestrun.ts`): the player's race is
  captured frame by frame (`raceRecorder`, `main.ts`), handed to the page two seconds
  past the line (`field.onRun`), kept per track when fastest, and from the next race
  seated as "your best" in place of the slowest drawn cube - never the leader (the
  rival's candidates ride on it), never the one set to melt out, placed whole by
  `placeRaceRecording`. `race_self` says it was seated.
- **The leader of a shipped pack is a RIVAL that answers the player's lap one**
  (`sim/rival.ts`): its lap 1 is a real FAST lap (`makepack.mjs --leader`, ~13.7s on
  track2: a good player has company from the lights), it ships with candidate flying
  laps on both sides of its own pace (`--rivals`, 12-21s), and half a second before its
  own line (`rivalStep`, where every variant is still the same frame) `main.ts` swaps
  its recording for the candidate that brings it home a hair (`HAIR`) behind the RACE
  the player's lap 1 predicts, its own lap 1 (on the race clock) counted: a newcomer
  who lost 5s in lap 1 gets a rival that eases off and is caught on lap 3; a fast
  player keeps a fast one. The first version answered with laps 2-3 alone from a slow
  lap 1, and a decent player raced alone (Paul, 2026-10-18). The candidate's
  opening is re-timed from the speed the cube has at the line by the launch law
  (`buildRaceRecording(..., matchSpeed)`), never played at a jump. Measured before it:
  27 of 35 newcomers won race one, the median by 13s. `race_rival` records the pick.
  **The two fastest cubes left racing CHASE** (Paul, 2026-11-29): they answer lap 1 the
  same way from the rival's pool (`CHASE`, 5% and 9% behind the predicted race, `answerOver`),
  so a newcomer wins with the pack a few seconds back; the fixed laps finished 15-30s
  out of sight. Picks are built at the pick, not at seating, and reset on a restart.
  `race_gap` measures it: your time minus the best other finisher's.
  **The predicted race is a measured curve, not 2.8 x lap 1** (Paul, 2026-11-09: lap 1
  is a standing start). Over 3,521 first sessions a 26s first lap is followed by 18s
  laps and a 36s one by 20s laps: `predictFlyingMs` is the lesser of 0.93 x lap 1 and a
  floor in units of the track's trainer lap (bronze), so a slow starter no longer gets a
  rival aimed 11s behind their real race. The packs carry candidates out to ~32s laps
  for it; a test asks the slowest to answer a 36s lap 1.
- **On a portal an unclicked iframe hears no keys** (`ui/focusgate.ts`): the game asks
  for the keyboard at load and, where the browser refuses, says "Click to play". A LIVE
  RACE PAUSES while the sign is up and resumes on the click (`keys-lost`/`keys-back`): a
  Y8 newcomer lost the keys 2s after GO and the race ran on without them. Focus taken
  by a frame inside our own page (Y8's SDK appends a hidden sign-in iframe) is blurred
  back at once (`focus_stolen`).
- **Grand Prix opens on a lobby, then counts itself in** (Paul 2026-09-30). The
  page boots at once onto the EMPTY track with the camera riding the trainer's lap
  (`render/lobbycam.ts`), the goal and the controls, and "Press any key to find a
  race" (`field.lobby`, `race.ts`). The seed and the pack are searched for behind
  it (they used to hold the loading screen). A key, click or tap seats the pack
  with a restart; the cubes arrive one by one, then 3, 2, 1, Slide! (`main.ts`,
  `field.onCountdown`), then the lap banner and lessons (`announceStart`). Restarts
  skip the lobby; "Next track" is a page load, so it shows it again. The count never
  runs while paused, hidden or behind the focus gate, which the lobby replaces on its
  own screen. Input held through the lights launches on the frame the pack leaves.
  Events: `race_boot` is the race page's code running (time_ms = ms since the page
  started; an `arrive` without it never finished downloading), `ready` is the LOBBY
  painted, `race_click` the key (time_ms = ms in the
  lobby), `race_grid` the pack seated (time_ms = ms of "Finding racers..."), `race_go`
  the lights out; `race_start` still means the first input. The dashboard's "first ten
  seconds" counts `race_click` as the click and sets AUTOMATED LOADS apart (two or more
  ten-second no-input visits within two minutes on one portal: Y8's crawler comes by
  one a minute).
- **The end screen's choice is tracked**: `race_again` (any restart from the finished
  card - button, R, pause panel), `race_next`, `race_menu`; whoever did none of them
  left. `grandprix.html` reads them as "What they did next". No migration: the events
  policy only bounds an event name's length.
- **Navigate to a FILE, never to a folder.** itch serves uploads from a storage
  bucket, where a URL ending in `/` is an object that does not exist (a 404, "Is
  this your bucket?") instead of the `index.html` a web server would answer with.
  `menuPath()` names `index.html`; every other navigation reuses the current page's
  own file name. It works on the dev server and on CrazyGames either way, so only
  the test, or an itch player, will tell you.
- **Real newcomer pace is measured, not guessed**: over 4,972 players on track2,
  the first lap ever has a median of 20.0s and the first three average 18.0s. The
  leaderboard holds BESTS and is the wrong source for anything about newcomers.
- **Dev previews** (DEV builds only, nothing saved): `race.html?icicles=N` sees the
  game from any rank, `&finish=1..6|melt` ends the race on the grid so the end
  screen can be looked at, `?ladder=reset` starts a newcomer, `?p=0.9` forces a
  pack pace (unrated). The end screen is staged (result, then rank, then buttons)
  and plays faster after a player's fifth race; a click skips it. Where the icicles
  came from pops under the board AND stays as a small receipt under the rank tile:
  the answer to "too fast to read" was a record that waits, not a longer sequence.

## dev/

`dev/` is a quarter of the source and, apart from Grand Prix's page (above), no
player ever runs it. `index.html` and `race.html` are the build inputs; `editor.html`, `metrics.html`, `survival.html` and `concept.html` are
served under `vite dev` but never bundled, and `cubeshot.ts` is gated behind `?cube=1`.
The metrics dashboard is three pages on a shared library: `overview.html`→`overview.ts`
(the CrazyGames scorecard on THEIR definitions, Grand Prix against time trial, portals,
the last visits), `metrics.html`→`metrics.ts` (time trial) and
`grandprix.html`→`grandprixmetrics.ts` (Grand Prix: THE FIRST TEN SECONDS - whether a
dropped newcomer starts a race, against the menu's measured 89% - the newcomer curve,
the end-screen choice by result, how races end, where icicles settle, recent players). The database
is the bottleneck: every view scans the event stream and the statement timeout is 8s,
so `metricslib.ts` queues queries three at a time and pages one at a time - asking
side by side is what made sections fail with 57014. Day-one return is counted in the
page from visits, not from `v_retention_by_mode`, which times out. `survival.html`→`survivalmetrics.ts` still works by URL and is out of the
nav, like the mode it measures. All are built from
`dev/metricslib.ts` (the PostgREST service-key fetch + chart/table primitives) and
`dev/metricsplayers.ts` (the shared players table). The **PROD-build throw lives in
`metricslib.ts`** — it holds `VITE_SUPABASE_SERVICE_KEY`, so the guard fires no matter
which page imports it. Skip `dev/` unless you are working on tooling.

## Invariants worth knowing before you edit

These are the things that are quietly load-bearing. Most were learned the hard way
and the reasoning is in comments at each site.

- **`sim/` does not import three.** `PlayerState` is plain numbers because a lap
  must be re-simulatable for leaderboard verification. `sim/track.ts` is the one
  exception (it uses `Vector3` for geometry). Do not put mesh code in `sim/`.
- **Only the physics may call `mapSystem.query()`.** It mutates a shared
  nearest-sample hint. Anything else walking the track wants `followTrackIndex`
  with its own local hint — see `render/ghost.ts` for the pattern.
- **`arcLength` restarts at zero on every path**, and `builtTrack.totalLength` is
  the FIRST PATH only — on `track6` that is 336 against a real lap of ~1650.
  Neither is a lap coordinate. Two of six maps fork.
- **`TRACKS` order is three things at once**: the menu grid, the `nextTrack` chain,
  and the sort order of every metrics report. Slot two is where every first-lap
  finisher is sent. Do not reorder casually.
- **Bronze IS the trainer time**, and it must equal the EASED time
  (`timeMs + trainerEaseMs`), which is what the ghost actually drives and what the
  player is asked for. A mismatch here silently re-locks the medal ladder; there is
  a test.
- **Ghost recordings have no timestamps.** Index is time: frame `i` is physics step
  `i` is `i/120`s. `trainer.rate` eases a trainer by *stretching playback*, not by
  editing the asset.
- **Lifetime hint prefs** (`hasDrifted`, `hasPaused`, `liftHintSeen`) mean you stop
  seeing onboarding after one session. `?hints=reset` in dev clears them.
- **Physics is a fixed 1/120s step** with an accumulator; rendering interpolates
  with `alpha`. Lap times are measured against a plane and carry a sub-step
  fraction, so they do not quantise to the timestep.
- **Survival laps are 0-based everywhere** — `SurvivalState`, `SurvivalBest`, the DB
  column, the submit body. The only place a lap becomes a *displayed* number is
  `lapReached()` in `data/survivalmedals.ts`. Do not add a second `+1`.
- **Metres decide the survival record; laps ride along.** The board sort, the local
  best and the edge-function comparison all compare metres, and they must agree — they
  duplicate the one rule on purpose. The survival board sorts `metres.desc`, inverted
  from time trial.
- **`events.time_ms` is overloaded**: milliseconds on `lap_finish`, **metres** on
  `survival_end`, a **displayed lap** on `survival_medal`, the **three-lap race
  time** on `race_finish` (null if the cube melted) and **ms into the race** on
  `race_quit` and `race_abandon`, **ms on the grid** on `grid_left`, **your time minus the best other finisher's** on `race_gap` (negative: you won), the **line** on
  `js_error` (whose `track_slug` is the error message, not a track), and the **ad's
  length** on `ad_end` (slug: the break's name). Every metrics view states
  which meaning it reads (migration 0042 header). Never mix them. The last four
  are from `net/blindspots.ts` and `net/y8ads.ts`.
- **Survival medal ladders live only in `data/tracks.ts`** (`survivalMedals?`), and
  `.ice` is the melt-ramp cap handed to `createSurvival`. A track with no ladder falls
  back to a geometric ceiling.

## Verifying a change

There is no test framework. CI runs the first two steps below on push; the other
two it cannot. In rough order of what catches what:

1. `npm run build` — runs `tsc` first, so type errors gate everything.
2. `npm test` — the silent-failure net. Roughly half is time trial (lap detection
   against all six recorded trainer laps, reverse and shortcut laps, two-lap counting,
   trainer easing, medal ladders, ghost codec), a quarter survival (ladders ascend,
   the melt cap, flake placement and refill, distance down every branch, survival lap
   counting) and the rest Grand Prix (the economy, held ranks, pace, pack melt, race
   recordings on all six tracks, and the server check against the client's rules). Read the header for measured coverage AND its known blind spot.
3. Drive it. `npm run dev`, then all six tracks, in both modes. **An agent in the
   browser pane cannot do this step**: the pane never fires `requestAnimationFrame`
   and freezes CSS animation, so the loop does not run. It can read state, measure
   layout and fire the dev seams (`window.__race`, `window.__ui`), which is how the
   Grand Prix UI was checked - but nothing there has been SEEN moving until a person
   drives it. Say so rather than implying otherwise. Anything visual — camera feel,
   layout, colour, whether a control is reachable by a thumb — is invisible to
   both of the above.
4. On a real phone. 44% of players are on touch and the emulator will not tell
   you how the joystick feels.

## Style

`npm run lint` enforces this, and the calibration is deliberate:

- **Files over 200 lines fail.** A file crossing 200 is almost always two jobs
  that drifted together. Opt out with `lint-exempt:size <reason>` — which prints
  on every run rather than going silent, so exemptions keep justifying themselves.
  Eight files currently take it; each says why in its first line.
- **Functions over 30 lines only warn**, with a hard failure at 250. At 30 the
  first run flagged 31 functions, nearly all cohesive constructors nobody intends
  to split, and a linter that fails on 31 things nobody will fix gets disabled in
  a week. `lint-exempt:fn` waives the hard limit; two functions take it.
- **Never use the em dash (—) in any player-visible text**: messages, banners,
  labels, HUD callouts, placeholders. Paul's explicit rule. Use a comma, colon,
  period, or plain hyphen instead ('-' for empty-value placeholders).

Cohesive linear code — `stepPlayer`'s six numbered stages, a geometry builder
filling one buffer — stays whole. Splitting it into helpers that pass state
around reads worse, and the linter is calibrated not to ask for it.

The long rationale comments are load-bearing documentation, not clutter. They
record what was measured and what was already tried and reverted. Move them with
their code.
