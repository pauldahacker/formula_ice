// The recent-players table, for both modes.
//
// WHAT THE SESSION COLUMNS ARE FOR. Everything to the left of them is all-time -
// laps a player has ever driven, tracks they have ever cleared - and all-time is
// the wrong grain for the question this table is actually read for: somebody was
// here twenty minutes ago, what did they do? So each row also carries THEIR LAST
// VISIT (0043): how many tracks it covered, what they scored in it, and when it
// started. Session start sits next to "last seen" deliberately - the gap between
// those two IS the visit, and it is printed rather than left to be subtracted.
//
// "FIRST LAP" AND "FIRST RUN" ARE NOT "FIRST SEEN". Both columns used to be
// headed "first seen" and the label was a lie in a way that showed: a player read
// "first seen 14:11" beside "session start 14:06", which is a first sighting five
// minutes AFTER the visit it happened in. Neither number is an arrival.
// v_top_players is built on v_player_progress, whose clock starts at a completed
// LAP, and v_survival_top_players on a completed RUN - so both say when someone
// first scored. Nothing records arrivals per player at a price this page can pay
// (it would mean grouping the whole event stream by user, the shape that already
// times out twice on this database), so the honest move is to name the column
// after what it holds. "last seen" is the same clock at the other end - the last
// lap or run, not the last event - so it can fall INSIDE a session that was still
// going: a visit shows 26 minutes while the last score in it landed at minute
// seven, because the seven is when they last finished something and the 26 is
// when the tab last did anything at all. Both are named for the score.
//
// One module for both pages because the two tables differ in three columns and
// agree on eight; forking them would mean fixing the pause caveat twice.
import {
  PAUSE_EVENT_LIVE, esc, ms, missing, num, secs, table, when, section, barsH, view,
} from './metricslib';
import type { Row } from './metricslib';

/** The last-session rows for a set of players, keyed by user id. Fetched by id
 *  rather than by date: the list is at most fifty people, and a filter on the
 *  view's own timestamps would drag back everyone who played this month. */
export async function fetchSessions(rows: Row[]): Promise<Map<string, Row>> {
  const ids = [...new Set(rows.map((r) => String(r.user_id)))];
  if (!ids.length) return new Map();
  // Quoted, because a user id is `guest:<uuid>` and PostgREST reads a bare comma
  // list positionally - an unquoted colon is asking for trouble it does not owe us.
  const list = ids.map((id) => `"${id.replace(/"/g, '')}"`).join(',');
  const sessions = await view('v_player_last_session', `&user_id=in.(${encodeURIComponent(list)})`);
  return new Map((sessions ?? []).map((r) => [String(r.user_id), r]));
}

/** Merge two orderings of the same view into one list. Both pages fetch "most
 *  recent" and "most active" separately and most of the same people come back in
 *  both; this is where they stop appearing twice. */
export function mergePlayers(...lists: (Row[] | null)[]): Row[] {
  const byPlayer = new Map<string, Row>();
  for (const list of lists) for (const r of list ?? []) byPlayer.set(String(r.user_id), r);
  return [...byPlayer.values()];
}

// The three cells that differ by mode, so the table below can stay one table.
// Trial scores in milliseconds and counts laps; survival scores in metres and
// counts runs. Nothing else about a player's visit reads differently.
type ModeColumns = { headers: string[]; cells: (s: Row | undefined) => string[] };

const TRIAL_SESSION: ModeColumns = {
  headers: ['laps (session)', 'best lap (session)'],
  cells: (s) => [num(s?.laps), ms(s?.best_lap_ms)],
};

const SURVIVAL_SESSION: ModeColumns = {
  headers: ['runs (session)', 'furthest (session)'],
  cells: (s) => [num(s?.survival_runs), s?.best_metres ? `${num(s.best_metres)}m` : '–'],
};

/** Tracks raced this visit, with the retries behind it: 3 distinct tracks from 7
 *  races is a different visit from 3 from 3, and the count alone cannot say which. */
function tracksCell(s: Row | undefined): string {
  if (!s) return '–';
  const tracks = Number(s.tracks ?? 0);
  const races = Number(s.races ?? 0);
  const replays = races - tracks;
  return `${num(tracks)}${replays > 0 ? ` <span class="dim">+${num(replays)} replays</span>` : ''}`;
}

/** When the visit began, and how long it ran - DRIVING, with the tab-open span
 *  behind it.
 *
 *  The first version printed only last-event-minus-first, and a real row showed
 *  why that is not a play length: a visit with one 6,397m run in it read 26m24s,
 *  because `session_end` fires on every visibilitychange and an idle background
 *  tab kept stamping the session with a later end. The gameplay clock (active_ms,
 *  summed across the visit's pages - 0045) says two minutes, and two minutes is
 *  what happened. Both are shown, because "they left it open for half an hour" is
 *  a true thing about the visit; it is just not the answer to how long they
 *  played. `active_s` is absent until 0045 is applied, and then only the span
 *  shows. */
function startedCell(s: Row | undefined): string {
  if (!s) return '–';
  const driving = s.active_s === undefined ? null : `${secs(s.active_s)} driving`;
  const open = `${secs(s.session_s)} open`;
  return `${when(s.started_at)} <span class="dim">${driving ? `${driving}, ${open}` : open}</span>`;
}

export function playersSection(
  mode: 'trial' | 'survival',
  players: Row[],
  sessions: Map<string, Row>,
  missingView: { name: string; migration: string } | null
): string {
  const survival = mode === 'survival';
  const modeCols = survival ? SURVIVAL_SESSION : TRIAL_SESSION;
  const scoreKey = survival ? 'runs' : 'laps';

  if (missingView) {
    return section('Players', '', missing(missingView.name, missingView.migration));
  }

  const rows = [...players].sort((a, b) => (String(a.last_seen) < String(b.last_seen) ? 1 : -1));
  const ranked = [...players]
    .filter((r) => Number(r[scoreKey] ?? 0) > 0)
    .sort((a, b) => Number(b[scoreKey] ?? 0) - Number(a[scoreKey] ?? 0));

  return section(
    'Players',
    `The 25 most recently active and the 25 who ${survival ? 'ran the most' : 'drove the most'}, merged. ` +
      'Bars are the all-time ranking; the table is most recent first. The four "(session)" columns are that ' +
      'player\'s LAST VISIT only - a visit being one sessionStorage id, so menu-then-track is one session and ' +
      'not two. "session start" next to "last seen" is the visit\'s length, printed rather than subtracted. ' +
      'A player whose last visit was over 30 days ago has no session row (0043 stops there) and reads "–". ' +
      'The session shows DRIVING time first and tab-open time second: the clock that only runs between ' +
      'gameplayStart and gameplayStop is the one the rest of this dashboard trusts, and the span between first ' +
      'and last event counts a tab someone left open in the background all afternoon. ' +
      `"${survival ? 'first run' : 'first lap'}" and "${survival ? 'last run' : 'last lap'}" are when they ` +
      'first and last SCORED, not when they arrived and left - nothing cheap records those per player. So the ' +
      'first can fall after a session start (they turned up a few minutes before finishing anything), and the ' +
      'last can fall inside a session still running. The session length is the visit; these two are the driving. ' +
      '"(no name yet)" means no score was ever submitted.' +
      (survival
        ? ''
        : ` The pause column only means anything for players first seen after ${PAUSE_EVENT_LIVE} - the event ` +
          'did not exist before that, so anyone older reads "no" whatever they did.'),
    barsH(
      ranked.slice(0, 10).map((r) => ({
        label: String(r.player),
        value: Number(r[scoreKey] ?? 0),
        sub: `${num(r.tracks_played)} tracks`,
      }))
    ) +
      table(
        [
          'player',
          survival ? 'runs' : 'laps',
          'tracks',
          ...(survival ? ['furthest'] : ['cleared', 'medals', 'pause']),
          'tracks (session)',
          ...modeCols.headers,
          survival ? 'first run' : 'first lap',
          'session start',
          survival ? 'last run' : 'last lap',
        ],
        rows.map((r) => {
          const s = sessions.get(String(r.user_id));
          return [
            esc(r.player),
            num(r[scoreKey]),
            num(r.tracks_played),
            ...(survival
              ? [r.best_metres ? `${num(r.best_metres)}m` : '–']
              : [
                  num(r.tracks_cleared),
                  num(r.tracks_with_a_medal),
                  // Undefined until 0030 is applied; that reads as "no" too, which
                  // the note above covers rather than the cell pretending to know.
                  r.opened_pause ? 'yes' : 'no',
                ]),
            tracksCell(s),
            ...modeCols.cells(s),
            // Dated, not just clocked. The bare HH:MM assumed this list was all
            // from the last few hours, which it is only when the game is busy - on
            // a quiet day the 25 most recent players span several, and two rows
            // reading "14:23" and "15:10" gave no hint they were days apart.
            when(r.first_seen),
            startedCell(s),
            when(r.last_seen),
          ];
        })
      )
  );
}
