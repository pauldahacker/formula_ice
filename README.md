# Formula Ice

A browser racing game where you drive an ice cube. Three.js and TypeScript, no
framework, with leaderboards, ghosts and analytics on Supabase.

**Play it:** [itch.io](https://p2dev.itch.io/formula-ice) or
[Y8](https://www.y8.com/games/formula_ice_race_drifting)

## The game

- **Grand Prix:** three-lap races against five recorded laps from real players.
  Your cube melts as you drive, snowflakes on the road refreeze it, and a rank
  ladder decides how fast the next pack is.
- **Time Trial:** laps against the clock on six tracks, with medals, a world
  board and other players' ghosts to chase.

Controls: WASD or arrows to drive, Space to drift. Touch controls on a phone.

## Run it

Node 22 is what CI uses.

```bash
npm install
npm run dev
```

The game runs without a database: leaderboards and ghosts stay off until
`.env.local` holds the two values named in `.env.example`.

## Check a change

```bash
npm run check
```

This runs the structure lint, the type check and the tests, which is also what CI
runs on every push. The tests have no framework: they load the real modules through
Vite and cover the failures nobody would see by playing, such as a lap that stops
counting, a ladder that pays the wrong amount, or the server's rules drifting from
the client's. What the game looks and feels like is not tested, and has to be driven
by hand.

## Build

```bash
npm run build        # dist/        CrazyGames, SDK included
npm run zip:nosdk    # dist-nosdk/  itch, SDK stripped
npm run zip:y8       # dist-y8/     Y8
```

Nothing deploys automatically. Each portal is a manual upload.

## Layout

| folder | job |
|---|---|
| `src/core/` | boot, the game loop, shared constants |
| `src/sim/` | deterministic simulation: physics, the road, lap validation, the race economy |
| `src/render/` | everything three.js: cube, world, sky, effects, ghosts, camera |
| `src/ui/` | all DOM: HUD, menu, settings, minimap |
| `src/input/` | keyboard and touch |
| `src/audio/` | music and sound effects |
| `src/data/` | tracks, records, preferences |
| `src/net/` | Supabase: leaderboards, analytics, identity |
| `src/dev/` | the track editor and the metrics dashboards (not shipped), plus the Grand Prix page |
| `supabase/` | migrations and edge functions |
| `tests/` | the headless checks |

Physics runs at a fixed 120 steps a second, and a ghost recording is one frame per
step, so a recorded lap replays exactly.

## How it was built

Written with [Claude Code](https://claude.com/claude-code). [CLAUDE.md](CLAUDE.md) is
the working agreement: the architecture, the invariants that are easy to break, what
was measured and what was already tried and reverted. Start there to understand why
the code is the way it is.

## Known limits

- `src/core/main.ts` and `src/ui/ui.ts` are each one large closure, about 2,600 and
  2,100 lines. Splitting them is planned and not done.
- The tests cover the rules, not the screen: roughly a tenth of the source by line.
