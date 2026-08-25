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
import { fetchFieldSize, fetchTimeDistribution, fetchMyStanding } from '../net/leaderboard';
import { fetchSurvivalStanding, fetchSurvivalFieldSize } from '../net/survivalboard';
import { afterLoad } from '../core/afterload';
import { getPreview, drawPreview } from './trackthumb';
import { formatMs } from './format';
import type { TrackDef } from '../data/tracks';
import { openTrack } from '../data/trackselect';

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
  const item = document.createElement('button');
  item.className = opts.current ? 'ice-btn track-item current' : 'ice-btn track-item';
  // The circuit itself is the tile's icon: the maps read as clearly different
  // shapes at this size, which a text label never manages.
  const mapEl = document.createElement('div');
  mapEl.className = 'track-thumb';
  item.appendChild(mapEl);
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
  const best = document.createElement('span');
  best.className = 'track-best';
  best.textContent = survival
    ? svBest && svBest.metres > 0
      ? `${svBest.metres} m`
      : '—'
    : record
      ? formatMs(record.timeMs)
      : '—';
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
  const svTargets = survival ? (track.survivalMedals ?? null) : null;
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
  if (survival) {
    // Nothing else below applies - no time-trial ladder - but the rank row now
    // mirrors the time-trial one exactly: your standing on the survival board,
    // or the size of the field when you have no run to rank. It used to carry
    // "lap X", which the medal strip already says; where the distance PUTS you
    // is the one thing on this tile nothing else answered. Row always appended,
    // same reason as below - every tile spends the same height on labels.
    const svRank = document.createElement('span');
    svRank.className = 'track-rank';
    best.append(svRank);
    if (svBest && svBest.metres > 0) {
      void fetchSurvivalStanding(track.url, track.version ?? 1, svBest.metres).then((s) => {
        if (s) svRank.textContent = `#${s.rank} / ${s.total}`;
      });
    } else {
      // Deferred like the time-trial field size below, and for its rationale.
      void afterLoad()
        .then(() => fetchSurvivalFieldSize(track.url, track.version ?? 1))
        .then((n) => {
          if (!n) return;
          const count = n >= 1000 ? `${(n / 1000).toFixed(1)}k` : `${n}`;
          svRank.textContent = `${count} player${n === 1 ? '' : 's'}`;
        })
        .catch(() => {});
    }
  } else if (track.medals) {
    drawMedals(computeTargets([], track.authorTimeMs, track.medals));
  } else {
    void fetchTimeDistribution(track.url, track.version ?? 1).then((times) =>
      drawMedals(computeTargets(times, track.authorTimeMs, track.medals))
    );
  }
  // Rank out of the field, for a track the player has a time on. The row is
  // always present, even empty: tiles must be the same height whether or not
  // they carry a rank, or the ones that do push their medals off the tile.
  // Time trial only - survival's two lines are already set above, and neither a
  // standing nor a field size on this board means anything to a survival run.
  if (!survival) {
    const rank = document.createElement('span');
    rank.className = 'track-rank';
    best.append(rank);
    if (record) {
      void fetchMyStanding(track.url, track.version ?? 1, record.timeMs).then((s) => {
        if (s) rank.textContent = `#${s.rank} / ${s.total}`;
      });
    } else {
      // No time, so no rank - but the row above is reserved either way, and blank is
      // a waste of the one line on the tile that could say something about the track
      // rather than about the player. The em dash says they are not on the board; it
      // does not say that 5,229 other people are, which is the part that makes an
      // unraced track look worth racing.
      //
      // The same number the rank line carries as its denominator once they do have a
      // time, so the row keeps meaning the same thing across a first lap - it just
      // stops being about the crowd and starts being about them. Reusing that row
      // rather than adding one is not only tidier: a fourth line on a 105px tile
      // (three columns on a 375px phone) comes straight out of .track-thumb, and
      // measured, it took the drawing from 20px to 5px.
      //
      // Deferred like the thumbnail and the medals - one count query per tile, none
      // of it racing the paint.
      void afterLoad()
        .then(() => fetchFieldSize(track.url, track.version ?? 1))
        .then((n) => {
          // Blank rather than "0 players" on an empty or unreachable board: an empty
          // board is not a selling point, and offline is not a fact about the track.
          if (!n) return;
          // Compact above a thousand - the full "5,229 players" wraps inside a 105px
          // tile, and a wrap here costs the drawing exactly as a fourth line would.
          const count = n >= 1000 ? `${(n / 1000).toFixed(1)}k` : `${n}`;
          rank.textContent = `${count} player${n === 1 ? '' : 's'}`;
        })
        .catch(() => {});
    }
  }

  item.addEventListener('click', () => (opts.onPick ? opts.onPick() : openTrack(track.url)));
  if (opts.onHover) item.addEventListener('mouseenter', opts.onHover);
  return item;
}

