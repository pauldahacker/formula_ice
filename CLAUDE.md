# Formula Ice

A browser ice-cube racing game. Three.js + TypeScript + Vite, no framework, no
UI library. Ships to CrazyGames (with their SDK) and to itch/Y8 (without it).
Leaderboards, ghosts and metrics run on Supabase.

```bash
npm run dev          # vite dev server
npm run build        # tsc && vite build      -> dist/        (CrazyGames, SDK included)
npm run zip:nosdk    # build + zip            -> dist-nosdk/  (itch/Y8, SDK stripped)
npm test             # headless checks, no framework, no new deps
```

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
| `dev/` | **not shipped.** Track editor, metrics dashboard, store-cover renderer |

`dev/` is a quarter of the source and no player ever runs it: `metrics.ts` throws
in a PROD build, neither `editor.html` nor `metrics.html` is a build input, and
`cubeshot.ts` is gated behind `?cube=1`. Skip it unless you are working on tooling.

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

## Verifying a change

There is no framework and no CI. In rough order of what catches what:

1. `npm run build` — runs `tsc` first, so type errors gate everything.
2. `npm test` — the silent-failure net: lap detection against all six recorded
   trainer laps, reverse and shortcut laps, two-lap counting, trainer easing,
   medal ladders, ghost codec. Read the header for measured coverage AND its
   known blind spot.
3. Drive it. `npm run dev`, then all six tracks. Anything visual — camera feel,
   layout, colour, whether a control is reachable by a thumb — is invisible to
   both of the above.
4. On a real phone. 44% of players are on touch and the emulator will not tell
   you how the joystick feels.

## Style

Files aim for ~200 lines and functions for ~30, as a target with annotated
exceptions rather than a rule. Cohesive linear code — `stepPlayer`'s six numbered
stages, a geometry builder that fills one buffer — stays whole; a comment says why.

The long rationale comments are load-bearing documentation, not clutter. They
record what was measured and what was already tried and reverted. Move them with
their code.
