// The melt race prototype page (race.html). Dev only - never a build input.
//
// Boots the real game (core/main.ts) in survival mode on a track, with a field
// of entry-level ghosts from the leaderboard handed in through the seam in
// sim/meltrace.ts, and a panel to tune the rule live. Everything the page adds
// is read-only over the game: main.ts owns the loop, this owns the numbers.
import { setMode } from '../data/mode';
import { TRACKS } from '../data/tracks';
import { fetchEntryField, NEWCOMER_SLOW_SPREAD } from '../net/ghostfield';
import { setMeltRaceField, RACE_COLORS } from '../sim/meltrace';
import { ruleForRank } from '../sim/meltrank';
import type { FieldEntry, MeltRaceField, MeltRaceRule, MeltVerdict, RaceClock, RaceResult, GhostStanding } from '../sim/meltrace';
import { rowHtml } from '../ui/boardhtml';
import { iconRestart, iconHome } from '../ui/icons';
import { playClimb } from '../ui/survivalclimb';
import { goHome } from '../ui/topbar';
import { y8Break, y8Due, y8NoteRace, MIN_RACES } from '../net/y8ads';
import { trackEvent } from '../net/analytics';
import { watchRace, installErrorEvents } from '../net/blindspots';
import { trackSlug } from '../net/rest';
import { points } from '../sim/raceladder';
import { displayName } from '../data/tracks';
import { applyRace, packPercentile, packMeltOuts, rankOf, finishCall, isClimb, RACE_FIELD } from '../sim/raceladder';
import type { Outcome } from '../sim/raceladder';
import { loadLadder, saveLadder, paintOutcome, isBrief } from './raceladderui';
import { recentOpponents, rememberOpponents, trackOpen, rankThatOpens } from '../data/racemode';
import { fetchStarterPack, SHIPPED_TRACKS } from '../net/starterpack';
import { fetchStagePack } from '../net/stagepack';
import { STAGES } from '../sim/stages';
import { paintStage, bandLayout, stageIntro, stageCall, cubeBetween } from './racestage';
import { devNewcomer } from '../data/trackselect';
import { roadOpen, currentStage } from '../data/stageprogress';
import { loadBestRun, saveBestRun } from '../data/bestrun';
import type { GhostRecording } from '../render/ghost';
import { packRate } from '../sim/racepace';
import { submitStanding, adoptSeed } from '../net/gpboard';

// FIRST, before any of this page's code can throw: main.ts installs the same reporter,
// but main.ts is imported at the end of boot(), so a crash up here was invisible - on
// Y8, 2026-10-05, two of four newcomers reached this page (arrive) and nothing after,
// and the events could not say whether the code crashed or was still downloading.
installErrorEvents();
const params = new URLSearchParams(location.search);
if (import.meta.env.DEV) devNewcomer(); // ?ladder=reset: every Grand Prix save, before any is read
// SOLID GHOSTS (dev prototype, sim/solidpack.ts): ?solid=1 or =dodge turns them on and it
// STICKS for the browser tab, ?solid=0 turns them off. It used to live in the address
// alone: "Next stage" and the menu's Race load a new address, the flag was gone, and the
// opponents (opaque now, flag or not) could be driven through "as if they were not there"
// (Paul). A tag in the corner says which it is.
function solidMode(): 'hold' | 'dodge' | undefined {
  if (!import.meta.env.DEV) return undefined;
  const KEY = 'webcube.dev.solid';
  let mode: string | null = null;
  try {
    const asked = params.get('solid');
    if (asked !== null) sessionStorage.setItem(KEY, asked === '0' ? '' : asked === 'dodge' ? 'dodge' : 'hold');
    mode = sessionStorage.getItem(KEY);
  } catch {
    mode = params.has('solid') && params.get('solid') !== '0' ? 'hold' : null; // storage blocked: the address alone
  }
  const tag = document.createElement('div');
  tag.id = 'solid-tag'; // race.html hides it under the end screen, where it sat on the result
  tag.textContent = mode ? `solid ghosts: ON (${mode})` : 'solid ghosts: off';
  tag.style.cssText = `position:fixed;left:8px;top:78px;z-index:70;padding:3px 8px;font:12px Menlo,monospace;color:#fff;background:${mode ? 'rgba(20,120,60,.85)' : 'rgba(120,30,30,.85)'};pointer-events:none`;
  document.body.appendChild(tag);
  return mode === 'dodge' ? 'dodge' : mode ? 'hold' : undefined;
}
const num = (k: string, d: number) => {
  const v = Number(params.get(k));
  return Number.isFinite(v) && params.has(k) ? v : d;
};

// A bare visit lands on the first track, in survival. `unlock=all` only opens
// the GAME's medal chain; the race has its own, on ranks (sim/racetracks.ts),
// and a locked map sends you to the furthest one you have opened.
const ORDER = TRACKS.map((t) => t.url);
const ladderAtLoad = loadLadder();
params.delete('ladder'); // applied above; a redirect must not carry it
// THE STAGE ROAD IS GRAND PRIX NOW (sim/stages.ts; Paul, 2026-12-17): this page runs a
// STAGE - its track, its laps, its shipped pack, melting or not - and the end screen pays
// its medal and cash. ?stage=N names it; without one it is the stage the menu would offer
// (data/stageprogress.ts). A stage not opened yet falls back to that one too, except in
// DEV, where any stage can be looked at. The rank ladder is hidden, not removed: ?ranked=1
// (and the dev previews ?p= and ?icicles=) still run it, and a stage never touches it.
const ranked = params.has('ranked') || params.has('p') || params.has('icicles');
const askedStage = Math.round(num('stage', 0));
const stageNo = ranked ? 0 : STAGES[askedStage - 1] && (import.meta.env.DEV || roadOpen(askedStage - 1)) ? askedStage : currentStage() + 1;
const stage = STAGES[stageNo - 1] ?? null;
const asked = stage ? stage.track : Math.max(0, ORDER.indexOf(params.get('track') ?? ORDER[0]));
let allowed = asked;
while (!stage && allowed > 0 && !trackOpen(allowed, ladderAtLoad)) allowed--;
if (params.get('track') !== ORDER[allowed] || params.get('mode') !== 'survival' || params.get('unlock') !== 'all') {
  params.set('track', ORDER[allowed]);
  params.set('mode', 'survival');
  params.set('unlock', 'all');
  location.replace(`${location.pathname}?${params}`);
} else {
  // A throw in here would leave the loading overlay up for good, so the page
  // says what happened instead.
  void boot().catch((e: unknown) => {
    console.error('[race]', e);
    const v = document.getElementById('rp-verdict');
    if (v) v.textContent = 'the race could not start - reload to try again';
    document.getElementById('loading')?.remove();
  });
}

// Declarations, hoisted: boot() is called above, and since the lobby it reaches both
// before its first await (as consts they threw "before initialization").
function el(id: string): HTMLElement {
  return document.getElementById(id)!;
}
function clockText(ms: number): string {
  const m = Math.floor(ms / 60000);
  const s = (ms % 60000) / 1000;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
}

async function boot(): Promise<void> {
  // race_boot: this page's code is running; time_ms is how long the download took. An
  // `arrive` with no race_boot is a page whose chunks never finished loading.
  trackEvent('race_boot', trackSlug(params.get('track') ?? ''), Math.round(performance.now()));
  setMode('survival');
  const track = TRACKS.find((t) => t.url === params.get('track')) ?? TRACKS[0];
  // The melt eases in with the ranks (meltrace.ts ruleForRank); ?lead= and friends
  // pin a value for tuning. ONE object, mutated: main.ts reads it every step.
  const pinned = (rank: number, races: number): MeltRaceRule => {
    const r = stage ? ruleForRank(0, 2) : ruleForRank(rank, races); // a ladder's first two races melt at the old, gentler rate (meltrank.ts); a stage, at Snowflake's
    return { ...r, leadScale: num('lead', r.leadScale), draftScale: num('draft', r.draftScale), draftM: num('draftm', r.draftM), rate: stage && !stage.melt ? 0 : num('rate', r.rate ?? 1), rowEveryS: num('rows', r.rowEveryS ?? 3.6) };
  };
  const rule: MeltRaceRule = pinned(rankOf(ladderAtLoad), ladderAtLoad.races);
  const laps = stage ? stage.laps : Math.max(1, Math.round(num('laps', 3)));
  // Rated unless ?p forces a pace: the pack is fetched where the rating says.
  // A VETERAN'S SEED, ADOPTED HERE TOO. It was adopted on the menu only (ui/home.ts),
  // and since 2026-09-19 a first visit skips the menu and lands on this page - so a
  // time-trial veteran on a new device would have raced as a 200-icicle newcomer,
  // saved that ladder at the first finish, and never been offered their seed again.
  // Only when there is no ladder yet, and never for long: a slow answer must not hold
  // a newcomer on the loading screen, and adoptSeed re-checks before it writes.
  //
  // A FIRST RACE ON A SHIPPED TRACK SKIPS THE SEARCH (net/starterpack.ts): the first two
  // tracks ship a pack, drawn at the rate a player arrives there at, and a player whose own
  // rate is near it gets it (a seeded veteran's is not). The second track's was added when
  // the newcomer curve showed half the players stopping after race one, having pressed
  // "Next track" into a page load and a search (2026-09-28). For the FIRST track it also
  // skips the wait for a veteran's seed: no race run yet means it cannot have been adopted.
  // Decided from the LADDER, not from a flag: for a day it was a
  // sessionStorage note left by the menu page during the hop, and on Y8 half the dropped
  // newcomers arrived without it (measured 2026-09-26: grid in 8-13s for them against
  // 0.2-3.4s, and one of eight raced) - which browser loses a sessionStorage entry across
  // a same-origin replace() inside a portal's iframe was never found, and does not matter.
  // A portal login can still make this browser a veteran: the seed is asked for, just not
  // waited on, and lands before the first finish, which is when it matters (`late` below).
  const firstHere = !ladderAtLoad.tracks?.[track.url] && ladderAtLoad.seed === undefined;
  const starter = !stage && !params.has('p') && firstHere && ORDER.indexOf(track.url) < SHIPPED_TRACKS ? fetchStarterPack(track, packRate(ladderAtLoad)) : null;
  const skipSeedWait = starter !== null && ladderAtLoad.races === 0;
  const seed = adoptSeed().catch(() => false);
  let ladder = ladderAtLoad;
  const rated = !params.has('p') && !stage;
  // DEV: ?finish= fakes the result (see fakeFinish below). Known up here because a
  // faked race must not reach the metrics.
  const fake = import.meta.env.DEV ? params.get('finish') : null;
  const want = Math.round(num('field', RACE_FIELD - 1));
  // NEVER HANG ON THE PACK. A budget and a catch: a short grid, or a solo run, beats
  // a game that never starts. (It used to hold the loading screen; now the lobby.)
  const PACK_BUDGET_MS = 8000;
  const NEWCOMER_RACES = 3;
  const fetchPack = (at: number) =>
    Promise.race([
      // Their first few races: three of the pack strung out behind the target (ghostfield.ts).
      fetchEntryField(track.url, track.version ?? 1, at, want, recentOpponents(), rated && ladder.races < NEWCOMER_RACES ? NEWCOMER_SLOW_SPREAD : undefined).catch(() => [] as FieldEntry[]),
      new Promise<FieldEntry[]>((r) => window.setTimeout(() => r([]), PACK_BUDGET_MS)),
    ]);
  // THE LOBBY (Paul, 2026-09-30): the game boots at once onto the empty track, and
  // the seed and the pack are searched for BEHIND it, while the controls are read.
  // They used to be awaited before main.ts was even imported: a spinner for up to
  // 1.5s of seed plus the search (or the 127 kB shipped pack) on every page load.
  const packReady = (async () => {
    if (stage) return (await fetchStagePack(stageNo, track)).slice(0, want); // fixed, shipped: no seed, no search
    const adopted = skipSeedWait ? false : await Promise.race([seed, new Promise<boolean>((r) => window.setTimeout(() => r(false), 1500))]);
    if (adopted) ladder = loadLadder();
    // At the slower of their icicles and their measured pace (sim/racepace.ts).
    const percentile = rated ? packPercentile(packRate(ladder)) : num('p', 0.65);
    // The pack that ships with the game, for that first race; anything short of a full grid and it is searched for after all.
    const shipped = starter ? await starter : [];
    const pack = shipped.length >= want ? shipped.slice(0, want) : await fetchPack(percentile);
    if (starter) trackEvent(shipped.length >= want ? 'starter_pack' : 'starter_pack_miss', trackSlug(track.url));
    return pack;
  })();
  let entries: FieldEntry[] = [];
  let fieldSize = 1;
  // YOUR OWN BEST RUN IN THE PACK (data/bestrun.ts): from the second race on a track,
  // the fastest race you have finished here takes the place of the slowest drawn cube
  // (never the leader, who may carry the rival's candidates). It is a race driven
  // whole, so it needs no lap building, and it is never the cube set to melt out.
  let bestRun = loadBestRun(track.url);
  let lastPack: FieldEntry[] = []; // the pack as drawn, before your best is seated in it
  const withSelf = (pack: FieldEntry[]): FieldEntry[] => {
    if (!bestRun || pack.length < 2 || !rated) return pack;
    let slowest = 1;
    for (let i = 2; i < pack.length; i++) if (pack[i].timeMs > pack[slowest].timeMs) slowest = i;
    const self: FieldEntry = { name: 'your best', timeMs: Math.round(bestRun.finishMs / laps), recording: { frames: [] }, race: bestRun, self: true };
    return pack.map((e, i) => (i === slowest ? self : e));
  };
  const seat = (pack: FieldEntry[]) => {
    lastPack = pack;
    field.entries = withSelf(pack);
    if (bestRun && pack.length >= 2) trackEvent('race_self', trackSlug(track.url), Math.round(bestRun.finishMs));
  };
  const grid = () => entries.map((e) => ({ name: e.name, progress: 0, finishedMs: null }));
  // Declared before its callbacks exist: onReset reads field.entries, and runs once at boot.
  const field: MeltRaceField = { entries, rule, laps, meltOuts: 0, lobby: true, noMelt: !!stage && !stage.melt, solid: solidMode() };
  document.body.classList.toggle('stage-race', !!stage);
  document.body.classList.toggle('no-melt', !!field.noMelt); // race.html: no ice bar on a stage that does not melt
  // The lobby's card, under the controls: "Press any key to find a race". Any key, a
  // click or a tap; a click is also what gives a portal's frame the keys, so while
  // the frame has none the card says click. Then "Finding racers..." until the pack
  // is in, and the grid is seated with a restart (main.ts fills it a cube at a time).
  // Restarts never come back here: that player knows the controls.
  const lobbyEl = el('race-lobby');
  const findEl = el('race-find');
  document.body.classList.add('race-lobby');
  const lobbyAt = performance.now();
  const paintFind = () => {
    if (findEl.classList.contains('finding')) return;
    findEl.classList.toggle('need-click', !document.hasFocus());
  };
  addEventListener('focus', paintFind);
  addEventListener('blur', paintFind);
  paintFind();
  let asked = false;
  const findRace = () => {
    if (asked) return;
    asked = true;
    try {
      window.focus();
    } catch {
      // the click itself focuses the frame
    }
    findEl.classList.add('finding');
    trackEvent('race_click', trackSlug(track.url), Math.round(performance.now() - lobbyAt));
    const askedAt = performance.now();
    void packReady.then((pack) => {
      field.meltOuts = rated ? packMeltOuts(ladder.rating, rankOf(ladder)) : 0;
      seat(pack);
      field.lobby = false;
      document.body.classList.remove('race-lobby');
      lobbyEl.hidden = true;
      // time_ms: how long "Finding racers..." was up (0 when the pack was already in).
      trackEvent('race_grid', trackSlug(track.url), Math.round(performance.now() - askedAt));
      field.restart?.();
      paintPanel();
    });
  };
  lobbyEl.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    findRace();
  });
  const NOT_A_START = new Set(['Escape', 'Tab', 'Backquote', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight']);
  addEventListener('keydown', (e) => {
    if (!field.lobby || NOT_A_START.has(e.code) || e.ctrlKey || e.metaKey) return;
    if (document.body.classList.contains('is-paused')) return;
    findRace();
  });
  // The count-in (main.ts runs the clock): the centre of the screen and the lights.
  const count = el('race-count');
  const lights = el('race-lights');
  let slideTimer = 0;
  field.onCountdown = (beat) => {
    clearTimeout(slideTimer);
    lights.dataset.lit = beat !== null && beat > 0 ? String(4 - beat) : '0';
    // The controls step aside for the count and "Slide!", then the race has the screen.
    document.body.classList.toggle('race-counting', beat !== null && beat >= 0);
    if (beat === null) {
      count.hidden = true;
      return;
    }
    // Class off, reflow, class on: 3 to 2 keeps the same class, and an unchanged
    // animation would not play again.
    count.className = '';
    void count.offsetWidth;
    count.className = beat > 0 ? 'beat' : 'go';
    count.textContent = beat > 0 ? String(beat) : 'Slide!'; // a still cube after GO is told which key by the controls plate (main.ts, ui.flashGoHint)
    count.hidden = false;
    if (beat === 0)
      slideTimer = window.setTimeout(() => {
        count.hidden = true;
        document.body.classList.remove('race-counting');
      }, 900);
  };

  // --- Tuning panel: folded to a tab by default, ` toggles it -----------------
  const panel = el('race-panel');
  const verdictEl = el('rp-verdict');
  const fieldEl = el('rp-field');
  const fold = (folded: boolean) => {
    panel.classList.toggle('folded', folded);
    try {
      localStorage.setItem('race.panelFolded', folded ? '1' : '0');
    } catch {
      /* storage blocked: the panel just forgets */
    }
  };
  let startFolded = true;
  try {
    startFolded = localStorage.getItem('race.panelFolded') !== '0';
  } catch {
    /* default folded */
  }
  fold(startFolded);
  const tab = el('rp-tab') as HTMLButtonElement;
  tab.addEventListener('click', () => {
    fold(!panel.classList.contains('folded'));
    tab.blur(); // Space and Enter drift
  });
  addEventListener('keydown', (e) => {
    if (e.code === 'Backquote') fold(!panel.classList.contains('folded'));
  });
  const bind = (id: string, key: keyof MeltRaceRule) => {
    const input = el(`rp-${id}`) as HTMLInputElement;
    const out = el(`rp-${id}-v`);
    input.value = String(rule[key]);
    out.textContent = String(rule[key]);
    input.addEventListener('input', () => {
      rule[key] = Number(input.value); // main.ts reads the rule object every step
      out.textContent = input.value;
    });
    input.addEventListener('change', () => input.blur()); // arrow keys steer
  };
  bind('rate', 'rate');
  bind('rows', 'rowEveryS'); // re-laid on the next restart (main.ts applyRaceFlakes)
  bind('lead', 'leadScale');
  bind('draft', 'draftScale');
  bind('draftm', 'draftM');
  panel.hidden = !(import.meta.env.DEV && new URLSearchParams(location.search).has('tune')); // dev only, ?tune=1: kept off screen recordings
  function paintPanel() {
    if (!entries.length) {
      verdictEl.textContent = 'no ghosts came back for this track - check the leaderboard and the percentile';
    } else {
      fieldEl.textContent = entries.map((e, i) => `${i + 1}. ${e.name.padEnd(14).slice(0, 14)} ${(e.timeMs / 1000).toFixed(3)}s`).join('\n');
      verdictEl.textContent = `${entries.length} ghost${entries.length === 1 ? '' : 's'} loaded`;
    }
  }

  // --- Running order, top right: the grid before the start, then every racer by
  // position, redrawn on every overtake; the gap to the leader, or a time once a
  // racer's laps are run. The lap and the race clock are its footer.
  const standings = el('race-standings');
  const paintStandings = (ghosts: GhostStanding[], you: { progress: number; finishedMs: number | null }) => {
    const all = [...ghosts.map((g, idx) => ({ ...g, you: false, idx })), { name: 'you', ...you, melted: false, you: true, idx: -1 }];
    // Finished (by time), then still racing (by distance), then melted (by how far they got).
    const band = (r: { finishedMs: number | null; melted?: boolean }) => (r.finishedMs !== null ? 0 : r.melted ? 2 : 1);
    all.sort((a, b) => band(a) - band(b) || (band(a) === 0 ? a.finishedMs! - b.finishedMs! : b.progress - a.progress));
    const lead = all[0].progress;
    const started = all.some((r) => r.progress > 0);
    standings.innerHTML = all
      .map((r, i) => {
        const value = r.melted
          ? 'melted'
          : r.finishedMs !== null
            ? clockText(r.finishedMs)
            : !started || i === 0
              ? ''
              : `-${Math.round(lead - r.progress)}m`;
        return rowHtml(i + 1, r.name, value, r.you);
      })
      .join('');
    // The leader wears it, rather than saying it (race.html .tov-row.race-leader).
    if (started) standings.querySelector('.tov-row')?.classList.add('race-leader');
    // EACH CUBE'S PLACE ON ITS NAME TAG (Paul, 2026-10-07): the board top-right is a list
    // to read; the tag over the cube beside you is where the eye already is. Blank on the
    // grid, where the order is the slots, not a race.
    all.forEach((r, i) => {
      const tag = r.idx >= 0 ? tagEls[r.idx] : undefined;
      if (tag) (tag.firstElementChild as HTMLElement).textContent = started ? `${i + 1}` : '';
    });
  };
  el('rl-laps').textContent = String(laps);

  // The running order in the pause panel: survival's board is hidden there, so
  // pausing mid-race shows the race - the same rows and the lap, copied in when
  // the panel opens (the live order keeps drawing into its own element).
  const pauseEl = document.querySelector('.pause') as HTMLElement | null;
  const pauseBoard = document.createElement('div');
  pauseBoard.className = 'race-pause-board';
  new MutationObserver(() => {
    if (!document.body.classList.contains('is-paused')) return;
    const host = document.querySelector('.pause') as HTMLElement | null;
    if (!host) return;
    if (!pauseBoard.isConnected) host.querySelector('.pause-middle')?.after(pauseBoard);
    pauseBoard.innerHTML =
      `<div class="leaderboard">${standings.innerHTML}</div>` +
      `<div class="race-pause-lap">${el('race-lapline').querySelector('.lap')!.textContent}</div>`;
  }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  void pauseEl;
  el('race-side').hidden = false;
  el('race-pos').hidden = false; // shown by body.race-live, not by this

  let lastPaint = 0;
  const fmt = (n: number) => `${Math.round(n)}m`;
  let liveMs = 0; // how far into the race: a restart past FORFEIT_MS counts as melting out
  let liveRank = 0; // where the player stood, for race_quit
  watchRace(trackSlug(track.url), () =>
    document.body.classList.contains('race-live') && !document.body.classList.contains('race-over')
      ? { ms: liveMs, fields: { position: liveRank, field: fieldSize, icicles: rated ? points(ladder.rating) : null } }
      : null
  );
  const onVerdict = (v: MeltVerdict, ghosts: GhostStanding[], clock: RaceClock) => {
    liveMs = clock.elapsedMs;
    liveRank = v.rank;
    document.body.classList.add('race-live');
    el('rp-rank').textContent = `#${v.rank}`;
    el('rp-total').textContent = String(v.field);
    const lapNow = Math.min(laps, clock.lap + 1);
    el('rl-lap').textContent = String(lapNow);
    const final = lapNow === laps;
    el('race-lapline').classList.toggle('final', final);
    (el('race-lapline').querySelector('.lap') as HTMLElement).firstChild!.textContent = final ? 'FINAL LAP ' : 'LAP ';
    el('rl-clock').textContent = clockText(clock.elapsedMs);
    const now = performance.now();
    if (now - lastPaint < 100) return; // 10Hz is plenty for the order and the panel
    lastPaint = now;
    paintStandings(ghosts, { progress: clock.progress, finishedMs: null });
    const state = v.rank === 1 ? '<span class="lead">LEADING - melting faster</span>' : v.drafting ? '<span class="draft">DRAFTING - staying cold</span>' : 'in the pack';
    verdictEl.innerHTML = `${v.rank} of ${v.field}   melt x${v.scale.toFixed(2)}\n${state}\ngap to leader ${fmt(v.leadGapM)}`;
    fieldEl.textContent = [...ghosts]
      .sort((a, b) => b.progress - a.progress)
      .map((g, i) => `${i + 1}. ${g.name.padEnd(14).slice(0, 14)} ${fmt(g.progress).padStart(6)}`)
      .join('\n');
  };

  // --- Name tags: faint, and only near. Full at 10m, gone by 30m (main.ts
  // stops sending past that), so the cube beside you is named and the pack up
  // the road is not.
  const tagsEl = el('race-tags');
  const seatTags = () => {
    tagsEl.replaceChildren();
    return entries.map((e, i) => {
      const d = document.createElement('div');
      d.className = 'ghost-tag hidden';
      d.style.color = e.self ? '#9db8ff' : `#${RACE_COLORS[i % RACE_COLORS.length].toString(16).padStart(6, '0')}`; // your best wears the "you" blue
      // The place (paintStandings fills it), then the name: textContent, as a name is the player's own text.
      const pos = document.createElement('b');
      pos.className = 'gt-pos';
      const name = document.createElement('span');
      name.textContent = e.name;
      d.append(pos, name);
      return tagsEl.appendChild(d);
    });
  };
  let tagEls = seatTags();
  const onTags = (tags: { x: number; y: number; on: boolean; dist: number }[]) => {
    tags.forEach((t, i) => {
      const d = tagEls[i];
      if (!d) return;
      const o = t.on ? Math.min(1, Math.max(0, (30 - t.dist) / 20)) * 0.8 : 0;
      d.classList.toggle('hidden', o <= 0.02);
      if (o <= 0.02) return;
      d.style.opacity = o.toFixed(2);
      d.style.transform = `translate(-50%, -100%) translate(${t.x}px, ${t.y - 6}px)`;
    });
  };

  // --- The end screen, a beat after the line so the finish is seen first.
  const result = el('race-result');
  const board = el('rr-board');
  const againBtn = el('rr-again') as HTMLButtonElement;
  el('rr-home').innerHTML = iconHome; // a symbol, not a word (Paul 2026-12-17)
  if (stage) bandLayout(result); // end screen A (racestage.ts), before anything below reads a label
  // The ladder moves once per race, here; a new pace needs a new pack. It used
  // to come from a page reload, which put the loading screen and a 2.8s pack
  // search (measured at Snowflake; the budget is 8s) between every two races,
  // exactly where the player decides whether to go again. Now the next pack is
  // fetched while the result is on screen and handed to main.ts, which seats it
  // on the next restart - whoever asks for it (R, the pause panel, Race again).
  let ladderMoved = false;
  // `late`: the seed that was not waited for (a first visit, above). A portal login on a
  // new device can still be a veteran; if so, their ladder is in place before their first
  // finish is scored. The race under way keeps the newcomer's pack: they win it, from Frost.
  if (skipSeedWait) void seed.then((late) => late && !ladderMoved && ladder.races === 0 && (ladder = loadLadder()));
  let retryNext = false; // the button is "Try again": the same pack, at once, and never behind an ad
  let nextPack: Promise<void> | null = null;
  const fetchNextPack = () => {
    const at = packPercentile(packRate(ladder));
    nextPack = fetchPack(at).then((next) => {
      // Nothing came back: the pack you just raced is still a race.
      if (next.length) seat(next);
      field.meltOuts = packMeltOuts(ladder.rating, rankOf(ladder)); // seated with the pack, at the rank it was drawn for
    });
  };
  const nextIndex = ORDER.indexOf(track.url) + 1;
  const nextTrack = TRACKS[nextIndex] ?? null;
  // The next track's shipped pack, fetched now so its page finds it in the cache: "Next
  // track" is a page load, and the pack is what keeps a search out of it.
  if (nextTrack && nextIndex < SHIPPED_TRACKS && !ladder.tracks?.[nextTrack.url]) {
    const link = document.createElement('link');
    link.rel = 'prefetch';
    link.href = `packs/${trackSlug(nextTrack.url)}-newcomer.json`;
    document.head.appendChild(link);
  }
  const record = (r: { position: number; field: number; dnf: boolean; margin?: number; timeMs?: number | null }): Outcome | null => {
    if (!rated || ladderMoved) return null;
    const o = applyRace(ladder, track.url, r, ORDER);
    ladder = o.ladder;
    saveLadder(ladder);
    // Published for the menu's rank board (net/gpboard.ts). Not a preview's made-up rating, and never waited on.
    if (!fake && !(import.meta.env.DEV && params.has('icicles'))) void submitStanding(ladder);
    ladderMoved = true;
    // BELOW THE PODIUM IN THE CLIMB IT IS THE SAME PACK AGAIN (sim/racepace.ts): nothing is
    // fetched, so the retry is instant and the cubes are the ones just lost to. Every third
    // miss draws a slower pack instead, and a podium - or any ranked race - a new one.
    if (o.retry && !o.eased) nextPack = null;
    else fetchNextPack();
    paintAgain(o);
    return o;
  };
  const onFinish = (r: RaceResult) => {
    // A win's lead over second, as a share of your own time: what the margin bonus reads.
    const second = r.order[1]?.timeMs ?? null;
    const margin = r.position === 1 && r.timeMs && second ? (second - r.timeMs) / r.timeMs : 0;
    const outcome = record({ position: r.position, field: r.field, dnf: r.dnf, margin, timeMs: r.timeMs });
    y8NoteRace(); // Y8 build: ad breaks are paced by races run (net/y8ads.ts)
    retryNext = !!outcome?.retry;
    // time_ms is the three-lap time, null when the cube melted (0046 header).
    if (!fake) trackEvent('race_finish', trackSlug(track.url), r.dnf ? undefined : r.timeMs ?? undefined, {
      position: r.position,
      field: r.field,
      icicles: rated ? points(ladder.rating) : null,
    });
    // race_gap: time_ms = your time minus the best other finisher's, negative when you won (sim/rival.ts: aimed at a few seconds).
    const best = r.order.find((o) => !o.you && o.timeMs !== null)?.timeMs ?? null;
    if (!fake && !r.dnf && r.timeMs && best !== null) trackEvent('race_gap', trackSlug(track.url), Math.round(r.timeMs - best), { position: r.position, field: r.field, icicles: rated ? points(ladder.rating) : null });
    const playLadder = paintOutcome(
      el('rr-ladder'),
      rated ? outcome : null,
      {
        nextName: nextTrack ? displayName(nextTrack) : null,
        nextOpen: nextTrack ? trackOpen(nextIndex, ladder) : false,
        nextRank: rankThatOpens(nextIndex),
        // Every track this race opened (a new rank can open two), not only the next
        // one along: the news sends them to the menu, where all of them are.
        unlocked: outcome?.unlocked.length ?? 0,
        place: r.position,
        dnf: r.dnf,
      },
      nextTrack
        ? () => void (y8Due(MIN_RACES.track) ? y8Break('next', 'next-track') : Promise.resolve()).then(() => {
            trackEvent('race_next', trackSlug(track.url));
            location.assign(`${location.pathname}?track=${encodeURIComponent(nextTrack.url)}&mode=survival&unlock=all`);
          })
        : null
    );
    const stageMedal = stage ? paintStage(result, stageNo, track, r, !fake) : null;
    el('rr-rank').textContent = `#${r.position}`; // melting out is last place, so it has a number too
    const call = el('rr-call');
    call.textContent = stage ? stageCall(stageMedal, r.position, r.dnf) : finishCall(r.position, r.field, r.dnf);
    call.classList.toggle('win', !r.dnf && r.position === 1);
    call.style.animation = 'none'; // replay the entrance on every finish
    void call.offsetWidth;
    call.style.animation = '';
    el('rr-total').textContent = String(r.field);
    el('rr-sub').textContent = r.dnf ? 'You melted!' : `Time: ${clockText(r.timeMs!)}`;
    el('rr-sub').classList.toggle('melted', r.dnf);
    board.innerHTML = r.order
      .map((o, i) => rowHtml(i + 1, o.you ? 'you' : o.name, o.timeMs === null ? 'melted' : clockText(o.timeMs), o.you))
      .join('');
    // The HUD clears the moment the line is crossed, so the finish shot plays on
    // a clean screen; the card waits until the camera has swung round in front
    // of the cube (render/finishcam.ts: 1.2s trackside, then the cut).
    document.body.classList.add('race-over');
    window.setTimeout(() => {
      result.hidden = false;
      // The cube rides between the standings and the band. Asked while the screen is up, not
      // once: it opens in beats, and the gap asked for at the first beat was not the last one's.
      window.clearInterval(aimTimer);
      aimTimer = window.setInterval(() => cubeBetween(result), 250);
      // Fitted at its FULL size, then staged: the card opens as the result alone
      // and grows into the rest (raceladderui.ts), and a scale worked out from the
      // small first beat would let the last one run off the screen.
      card.classList.remove('staged', 'show-rank', 'show-actions');
      fitCard();
      card.classList.add('staged');
      requestAnimationFrame(() => {
        result.classList.add('on');
        playClimb(board, r.field, r.position); // from last place up to the finish
        // One Enter for another go, once the buttons are there to be pressed.
        playLadder(() => againBtn.focus());
      });
      // The finish shot is 1.2s trackside then the cut (render/finishcam.ts). New players get
      // the cut and a beat on the cube; after the first few races the card comes at the cut.
    }, r.dnf ? 600 : isBrief(ladder.races) ? 1350 : 2000);
  };

  // The card is sized for a desktop window; with eight rows it ran off a
  // landscape phone and past a narrow portrait one (measured at 667x375 and
  // 375 wide). Scaled down to fit, never up.
  const card = result.querySelector('.card') as HTMLElement;
  let aimTimer = 0;
  function fitCard() {
    card.style.transform = '';
    const k = Math.min(1, (innerWidth - 24) / card.offsetWidth, (innerHeight - 24) / card.offsetHeight);
    card.style.transform = k < 1 ? `scale(${k.toFixed(3)})` : '';
  }
  addEventListener('resize', () => !result.hidden && (fitCard(), cubeBetween(result)));
  // Anyone in a hurry: a click anywhere brings the whole card up at once. The tile
  // still plays what it was playing; nothing is lost but the waiting. (R restarts
  // at any point, as ever.)
  result.addEventListener('pointerdown', () => {
    if (!card.classList.contains('staged') || card.classList.contains('show-actions')) return;
    card.classList.add('show-rank', 'show-actions');
    againBtn.focus();
  });

  // --- Back to the grid, whoever asked: main.ts calls this from restartRace.
  const FORFEIT_MS = 10000;
  const onReset = () => {
    // Restarting a race you are losing is melting out: past the first ten
    // seconds it costs the same as last place. A bad start stays free.
    const live = document.body.classList.contains('race-live') && !document.body.classList.contains('race-over');
    const charged = live && liveMs > FORFEIT_MS;
    // WHAT THEY DID NEXT. Everything on the end screen exists to win one decision -
    // go again - and nothing measured it: race_finish says a race ended, not what
    // followed. A restart from the finished card is "again", whoever asked (the
    // button, R, the pause panel); the other two are their own buttons below. Closing
    // the tab is what is left over: finishes minus these three.
    if (document.body.classList.contains('race-over')) trackEvent('race_again', trackSlug(track.url));
    if (charged) record({ position: fieldSize, field: fieldSize, dnf: true }); // a miss in the climb, a melt's price when ranked
    // Every abandoned race, charged or not: time_ms is how far in, position where they stood.
    if (live) {
      trackEvent('race_quit', trackSlug(track.url), Math.round(liveMs), {
        position: liveRank,
        field: fieldSize,
        icicles: rated ? points(ladder.rating) : null,
      });
    }
    Object.assign(rule, pinned(rankOf(ladder), ladder.races)); // the rank, and the race number, this race is driven at
    // A FIRST RACE SAYS WHAT IT IS. A newcomer is dropped straight onto this grid and
    // never sees the menu, whose subtitle was the only place the mode explained itself.
    // On the grid only (race.html hides it once they move), and only until a race is run.
    const intro = el('race-intro');
    // ...and EVERY race says what it is for (Paul, 2026-09-21): the goal is the game now.
    const misses = ladder.fails ?? 0;
    intro.innerHTML = stage
      ? stageIntro(stageNo)
      : !isClimb(rankOf(ladder))
      ? 'Ranked race: icicles at stake'
      : ladder.races === 0
        ? `Race ${field.entries.length || want} real players. Finish top 3!`
        : misses > 0
          ? `Attempt ${misses + 1}: finish top 3 to advance`
          : 'Finish top 3 to advance';
    intro.hidden = (!rated && !stage) || (!field.entries.length && !field.lobby);
    // main.ts has already seated whatever pack the field holds; the page's own
    // per-pack pieces follow it. The next race is rated again either way.
    ladderMoved = false;
    if (field.entries !== entries) {
      entries = field.entries;
      fieldSize = entries.length + 1;
      rememberOpponents(entries.map((e) => e.userId).filter(Boolean) as string[]);
      tagEls = seatTags();
    }
    liveMs = 0;
    document.body.classList.remove('race-live', 'race-over');
    result.classList.remove('on');
    result.hidden = true;
    window.clearInterval(aimTimer);
    cubeBetween(null);
    el('rp-rank').textContent = '#-';
    el('rp-total').textContent = String(fieldSize);
    el('rl-lap').textContent = '1';
    el('race-lapline').classList.toggle('final', laps === 1);
    (el('race-lapline').querySelector('.lap') as HTMLElement).firstChild!.textContent = laps === 1 ? 'FINAL LAP ' : 'LAP ';
    el('rl-clock').textContent = clockText(0);
    paintStandings(grid(), { progress: 0, finishedMs: null });
    for (const d of tagEls) d.classList.add('hidden');
  };
  onReset();

  // The run just driven, two seconds past the line: kept when it is the fastest here, and
  // seated at once in whatever pack is waiting for the restart.
  const onRun = (run: { recording: GhostRecording; finishStep: number }) => {
    if (fake || !rated) return;
    const race = { recording: run.recording, finishStep: run.finishStep, finishMs: (run.finishStep / 120) * 1000, secondLap: run.finishStep, rivalStep: run.finishStep };
    if (!saveBestRun(track.url, race)) return;
    bestRun = race;
    if (ladderMoved && lastPack.length) field.entries = withSelf(lastPack);
  };
  Object.assign(field, { onVerdict, onFinish, onTags, onReset, onRun });
  // The button waits (briefly) for the new pack; R does not, and re-races this
  // one - the late pack is then seated on the restart after.
  const AGAIN_WAIT_MS = 3000;
  // The label is its own span: the loop glyph beside it stays while the words change.
  againBtn.insertAdjacentHTML('afterbegin', iconRestart);
  const againText = againBtn.querySelector('.rr-lbl') as HTMLElement;
  let againLabel = againText.textContent;
  // What the button will do, said on it: the same cubes again, faster ones, or a ranked race.
  const againTip = againBtn.querySelector('.rr-tip') as HTMLElement;
  function paintAgain(o: Outcome) {
    againLabel = o.retry ? 'Try again (R)' : o.climb ? 'Next race (R)' : 'Race again (R)';
    againText.textContent = againLabel;
    againTip.innerHTML = o.retry
      ? o.eased ? 'New opponents.<br>Finish top 3 to advance' : 'The same opponents.<br>Finish top 3 to advance'
      : o.climb ? 'New opponents,<br>a little faster' : 'New opponents.<br>Icicles are at stake';
  }
  againBtn.addEventListener('click', () => {
    againBtn.blur(); // Enter and Space are drift keys: a focused button would restart mid-race
    againBtn.disabled = true;
    againText.textContent = 'Finding racers...';
    const ready = Promise.race([nextPack ?? Promise.resolve(), new Promise<void>((r) => window.setTimeout(r, AGAIN_WAIT_MS))]);
    // Y8 build: an ad break first, which the search runs behind - but never before "Try again",
    // and not until a few races have gone by (net/y8ads.ts has the policy).
    const ad = !retryNext && y8Due(MIN_RACES.again) ? y8Break('next', 'retry') : Promise.resolve();
    void Promise.all([ready, ad]).then(() => {
      againBtn.disabled = false;
      againText.textContent = againLabel;
      field.restart?.();
    });
  });
  el('rr-home').addEventListener('click', () => {
    trackEvent('race_menu', trackSlug(track.url)); // keepalive: it survives the page change (net/analytics.ts)
    goHome();
  }); // menuPath: back to index, not race.html

  setMeltRaceField(field);
  // DEV: ?finish=1..6 or ?finish=melt ends the race on the grid with that result,
  // so the end screen can be looked at without driving three laps to it. With
  // ?icicles=N (data/racemode.ts) that is any promotion or demotion on demand, and
  // nothing is saved. `?icicles=260&finish=1` is a newcomer reaching Frost.
  const fakeFinish = () => {
    const dnf = fake === 'melt';
    const place = dnf ? fieldSize : Math.max(1, Math.min(fieldSize, Math.round(Number(fake)) || 1));
    const others = entries.map((e, i) => ({ name: e.name, timeMs: 45000 + i * 900, you: false }));
    const timeMs = dnf ? null : 45000 + (place - 1) * 900 - 450;
    const order = [...others.slice(0, place - 1), { name: 'you', timeMs, you: true }, ...others.slice(place - 1)];
    onFinish({ position: place, field: fieldSize, timeMs, dnf, order });
    if (!dnf) (window as unknown as { __finishShot?: () => void }).__finishShot?.(); // main.ts: the real finish camera behind the faked card
  };
  if (import.meta.env.DEV) (window as unknown as { __race: MeltRaceField }).__race = field; // dev seam: tune or trigger from the console
  // The lobby's card goes under the controls box, which main.ts's init builds after
  // this import resolves: dock it when the box appears.
  const dock = () => {
    const hint = document.querySelector('.controls-hint');
    if (hint) hint.append(findEl);
    return !!hint;
  };
  const docking = new MutationObserver(() => dock() && docking.disconnect());
  docking.observe(document.body, { childList: true, subtree: true });
  await import('../core/main');
  if (dock()) docking.disconnect();
  // A faked finish needs its grid: straight through the lobby - once main.ts's init has
  // wired the restart that seats it. A shipped pack is a local file and beat it: the card
  // showed a field of one, which pays nothing (a newcomer's win read "+0", 2026-12-04).
  const fakeWhenSeated = () => {
    if (!field.restart) return void window.setTimeout(fakeWhenSeated, 50);
    findRace();
    void packReady.then(() => window.setTimeout(fakeFinish, 0));
  };
  if (fake) fakeWhenSeated();
}
