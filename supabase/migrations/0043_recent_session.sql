-- What a player's MOST RECENT SESSION was, and who the survival regulars are.
--
-- The recent-players table on both dashboards used to answer only "who has been
-- here, ever": all-time laps, all-time tracks, and two timestamps whose gap could
-- be six weeks. That is the wrong grain for the question it is actually read for
-- - somebody arrived twenty minutes ago, what did they DO - and the honest answer
-- to that is one visit's worth of numbers, which nothing in the schema had.
--
-- A SESSION IS A VISIT, not a page load: session_id comes from sessionStorage
-- (net/analytics.ts), so picking a track from the menu stays in the same session
-- across the navigation it causes. That is what makes "tracks in this session" a
-- real number rather than always 1.
--
-- BOUNDED TO 30 DAYS on purpose. Grouping the whole event stream by
-- (user_id, session_id) is the shape that has already timed out twice on this
-- database (v_quit_lap and v_gameplay_conversion_daily both sit at 57014), and
-- nothing reads this view except a list of the 25 people who were here most
-- recently. A month is far past that list and cheap enough to stay fast.
create or replace view v_player_last_session as
with recent as (
  select user_id, session_id, created_at, event, track_slug, time_ms
  from v_events_clean
  where session_id is not null
    and created_at > now() - interval '30 days'
),
per_session as (
  select
    user_id,
    session_id,
    min(created_at) as started_at,
    max(created_at) as ended_at,
    -- Distinct tracks RACED, not opened: a track someone looked at and backed out
    -- of is not a track they played, and the menu fires view_track for both.
    count(distinct track_slug) filter (where event = 'race_start') as tracks,
    -- Races minus tracks is how much of it was retrying the same map, which is the
    -- half of "did they replay" that a distinct count cannot say on its own.
    count(*) filter (where event = 'race_start') as races,
    count(*) filter (where event = 'lap_finish') as laps,
    -- Milliseconds here, because lap_finish is the event. The two survival columns
    -- below read the SAME column carrying metres - see 0042 on why that is.
    min(time_ms) filter (where event = 'lap_finish' and time_ms > 0) as best_lap_ms,
    count(*) filter (where event = 'survival_end') as survival_runs,
    max(time_ms) filter (where event = 'survival_end') as best_metres
  from recent
  group by 1, 2
)
-- One row per player: the session they were in last. `distinct on` with the
-- matching order is Postgres's cheapest way to say that.
select distinct on (user_id)
  user_id,
  session_id,
  started_at,
  ended_at,
  extract(epoch from (ended_at - started_at))::int as session_s,
  tracks,
  races,
  laps,
  best_lap_ms,
  survival_runs,
  best_metres
from per_session
order by user_id, ended_at desc;

revoke all on v_player_last_session from anon, authenticated;
grant select on v_player_last_session to service_role;

comment on view v_player_last_session is
  'Each player''s most recent visit and what happened in it: when it started and '
  'ended, tracks raced, races, laps, best lap, survival runs and best distance. '
  'Sessions are sessionStorage visit ids, so a menu-then-track journey is one row. '
  'Limited to the last 30 days for speed - it exists for the recent-players list.';

-- Survival's own top-players list. v_top_players cannot serve the survival page:
-- it is built on v_player_progress, which is laps and lap times, and every column
-- in it - tracks_cleared, tracks_with_a_medal - is a time-trial fact. This is the
-- same shape asked of the survival run stream instead.
create or replace view v_survival_top_players as
select
  coalesce(pl.display_name, '(no name yet)') as player,
  p.user_id,
  count(*) as tracks_played,
  sum(p.runs)::int as runs,
  max(p.best_metres)::int as best_metres,
  min(p.first_run_at) as first_seen,
  max(p.last_run_at) as last_seen
from v_survival_players p
left join players pl on pl.user_id = p.user_id
group by 1, 2
order by runs desc;

revoke all on v_survival_top_players from anon, authenticated;
grant select on v_survival_top_players to service_role;

comment on view v_survival_top_players is
  'One row per player in survival: tracks run, runs finished, furthest distance, '
  'and the window they ran in. The survival answer to v_top_players, which counts '
  'laps and medals and so can only describe time trial.';
