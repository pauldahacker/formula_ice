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
npm run zip:y8       # Y8's own: their SDK and ads, endless + time trial, no Grand Prix -> dist-y8/, formula-ice-y8.zip
npm run zip:itch     # itch's own: endless + time trial, no Grand Prix -> dist-itch/, formula-ice-itch.zip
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
- **THE MENU HAS THREE MODES IN DEV BUILDS: Endless, Grand Prix, Time Trial** (Paul 2026-12-22: "add a section in
  the home menu for endless mode, add a third toggle before 'Grand Prix', endless should be the first mode newcomers
  visit i feel, so should appear first"). The game's `Mode` is still two: endless is survival underneath, so the MENU
  asks `menuMode()` (`data/mode.ts`; same key, same `?mode=`, where `endless` reads as survival to `currentMode()`).
  `ENDLESS_OPEN` (ON IN EVERY BUILD since 2026-12-22, it was DEV: see "Endless ships" below) is the one switch for the toggle; where open, endless is what someone who never chose sees.
  Its section is `ui/endlessmenu.ts`: one card in the band (best score and best distance where the medals stand, no kicker and no goal
  line: he took them out, but THEIR HEIGHT IS KEPT, so the band is as tall and Race stands still in all three modes: `--medal`) and a panel of five bests on the right. THE ICE BAR LIES UNDER THE CUBE AND ITS UPGRADE
  BUTTON UNDER THE BAR, on the endless menu only (`ui/lockerupgrade.ts`, `.locker-bar`; same day: "right underneath
  the ice cube, similar to how it is in-game, and the upgrade button should live under the bar, so that we can visibly
  understand what the ice bar upgrade upgrades before even buying it"; I had put the bar in the band and left the
  button under the skins, and he said I had not understood): a well as long as the bar can ever be, a notch per hit,
  WHAT THE NEXT LEVEL ADDS lit in the well ONLY while the button is hovered (a striped piece always there he refused), and bought, it GROWS
  from where it stood, flashes and throws sparks ("a growth animation with sparkles"). The "Upgrades (Endless Mode)"
  tile under the skins is gone, so the upgrade is not sold on the two other modes' menus. Where there is no height
  under the cube it gives way: the button BESIDE the bar on an upright phone under 700px tall, and on a window wider
  than tall under 980x700 the bar stands after the list, where the offer does, and yields to it; Race goes to `endlessPath()`, and an endless run's
  home buttons come back with `?mode=endless`. THE PICTURE BEHIND IT IS THE ENDLESS WORLD ITSELF (Paul 2026-12-22: "it
  should have its own, the endless world"; `menubg.ts` `buildEndless`, `ROAD_RIDE`): the camera rides one sequence, 6.5m over the road it is
  ON (13m straight back from the road point put it through the surface on both 37% descents; measured over the whole ride) and is put back.
  THE LOAD WAS THE WALL SCAN (same day: "the loading time for endless seems a bit long"): `markEdgesOnRoad` asked every sample about every
  other, 3.6s of it on 22,000 samples; it asks a grid now, same walls on every track (a test holds the written-out rule), and the road is built once,
  not twice. Production build: 2.8s to 0.85s, and 13s to 2.8s at a quarter of the CPU. THE FIRST-VISIT DROP GOES TO AN ENDLESS RUN WHERE THE MODE IS OPEN (`firstRunPath`, `boot.ts`; same day: "should bring me to a endless mode game"), and to Grand Prix stage one everywhere else; the production preload in `vite.config.ts` is untouched. ON THE SWITCH, ONLY THE LABEL UNDER THE CURSOR LIGHTS (all three did).
  **THE BAR IS HEALTH, IN POINTS** (Paul 2026-12-23, watching a newcomer: they did not know what "Ice" was, and pressed
  "Upgrade", under the cube wearing a skin they were trying on, to BUY THE SKIN; "change to 'Health' instead? and make a
  starting HP = 300, each upgrade adding 20 to HP maybe?"). `HP` 300 and `BAR_HP` 30 in `sim/endlessperks.ts`: a hit is 100, a
  close call gives 12 back, five levels are 450. It was 20 for an hour: past the first, no level bought another hit; he took 30. The button says "+30 Health". The rules still count
  in cubes (`state.ice`, 1 = 300) and the CSS still says `ice`. Grand Prix's own bar still reads "Ice": there it melts.
  **THE CUBE STANDS IN ONE PLACE IN ALL THREE MODES** (same day: it was higher and smaller on endless): the bar's room is kept
  in every mode, hidden outside endless, and no locker rule is by mode. **A TRAIL WORN OR TRIED ON IS DRAWN UNDER THE MENU'S
  CUBE** (`render/menutrail.ts`), curving away behind it, up and to the right (2026-12-24; it swept toward the viewer); fixed to the turning cube it was hidden half of the time.
  **THE PAUSE PANEL'S MENU BUTTON IS A SQUARE TO THE LEFT OF CONTINUE AND RESTART, as tall as the two** (same day, every mode;
  `.pause-acts`, sized by `--act-h`); the corner keeps settings alone. It must be on screen without a scroll at every size.
  **ITCH'S BUILD HAS NO GRAND PRIX** (Paul 2026-12-24: "a version of this to itch, perhaps only endless + time trial?"): `NO_GP=1`
  (`vite.config.ts`) builds no `race.html`, takes `packs/` out and sets `GRAND_PRIX_OPEN` false (`data/mode.ts`), which is what
  the menu asks; a browser that had chosen it lands on endless. The other builds are unchanged.
  **ENDLESS SHIPS** (Paul 2026-12-22: "yes start on that", to putting it in the production build with analytics, for
  a CrazyGames resubmission and Y8/itch first). `ENDLESS_OPEN = true` opens the toggle, the section, the ice bar, the
  first-visit drop and the mode (`main.ts`: `?endless=road`; `?endless=1`, the first prototype, stays a dev link);
  `vite.config.ts` repeats it as `DROP_TO_ENDLESS` (no Grand Prix pack preloaded for a visitor dropped into endless; a
  test holds the two together). The dev seam `window.__endless` does NOT ship. IT SENDS FOUR EVENTS
  (`net/endlessevents.ts`): `endless_end` (time_ms METRES; track_slug "<blade|abyss|wrongway> n<run of the visit> s<score>
  t<seconds> c<coins>"), `endless_jump` (slug the landing or `miss`, time_ms the lip, 1 or 2), `shop_buy` (slug the
  item or `icebar<level>`, time_ms the price); its funnel events (view_track, ready, race_start, pause_open) carry
  track_slug `endless`. `mode` STAYS `survival`: the events policy refuses any other word QUIETLY, so a new mode word
  is a migration that must be on the server before a build sends it. Proved on a KEYLESS production build (`NO_CG_SDK=1
  VITE_SUPABASE_URL= VITE_SUPABASE_PUBLISHABLE_KEY= npx vite build --outDir <scratch>`, served locally): a newcomer is
  dropped into a run, hits, ends, and the end screen pays. STILL OWED before a submission: the race music (`telio1`,
  a friend's, uses a famous sample: no rights), a phone pass or "desktop only", frame rate and load on a weak machine,
  and Grand Prix is still on the menu (he was thinking of removing it; hiding is `MENU_MODES`).
- **A PHONE ON ITS SIDE HAS ITS OWN MENU** (`style.css`, the last block of the menu's rules, `max-height: 520px` and wider
  than tall; Paul 2026-12-25, after Brawl Stars: "users have clumsy fingers, and hate small icons"). THE SHELF: dark and
  see-through down the right side from the window's top to the band, "a 3x2, scrollable grid": exactly two rows of three are
  seen at every height (`--row`), a thumb scrolls a row at a time, a slim bar says there is more (mine). THE ROW UNDER THEM IS
  NEVER EMPTY (he found it "a bit weird" that price and Buy came out of nothing): the offer, or the name of what is worn and
  "Wearing", or "Tap a skin to try it on". THE CUBE IS IN THE MIDDLE OF THE WINDOW, on top of its health and its upgrade, with
  all the height over the band. RACE AT THE BAND'S RIGHT END. THE MODES ARE BUTTONS, one over
  the other between settings and the band, left of the cube, the live one lit, bigger and TICKED (lit against dark alone did not say which was on), the
  other small and flat, and the one that lights up wobbles (`.mode-switch.swapped`; transforms alone, begun before the other world is
  built, or the build stops it dead). The coins beside settings. Everything pressed is 40px or more. Upright phones and desktops keep theirs.
- **ENDLESS HAS RANKS** (`sim/endlessranks.ts`, pure and tested; same day: "yes, build the ranks now with the rank bottom left"):
  Snowflake 0, Frost 5,000, Ice 15,000, Glacier 40,000, Avalanche 80,000, Blizzard 120,000, his lines, read off THE BEST SCORE: never lost, nothing saved,
  nothing sent, no board (he waits for real players' numbers). Drawn by `ui/rankview.ts`: the ladder in the panel on the right, in
  place of the five bests, or ALONE IN THE BAND where there is no panel (touch, 980px wide or less, a low window): its bottom left
  corner on a phone's side, the goal's empty lines upright. BADGES (`scripts/makeranks.mjs`, `.rk-badge`; `.rank-badge` is Grand
  Prix's) are his pick over five rounds: the FIRST is already a star with four icicles rising from behind it, and a rank gets better by
  colour, points and light, NOT by more icicles ("way too messy"); none point down; silver star, blue star, purple icicles, purple
  star with white points, blue star in silver with white points (Avalanche), and Blizzard alone has GOLD (the star's border and the points) and a fifth icicle; never pale. NO SUMS ("for people who dont like maths
  doesnt really make sense"): never "27,600 to Blizzard" but "Blizzard at 120,000", and in the panel the best score over it ("92,400 /
  120,000"); the bar is that same fraction. Ranks behind you are ticked in green. ON THE END SCREEN it stands beside the score
  (`ui/rankup.ts`; under it on an upright phone), and A NEW RANK IS SHOWN as the score lands: the old badge shakes, the new one slams
  through it, holds with its name and flies to its place, 2.5s that the other bars wait for and Retry does not. Its sound is the
  gate's chime (mine). screencheck's end run earns a rank.
- **"RESTART FROM" IS IN THE SETTINGS OF TIME TRIAL ALONE** (same day), under "Time Trial"; the modes' lines on the menu are his:
  "How far can you go?" and "How fast can you go?".
- **THE NOTCH IS COUNTED ONCE** (`ui/safearea.ts`; same day, his iPhone 13 mini on itch: the upgrade's words did not fit its button).
  Safari tells a FRAME about the notch though itch's page has already moved it clear, so 50px a side came off twice. Style reads
  `--safe-l/-r/-b`, never `env(safe-area-inset-*)` (a test). His phone's frame is 712x292 of an 812x375 screen, and screencheck has it,
  notch and home bar on. On a low window the tabs and the offer's row give way to the squares; the upgrade's words are sized by
  their column (`cqw`). In a frame Race stands 24px clear of the corner, where itch lays its own full screen button, which does
  nothing on an iPhone (Safari has no full screen for a page there).
- **THE BAND IS DARK WITH A THIN ICE LINE ON TOP**, every menu, every size (`--band` in `style.css`; his pick, same day). It was
  Egyptian blue for an evening: his idea to part it from the skins' panel; the line does that and leaves Race the brightest thing.
- **"TRACK 1 OF 6" STANDS OVER THE BAND, UNDER THE CUBE**, its dots under it (same day; it was the band's first line).
- **THE LOADING SCREEN IS A STILL OF THE ENDLESS WORLD** (the aurora spiral, Paul 2026-12-25, picked from a moving page) with the
  game's cube, small, drifting round an 8 in the bottom right corner (the ribbon of Hong Kong's Octopus card, his idea; the trail is
  ice, those colours are a company's mark) and the title under it, filling from left to right. It is not on the menu. `core/loading.html`,
  written into both pages by `vite.config.ts` `loadingScreen` with its pictures inside (+127 kB zipped). THE CUBE IS DRAWN BY A WORKER
  (`core/loadingcube.js`, on a canvas of its own thread; the page draws it where there is none): the page is frozen while the road is
  built. Measured on real loads in Chrome: never still for more than 0.1s, 0.3s at a quarter of the CPU; NOT SEEN ON AN IPHONE. Its poses
  are drawn by the game: `node scripts/makeloading.mjs`, again if the cube's look changes. `core/loading.ts` `loadingAt(share, seconds)`
  moves the title; it is two transforms; WHERE THE WORD IS comes from the clock (`fillAt`): the style is stale after a freeze and the fill slipped back. A FIRST VISIT TO ENDLESS NO LONGER HOPS PAGES (`boot.ts` `becomes`: the address changes, the boot goes on), so it sends one `arrive`, not two. The privacy link is under settings.
- **THE BUILD'S CSS CAN DIFFER FROM LOCALHOST'S**: the minifier wraps a selector list holding `:has()` in `:is()`, which makes
  all of it as strong as the strongest. A selector with `:has()` stands alone (a test); look at a keyless build before a zip.
- **A PAUSE ON A PHONE'S SIDE IS TWO COLUMNS IN ENDLESS** (same day: "continue, restart and home button are cut off"): the run on the
  left, the buttons beside it, one under the other under 700px wide; the other modes' three stand in one row under 330px tall. The
  screen check had passed it: what a panel scrolls away was "not a fault". The panels' own buttons are now measured unclipped
  (`OUT OF REACH`), and 740x280 and 812x331 (a phone in an app's browser) are among its touch sizes. THE END SCREEN HAS NO HEADLINE AND NO PAUSE BUTTON.
- **GRAND PRIX IS OFF THE DEV MENU TOO** (same day: "hide grand prix for me now too on localhost"); `GP=1 npm run dev` shows it,
  and `GP=1 node scripts/screencheck.mjs` checks its menu. The CrazyGames and Y8 BUILDS still have it: his call, not made.
- **`src/ui/modetoggle.ts`** is the home-page switch (a click on a label goes there; on the lit one, to the next); `applyModeTheme()` toggles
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
- **Tracks open on RANKS** (`sim/racetracks.ts` `TRACK_RANK`, Paul 2026-12-04): the
  first is open to anyone, Frost opens the next two, Ice two more, Glacier the last.
  The early ranks are near on purpose: **a win pays 100 in Snowflake and in Frost**
  (were 80 and 70), so one win from 200 is Frost and two more are Ice. The Snowflake
  margin cap went 120 -> 100 with it, because the server takes at most 200 a race
  (`gpcheck.ts` `MAX_PER_RACE`); the rank LINES did not move, so nothing was deployed.
  It was races finished, then a win on the track before; a ladder stored under either
  keeps what it had (`kept`, counted once on load by `legacyKept`), so nobody loses a
  track. Ask `trackOpen(index, ladder)` (`data/racemode.ts`), never the rank alone.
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
- **The boost whoosh is armed by a drift that PAID, not by an empty tank** (`audio/boostcue.ts`,
  both modes and endless; Paul 2026-12-21: "the drift not playing sound when chained to a
  previous drift with boost still in tank"). It was armed again only when the bar ran dry, so
  a second drift let go under a running boost surged in silence. A test drives two chained
  drifts with the real physics and counts two; a tap of the key under a boost counts none.
- **A time-trial lap says its time, the difference and the medal if it won one, nothing else** (`ui.flashLapDelta`, Paul
  2026-12-25). "Gold: 0.83s away" is gone from that banner and from the pause panel: do not bring it back.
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
- **THE STAGE ROAD IS GRAND PRIX NOW; the rank ladder is hidden behind it, not removed**
  (Paul 2026-12-17: the game had no "what's next"). `sim/stages.ts` is its rules, pure and
  tested: seven stages (the first track twice, without melting then with, then each track
  once), ONE LAP for the first two and two after (`Stage.laps`), gold/silver/bronze are finishing 1st/2nd/3rd, ICE is a time (the track's
  time-trial ice lap over the stage's laps plus `STANDING_START_MS`), a bronze opens the next
  stage (`OPENS_ON`), and cash is paid on every race with a one-time bonus per medal (nothing
  spends it yet). Opponents are FIXED and ship: `public/packs/stage-<n>.json`, made by
  `node scripts/makestagepacks.mjs`; stage one had the newcomer pack until it became one lap
  (its rival answers on lap two), and `vite.config.ts` preloads `stage-1.json` for the first-visit drop. **A stage's pace is a
  multiple of the track's trainer lap** (`Stage.lap`), not a board percentile: at one
  percentile the late tracks' boards, which few newcomers reach, gave a pack 15% faster than
  the trainer. The lap dealer is three-lap only, so two-lap stage packs race as recorded.
  - **The menu is THE BAND** (Paul 2026-12-17, picked from pictures of the real menu): the
    track preview stays the picture (ONE camera framing for both modes since 2026-12-18,
    time trial's, half sky: `menubg.ts` `LOOK_UP`; Grand Prix used to look down the road), the stage card is a low strip along the bottom
    (`ui/stagecards.ts`: stage and name, medals, goal; from 700px wide it is the stage SELECTOR, centred, an arrow either side of
    the name - at the band's corners "some people might not see them" - and from 1640px RACE
    stands beside the cube, out of the band (981px until the right-hand panel took that room): two buttons, `.st-play` and `.st-race`, one shown), dots FILL as
    stages are won and THE ONE IN VIEW IS LARGER WITH ONE WHITE BORDER, moves with the arrows, and a click on a dot goes there (2026-12-24), and it opens on the stage to play
    (`data/stageprogress.ts` `currentStage`). **Buttons are ice in both modes**: the gold
    pair is gone from `body.survival-mode`. **TWO THINGS LEAN** (`style.css`, one `skewX`, "emphasizing on
    speed"): Race and the selector's arrows. Every button leaned for an afternoon and he pulled
    it back to these, the mode switch included. Neither may set its own `transform`: place it
    with a wrapper. The bands' words are a cool white (`--band-ink`), not the gold theme's
    cream ("yellowish"). The title is a small signature top right in both
    modes. **TIME TRIAL HAS THE SAME MENU** (Paul 2026-12-17): the band walks the six tracks
    there (`ui/trackroad.ts`: medals with their lap times, best lap, next medal, what opens a
    locked track), the cube and skins are the same, and the leaderboard panel is docked on the
    right. **GRAND PRIX HAS A PANEL THERE TOO** (`ui/stageboard.ts`, Paul 2026-12-17: Race
    jumped on the mode switch when only time trial had one): the best medal and best race
    time on the stage in view (`Progress.times`), and the stage's racers with their times,
    from `public/packs/stage-fields.json`, which `makestagepacks.mjs` rewrites on every run
    (`--fields` alone rewrites it offline; a test holds it to the packs). "You" is not ranked
    among them: grid slots are shuffled each race and a slot is worth up to 0.7s. So RACE IS
    IN ONE PLACE IN BOTH MODES: in the band under 1640px, beside the cube from there. The track tiles are gone from the home page (`tracktile.ts` still draws the "next
    track" tile in a race); the rank chip is hidden, not removed.
  - **The cube stands in the middle of that menu, and wears what the locker holds**
    (`ui/locker.ts`, `render/menucube.ts`, rules in `sim/locker.ts`, save `webcube.locker`):
IN SECTIONS, ONE WORN IN EACH (Paul 2026-12-21: "sides (butterfly wings, shark side fins, magic
    wand), tops (current hats + fairy hat + shark fin), and tails (shark tail, lizard tail, piggy
    tail), and trails"): a row of tabs over the squares, one section shown at a time
    (`sim/locker.ts` `SLOTS`, `Worn`; an old save's `hat` is read as its top). Shapes are
    `render/gear.ts`, each MOUNTED on a face of the cube (top, left, right, back) and kept there
    as it melts or is cut (`cubeink.ts`); THE RACE CAMERA SEES THE +Z FACE, so tails are there
    (`hats.html` had the two faces the wrong way round until a tail showed it; `?set=fairy,shark,mix`
    is a whole outfit). TRAILS (`render/trailskins.ts`: rainbow, fairy dust, ocean wake; he named
    none, these are mine) repaint the ribbon the cube leaves (`effects.ts` `paint`), are a colour
    swatch on the menu and cannot be seen on its cube. DEV: `?hat=`, `?side=`, `?tail=`, `?trail=`
    with an id. TWO SETS MORE, MINE (2026-12-22: "2 more of each category you think i would like, maybe part of
    a set"; `render/gearsets.ts`): THE CAT (ears, whiskers, a tail that wags, a yarn trail) and THE DRAGON (horns
    and a crest, wings that beat, a spiked tail that swings, a fire trail); `hats.html?set=cat,dragon`. A section
    holds up to EIGHT squares: FOUR ACROSS beside the cube, ONE ROW under it (sized by the window's width: flex did
    not shrink them). THE OFFER (same day: "most people also don't see the very small buy and price button... the buy
    box should only show 'Buy', with the price in relatively big on top of it, written 500 <coin>"): under the
    squares, in the cell the upgrades share, the price at 24px over a 20px Buy in Race's paler ice. He said "maybe
    closer to the skin itself": under the CUBE is the other reading, not built. EVERY PRICE CARRIES THE COIN, the
    squares' included. THE CHEAP PRICES ARE HIS (same day: "an object can be bought after most newcomers' first
    games": straw 150, santa 300, cat ears 450, witch 650 (800 since 2026-12-24), whiskers 300, wand 450, shark fins 800 (950), lizard 250, pig
    450, wake 250; a test holds them); his message stopped at "Some skins must cost much more than other, like", so
    the dear ones are still my guesses. THE COIN RATE WAS NOT CHANGED (he: 186 for a 42,000 run "perhaps not
    enough", then "or maybe now with the adjusted prices, the cash gained is mostly correct? not sure"). THE PANEL ON THE RIGHT IS CENTRED between the title and the band in all three modes
    (`--panel-top`), not docked at the top. NO ITEM CARRIES AN EFFECT YET. First drawings, prices first guesses; the shark
    set is the weakest from behind (a dorsal fin is a line there). THE SHARK'S TAIL SWISHES ("make
    the shark tail move side to side in preview and in game, right now its slanted": it was held
    hard over so the race camera saw the fin): two joints, `userData.sway(seconds)` on the piece,
    called by `cubeink.ts` before every draw; still under reduced motion. Before the sections:
    to its LEFT, small dark squares with each hat pictured inside (`render/hatthumb.ts`, drawn
    once at load) and its name on hover, in ONE LIST: an owned skin is worn at a click; one not
    owned is greyed with its price, TRIED ON at a click and offered by a Buy button under the
    list (owned-over-shop lasted an afternoon). To its RIGHT, from 1640px wide, RACE: a play triangle on paler
    ice, the one button unlike the others. Under 981px, the squares are a row under the cube. The cube is not a canvas of its own: it is a
    second pass of the menu background's renderer (`menubg.ts` `overlay`), scissored to an
    empty box in the page, so no background means no cube. **The player's cube now wears
    the ink line and the locker's hat in every race, both modes** (`main.ts`, `wearCube`);
    ghosts do not. **Its paint is `render/cubepaint.ts`** (THE GLINT IS PAINTED INTO THE ICE, by a shader on the carved position: two discs held off each side "hover parallel to the sides", Paul 2026-12-22; and a tube or cone that ends in the open needs its `tip`, `hatparts.ts`, or its ink reads as sawn off, as the dragon's horns did): the carved shape and baked colours
    as before, in clean tones with a faint glint (picked from three rounds of pictures). Half
    its colour is emissive because the cube's lights are dim, so `melt.ts` ADDS its warm
    sheen to that glow and never replaces it. A hat's WHITE is self-lit too (`hatparts.ts` `own`),
    held under the bloom threshold: left to the lights it was ash on the menu and a lamp in
    a race, where the world's lights land on the cube as well as its own pair. Prices are a first guess, held to "two first wins buy the cheapest" by a test.
  - **A stage's end screen is THE BAND too** (`dev/racestage.ts` `bandLayout`, styles in
    `race.html`, picked from two stills): no card. Headline on top, THE STANDINGS IN THE MIDDLE
    under it (they were on the left, the middle left to the cube: "a ton of empty space"), the
    medal won on their left and the cash on their right, and a band along the bottom with the stage,
    its medals and three buttons: the home SYMBOL (not white words), Race again, Next stage;
    what a short label leaves out is on hover. It is a grid: one column on an upright phone.
    **The cube rides in the middle of the span between the standings and the band, hat and
    all, BY SUMS** (`render/finishaim.ts` `cubePlace`, asked by `cubeBetween` every 250ms while
    the screen is up, since it opens in beats): `finishcam.ts` tilts to hold it at that share
    of the window's height, and BACKS OFF (up to 2.5x) when the span is too short for it. With
    nothing asked (the ranked card) it is the old framing, 0.838. The cube's transform is its
    MIDDLE; the first version added 0.35m and sat 33px low.
    **Its sizes are shares of the window's HEIGHT between two bounds** (`clamp(min, Nvh, max)`,
    `race.html`), not pixels with a break at 560px: between 561 and 800px tall the big position
    and full-size rows had left the cube 60px, behind the last row of the standings, and Paul was
    sent a still of it ("make sure all screen sizes turn out ok using math", 2026-12-18). The big
    "#1 / 6" shows from 900px tall only. The upright-phone stack is for `orientation: portrait`:
    a phone on its side (568-900 wide, 320-414 tall) takes the three columns, small.
    **`node scripts/fitcheck.mjs` is the proof**: its own keyless server and headless Chrome, 7
    results x 35 windows (320px phone to 2560px), every painted box and text run measured; it
    fails on an overlap, anything past the window, words outside their button, or a cube that
    does not fit. Run it after ANY change to that screen: a still of three sizes is how the bad
    one got sent. It is not in `npm run check` (it needs Chrome and takes six minutes).
    The ranked card (`?ranked=1`) keeps its layout and takes the same home button.
    **`node scripts/screencheck.mjs` is the same proof FOR EVERY OTHER SCREEN** (Paul
    2026-12-21: "make sure nothing weird happens on different screen sizes for each
    page/object in my app"): the menu in both modes (settings open too), a Grand Prix lobby,
    race and pause, a time trial start, lap and pause, and endless's start, run with every
    callout up, pause and end, at 29 mouse windows (568x320 to 2560x1440: under 500px wide is
    no desktop window) and 14 touch ones (320x568 up, both ways round). It fails on text over
    text, text or a button under another button, anything cut by the window, words past their
    button, a thing half under another, and the menu's cube overlapped or too small.
    `--shots dir` saves the bad ones, `ONLY="menu"` picks screens. Six minutes; not in
    `npm run check`. RUN IT FROM A COPY of the project if you mean to keep editing (it serves
    the working tree, and a hot reload mid-run mixes two versions in one report). Its first
    run found 72 faults, most in screens that shipped: the menu's cube drawn behind the mode
    switch and the coins on the mode's note on a sideways phone or a small embed (there the
    cube now stands BESIDE its list, and the panel is hidden), Race on the selector's arrow at
    700px, the panel over the mode switch at 768px, a pause title under the Back button and
    medal times under their medals on a small phone, the race badge on the lap label at 320px,
    endless's banner across the controls plate (the plate gives way: `body.en-calling`) and
    its end band's coins and Retry cut by the window under 900px wide. A later run (the jumps' day) found two more on
    phones: survival's empty board stood as a dark strip, and its Top / You buttons on the
    objective, on the endless start line (a touch rule, `body.pre-race .leaderboard`, outweighed
    `.leaderboard.hidden`: fixed for every mode), and the end screen's "+575" coins were cut in a
    64px column (the column is as wide as its coins now). IT SEES BOXES THAT TAKE NO CLICKS (2026-12-21). Most of the HUD is `pointer-events:
    none`, and the check asked what stood on a word by hit testing, so the ice bar on the "Use
    joystick to steer" plate passed. `under()` now asks `elementsFromPoint` with every element
    made clickable for the question (a tint over most of the window, `.sv-panic`, and the
    ghosts' name tags are let through), and a thing WHOLLY past the window fails too. THE RACE
    IS STAGED, not caught: the ice is held (the parked cube melted mid-walk, so the later
    windows measured a finished race), the lesson and the snowflake line are put up together,
    then the lesson alone, and the lobby is measured again with the longest goal a stage has.
    Taught that, the same code went from "all hold" to 100 bad measures of 602. None of the
    four faults it was taught on was a matter of timing; each was a rule, wrong at many sizes:
    the lobby's key line was BELOW the window on every mouse window under 414px tall (a
    leftover `max-height: 480px` rule made the keys 56px; the plate is now sized by a sum,
    `--key`, and the goal banner by `--intro-f`, so the longest goal stays one line); on touch
    "Tap to find a race" had never been on screen (it stands at mid-window now, by the stick);
    the lesson banner was pinned at 32vh, outside the column the snowflake line sits in (it is
    in the column now, `position: sticky`: it keeps its place and cannot stand on the row
    above it); the 400px rule for the lap line came BEFORE the rule it meant to beat, so it
    did nothing; and the touch plate was centred on the stick, across the ice bar, on every
    phone (in a melting mode it starts after the bar). Looking at the stills found what no
    measure did: the mouse ice bar crushed to 16px under 900px wide with its "%" inside the
    map (the column is sized between the lap line and the map now, both pointers), the dial
    under the race badge on a sideways phone, and under the joystick's label on one 320px tall. STILL BLIND: words standing ON a box that is not
    theirs, and drawings (the dial). NOT FIXED, in `ui/ui.ts`: on touch the callout queue drops
    `body.callout-up` while the snowflake line (outside the queue) is still up, so the plate
    can come back under it; the layout keeps the two apart at every size the check walks.
  - **`race.html` runs a stage**: `?stage=N`, or with none the stage to play, so the
    first-visit drop lands on stage one. A stage not opened falls back to it (DEV may open
    any). `?ranked=1`, `?p=` and `?icicles=` still run the old ladder race. A stage is
    UNRATED: it never touches the ladder, `submit-gp` or `race_icicles`, seats no "your best"
    and melts nobody out of the pack. Its save is `webcube.stages`, local only.
  - **Nobody loses a track**: a stage is open by the road's rule OR because its track was open
    on the player's old ladder (`roadOpen`). No medal is invented for it.
  - **A stage that does not melt** sets `MeltRaceField.noMelt`: `main.ts` lays no flakes and
    says "finish in the top 3" where it said "grab the snowflakes"; the page hides the ice bar
    (`body.no-melt`) and the "Drifting melts you faster" lesson waits for the first race that
    melts. The melt itself is off through `rule.rate = 0`.
  - **One wording, two places** (`ui/stagetext.ts`): the card's goal line and the lobby banner
    are the same sentence, and the first stage that melts says so ("New: your cube MELTS").
    "Ice cold!" is the ice medal's headline alone (`dev/racestage.ts` `stageCall`).
  - Stage races are not told apart in analytics (they are `race_finish` on a track, like
    any other): a stage column is a migration, not done.
- **SOLID GHOSTS are a prototype, dev only: `race.html?solid=1`** (`sim/solidpack.ts`, Paul
  2026-12-17: ghosts as the base, plus collisions). The flag STICKS for the tab (`?solid=0` clears it)
  and a tag in the corner says on or off: left in the address alone it was lost on "Next stage". Each opponent is its recording on a leash:
  pushed back it loses TIME (`body.delay`, steps, so its playback head is `raceStep - delay`
  everywhere in `main.ts`), pushed sideways it springs back, held up behind you it pulls out to the side with room and
  passes (`?solid=dodge`: it pulls out before it reaches you), and a player on a wall is never
  pushed into it. Contact is box against box at each cube's heading. Race opponents are
  OPAQUE cubes now, flag or not (`createGhost` `opacity: 1`). Ghosts
  still pass through each other. Off, `delay` is 0 and nothing changes. Every number in it is a
  first guess: the tests hold the rules, nobody has driven the feel.
- **ENDLESS (a prototype until 2026-12-22, when it shipped: see the three-mode menu above): `index.html?track=maps/track2.json&mode=survival&endless=road`; `&endless=1` is dev only**
  (Paul 2026-12-19, after Traffic Racer and Downhill Racer: one question first, is dodging on
  ice fun, before any long road is generated). It rides Survival: same loop, laps and
  sky, the melt clock off and NO SNOWFLAKES. Rules in `sim/endless.ts` (pure, tested), glue in
  `core/endlessrun.ts`, looks in `render/obstacles.ts`, readouts in `ui/endlesshud.ts`.
  **ICE IS HEALTH AND THE OBSTACLES ARE BLADES** (Paul 2026-12-19: blocks bigger than the
  cube made no sense, "sharp arrowheads facing the cube, so that the cut makes sense"): the
  plan of every obstacle is a wedge with its tip toward the oncoming cube (`SIZES`: 0.9, 1.5
  and 2.2m wide). THE BLADE GOES THROUGH (2026-12-21, below): its flanks were solid for two
  days and put the cube beside it. Contact is convex shape against convex shape
  (`touching`), and an obstacle more than 3m above or below is another level's (`LEVEL_M`: the
  road passes over itself).
  **THREE HITS, ONE PRICE** (`HITS`, same day: "the chipping away being proportional kind of
  ruins the game now, its too easy"; a sliver off the edge was nearly free and a scraped flank
  the cheap way through): tip or flank, anywhere on the face, a hit costs a third of the
  starting cube and the third ends the run. The ice bar carries a notch per hit left; the one
  lesson, at the first hit, points at it. A blade that hit stays spent until the cube is CLEAR
  of it, not merely untouched (`lock`): one blade took all three hits. The cube is drawn at
  the cube root of its ice, and is that much narrower to hit.
  **A HIT PAYS NO CLOSE CALL** (Paul 2026-12-21: "sometimes i got close calls even if i hit
  the object, shouldnt happen"). A blade is a wedge, half as wide at its middle as at its base,
  and the close call was judged as the cube's middle crossed the blade's middle: a cube beside
  the tip was paid, then met the base. Now it is judged once the cube is CLEAR OF THE WHOLE ROW
  (`CLEAR_M` past its line), on the least air there was beside the blade on the way through
  (`Obstacle.air`), and a hit voids every blade of its row. `sim/endless.ts` is AT 200 lines.
  **CLOSE CALLS AND DRIFTS GIVE ICE BACK**, never past a full bar: a close call 4% of the
  starting cube (`CLOSE_ICE`; 3% until he asked for "1%" more), a drift that paid 5% per second of boost it bought
  (`DRIFT_ICE_PER_S`: 4% for the longest). First only close calls did ("landing close calls
  slightly increases ice size? but not drifting"); once the walls stopped being safe he found
  it "a bit hard now, can we try adding back regeneration with successful drifts?"
  (2026-12-21). A snowflake gave 20% every 240m and "it seems i can never die", so the mode has
  none (`endlessrun.ts` empties survival's). The ice is therefore a LEVEL, not a count: a hit
  takes its third from whatever is there and the run ends when nothing is left.
  **THE ICE BAR LIES ALONG THE BOTTOM, IN THE MIDDLE** (Paul 2026-12-22: "people don't really notice the health/ice
  bar. lets try to put it so that people can constantly see it, im not sure if this would be horizontally in the
  bottom middle?"): 460px by 26, full at its right end, a notch per hit across it, the gain floating over its end and
  the first hit's lesson standing over the notch, pointing down. Its fill is bright ice at every level (mine:
  survival's fill warms to a dark brown). Endless only: survival and Grand Prix keep the column on the left.
  **THE HUD HAS LANES, AND A GAIN IS SHOWN** (`ui/endlesshud.ts`, Paul 2026-12-21): SCORE in
  the middle and DISTANCE top right, each with its label OVER the number ("score should be on
  top of the score"); a close call or a paid drift is A BANNER THAT SWOOSHES THROUGH the middle
  ("banner style box, very satisfying, swooshing by maybe": in from the left, 0.8s, out to the
  right; a second one while it is up changes the words and pops, it does not go round again);
  ice back glows the bar and floats "+4%" beside it ("not very visible when getting life
  back"). Down the middle, in order and never sharing pixels: score, the instruction chips
  (`.callouts`), the banner from 132px, the wrong-way sign under it ("instructions seem to be
  overlapping with existing elements": the old callout stood where the chips are). Proved by
  listing every pair of visible text runs at five window sizes with all of them up at once,
  and again on the end card. Seen in stills; nobody has seen the banner move.
  **THE SCORE IS TRAFFIC RACER'S** ("points should add up with speed, distance, like traffic
  racer too"; for an afternoon only near misses and drifts paid): a metre of road gained pays
  its speed over 30 m/s (`PACE_SPEED`), a close call (under 1.2m of air at 40 m/s or more, 15 until 2026-12-24; 1.0 was "just a tad bit too hard") pays
  100, a paid drift 100 per second it was HELD SLIDING, up to the 1.23s that buys the longest boost (`DRIFT_POINTS_PER_S` x `driftWork`,
  paid when the drift is LET GO and only if it bought boost, WHETHER OR NOT AN EARLIER BOOST
  IS STILL RUNNING: it used to pay when the boost went up, so a second drift under a running
  boost paid nothing, and he asked for points by "how long the user manages to hold drift"
  and for drifts to "stack"; the physics still keeps the larger boost and does not add them), all times a multiplier that close calls
  and drifts build, that lapses after 6s and that a hit resets. Rows
  (`sim/endlessrows.ts`) always leave a lane open, on every branch of a fork, and come closer
  and fuller WITH THE DISTANCE, BY THE METRE (`level`, `blockedAt`; Paul 2026-12-21: "the game
  becomes a bit too hard a bit too quickly... when it starts having 3 fins on the tracks it
  gets super tough. maybe we could make the fins increase more gradually, but dont make it
  too easy"). It was a step a lap: from the second pass of the road (5,082m then) EVERY row
  had a blade more and stood 7m closer, and a day of his runs ended about 6,000m. Now the
  first 3km are as they were and the same step is spread over the next 7km, then again every
  7km: the extra blade comes to one row in ten, then two (the row's own draw decides). A test
  holds that nothing steps. **THE OUTSIDE WALL OF A BEND TAKES NO BLADE IN THE FIRST 3km**
  (`outsideWall`, Paul 2026-12-21, watching newcomers: "a lot of people do not release the 'w'
  or up arrow acceleration key that much, only gamers or experts. this makes some of the fins
  very hard to dodge for them, especially the wall-hugging ones", hits "mostly in bends"): a
  cube that never lifts runs wide onto that wall and slides along it, and a blade stood there
  every other row, hidden by the bend. MEASURED on a straight: 2.2m sideways takes 0.23s at 80
  m/s with the throttle held, 0.20s lifted, so lifting buys nothing there: the bends are where
  it mattered. The blade goes to another lane (same count), and from 3km the outside wall is
  shut again in a share of rows that grows by the metre to all of them at 10km. ASSUME A
  NEWCOMER HOLDS ACCELERATE THE WHOLE RUN. The speed ramp is untouched. Nobody has driven it. It has no board and no medal and sends none of survival's events (`main.ts` gates
  survival's ending on `endlessRun`); its own four are `net/endlessevents.ts`. What it saves is local.
  **SKILL PAYS, CIRCLES DO NOT** (Paul 2026-12-24: "i could even just spin in circles if i wanted to and chain them with a
  5x combo... i just managed to reach more than 8km, do 162 drifts, while going slowly"; "I think good gameplay should be
  more rewarded"). A drift is worth THE NEW ROAD COVERED WHILE SLIDING and how fast (`sim/highspeed.ts` `stepSlide`,
  `slidePays`, `slideCounts`): up to `DRIFT_POINTS` 200, and its health and its hold on the combo shrink with it; none for a
  circle. A close call is `CLOSE_POINTS` 400 at 80 m/s and in proportion under it. No melting for being slow, and points are
  not zeroed under high speed: both were offered and turned down. Prices went up with it (my estimate, simulated runs: +9% for
  a newcomer, +36% for a great run): under 500 unchanged, 650 to 900 about +20%, over 1,000 about +30%, the bar's last two
  levels 950 and 1,550. A perfect landing still pays 300. Older numbers for drifts and close calls below are history.
  **THE WRONG WAY COSTS 25 HEALTH A SECOND** (`sim/wayback.ts` pure, `core/endlessback.ts`; same day, his number), from 2s after
  the sign, with "Losing health", THE BAR AND THE EDGES OF THE SCREEN PULSING ORANGE (his; a hit flashes both once and floats "-100"), and the cube shrinks as it goes, TO NOTHING: no blow, no pieces, then the end
  screen, "Wrong way!". It was PUT BACK ON TRACK after 150m for a few hours; he: "i dont like that we get back on track... i
  think we should just naturally melt off". Do not bring it back. (A jump's gap met from behind is still a missed jump.) And
  past the start line, on the first sequence, lies
  **THE SECRET BEHIND THE START LINE** (his idea, same day: "a hidden achievement when going the wrong way: reach the void and
  get a special cinematic cut-scene maybe of the cube leaping off the edge, and going straight into a giant jellyfish at full
  speed, sinking into it like it would sink into a trampoline, and bouncing off it at great speed... to go back to the start line
  with a bit of speed, kind of like getting a rocket in mario kart"). THE ROAD ENDS 500m BEHIND THE START on the first sequence
  (`render/roadedge.ts`): what lies past it (road, rails, beads, tunnel copies) is one group, hidden until the treadmill's first
  wrap, shown in the step the cube is moved. It was 185m, then 300, both straight; he: "even further... not a straight line? more of a
  downward slope, maybe a few turns, so that it makes the user curious". So the sequence's last 500m (`sim/endlessroad.ts` `HOME_CLIMB`) are
  a flat run then four bends (38, 76, 76, 38 degrees) falling 50m, met going back; the edge must look the way the start does (a test).
  FINS stand on the way, on the first lap only, POINTING AS EVERY FIN DOES (`layoutBehind`; turned to face the cube for a day: "you
  misunderstood"). CLOSE CALLS AND DRIFTS PAY GOING BACK (his): a row passed from either side pays once (`Obstacle.lon` is a side now), a
  drift by road covered the wrong way for the first time (`createBackRoad`). THE RUN GOES ON after the leap, score and combo kept, and
  NO HEALTH IS GIVEN BACK (his). Nothing is stood in the leap's way (`render/leaproom.ts`). Driven headless: 8s and 125 health without a hit.
  `sim/jellyleap.ts` is the timing as plain numbers (tested: no jump in it, home at top speed), `render/trampoline.ts` the
  jellyfish, bent on the processor each frame, `core/endlesssecret.ts` the staging: the run HOLDS (`holding()`), the cube is
  carried from `frame`, three shots run into each other in `pose`, film bars over the readouts (`body.en-secret`), 4.6s, then
  the same run on from the line at 80 m/s. The cube is drawn up to 2.8 times its size from the side, or it is a speck.
  THE FIRST TIME GIVES THE JELLYFISH HAT (`jelly`, `secret: true` in `sim/locker.ts`: never sold, its square not on the menu
  until found, `shownIn`), put on in mid-flight, and cannot be skipped (whoever gets there is holding keys); later any new key
  or click skips. It is the ninth square of Tops: `.locker-grid.nine`. `endless_secret` (time_ms 1 the first time on a browser).
  ITS SOUND OFF THE BELL is his `boing.mp3` (2026-12-25), then the air of a jump coming up under it; the rest are clips already here. DEV: `__endless.secret.hold = 2.7` holds the scene there. Seen in stills
  and one headless drive over the edge; nobody has seen it move.
  **A COLOUR IS A MEANING** (his, 2026-12-24): green health coming back, orange health going, blue a drift, PURPLE a close call and any other
  feat (a landing, the secret), gold coins (the endless HUD, pause and end screen; Grand Prix's gains stay green). The gauge is
  white (his); THE COMBO STAYS GREEN ("i like it"). **ON A SHORT WINDOW (under 500px tall: a phone on its side) THE BANNER AND "WRONG WAY!" SIT TIGHT
  UNDER THE SCORE, small, nearly no box** (his iPhone 13 mini: they lay on the road and on the cube).
  **"DODGE THE OBSTACLES" STANDS ON NOTHING** (his): it hangs from the score by the score's own sizes, not a height per device, and
  gives way while a banner or the wrong-way sign is up; the controls plate gives way to it. 0 overlaps over 55 windows; screencheck has the step.
  **HIGH SPEED PAYS; NOTHING MELTS A SLOW CUBE** (`sim/highspeed.ts` pure and tested, the gauge
  `ui/endlessgauge.ts`; Paul 2026-12-22: "remove melting if too slow in general actually, just add
  high speed, which is reached at 67 km/h maybe, and gives more cash. maybe we can do around 1 coin
  per km if not done at high speed, but have 1 coin per 200 meters at high speed? and add it as a
  metric in the end-screen 'High Speed' which is the accumulation of all time spent at high
  speed"). 67 is in the speed gauge's own unit, the game's m/s (top speed 80, the run's ceiling
  128). The gauge's ring reads to the run's ceiling in this mode (`ui.setSpeed(v, top)`), carries a
  mark at 67 and "high speed" in its gap (hidden on a phone-size gauge), and is dim under it, full white and glowing at or over it.
  **COINS COME FROM THE SCORE, AND ROAD DRIVEN UNDER HIGH SPEED PAYS A FIFTH** (`sim/endlessperks.ts`
  `coinParts`, `SLOW_SHARE`). For an hour the road paid by the metre instead (1 per 1,000m slow, 1
  per 200m fast, his first numbers), which cut a run to a third; he: "no i'd like the income more
  like before, but with high speed taken into account". So a run at high speed pays exactly what it
  always did (a coin per 200 points) and the points the road scored under 67 count for a fifth:
  his own ratio. `EndlessState` counts `fastS`, `fastMetres`, `fastWon`, `slowWon` as the score is
  made (`stepFast`). The end screen and the pause panel have a FOURTH ROW, "High speed": the time
  at it against the best ever, the road covered at it, and the coins high speed ADDED (the
  Distance row's coins are the road at the slow rate). **A DRIFT'S POINTS STOP AT THE SLIDE THAT
  BUYS THE LONGEST BOOST** (`DRIFT_FULL_S`, 1.23s, so 123 points before the multiplier; same
  message: "long drifts can bring way too much points. perhaps cap it to the max drift boost").
  A MINIMUM SPEED UNDER WHICH THE CUBE MELTED was
  asked for, driven in three tunings in a day ("way too high"; "should start at 40, and reach 50
  way later"; his own table) and taken out: do not bring it back. The dev seam is
  `core/endlessdev.ts`.
  **COINS LIE ON THE ROAD, IN LINES OF FIVE: FOUR AT +3, THEN A PURPLE ONE AT +10** (`sim/endlesscoins.ts` rules, pure and tested; `render/roadcoins.ts`; Paul
  2026-12-22: "the average newcomer will reach around 10k points, which amounts to less than 70 coins", then "yes build it with
  lines of five +5 coins", then "+1 for the first 4 coins, and +5 for the last one (make it purple or something)", then +3 and +10). A line
  about every 400m, 22 for all of it AT ANY SPEED (for an hour less under high speed; big turns cannot be driven above it, so it fined the hardest
  lines: do not bring it back), paid on top of the score's coins (`Coin.worth`, summed in `state.picked`), worth no points. The first is in the opening 60m, from the middle to the first row's open lane; then half run beside a blade (0.9m of
  air: a close call too), half from one row's open lane to the next's, never in a wall's lane; and ONE ON EACH RAMP, BENDING TO
  THE LANDING: a test steers only at the next coin, with the real physics, and lands PERFECT at every speed. `ping.mp3` (his) a
  step up a five-note scale per coin (`endlesscues.ts`), from the step the cube reaches it. Under the distance, in green, THE
  RUN'S COINS SO FAR, the score's and the road's: the very sum the end screen pays (his). "+3" or "+10" and a coin stand OVER THE
  CUBE at each coin (his; `ui/cointag.ts`: one tag, started again). A fifth bar, "Coins", on the end screen and the pause: how
  many were taken, against the best; `endless_end` carries their worth as `p`. My estimate, unmeasured: a 10k run pays about 150, not 60. The score's rate (1 per 200) and the prices did not move.
  **ICE COMING BACK, ON THE CUBE: HIS PICK IS AWAITED** (`render/healfx.ts`, same day: "a mint glow on the cube whenever it regenerates
  health? or maybe green "+" signs surrounding the cube? show me previews"): `&heal=a` the glow, `b` the signs, `c` both, NOTHING without
  the flag. It rides with the cube; the signs climb on its two sides, never over its middle, where the blade ahead and the coins' tag are.
  **IT PAYS COINS; THE ICE BAR IS THE ONE UPGRADE; EVERY OTHER BONUS RIDES ON A COSMETIC**
  (`sim/endlessperks.ts` pure and tested, save `data/endlesssave.ts` key `webcube.endless`;
  Paul 2026-12-21). His worry was that an upgraded cube would make time trial and Grand Prix
  "inferior"; his design is cosmetics in categories, one worn per category (hats, trails,
  maybe side fins or a tail), some carrying an effect (+5% coins per drift or per close call,
  +5% combo, more ice back), and the ice bar upgradable at +10% a level. I first built all six
  as a list of upgrades on the end card and he refused it: "i hate the end screen... i told
  you i wanted the ice bar as the only upgrade, and the rest in cosmetics". So `Boosts` is
  what the rules take, `boostsOf(barLevel, worn effects)` makes it, and NO COSMETIC CARRIES AN
  EFFECT YET (next step). Coins are THE HATS' coins (`webcube.stages` cash) and come "from the
  final score": one per 200 points (`COIN_POINTS`), sized so a good minute pays what a Grand
  Prix podium does, by my sums and not by a measured run; a cash effect adds to the COINS,
  never the score. The bar: five levels, 150 to 1,550 coins, stops at +50%; it holds more than
  three hits (a hit is still a third of ONE cube; a notch per hit) and a full bar is a
  full-size cube. With nothing bought the run is the same to the last digit: a test.
  **THE UPGRADE LIVES ON THE HOME MENU, WITH THE COSMETICS** ("in a designated page, the home
  menu, where the cosmetics live"): `ui/lockerupgrade.ts`, loaded by `ui/locker.ts` under
  `import.meta.env.DEV` only, like the mode. SINCE 2026-12-22 IT IS THE BAR UNDER THE CUBE ON THE ENDLESS MENU (see
  the three-mode menu, above); what follows is how it stood before. It was ONE SECTION UNDER THE SKINS, headed
  "Upgrades (Endless Mode)", on the same menu in every mode (he picked tabs Skins / Upgrades,
  then: "move the upgrades tab below the skins tab... and replace it with 'Upgrades (Endless
  Mode)'"; the menu not changing with the mode is, in his words, a good thing). It shares one
  grid cell with the Buy button, which shows only while a skin is tried on, so the list is as
  tall with either.
  **THE END SCREEN IS BARS, NOT A CARD** (`ui/endlessend.ts`, numbers in `sim/endlessstats.ts`:
  "visual stats of the last game, maybe as horizontal bars filling up more or less depending
  on the best score of the metric, focusing on cash [earned] for each, total cash earned, and
  points"): the score, then a bar each for distance, close calls and drifts, measured against
  the BEST EVER of that thing (kept one by one; a beaten best fills the bar green and a white
  tick marks the old one), with the points it scored and the coins those are (the rows' coins
  add up to the run's: `split`), coins earned, the wallet, home and Retry. HE PICKED THE
  BAND (coins and buttons along the bottom); the two others are deleted. The run is banked
  once, at the end.
  A NEWCOMER WHO CAN AFFORD THEIR FIRST UPGRADE IS SHOWN THE SHOP (2026-12-25, his words: "a small 'Upgrade your ice
  cube' on top of menu, to appear for newcomers whenever they have enough cash"): a label over the end screen's home
  button, once the coins have landed; a click goes to the menu. Rule `shopNews` (`sim/endlessperks.ts`, tested): the first
  bar level's price in the wallet, and nothing ever bought (a found hat does not count). The bars give it its height on
  low windows. The first hit's lesson is his too: "Three hits and you shatter." / "Near misses and drifts give health back."
  **A PAUSE IN ENDLESS IS THE RUN SO FAR** (`ui/endlesspause.ts`; "the pause menu is the same
  in endless and in the other modes, with leaderboards and all, change it"): survival's track
  name, name box, medals and board are hidden under `body.endless-mode` and the panel shows
  the score so far, the same three bars against the bests, and the coins so far. `&pause=b`
  is the same in one line of words; HIS PICK BETWEEN THE TWO IS AWAITED.
  `window.__endless.stand(playerState, metres, across, i, kind)` stages a hit. Every number is
  a first guess. In the production bundle since 2026-12-22. Paul drove the first version
  (2026-12-19): "pretty nice on the feel... this idea has potential, it's fun".
  - **A HIT MUST READ AS A CHIP** (his words: the object vanished and you lost size, "while your
    ice cube continues its continuous movement"; and NO RED on the screen: survival's melting
    alarm is off in this mode). **THE BLADE GOES THROUGH AND TAKES A SLAB** (2026-12-21: "the
    small impact is a bit unsatisfying, perhaps we could try having it less derouting? Maybe
    it would make more sense if the split was done cleanly... cutting the cube in a slab,
    which then flips on the side"). For two days a hit SHOVED the cube sideways, the blade's
    flanks moved it aside, the nose swung half a radian and the lost part left as thrown
    chunks; all four are gone. What a hit is now: NO FREEZE (the run stood still 80ms a hit;
    "the ice cube looks like it stops for a bit", "its better with beat=0"; `&beat=1` brings
    it back), the cube keeps its line and loses a quarter of its speed, and it is drawn as
    **TWO PIECES OF ONE CUBE, THEN A SMALLER CUBE, WITH NOTHING GROWING BACK**. The first try
    clipped the cube along a plane with a flat pale face and no ink on it, then slid the clip
    back out as the cube shrank; Paul: "it does not look like a cube getting split, rather more
    like its removed from the cube in a straight line, then the cube magically regenerates to
    a cubic form, i want the whole thing to be credible, and smooth... the black border should
    always be around the cube even when split". So nothing is clipped now. What is KEPT
    (`render/cubecut.ts`) is the cube itself narrowed to what it kept, ink line and all, which
    after 0.07s SETTLES over 0.5s: lower and shorter as it gets wider, the same ice the whole
    way. What LEFT (`render/iceslab.ts`, scripted) is one slab off the side the blade was on,
    as wide as the share of ice the hit took (`cut`: a third of a whole cube, half of one cut
    once): the cube's own geometry, paint and ink (`cubeink.ts` `inkOn`), which tips outward
    over its lower edge, lies flat, slides on behind and shrinks away, with a few shards off
    the split. Both pieces keep the ink as thick across their narrow way as on the cube, and
    the hat keeps its shape (the body's scale is undone axis by axis). The camera jolts for
    the draw only and the nose trembles (both off under reduced motion). **An arrowhead never
    breaks**. The last hit breaks the whole cube into chunks (`icechunks.ts`; THROWN AT 8 m/s ONWARD, `BURST`, not at the cube's speed: the camera stands still by then, and at 100 they left the picture in one frame) and the card
    waits 0.75s for it. Seen in slow-motion stills with the cube held nearly still; nobody has
    seen it at speed.
    Self-lit pale ice shines like a lamp past the bloom threshold: `UNDER_BLOOM`. **ITS SOUNDS ARE NINE CLIPS PAUL CHOSE**
    (2026-12-22, `audio/endlesscues.ts`, levels in `audio/oneshots.ts` set by MEASURING the clips: I cannot hear): a hit
    is a blade slice alone, the last hit one of three blows in turn (and no "melted" jingle after), the air is HELD
    from the lip to the landing, a missed jump is a swoosh started as the cube is lost so it peaks as it is put back
    (or goes under), each bar of the end screen lands on a punch ONE AT A TIME and then the coins clink
    (`ui/endlessend.ts`: THE BAR'S OWN `animationend` PLAYS IT, never a timer, which came early, and only the metrics' bars punch: THE SCORE'S HAS A RISER (`riser.mp3`, his tenth clip) that starts with the bar and hits as it lands, which is why that bar takes 0.9s (`SCORE_FILL_S`), and Retry cuts it; every clip starts where its sound does, `HEAD` in `oneshots.ts`; retry or home drops what was still to sound), a purchase drops a coin INSTEAD of the button's
    click (`data-quiet`), and the stage end clinks when it pays. "No overlapping sounds that would sound weird": so
    also THE WALL'S KNOCK IS RATE-LIMITED IN ENDLESS (`main.ts` `wallQuietUntil`): a cube sliding flush touches the wall
    every other step and knocked twenty times a second, measured in a headless run. Which clip plays when was READ in
    headless runs (a probe on `AudioBufferSourceNode.start`); nobody has HEARD it.
    `__endless.slow = 40` stretches a hit so a still can catch it, `__endless.view = [right,
    up, back]` photographs the cube from a side. Checked in stills of the frozen beat; nobody
    has seen it move.
  - **SENSATIONS** (Paul 2026-12-19: "right now i dont have enough sensations when racing";
    his order: this first, upgrades after, bought with THE SAME COINS as the hats). Top speed
    (80 m/s) is reached in seven seconds and was then the same for ever, on a road 18 to 30m
    wide with nothing passing close. Two switches, both on, each off by its own link flag so
    he can compare: **THE RUN GETS FASTER** (`&ramp=1` off, `&ramp=2` another): the engine and
    the ceiling climb to 1.6 times the game's own by 8km, through `PlayerState.pace`, an
    optional field set by `endlessrun.ts` and by nothing else (unset is exactly 1: a test
    holds that, to the last digit). Grip is not scaled, so it gets harder to turn.
    **THE SENSE OF SPEED** (`&rush=0` off; `render/rush.ts`, no physics): the lens widens
    with speed (up to +22 degrees; the chase camera pulls BACK with speed, which hides it),
    white streaks stand in the air round the line of sight above 35 m/s, and a bead of light
    sits on each wall every 12m. No wind sound: no clip ships and this game does not synth.
    **WALLS TURN THE CUBE, THEY DO NOT STOP IT** (`PlayerState.glide`, `sim/glide.ts`, set by
    `endlessrun.ts` alone; Paul: "hitting the side ramps at an angle too perpendicular makes
    us stuck way too easily... the cube should slide off the sides of the ramps as if it was
    going straight, and you should be able to steer without rubbing against the sides and
    slowing down"): all the speed is kept and laid along the wall, and the nose is swung along
    it faster than steering can swing it back. Every other mode keeps its wall (speed into it
    deleted, up to 70% for a square hit, a grind): a test holds both. He drove it: "just
    hugging one side makes it practically impossible to crash, and you go way too quick". So,
    the same day: **THERE IS NO CORRIDOR ALONG A WALL** (`sim/endlessrows.ts`: rows kept 1.2m
    off both walls and a strip a cube wide ran the length of each with nothing in it; lanes
    now span the road, a blade in a wall lane stands AGAINST the wall, every row has one and
    the walls take turns; `Obstacle.wall` marks it), and **RIDING A WALL COSTS, A BOUNCE DOES NOT**
    (`rideWall`, `sim/glide.ts`: past 0.4s of contact the cube loses 30% of its speed a second,
    full throttle settling near 47 m/s of 80). Speed is ALL it costs: for two days the road
    also paid nothing there and the multiplier was lost, until he asked for points as usual
    "now that there are fins on the sides" (2026-12-21). Contact is "touched in the last 0.1s": a
    cube sliding flush touches every other step. **The wall stands where it is drawn** in
    this mode (`glideLimit`), which the game's own does not: see the invariant on banked
    walls. Nobody has driven these three.
  - **THE OBSTACLES ARE FINS OF BLACK GLASS WITH A HOT EDGE** (`render/obstacles.ts`; Paul:
    the coloured wedges "neither look menacing or beautiful"). They are THE ONLY SHARP THINGS
    in a world that went soft the same day, so sharp means danger. The plan is sim's wedge;
    on it stands a blade 2.3 to 3.1m tall, black with a cold rim, its leading edge glowing
    (over the bloom on purpose). `?fin=a|b|c`: swept back, a claw hooked over its point (the
    default, my pick), a dagger. Built at real size per kind, never scaled.
  - **THE ENDLESS ROAD: `&endless=road`** in place of `&endless=1` (`&seed=N` draws another).
    The first one was a closed circuit in ten named stretches with a gate and a title at each,
    in the desert, and Paul refused all of it (2026-12-19): "i dont want the track to be
    sectioned... way more funky... no changes in scenery... the visuals are just the same as
    grand prix... i dont want introductions for each part of the map. i want everything going
    on at the same time, more random succession of track paths... i dont want a real closed
    circuit, i want a repeating sequence. no matter what the track path is, as long as the
    start and end are at a long enough distance from each other, we can just repeat that
    sequence forever". So:
    - **A SEQUENCE DRAWN BY CHANCE** (`sim/endlessroad.ts`): from a seed, sweepers, switchbacks,
      esses, helixes of one to three turns, dives, waves and twisting straights in no order,
      each carrying whatever else the dice give it (a climb that rolls, a turn that narrows),
      18 to 30m wide. Two things are kept true: the heading never strays far from onward, so
      it keeps leaving where it has been, and it ENDS AS IT BEGAN (heading, height, width), so
      one copy follows another by a plain `shift`. `tangle()` refuses a sequence that comes
      near itself or its copies except a level apart; `SEED` (259: five helixes) was picked
      from plots (`node scripts/roadprobe.mjs out.json [seed]`). IT IS 7,967m A SEQUENCE NOW
      (`TARGET_M` 6000, was 4200 and 5,082m; Paul 2026-12-21: "extend the existing track"): the
      same seed, so the first 3.7km are the road he knows, then the jump (below), and the dice
      go on from there (esses, a dive, more helixes). Longer costs load time more than in proportion: the map builds
      in 2.4s at this length (1.1s before), 5 to 8s at 8km. Control points are kept
      evenly spaced: the spline FOLDS where a long gap meets a short one, and a fold is a
      missing wall.
    - **THE TREADMILL** (`core/roadloop.ts`): the game holds one sequence with the end of the
      copy before it in front and the start of the copy after it behind, as far as the eye
      reaches (`VIEW_M`, the fog's far edge, computed exactly: `lead`, `ahead`). Past the far
      seam the cube is put back one shift and nothing on screen moves: the chase camera has no
      memory, and what has (contrail, spray, loose pieces) is cleared. Survival sees its
      distance fall and counts a lap; NOTHING SAYS SO
      (no gate sound, no banner, no lap label, no minimap: `body.endless-road`). What stands
      on the road must agree across the seam: a lap's arrowheads are laid on this sequence
      and THE START OF THE NEXT LAP'S on the copy ahead, AS A SHIFTED COPY of what that lap
      lays here (laid on the copy's own samples, a road 21.59m wide here and 21.60m there was
      five lanes on one side of the seam and six on the other).
    - **ITS OWN WORLD, AND NOTHING IN IT HAS A POINT** (`render/roadworld.ts`,
      `roadscenery.ts`, `roadsky.ts`, `liquid.ts`): no ground. A ribbon of ice above a sea, a
      ringed planet low ahead, and SEVEN WORLDS the run crosses (below; it was one world whose
      sky swung from morning to night and back). The first world had crystal spires, islands with
      trees, balloons and pillars; Paul: "I dont really like the spikey objects in the decor...
      the rounded and liquid looking shapes are what im after... another planet or dimension
      with shapes and things that could never exist in the real world". So along the road,
      each kind on its own slow tide: clusters of liquid that swell and settle and shed drops
      into nothing, drops rising out of the sea, bubbles, tubes arcing out of the clouds,
      knots, chains of rings threaded through each other, hoops of light round the road; and
      the stranger kinds he asked for next ("go even crazier... even more random objects in the
      sky", `roadwonders.ts`): worlds in glass, balls of liquid with moons on a ring, coils and
      one-sided ribbons that turn, schools of small drops, jellyfish, and GIANTS a hundred
      metres across half lost in the haze, which are what makes the world deep.
      `liquid()` is the one look (a pale rim, a wobble, a rise, or glass); `flow.value` is its
      clock. It repeats with the road (placed from one sequence, stood again a shift either
      way) and `clear()` keeps it out of the road AND ITS TUNNELS on every level (its own stretch included since 2026-12-25: things that spread out lay across the road beside them, 39 of 6,294; a test now holds every vertex of everything out of the space over the road): the first
      world's leaning spires crossed the road and he drove through them. The road's stripes
      repeat a whole number of times a sequence. **EVERYTHING LIT MUST STAY UNDER THE BLOOM**:
      a lit colour comes out up to 1.5 times itself and fog is the colour of everything far,
      so pale tints and a pale morning horizon made the first stills white from edge to edge
      (`dim`, `MORNING`). **A SHADER'S `pow` MUST NEVER SEE A NEGATIVE**: two unit vectors dot
      a hair past 1, `pow(1 - that, 2.2)` is not a number, and one such pixel through the
      bloom's blur is A WHOLE BLACK FRAME ("the screen flashes black, like its bugging").
      Measured by driving the sequence headless and reading every frame: 19 black in 3,539
      with the liquids' rim unclamped, none with the liquids hidden, none once clamped.
    - **THE TUNNELS ARE REAL TUBES** (`render/roadtunnel.ts`; "replace with an actual tunnel,
      perhaps see-through or with a lot of lights and colors and liquid forms inside"; he took
      both, alternating): seven a sequence, 180 to 340m, a shell 3m wider than the road and
      closed under it. The road's own walls hold the cube, so no physics. GLASS: see-through,
      a ring of colour every 10m, drops of liquid sliding on it, all under the bloom (the
      first was a storm of white lightning). THE ABYSS (kind `lights`, named for its first
      look: neon bands and lava lamps, which he found too neon: "a more underwater feel inside
      the tunnel, like in the abysses"; the glass one he kept): deep water, ripples of light on
      the ceiling, bells that glow and fade like jellyfish, drifting specks, and THE WORLD GOES
      UNDER WITH IT (`render/abyss.ts`): for the draw alone, the fog becomes deep water and
      closes in and every light in the scene goes down, the cube's own pair included (they are
      the whole scene's: left on, the road stayed in daylight). Drawn FROM THE INSIDE ONLY: the
      camera rides up to 15m behind the cube and leaves the tube on a tight turn, where an
      outer skin would hide the cube. Both are a shader on (round the tube, metres along); the
      shapes are a few metres across (at twice that one filled a third of the view).
    **THE PHYSICS HAS NO UPSIDE DOWN, AND AIR TIME AT THE JUMPS ALONE** (below): everywhere
    else the cube follows the ground. So a "loop" is a helix over itself, a "bump" is a wave
    that changes speed and a "twist" is the bank swinging; a true loop is new physics, not done
    (physics feel is canon: A/B first). Tests hold it: the sequence leaves and ends as it began, both sides of
    each seam are the same road as far as `VIEW_M`, never near itself except 9m apart in
    height, no grade over 40%, no wall missing, what stands on it agrees across the seam, and
    THE REAL PHYSICS steered by `createRaceBot` goes round twice and is put back twice with
    survival's distance intact (154s a sequence), making every jump each time (a hand turns its wheel on the ramps: a bot that holds the middle of the road falls). `__endless.world = 2.5` holds a world (half
    way from the third into the fourth), `__endless.go(playerState, metres)` stands the cube
    anywhere on the sequence, and `wonders.html?world=N&t=S` (`dev/wondershot.ts`) is the look
    sheet of the creatures up close. Paul drove the first world ("very good job on
    the map"); he then saw the liquid world, the tunnels and the fins
    ("very nice"). The stranger sky, the abyss, the ramp and the speed effects are seen in stills only.
    - **THE JUMPS, A PROTOTYPE** (`sim/jump.ts` the rules, pure and tested; `core/endlessjump.ts`
      what a landing says and pays; `render/roadjump.ts` the cut ends and the ramp's arrow boards; Paul
      2026-12-21: "a gap in the track, with a ledge on point a rising up, then a drop, and further
      back, the continuation of the track... a lot of air time (maybe 1.5 seconds), the user can
      fail if his ice cube is not directed properly to point b, but point b... should have a wide
      enough road... in the air, we cannot control the cube anymore, but we can direct it in a way
      that makes landing more smooth... landing should be done in respect to physics, looking like
      a cube sliding, and having a bit of time before gaining back control, kind of like a car
      too... nail or slightly miss a landing, or completely fail by falling into the abyss").
      THE FIRST WAS ONE JUMP, in the middle, behind a 120m straight, onto a landing dead ahead. He
      drove it: "its way too easy, i think the jump should occur at a less predictable time, and
      the landing must not be just a straight jump, there should be an angle. right now it seems
      practically impossible to fail". So now:
      **TWO A SEQUENCE, UNEVENLY APART, NO STRAIGHT IN FRONT** (`JUMPS_AT`: lips 2,215m and 4,946m
      in; the ramp follows whatever the dice had laid; "less predictable" is MY READING of his
      words as "no warning straight and more than one place", not a random place each pass: the
      road repeats). **THE LANDING LIES 16 DEGREES TO ONE SIDE** (`BEND`; 20 until a first-time driver failed four times in four), LEFT THEN RIGHT: the
      line turns just past the lip (the ramp and the lip are straight: the ramp gives no help).
      **A CUBE THAT LEAVES STRAIGHT FALLS, at every speed**: it has to be TURNED ON THE RAMP.
      That version had a landing 200m long and 40 to 56m wide, because a faster cube flew
      further, and he drove it too: "still it feels like there is too much space given to
      make/land the jump, i want there to be the jump, then almost directly a turn or something,
      right now it looks like a plane landing strip". So:
      **THE LANDING IS A PAD AND THE ROAD TURNS AT ONCE** (`PAD_M` 65m, 36m wide narrowing to 32 (28 to 26 until the same four failures),
      level with the ramp's foot and 7m under the lip; then 60 degrees back across at an 80m
      radius, then 40 the other way at 110m so the heading the dice steer by is what it was).
      Five pieces, pushed into the drawing WITHOUT A THROW OF THE DICE: a 70m ramp that steepens
      to a 20% lip, 95m OF NOTHING, the pad, the two turns. The sequence was 7,280m then.
      **EVERY CUBE FLIES THE SAME ARC AND COMES DOWN ON THE SAME SPOT**, 30m into the pad, 35m
      before the turn: gravity in the air goes with the square of the launch speed
      (`Air.g`, set in `launch`), so 1.5s in the air at 80 m/s, 1.3s at 93, 1.1s at 110, 1.0s at
      128, all 126m. A CHEAT ON PHYSICS AND MY CALL: with the game's one gravity the cube at the
      run's ceiling flew 250m and nothing short of a strip could catch it. Say so if asked.
      MEASURED with the real physics, AT 20 DEGREES AND THE NARROW PAD (today's numbers are below): a launch 10 to 22 degrees toward the landing lands, AT
      EVERY SPEED (it was 6 to 26 at 80 m/s), perfect from about 14; with the wheel hard over
      that is the last 15-25m of the ramp at 80 m/s, 20-30m at 93, 20-35m at 110, 25-40m at 128:
      a window of 0.12 to 0.15s. Straight on, too long, the wrong way, or riding either wall up
      the ramp (endless's glide turns the cube along it and it leaves straight) is a fall at
      every speed: the old soft spot at the inside wall is gone with the wide landing.
      **ARROW BOARDS ON THE RAMP'S OUTSIDE BARRIER POINT AT THE LANDING'S SIDE** (`rampSigns`,
      `render/roadjump.ts`): the ramp hides the landing until the cube is in the air, so without
      a sign the side was a coin toss. First it was chevrons painted on the ramp (mine); Paul:
      "i prefer road indications like in the mountain road or like in mario kart: as arrows
      (perhaps red "<") on the road barriers". Eight boards, 4.4m by 3m, every 9m up the ramp on
      the barrier AWAY from the landing (where a bend's signs stand), turned 40 degrees to face
      the cube, a red arrow on pale ice, both under the bloom. Hoops of light are kept off the
      jumps (one stood at the lip like a gate).
      **A FRIEND OF PAUL'S DROVE IT: FOUR TRIES, FOUR FALLS** (2026-12-21: "the 2 first times he did
      not see the arrows, the 3rd time he misunderstood that the arrows said to "go straight" and
      the 4th time he just missed his landing"; and "it does not feel satisfying at all. someone
      said it was missing a "pop"... no real sensation, no wow factor"). Three answers, all first
      guesses, NOBODY HAS DRIVEN THEM. **(1) A WALL OF TWO BIG ARROW BOARDS HANGS IN THE GAP, DEAD
      AHEAD** (`rampSigns`: 13m by 8.9m each, 58m past the lip, 4.5m above it so the lip does not
      hide it from the ramp's foot, on the line a cube that goes straight would fly and a little
      to the outside): where a bend's chevrons stand in a racing game. A row of arrows receding
      along a straight barrier reads as "the way on"; the barrier's row is kept and runs into the
      wall. A cube on a landing line passes beside the wall; nothing there is solid.
      **(2) EASIER**: 16 degrees and a wider pad. MEASURED: a launch 6 to 20 degrees toward the
      landing lands at every speed (was 10 to 22), perfect from 10-12; with the wheel hard over
      that is the last 10-25m of the ramp at 80 m/s (was 15-25), 10-30m at 93, 10-35m at 110,
      15-40m at 128: about twice the window in time. Leaving straight still falls, and so does
      the wrong way or too long; the wheel held over the WHOLE ramp now reaches the pad's edge
      for a ROUGH landing (it fell). **(3) THE POP** (`sim/jump.ts` `POP`, `core/endlessrun.ts`,
      `render/rush.ts`, `render/chipfx.ts` `thump`): THE LIP KICKS the cube up 5.3 m/s on top of
      the ramp's own (15 degrees off it, not 11; 6.9m over the lip, not 4.6; down at 29 m/s, not
      22; gravity 32 so the distance and the 1.5s are the same); at the lip the wall's knock and
      THE BOOST'S WHOOSH for as long as the flight (the two real clips there are; no jump clip
      ships), the lens opens 12 degrees more and the streaks come up; OVER THE TOP TIME SLOWS to
      55% (`EndlessRun.time()`, scales the loop's accumulator in `main.ts`; nothing is steered up
      there; `&hang=0` off); coming down, the camera takes a knock sized by how askew it landed
      and ice sprays from under both sides. A test holds the kick and the weight of the landing.
      **NEWCOMERS COULD NOT LEARN IT BECAUSE THE LANDING COULD NOT BE SEEN** (Paul, same day, watching
      them: "they dont understand if they have to drift, expect to be directed in the correct
      direction and land at all times, or steer too much"; then "the issue with jumps is that you
      dont see the track where you land on. perhaps before every jump, either have the landing
      point always visible up to the point leading to the ramp, have the ramp itself transparent
      like glass, or always have a steep descent before jump ramps"). NO STEERING IN THE AIR ("lets
      not implement steering in the air for now": I had proposed it). Built, all of it a first guess
      seen in stills and one headless run that landed: **(1) EVERY JUMP IS COME AT OVER A CREST**
      (`CREST` 45m: `UP_M` 220m of climb that hides it, `DOWN_M` 180m of descent, 37% at its
      steepest, from which the ramp, the gap and the pad off to its side lie below; no fin on the
      descent, no tunnel or hoop from the climb's foot: `JumpSpan.open`). The road is 8,069m for
      it (lips 2,615m and 5,740m; the dice's moves are the ones they were) and A WORLD IS 2,650m
      (`WORLD_M`, was 2,400: three worlds a sequence, or passes start in the same worlds); the map
      builds in about 3.5s. **(2) THE RAMP IS GLASS** (`roadworld.ts`, `&glass=0` the ice ramp): the
      pad shows through it, edge on. **(3) THE PAD IS GREEN WITH SIX TALL LAMP POSTS** (`padPosts`:
      MINE, not asked for, shown to him in the same stills): from the descent the pad is a sliver
      300m off seen at 8 degrees, and colour and posts taller than the lip are what the eye finds.
      **(4) THE CHASE CAMERA SEES THE CUBE** (`render/camclear.ts`, endless only, for the draw
      alone): it rides 15.5m behind the cube's NOSE and 4m above the CUBE, so down any grade past
      26% it was under the road looking at its underside (found on this descent; the dice's own
      dives reach 36%), and steering on a descent swung it out over the banked outside edge, behind
      the rail (Paul, 2026-12-21: "when the track is going downward and we are steering, our
      vision is blocked by the sides of the track"). The line from camera to cube is walked and the
      camera lifted until it clears the road ACROSS ITS BANK and the rails (`liftFor`). Measured
      over 48,492 poses: hidden in 1,034 with no lift, 395 with the first version (the road's
      middle only), none now, lifting in 14% of poses (the first lifted in 15%). A test holds it.
      IT TREMBLED ON DESCENTS ("sometimes when we are going downward, the camera trembles a bit"): the
      road's height was the NEAREST SAMPLE's, which steps 18cm every half metre on a 37% grade. It is
      read between samples now and the lift is eased by a filter (`easeLift`), not a rate limit: the
      lift's frame-to-frame change of change went from 7.8cm on average to 0.4cm, measured.
      THE OTHER MODES' CAMERA IS UNTOUCHED: nobody asked, and nobody measured it there.
      **P ON THE END SCREEN DID UN-FREEZE THE RUN** (the end freezes with `paused`, and the pause
      toggle flipped it): `togglePause` now refuses a player's pause once an endless run is over.
      THE TRACK STILL RUNS THROUGH THE GAP: those samples are the line distance is measured by,
      are not drawn, hold no wall bead, and are never a surface. IN THE AIR it is a thrown stone:
      the speed and line it left with, the gravity its launch set (32; it was 25, what the game's slopes pull
      with, at top speed), the nose where it was, and no input reaches it. **IN THE AIR THE GAME'S
      QUERY IS NOT ASKED** (`Air.at`, a forward search of this jump's own samples): far from the
      road `followTrackIndex` looks the whole track over for any cross-section the point is in
      line with, and angled jumps "landed" on a stretch a level below running the other way, and
      on the run-out 190m ahead of the cube. Only this jump's landing, as far as the end of the
      turn after its pad, is a landing; on touchdown `reattach` hands the search back. THE RAMP IS A
      LAUNCHER: no slower than nine tenths of top speed whatever the cube arrived at, so the gap
      is missed by aim and never by a fin hit before it (my call, not his: say so if asked). A
      LANDING IS GRADED by the worse of two angles, the line of travel off the road's and the nose
      off the line of travel: PERFECT under 6 degrees (steering back in 0.15s, 300 points, the
      multiplier built like a close call), GOOD under 14 (100 points), ROUGH beyond (nothing, up
      to 30% of the speed gone, up to a second without steering). While it settles
      (`PlayerState.landing`) stepPlayer takes the throttle only, the tires have 15% of their
      sideways hold so the cube SLIDES on the line it came down on, and the nose swings round to
      that line. BESIDE THE ROAD OR SHORT OF IT, 0.6m under its surface, it is LOST: it falls, and
      10m under the landing A MISS COSTS A HIT, NOT THE RUN (Paul, 2026-12-21: "maybe it would be better if missing a
      landing from a jump counts the same as hitting a fin (-1)?"; it ended the run whatever ice was left): a third of a
      cube and the multiplier, and the cube is stood back on the pad it missed (`JumpRun.back`: the middle, along the road,
      at 0.7 of its top speed there), with the banner "Missed the jump / ice lost". AT THE PAD'S NEAR EDGE (3m in), SOON
      (10m under the landing, a third of a second) AND BLINKING for 1.5s (`endlessrun.ts` `pose`; his words: "at the edge
      of the destination ramp, with a blinking cube so that we understand we are back on track, and maybe reset the cube
      a bit earlier"): the first version waited for a 30m fall and stood it 16m in. The blink is not seen in any still. With no ice left for it, the
      run ends ("Into the abyss!"). A test holds that it drives on from there; nobody has driven it. No fin, tunnel,
      hoop or wall bead on a jump. `PlayerState.air`, `landing` and `touchdown` are optional and
      set here alone: unset, the one number added to stepPlayer's sums is a grip scale of exactly
      1. stepPlayer sits AT the 250-line limit and player.ts at its limit of functions: the hooks
      are two lines, and one statement was joined to make room. Tests hold the shape (several,
      uneven, straight ramp, a pad BEND to one side and a turn within 70m of it, sides in turn),
      the flight (a parabola, input ignored), the launcher, the same spot at every speed, that leaving straight, too far or the wrong way is a fall,
      the three landings, and that a turn of the wheel in the ramp's last metres lands at every
      speed, with the real physics. `sim/jump.ts` SHIPS inside the physics chunk, as `glide.ts`
      does (player.ts imports it); nothing in a production build sets its fields.
      `__endless.jumps` holds their samples. Seen in stills and in headless runs of the real game
      (straight: the abyss; the wheel for the last 24m: "Perfect landing!"; my headless wheel is
      coarse, frames are slow there, and 16m and 20m fell where the tests land them); NOBODY HAS DRIVEN IT, and
      every number is a first guess.
    - **SEVEN WORLDS, A NEW ONE EVERY 2.4km** (`sim/endlessworlds.ts` says which, pure and
      tested; `render/roadworlds.ts` what each is; Paul 2026-12-21: "when the track sequence
      repeats itself, the world does not change that much, and you can feel like you are just
      repeating the race you just did... I want changes in sequences to feel like we have
      entered new worlds, thanks to lots of color and vibe changes, maybe addition of
      aurora-like fog, clouds that look like a flowing liquid, immersive things"). Morning,
      coral dusk, aurora night, acid lagoon, molten gold, violet nebula, candy; the last 700m
      of each turns into the next. A sequence of the road is three worlds long, so each pass
      starts three worlds on and the same stretch is not seen in the same world for seven
      passes. A world is: A SKY (the dome's keyframe; the heat is held at 0 and `ROAD_DAY`,
      the journey's day, is REWRITTEN every step with the blend, so dome, fog and lights
      follow; `main.ts` re-reads it on a restart); THE SEA (`render/roadsea.ts`: one flowing
      liquid under the road, noise folded through itself twice, in the world's three colours,
      and the mounds that were balls of cloud wear the same pattern); VEILS OF LIGHT that hang
      in the world (`render/roadveil.ts`), BACKGROUND ONLY: they stood alongside, overhead and
      across the road at its own height for an afternoon, and he liked them but "they seem to
      block vision on the track sometimes, as they are laid out on the track, and seem like
      some sort of green finish mark, they should only be part of the background". Alongside
      alone now, and every part of a sheet is 30m clear of every stretch of road on every level
      (an askew sheet 400m long crossed the road it stood beside). Blended over, never added:
      light added to a bright sky is a white screen; MIST (the fog begins up to 120m nearer; it ends where it
      did, the seam is built to that); and THE LIQUIDS (`render/liquid.ts`): every colour is
      turned round the wheel by the world's angle, rims show a neighbouring colour, tubes can
      carry running bands, and EACH WORLD STANDS A DIFFERENT TWO THIRDS OF WHAT THERE IS (an
      instance carries the draw of its 90m square, `aCell`, the same for its three copies, and
      swells out of nothing or back as the world turns). NO WORLD IS PALE OR DARKER THAN THE
      NIGHT: the bloom, and the blades are black glass.
    - **THE CREATURES WERE REMADE AND JOINED** (same message: the jellyfish "look cool in
      principle, but are executed in a cheap, undetailed, and lazy fashion"; "add things that
      are even more liquid and random, i want trippy stuff"). The jellyfish (`render/
      jellyfish.ts`) is a glass bell with a wall, a curled lip and sixteen scallops, a stomach
      and lobes showing through, four frilled arms and sixteen tentacles; it pulses and what
      hangs sways. Schools are fish with tails that bend. New (`render/roadoddities.ts`): weed
      groves out of the sea, rivers of liquid wandering through the air, spiral galaxies of
      drops, totems of flattened drops. COUNT THE TRIANGLES: nothing here is culled (one mesh
      spans the road), merges are INDEXED, and the many (mounds, drops, fish) use light shapes;
      the first version was 5.1M triangles of scenery a frame, now 4.05M, 60 a second in
      headless Chrome on an M1 Pro at 1280 wide, which says nothing of a retina screen or a
      weaker machine. All of it seen in stills; nobody has seen it move.
- **Dev previews** (DEV builds only, nothing saved): `race.html?icicles=N` sees the
  game from any rank, `&finish=1..6|melt` ends the race on the grid so the end
  screen can be looked at (a finish, not a melt, also plays the REAL finish shot behind it:
  `window.__finishShot`, `main.ts`), `?ladder=reset` (either page) makes the browser a
  NEWCOMER, whole: the ladder, the stage road, the locker, the hint flags and
  `webcube.lastTrack`, so the first-visit drop fires (`trackselect.ts` `devNewcomer`; it
  cleared the ladder alone, and Paul reset and got the menu), `?coins=N` (any page) sets the coins to N, once (`data/stageprogress.ts`), `?p=0.9` forces a
  pack pace (unrated), `?hat=witch|straw|santa|none` (either page) overrides the locker's hat
  (`render/cubeink.ts`, the cartoon look Paul chose 2026-12-17; `hats.html` is its look sheet, melt included), `?ink=world` puts the same line on the rails and the props
  (`render/worldink.ts`, by mesh NAME: `rail`, `prop`). `?scenery=1` (ember world) swaps the even scatter
  for ZONED cartoon scenery (`render/scenery.ts`, `toonprops.ts`): each quarter of the lap grows
  something else, plus an oasis and a giant cactus as landmarks (Paul 2026-12-17: "empty tracks
  with a bit of decor"). A look test: `scatter.ts` and `props.ts` are still what ships. The end screen is staged (result, then rank, then buttons)
  and plays faster after a player's fifth race; a click skips it. Where the icicles
  came from pops under the board AND stays as a small receipt under the rank tile:
  the answer to "too fast to read" was a record that waits, not a longer sequence.

## dev/

`dev/` is a quarter of the source and, apart from Grand Prix's page (above), no
player ever runs it. `index.html` and `race.html` are the build inputs; `editor.html`, `metrics.html`, `survival.html` and `concept.html` are
served under `vite dev` but never bundled, and `cubeshot.ts` is gated behind `?cube=1`.
The metrics dashboard is four pages on a shared library: `overview.html`→`overview.ts`
(the CrazyGames scorecard on THEIR definitions, Grand Prix against time trial, portals,
the last visits), `endless.html`→`endlessmetrics.ts` (THE ONE TO OPEN FIRST, 2026-12-25: Endless and Time Trial on one
switch, what they do not share in `modeparts.ts`; four numbers,
where people stop, who came, the rest folded; Paul had found these pages "way too much unnecessary info", ugly and slow. "Start
fresh now" keeps a MOMENT in the browser, nothing is deleted, and only events after it are read, FROM THE TABLE by its index
and not through `v_events_clean`, which walks the whole history per page of rows; "hide" leaves a player out, Paul's own
name and a friend's from the start; the stream becomes visits in `endlessruns.ts`, pure and tested, and a run's packed slug is
written and read in one file, `net/runslug.ts`),
`metrics.html`→`metrics.ts` (time trial) and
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
- **THE PICTURE IS BUILT FOR THE AVERAGE COMPUTER** (Paul 2026-12-23: "i'd like my game to look and feel really good for
  the average computer used on crazygames. i know mine is probably better than average"). Four files:
  - `render/sight.ts`: the endless road's world is instanced meshes spanning the whole road, and all of it was drawn
    every frame (5.9M triangles). It hands the GPU what is in view, nearer than the fog's end and standing in this
    world, with a lighter shape for what is small on screen (`Batch.low`): 0.6M. Its lists are refreshed as the camera
    moves, NOT every frame: checking everything each frame cost a slow processor more than it saved the GPU. A new kind
    of scenery goes through `batch()`; a single far-off mesh through `sightOf(scene).still(mesh)`, which stops its matrix
    updating (say `moved()` after moving one). `scene.userData.whole = true` draws everything, to compare.
  - `render/finish.ts` replaces three's composer, bloom and output passes: the same glow, starting at a quarter size,
    and `smooth(4)`, edge smoothing by multisampling. FXAA was tried and crumbled the cube's ink line. A line one pixel
    wide needs more light to glow once smoothed (`world.ts`, the start net).
  - `core/quality.ts`: QUALITY IS CHOSEN ONCE, BEHIND THE LOADING SCREEN, AND NEVER CHANGES IN PLAY (Paul, same day: "the
    game constantly goes from low to high quality, with black flashes. i want a seemless experience, no abrupt changes in
    graphics"). A few frames are timed at load (`chooseQuality`, `main.ts`; rules `chooseTier`, tested): 0 everything, 1 no
    smoothing, 2 at 0.8, 3 at 0.65 without glow; kept in `webcube.quality`. A LADDER THAT MOVED DURING PLAY WAS BUILT TWICE
    AND REFUSED TWICE: do not bring it back. RESIZING A CANVAS EMPTIES IT, so a resize after the draw is one black frame:
    a window resize only sets a flag (`resized`), and `animate` applies it before it draws.
  - `render/nearfade.ts`: what the cube goes through, the camera goes through 0.2s later, and one frame was all black (a
    fin), blue (the jump's boards) or white (Grand Prix's banner). They fade as they near the camera; a fin off to the side
    does not. Anything new and solid that can stand on the racing line takes `nearFade` too. Proved by reading the canvas
    at the end of every frame of driven runs: no black frame, one picture size, no jump in brightness but a tunnel's mouth.
  Also: the sky and the sea are drawn LAST of what is solid (the dome at the far plane), so nothing opaque may skip
  writing depth; and `liquid()` is one shader with its look in uniforms (three had shared the first look with all of
  them: no fish swam, no drop rose). Measured on an M1 Pro at 1366x768: GPU 4.8 to 2.8ms a frame, smoothing aside
  (it about triples that: it is for strong machines). NEVER MEASURED ON A REAL CHEAP LAPTOP.
- **A PHONE'S PICTURE IS DRAWN AT UP TO TWO PIXELS TO A PAGE PIXEL** (`LOOKS` in `core/quality.ts`; Paul 2026-12-25, on his
  iPhone: "the graphics are so low on my phone"). Every screen got one picture pixel a page pixel, and his phone packs three:
  it drew 650 pixels blown up to 2,000. Touch screens now have two looks over the old ones (x2, x1.5), taken only where a frame
  fits; a weak phone lands where it did; computers are unchanged. Still chosen once, at load. A shader that sizes points in
  pixels multiplies by `pointScale` (`render/pointscale.ts`); the glow is told the scale. `?picture=show` prints what each look
  costs on that very device and `?picture=0..5` forces one (ships): `TOUCH_MORE` is a guess until read on real phones.
- **Y8'S BUILD HAS NO GRAND PRIX EITHER** (Paul 2026-12-25, `NO_GP=1` in `build:y8`), and endless's Retry and pause Restart take an ad
  break once three runs have ended since the last one (`MIN_RACES.endless`, `net/y8ads.ts`); the R key never does.
  AN AD CAN COME LATE (over 3s after the press; one of Y8's two providers fetches it only then): the run is paused under it and the sound comes back after
  (`ad-late` / `ad-gone`, `main.ts` `hold`). It used to run on under the ad and stay silent. Proved with a stand-in SDK, never with a real Y8 ad.
- **"FULL WINDOW"** (`ui/fullwindow.ts`, itch's build, an iPhone inside itch's page only): opens the game in a tab of its own,
  where no thumb lands on itch's page and zooms it. Menu and start lines, never while driving. The save goes along after the
  address's # (`data/carry.ts`, `main.ts`'s first import), only into a browser that has never played. `input/touch.ts`
  refuses every touch on the road, or Safari reads steering and drifting as a pinch.
- **`events.time_ms` is overloaded**: milliseconds on `lap_finish`, **metres** on
  `survival_end`, a **displayed lap** on `survival_medal`, the **three-lap race
  time** on `race_finish` (null if the cube melted) and **ms into the race** on
  `race_quit` and `race_abandon`, **ms on the grid** on `grid_left`, **your time minus the best other finisher's** on `race_gap` (negative: you won), the **line** on
  `js_error` (whose `track_slug` is the error message, not a track), and the **ad's
  length** on `ad_end` (slug: the break's name), **metres** on `endless_end`, the **lip** on `endless_jump` and the **price** on `shop_buy` (`net/endlessevents.ts`). Every metrics view states
  which meaning it reads (migration 0042 header). Never mix them. The last four
  are from `net/blindspots.ts` and `net/y8ads.ts`.
- **On a banked road the physics' wall is NOT where the rail is drawn, and the cube is drawn
  to hide it** (`render/wallfit.ts`, Paul 2026-12-19: "the cube looks like it sinks inside the
  side walls, fix this without affecting leaderboards"). `stepPlayer` measures the cube across
  the road against `right`, which leans with the bank, so its wall is further out than the
  drawn edge and its ground lower on the high side: the cube's side went 0.36m past the edge
  on Short Circuit, 0.49m on Snow Splits, 1.55m on the endless road, and a cube turned against
  a wall has a corner 0.2m further out again. Changing that is changing every recorded lap, so
  it is not changed: `fitToRoad` moves the DRAWN cube (player and ghosts) inside the drawn
  edge and onto the drawn ribbon, and never the state. `?wallfit=0` (DEV) shows what it hides.
  Endless alone has the true wall in its physics (`glideLimit`). A test holds every walled
  sample of every track, and that a cube in the middle of the road is not moved.
- **A medal is a drawing, and the art is code** (Paul 2026-12-18: the pixel squares "look very
  bad"). `node scripts/makemedals.mjs` writes `src/assets/medals/{bronze,silver,gold,ice}.svg`
  (STAR COINS, his pick from two sets shown on the real pages: bronze in a laurel, silver on a
  ribbon, gold with wings, and a frost star for ice; original drawings in the cube's cartoon
  line) and `style.css` puts them on `.medal.<tier>`; an unwon one is the same drawing greyed.
  Every place that shows a medal uses that class, both modes (the win celebration, `.tw-medal`, included since 2026-12-25: it was still a CSS cube), so a size is a CSS width on the
  spot, never a `transform`. `makemedals.mjs emblems` writes the set he passed over (shield,
  wings, flame). `.medal.trainer` is still Professor Ice's dot. **The same script draws THE
  COIN** (`src/assets/coin.svg`, `.coin`, `COIN` in `ui/stagetext.ts`): it stands where the
  word "cash" was, a gain beside it is GREEN (`.st-plus`), and on the menu the total stands
  over the skins it buys (`ui/locker.ts`), not over the band.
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
