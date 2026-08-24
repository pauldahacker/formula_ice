// The SURVIVAL metrics page (survival.html). Its sibling is metrics.html, which
// is time trial; metricslib.ts is everything they share, and carries the guard
// that keeps the service key out of any build.
//
// The two pages exist separately because survival scores in METRES and time trial
// in milliseconds, and a table holding both columns is a table nobody can read a
// row of without checking which mode it came from. The views behind this page are
// 0042 and 0043.
import { TRACKS } from '../data/tracks';
import { lapReached, survivalMedalFor } from '../data/survivalmedals';
import { MEDAL_ORDER } from '../data/medals';
import type { MedalTier } from '../data/medals';
import {
  TRACK_ORDER, daysBars, esc, histogram, missing, num, parisMidnightParam, section,
  startPage, sumOf, table, tile, view,
} from './metricslib';
import type { Row } from './metricslib';
import { fetchSessions, mergePlayers, playersSection } from './metricsplayers';

const SURVIVAL_BANDS = ['<250m', '250-499', '500-999', '1k-2k', '2k-4k', '4k+'];

// Slug -> the lap ladder authored in tracks.ts, so the board's stored laps can be
// turned into the medal a player actually holds. The thresholds live in the
// client and only in the client (see 0042), which is what keeps this page and the
// game agreeing on what silver means.
const SURVIVAL_TARGETS = new Map(
  TRACKS.filter((t) => t.survivalMedals).map(
    (t) => [t.url.split('/').pop()!.replace(/\.json$/, ''), t.survivalMedals!] as const
  )
);

function survivalSections(
  daily: Row[] | null,
  distance: Row[] | null,
  players: Row[] | null,
  board: Row[] | null
): string {
  const parts: string[] = [];

  if (daily && daily.length) {
    const runs = sumOf(daily, 'runs');
    const metres = sumOf(daily, 'total_metres');
    // Distinct across the window, not the sum of the daily counts: those count a
    // player once per day per track, which on a mode people replay is most of them.
    const distinctPlayers = players ? new Set(players.map((r) => String(r.user_id))).size : null;
    const best = daily.reduce<Row | null>((a, r) => (a && Number(a.best_metres) >= Number(r.best_metres) ? a : r), null);
    const repeat = players ? players.filter((r) => Number(r.runs ?? 0) > 1).length : 0;
    // Per player per TRACK, which is the row shape - a player who ran two tracks
    // twice each counts as two repeaters, and that is the honest reading of "went
    // again on this map".
    const repeatShare = players && players.length ? (100 * repeat) / players.length : null;

    // WHOSE RUNS THESE ARE. Every number above pools localhost with CrazyGames,
    // and on a mode this young that is the difference between an audience and the
    // developer testing: the first read of this page showed a furthest run of
    // 53,667m and nothing on it could say who drove it. 0044 adds the split; on a
    // database still holding the 0042 shape the column is simply absent and the
    // line below says so instead of quietly reporting one source as all of them.
    const bySource = new Map<string, { runs: number; players: Set<string>; metres: number; best: number }>();
    const hasSource = 'source' in daily[0];
    for (const r of daily) {
      const k = String(r.source ?? 'unknown');
      const acc = bySource.get(k) ?? { runs: 0, players: new Set<string>(), metres: 0, best: 0 };
      acc.runs += Number(r.runs ?? 0);
      acc.metres += Number(r.total_metres ?? 0);
      acc.best = Math.max(acc.best, Number(r.best_metres ?? 0));
      bySource.set(k, acc);
    }
    const devRuns = bySource.get('dev')?.runs ?? 0;

    // Bands pool across days and tracks; the median in the daily view does not,
    // which is the whole reason the distribution is a view of its own.
    const bands = new Array(SURVIVAL_BANDS.length).fill(0);
    for (const r of distance ?? []) bands[Number(r.band ?? 0)] += Number(r.runs ?? 0);

    const byDay = new Map<string, number>();
    for (const r of daily) byDay.set(String(r.day), (byDay.get(String(r.day)) ?? 0) + Number(r.runs ?? 0));

    type Track = { name: string; runs: number; metres: number; best: number; players: Set<string> };
    const byTrack = new Map<string, Track>();
    for (const r of daily) {
      const k = String(r.track_slug);
      const t = byTrack.get(k) ?? { name: String(r.display_name ?? k), runs: 0, metres: 0, best: 0, players: new Set() };
      t.runs += Number(r.runs ?? 0);
      t.metres += Number(r.total_metres ?? 0);
      t.best = Math.max(t.best, Number(r.best_metres ?? 0));
      byTrack.set(k, t);
    }
    // Players per track come from the per-player view for the same reason as the
    // headline count: the daily one would count a returning player again.
    for (const r of players ?? []) byTrack.get(String(r.track_slug))?.players.add(String(r.user_id));

    parts.push(
      section(
        'Survival: how far do they get',
        'One row per run that ENDED - the cube melted. Runs abandoned mid-lap fire nothing, so there is no ' +
          'started-vs-finished ratio here and none of these are conversions. Distance is the score, exactly as ' +
          'it is on the board, so it is what every number below counts. EVERY SOURCE IS POOLED in the tiles, ' +
          'including localhost - read the source table under them before treating any of this as an audience.',
        `<div class="tiles">
          ${tile(num(runs), 'runs', 'that ended in a melt')}
          ${tile(num(distinctPlayers), 'players', 'distinct across the window')}
          ${tile(num(runs ? metres / runs : null), 'avg metres per run')}
          ${tile(num(best?.best_metres), 'furthest run', best ? `${esc(best.display_name)}, ${esc(best.day)}` : '')}
          ${tile(num(distinctPlayers ? runs / distinctPlayers : null, 1), 'runs per player')}
          ${tile(
            repeatShare === null ? '–' : `${repeatShare.toFixed(0)}%`,
            'went again',
            'players with more than one run on the same track'
          )}
          ${tile(
            !hasSource ? '?' : runs ? `${((100 * devRuns) / runs).toFixed(0)}%` : '–',
            'played on localhost',
            hasSource
              ? `${num(devRuns)} of ${num(runs)} runs are the developer, not an audience`
              : 'apply 0044_survival_by_source.sql to find out'
          )}
        </div>` +
          (hasSource
            ? table(
                ['source', 'runs', 'avg metres', 'furthest'],
                [...bySource.entries()]
                  .sort((a, b) => b[1].runs - a[1].runs)
                  .map(([name, v]) => [
                    esc(name),
                    num(v.runs),
                    num(v.runs ? v.metres / v.runs : null),
                    num(v.best),
                  ])
              )
            : '<p class="missing">Pooling every host - apply supabase/migrations/0044_survival_by_source.sql to split dev out.</p>') +
          histogram(SURVIVAL_BANDS.map((label, i) => ({ label, value: bands[i] })), 'var(--rival)') +
          daysBars(
            [...byDay.entries()].sort().map(([day, n]) => ({ label: day.slice(5), value: n }))
          ) +
          table(
            ['track', 'runs', 'players', 'runs per player', 'avg metres', 'furthest'],
            [...byTrack.entries()]
              .sort((a, b) => (TRACK_ORDER.get(a[0]) ?? 99) - (TRACK_ORDER.get(b[0]) ?? 99))
              .map(([, t]) => [
                esc(t.name),
                num(t.runs),
                num(t.players.size || null),
                num(t.players.size ? t.runs / t.players.size : null, 1),
                num(t.runs ? t.metres / t.runs : null),
                num(t.best),
              ])
          )
      )
    );
  } else {
    parts.push(
      section(
        'Survival: how far do they get',
        'Distance reached per survival run.',
        daily
          ? `<p class="missing">Views are live but no survival run has ended yet - the mode has to ship first.</p>`
          : missing('v_survival_daily', '0042_survival_metrics.sql')
      )
    );
  }

  // --- The ladder, from the board rather than from events --------------------
  // survival_scores holds each player's BEST run per track, laps included, which
  // the medal events do not: survival_medal fires once per tier per player and
  // says nothing about where everyone else stands. So the ladder is read off the
  // standings, the way the trainer gate is read off best_ms.
  if (board && board.length) {
    type Rung = { rows: number; bestLaps: number; bestMetres: number; tiers: Map<MedalTier | 'none', number> };
    const byTrack = new Map<string, Rung>();
    // One row per (track, lap) carrying a COUNT, not one row per player: the
    // table itself would come back capped at PostgREST's max-rows and every rung
    // would quietly read low. See 0042.
    for (const r of board) {
      const slug = String(r.track_slug);
      const targets = SURVIVAL_TARGETS.get(slug);
      const rung = byTrack.get(slug) ?? { rows: 0, bestLaps: 0, bestMetres: 0, tiers: new Map() };
      // Stored 0-based (0041), displayed +1 - lapReached is the one place that
      // conversion lives, and the ladder is authored in displayed laps.
      const lap = lapReached(Number(r.laps ?? 0));
      const players = Number(r.players ?? 0);
      const tier = targets ? (survivalMedalFor(lap, targets) ?? 'none') : 'none';
      rung.rows += players;
      rung.bestLaps = Math.max(rung.bestLaps, lap);
      rung.bestMetres = Math.max(rung.bestMetres, Number(r.best_metres ?? 0));
      rung.tiers.set(tier, (rung.tiers.get(tier) ?? 0) + players);
      byTrack.set(slug, rung);
    }
    parts.push(
      section(
        'Survival: the medal ladder',
        'The standing board (survival_scores), all-time - a board is a standing, not a window, so the Since box ' +
          'does not touch it. Each player is counted once per track, at the best run they hold. Tiers are the lap ' +
          'thresholds authored in tracks.ts, so this says the same thing the tile strip in the menu says.',
        table(
          ['track', 'on the board', ...MEDAL_ORDER.map((t) => t as string), 'no medal', 'best lap', 'furthest'],
          [...byTrack.entries()]
            .sort((a, b) => (TRACK_ORDER.get(a[0]) ?? 99) - (TRACK_ORDER.get(b[0]) ?? 99))
            .map(([slug, r]) => {
              const targets = SURVIVAL_TARGETS.get(slug);
              const cell = (tier: MedalTier) => {
                const n = r.tiers.get(tier) ?? 0;
                const at = targets?.[tier];
                return `${num(n)} <span class="dim">${at === undefined ? '–' : `lap ${at}`}</span>`;
              };
              const none = r.tiers.get('none') ?? 0;
              return [
                esc(String(byTrackName(slug))),
                num(r.rows),
                ...MEDAL_ORDER.map(cell),
                `<span class="${none > r.rows / 2 ? 'bad' : 'dim'}">${num(none)}</span>`,
                num(r.bestLaps),
                num(r.bestMetres),
              ];
            })
        )
      )
    );
  } else {
    parts.push(
      section(
        'Survival: the medal ladder',
        'Where the standing board sits against the lap thresholds.',
        board
          ? `<p class="missing">View is live but nobody holds a survival run yet.</p>`
          : missing('v_survival_board', '0042_survival_metrics.sql')
      )
    );
  }

  return parts.join('');
}

// Menu name for a slug, falling back to the slug for a map no longer in TRACKS.
const byTrackName = (slug: string): string =>
  TRACKS.find((t) => t.url.split('/').pop()!.replace(/\.json$/, '') === slug)?.name ?? slug;


async function render(since: string): Promise<string[]> {
  // Same shape as the trial page: the daily views follow the Since box, the
  // per-player one is dated by FIRST run so it selects a cohort rather than
  // everyone who happened to be active, and the board is a standing rather than a
  // window and so takes no date filter at all.
  const [daily, distance, players, board, recent, active] = await Promise.all([
    view('v_survival_daily', `&day=gte.${since}&order=day.desc`),
    view('v_survival_distance', `&day=gte.${since}`),
    view('v_survival_players', `&first_run_at=gte.${parisMidnightParam(since)}`),
    view('v_survival_board'),
    view('v_survival_top_players', `&last_seen=gte.${parisMidnightParam(since)}&order=last_seen.desc&limit=25`),
    // Same view, the other reading: who ran the most rather than who ran last.
    view('v_survival_top_players', `&last_seen=gte.${parisMidnightParam(since)}&order=runs.desc&limit=25`),
  ]);

  const parts: string[] = [survivalSections(daily, distance, players, board)];

  const list = mergePlayers(recent, active);
  parts.push(
    playersSection(
      'survival',
      list,
      await fetchSessions(list),
      recent || active ? null : { name: 'v_survival_top_players', migration: '0043_recent_session.sql' }
    )
  );
  return parts;
}

startPage(render);
