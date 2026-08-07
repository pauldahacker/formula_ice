-- Read-side views over the events table. The client never touches these: events
-- stays insert-only for anon (0004/0005), and every view here is granted to
-- service_role alone, so they are for the SQL editor and scheduled jobs only.
--
-- What they answer that the CrazyGames dashboard can't: which TRACK loses people,
-- and at which STEP - per day, in real time rather than on a daily refresh.
--
-- Caveat to remember when reading any of them: there is no session-end event and
-- no heartbeat, so a session's length is first-event-to-last-event. A player who
-- drives for five minutes and then idles for ten counts as five.

-- Sessions are grouped by session_id, which the 0004 index doesn't cover.
create index if not exists events_session_idx on events (session_id);

-- One row per visit (session_id = one page load). The base the others build on.
create or replace view v_sessions as
select
  e.session_id,
  min(e.user_id) as user_id,
  min(e.created_at) as started_at,
  max(e.created_at) as ended_at,
  extract(epoch from max(e.created_at) - min(e.created_at))::int as duration_s,
  count(*) filter (where e.event = 'view_track') as tracks_opened,
  count(*) filter (where e.event = 'race_start') as races_started,
  count(*) filter (where e.event = 'lap_finish') as laps_finished,
  min(e.time_ms) filter (where e.event = 'lap_finish') as best_lap_ms,
  array_agg(distinct e.track_slug) filter (where e.track_slug is not null) as tracks
from events e
group by e.session_id;

-- The funnel, by day: how many visits reached a track, then a standing start,
-- then a finished lap. pct_started_race is the local equivalent of CrazyGames'
-- gameplay conversion - the number their menu-first landing costs you.
create or replace view v_funnel_daily as
select
  started_at::date as day,
  count(*) as sessions,
  count(*) filter (where tracks_opened > 0) as opened_track,
  count(*) filter (where races_started > 0) as started_race,
  count(*) filter (where laps_finished > 0) as finished_lap,
  round(100.0 * count(*) filter (where races_started > 0) / nullif(count(*), 0), 1) as pct_started_race,
  round(100.0 * count(*) filter (where laps_finished > 0) / nullif(count(*), 0), 1) as pct_finished_lap,
  -- Averaged over sessions that actually drove: including bounces would measure
  -- how many people left, which the columns above already say.
  round(avg(duration_s) filter (where races_started > 0))::int as avg_driving_session_s,
  round(avg(laps_finished) filter (where races_started > 0), 1) as avg_laps_when_driving
from v_sessions
group by 1
order by 1 desc;

-- Per track: what gets opened, what gets driven, and what people actually finish.
-- pct_open_to_start catches a track whose preview sells better than its first
-- corner; median_lap_ms is the difficulty read that author times can't give.
create or replace view v_track_popularity as
select
  track_slug,
  count(*) filter (where event = 'view_track') as opens,
  count(*) filter (where event = 'race_start') as starts,
  count(*) filter (where event = 'lap_finish') as finishes,
  round(
    100.0 * count(*) filter (where event = 'race_start')
      / nullif(count(*) filter (where event = 'view_track'), 0),
    1
  ) as pct_open_to_start,
  count(distinct user_id) as players,
  percentile_cont(0.5) within group (order by time_ms)
    filter (where event = 'lap_finish') as median_lap_ms
from events
where track_slug is not null
group by track_slug
order by opens desc;

-- Day-1 retention by cohort: of the players first seen on a day, how many came
-- back the next. The same metric CrazyGames scores you on, computed per day so a
-- change can be tied to the update that caused it.
create or replace view v_retention_d1 as
with player_days as (
  select distinct user_id, created_at::date as day from events
),
first_seen as (
  select user_id, min(day) as first_day from player_days group by user_id
)
select
  f.first_day as cohort_day,
  count(*) as new_players,
  count(*) filter (
    where exists (
      select 1 from player_days d
      where d.user_id = f.user_id and d.day = f.first_day + 1
    )
  ) as returned_d1,
  round(
    100.0 * count(*) filter (
      where exists (
        select 1 from player_days d
        where d.user_id = f.user_id and d.day = f.first_day + 1
      )
    ) / nullif(count(*), 0),
    1
  ) as pct_d1
from first_seen f
group by 1
order by 1 desc;

-- Reads stay with the service role, same as the table itself. Explicit revokes
-- rather than trusting defaults: a view that leaked would hand out every
-- player's session history, which the insert-only policy exists to prevent.
revoke all on v_sessions, v_funnel_daily, v_track_popularity, v_retention_d1 from anon, authenticated;
grant select on v_sessions, v_funnel_daily, v_track_popularity, v_retention_d1 to service_role;
