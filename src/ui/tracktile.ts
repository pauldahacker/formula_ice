// One track tile. Shared by the home grid AND the in-game pause panel, which is
// why it lives apart from renderHome: a player picking a track and a player being
// offered the next one are answering the same question, and a second copy would
// drift the first time either grew a field.
import { loadRecord } from '../data/records';
import { loadSurvivalBest } from '../data/survivalrecords';
import { computeTargets, medalFor, MEDAL_ORDER } from '../data/medals';
import type { MedalTargets, MedalTier } from '../data/medals';
import { survivalMedalFor, lapReached } from '../data/survivalmedals';
import { currentMode } from '../data/mode';
import { unlockGate, medalsAway } from '../data/unlocks';
import { raceGate, raceStats, openRace } from '../data/racemode';

const SURVIVAL_STRIP: boolean = false;
import { iconLock } from './icons';
import { fetchTimeDistribution } from '../net/leaderboard';
import { afterLoad } from '../core/afterload';
import { appendRankRow } from './trackrank';
import { getPreview, drawPreview } from './trackthumb';
import { formatMs } from './format';
import { displayName } from '../data/tracks';
import type { TrackDef } from '../data/tracks';
import { openTrack } from '../data/trackselect';
import { y8Break } from '../net/y8ads';

// One track tile: the circuit's own shape, its name, your best time and rank on
// it, and the medal ladder. Lives here rather than inside renderHome because the
// pause panel offers the next map with the same tile - a player picking a track
// from the menu and a player being offered one mid-session are answering the same
// question, and a second implementation of it would drift the first time either
// grew a field.
//
// `current` is the landing page's "you were last here" marker; `onHover` is its
// preview-panel swap. The pause panel wants neither, and passes `onPick` to do
// its own bookkeeping before the navigation.
export function createTrackTile(
  track: TrackDef,
  opts: { current?: boolean; onPick?: () => void; onHover?: () => void } = {}
): HTMLButtonElement {
  // WHICH MODE'S NUMBERS THE TILE IS ABOUT. A tile you click to start a survival
  // run was showing a lap time, a leaderboard rank and medals earned in time
  // trial - all of it true, none of it about the run the click starts.
  const survival = currentMode() === 'survival';
  const record = loadRecord(track.url);
  const svBest = survival ? loadSurvivalBest(track.url) : null;
  // The track that has to be cleared first, or null (unlocks.ts). A locked tile
  // keeps its shape and its medal slots - it is a promise of what is there - but
  // dims the drawing, wears a padlock and does not navigate.
  // In Grand Prix the chain is the race's (three top-3 finishes open the next
  // map, data/racemode.ts), not the medal chain.
  const raceLock = survival ? raceGate(track) : null;
  const gate = survival ? (raceLock ? track : null) : unlockGate(track);
  const item = document.createElement('button');
  item.className = (opts.current ? 'ice-btn track-item current' : 'ice-btn track-item') + (gate ? ' locked' : '');
  // The circuit itself is the tile's icon: the maps read as clearly different
  // shapes at this size, which a text label never manages.
  const mapEl = document.createElement('div');
  mapEl.className = 'track-thumb';
  item.appendChild(mapEl);
  if (gate) {
    const lock = document.createElement('span');
    lock.className = 'track-lock';
    lock.innerHTML = iconLock; // trusted inline SVG from icons.ts
    mapEl.appendChild(lock); // inside the drawing, so it is clipped with it (trackthumb.ts)
    // What it takes, shown over the padlock while the tile is hovered.
    const hint = document.createElement('span');
    hint.className = 'track-lock-hint';
    hint.textContent = raceLock
      ? `Finish ${raceLock.away} more race${raceLock.away === 1 ? '' : 's'}`
      : `Win a medal on ${displayName(gate)}`;
    mapEl.appendChild(hint); // inside the drawing, centred where the padlock is
  }
  // After load, like the background: the thumbnail is what pulls three.js in,
  // and a tile is clickable by its name long before its shape is drawn.
  void afterLoad()
    .then(() => getPreview(track.url))
    .then((pv) => drawPreview(mapEl, pv.proj))
    .catch(() => {});
  const name = document.createElement('span');
  name.className = 'track-name';
  // Both names go in the DOM, stacked in one grid cell, and the theme picks
  // which is visible (style.css). Rendering only the current mode's name sized
  // the tile - and through it the whole grid and the board panel beside it - by
  // whichever mode had the longest name, so the home page was bigger in
  // survival than in time trial.
  if (track.survivalName) {
    const main = document.createElement('span');
    main.className = 'tn-main';
    main.textContent = track.name;
    const sv = document.createElement('span');
    sv.className = 'tn-sv';
    sv.textContent = track.survivalName;
    name.append(main, sv);
  } else {
    const only = document.createElement('span');
    only.textContent = track.name;
    name.appendChild(only);
  }
  const gpStats = survival ? raceStats(track.url) : null;
  const gpBest = gpStats?.bestPos ? `best: ${gpStats.bestPos === 1 ? '1st' : gpStats.bestPos === 2 ? '2nd' : gpStats.bestPos === 3 ? '3rd' : `${gpStats.bestPos}th`}` : '-';
  const best = document.createElement('span');
  best.className = 'track-best';
  // A locked tile prints its price: the medals still to win before it opens.
  const away = raceLock ? raceLock.away : gate ? medalsAway(track) : 0;
  best.textContent = raceLock
    ? 'locked'
    : gate
    ? `${away} medal${away === 1 ? '' : 's'} away`
    : survival
    ? gpBest // Grand Prix: your best finish here, the first line of the panel's record
    : record
      ? formatMs(record.timeMs)
      : '-';
  item.append(name, best);
  // Medal strip: targets from the authored ladder or the live board (medals.ts),
  // the earned state from the local PB. Hidden until data resolves / offline.
  const medalsEl = document.createElement('div');
  medalsEl.className = 'track-medals';
  item.appendChild(medalsEl);
  const paintMedals = (tiers: MedalTier[], earned: MedalTier | null, title: (t: MedalTier) => string) => {
    const earnedRank = earned === null ? -1 : MEDAL_ORDER.indexOf(earned);
    medalsEl.innerHTML = tiers
      .map(
        (t) =>
          `<span class="medal ${t}${MEDAL_ORDER.indexOf(t) <= earnedRank ? ' earned' : ''}"` +
          ` title="${title(t)}"></span>`
      )
      .join('');
  };
  const drawMedals = (targets: MedalTargets | null) => {
    if (!targets) return;
    paintMedals(
      MEDAL_ORDER.filter((t) => targets[t]),
      record ? medalFor(record.timeMs, targets) : null,
      (t) => `${t}: ${formatMs(targets[t]!)}`
    );
  };
  // Survival's ladder is authored (tracks.ts) and its record is local, so the
  // strip draws in the same frame as the tile with no network at all - which is
  // the whole reason the ladder is laps and not a distribution.
  // Grand Prix's own medals - 3rd, 2nd, 1st on this track - in time trial's strip.
  // Survival's lap strip stays off while its menu slot is Grand Prix.
  // (Grand Prix drew three medals here - 3rd, 2nd, 1st - until 2026-09-19. Packs are drawn
  // to be beaten, so most players held gold on a track the first time they drove it and
  // the strip was three lit squares on every tile. The strip stays, empty, so a tile is
  // the same size in both modes; the best finish is on the line above it.)
  const svTargets = SURVIVAL_STRIP && survival ? (track.survivalMedals ?? null) : null;
  if (svTargets) {
    paintMedals(
      MEDAL_ORDER.filter((t) => svTargets[t] !== undefined),
      svBest && svBest.metres > 0 ? survivalMedalFor(lapReached(svBest.laps), svTargets) : null,
      (t) => `${t}: lap ${svTargets[t]}`
    );
  }
  // One tile per track, so the board fetch that computeTargets would discard is
  // paid five times over on the landing page - and it pages now. An authored
  // ladder needs no network at all, so it draws in the same frame as the tile.
  if (!survival && track.medals) {
    drawMedals(computeTargets([], track.authorTimeMs, track.medals));
  } else if (!survival) {
    void fetchTimeDistribution(track.url, track.version ?? 1).then((times) =>
      drawMedals(computeTargets(times, track.authorTimeMs, track.medals))
    );
  }
  // Standing or field size - the tile's only other network (trackrank.ts).
  // Grand Prix has no board of its own to rank on yet: the row is reserved, empty.
  appendRankRow(best, track, { survival, locked: gate !== null || survival, record, svBest });

  item.addEventListener('click', () => {
    // A locked tile answers with the condition instead of a navigation. The
    // event bubbles so whichever page holds the tile can say it in its own place
    // (the landing page puts it under the title; the pause panel's caption
    // already states it).
    if (gate) {
      item.dispatchEvent(new CustomEvent('track-locked', { bubbles: true, detail: { track, gate, away, race: raceLock } }));
      return;
    }
    // An ad break first on the Y8 build (net/y8ads.ts): the menu's tiles are
    // Play, the tile offered after a run is Next.
    if (opts.onPick) void y8Break('next', 'next-track').then(opts.onPick);
    else void y8Break('start', 'play').then(() => (survival ? openRace(track.url) : openTrack(track.url)));
  });
  if (opts.onHover) item.addEventListener('mouseenter', opts.onHover);
  return item;
}

