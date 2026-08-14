-- Every daily bucket in Paris time, which is the clock the dashboard prints.
--
-- `created_at::date` casts a timestamptz in the SESSION's time zone, and that is
-- UTC here. So the views cut their days at midnight UTC while every timestamp on
-- the page is rendered through Intl with timeZone: 'Europe/Paris'. For the first
-- two hours of a Paris day the two disagree, and the page contradicts itself: at
-- 01:52 on 2026-08-13 the recent-players list showed a screen of activity dated
-- 08-13 while the funnel had no 08-13 row at all, because in UTC it was still
-- 23:52 on the 12th.
--
-- It is not only the young hours of today. Distinct players per day, on the day
-- this was written, depending only on which zone draws the boundary:
--
--     day          UTC bucket   Paris bucket
--     2026-08-09        1,565          1,604
--     2026-08-10        1,560          1,595
--     2026-08-11        1,330          1,330
--     2026-08-12        1,176          1,187
--     2026-08-13            8             61
--
-- Paris rather than UTC because the game is read, and released, on that clock -
-- 0026 already made v_plays_by_hour local for the same reason, and a dashboard
-- with two different definitions of "day" in it is worse than either one alone.
--
-- `at time zone` resolves the offset per row against the tz database, so the
-- CET/CEST switch is handled and October's 25-hour day stays one day.
--
-- Two views are absent from this list on purpose. v_playtime_daily and v_quit_lap
-- group on v_plays.day rather than casting for themselves, so replacing v_plays
-- below fixes them. v_plays_by_hour was already local (0026).
--
-- All replaces, no drops: not one column list or column order changes here, only
-- the expression behind `day`. That is what keeps the grants - a dropped view
-- loses them, and these are service-role-only for a reason.
--
-- The Since box needs the matching change on the client (metrics.ts): filters
-- against timestamp columns like v_top_players.last_seen send a bare date, which
-- PostgREST reads as midnight UTC, so they need an explicit Paris offset to line
-- up with the buckets below.

-- v_funnel_daily (0007)
-- The session-keyed funnel. Reads raw events by design - 0013 explains why the
-- player-keyed one beside it is the number to trust.
create or replace view v_funnel_daily as
select
  (started_at at time zone 'Europe/Paris')::date as day,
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

-- v_sessions_by_source (0009)
-- Sessions per portal per day.
create or replace view v_sessions_by_source as
select
  case
    when host is null then 'unknown (pre-0009)'
    when host in ('localhost', '127.0.0.1') then 'dev'
    when host like '%itch.zone%' or host like '%itch.io%' then 'itch'
    when host like '%crazygames%' then 'crazygames'
    when host like '%github.io%' then 'github pages'
    else host
  end as source,
  (created_at at time zone 'Europe/Paris')::date as day,
  count(distinct session_id) as sessions,
  count(distinct user_id) as players,
  count(*) filter (where event = 'race_start') as races_started,
  count(*) filter (where event = 'lap_finish') as laps_finished
from events
group by 1, 2
order by 2 desc, sessions desc;

-- v_devices_daily (0010)
-- Touch against mouse per day. Dates a session by its first event, so the cast
-- goes inside the min().
create or replace view v_devices_daily as
with per_session as (
  select
    session_id,
    (min(created_at) at time zone 'Europe/Paris')::date as day,
    coalesce(min(device), 'unknown (pre-0010)') as device,
    max(viewport_w) as viewport_w,
    max(viewport_h) as viewport_h,
    count(*) filter (where event = 'race_start') as races_started,
    count(*) filter (where event = 'lap_finish') as laps_finished
  from events
  group by session_id
)
select
  day,
  device,
  count(*) as sessions,
  count(*) filter (where races_started > 0) as drove,
  round(100.0 * count(*) filter (where races_started > 0) / nullif(count(*), 0), 1) as pct_drove,
  round(avg(laps_finished) filter (where races_started > 0), 1) as avg_laps_when_driving
from per_session
group by day, device
order by day desc, sessions desc;

-- v_noise_daily (0015)
-- What v_events_clean threw away, per day. It has to bucket the same way as
-- the thing it is a control for.
create or replace view v_noise_daily as
with cutoff as (select at from v_host_cutoff),
menu_only as (
  select e.user_id
  from events e, cutoff c
  where e.host is null and c.at is not null and e.created_at >= c.at
  group by e.user_id
  having count(*) filter (where e.event <> 'view_home') = 0
)
select
  (e.created_at at time zone 'Europe/Paris')::date as day,
  count(*) as dropped_rows,
  count(distinct e.user_id) as dropped_users,
  min(e.created_at)::time as first_at,
  max(e.created_at)::time as last_at,
  (select at from cutoff) as cutoff
from events e, cutoff c
where e.host is null
  and c.at is not null
  and e.created_at >= c.at
  and exists (select 1 from menu_only m where m.user_id = e.user_id)
group by 1
order by 1 desc;

-- v_plays (0019)
-- One row per play. Its day is what v_playtime_daily and v_quit_lap group on,
-- so those two inherit this fix rather than needing one of their own.
create or replace view v_plays as
with marked as (
  select
    session_id, created_at, event, active_ms, visible_ms,
    case
      when active_ms < lag(active_ms) over (partition by session_id order by created_at)
      then 1 else 0
    end as reset
  from v_events_clean
  where active_ms is not null
),
paged as (
  select *, sum(reset) over (partition by session_id order by created_at) as page
  from marked
),
per_page as (
  select
    session_id,
    page,
    min(created_at) as started_at,
    max(active_ms) as active_ms,
    max(visible_ms) as visible_ms,
    count(*) filter (where event = 'lap_finish') as laps
  from paged
  group by session_id, page
)
select
  session_id,
  (min(started_at) at time zone 'Europe/Paris')::date as day,
  min(started_at) as started_at,
  sum(active_ms) as active_ms,
  sum(visible_ms) as visible_ms,
  sum(laps) as laps,
  count(*) as pages
from per_page
group by session_id;

-- v_trainer_gate_daily (0020)
-- Cohorts by the day a player first appeared.
create or replace view v_trainer_gate_daily as
with per_player as (
  select
    track_slug,
    user_id,
    min(created_at) as first_at,
    min(time_ms) filter (where event = 'lap_finish') as best_ms,
    count(*) filter (where event = 'race_start') as starts
  from v_events_clean
  where event in ('race_start', 'lap_finish') and track_slug is not null
  group by track_slug, user_id
)
select
  t.track_slug,
  t.display_name,
  t.trainer_ms,
  (p.first_at at time zone 'Europe/Paris')::date as cohort_day,
  count(*) filter (where p.starts > 0) as players_started,
  count(p.best_ms) as players_finished_a_lap,
  round(100.0 * count(p.best_ms)
    / nullif(count(*) filter (where p.starts > 0), 0), 1) as pct_finished_a_lap,
  count(p.best_ms) filter (where p.best_ms < t.trainer_ms) as beat_trainer,
  round(100.0 * count(p.best_ms) filter (where p.best_ms < t.trainer_ms)
    / nullif(count(*) filter (where p.starts > 0), 0), 1) as pct_of_starters_beat_trainer,
  round(100.0 * count(p.best_ms) filter (where p.best_ms < t.trainer_ms)
    / nullif(count(p.best_ms), 0), 1) as pct_of_finishers_beat_trainer,
  count(p.best_ms) filter (where p.best_ms < t.bronze_ms) as earned_a_medal,
  percentile_cont(0.5) within group (order by p.best_ms)::int as median_best_ms,
  min(p.best_ms) as fastest_ms
from track_targets t
join per_player p on p.track_slug = t.track_slug
group by t.track_slug, t.display_name, t.trainer_ms, t.bronze_ms, (p.first_at at time zone 'Europe/Paris')::date
order by cohort_day desc, players_started desc;

-- v_load_daily (0021)
-- Load times per day.
create or replace view v_load_daily as
select
  (created_at at time zone 'Europe/Paris')::date as day,
  coalesce(device, 'unknown') as device,
  case when event = 'ready' then 'usable' else 'bundle' end as stage,
  case when track_slug is null then 'menu' else 'track' end as page,
  count(*) as loads,
  (percentile_cont(0.5) within group (order by load_ms) / 1000.0)::numeric(6, 2) as median_s,
  (percentile_cont(0.9) within group (order by load_ms) / 1000.0)::numeric(6, 2) as p90_s,
  count(*) filter (where load_ms > 5000) as over_5s,
  count(*) filter (where load_ms > 10000) as over_10s
from v_events_clean
where load_ms is not null
group by 1, 2, 3, 4
order by day desc, device, page, stage;

-- v_load_abandon_daily (0021)
-- Loads that never reached a menu, per day.
create or replace view v_load_abandon_daily as
with pages as (
  select
    session_id,
    (created_at at time zone 'Europe/Paris')::date as day,
    coalesce(device, 'unknown') as device,
    count(*) filter (where event in ('view_home', 'view_track')) as started,
    count(*) filter (where event = 'ready') as finished
  from v_events_clean
  where load_ms is not null
  group by session_id, (created_at at time zone 'Europe/Paris')::date, coalesce(device, 'unknown')
)
select
  day,
  device,
  sum(started) as pages_started,
  sum(finished) as pages_ready,
  round(100.0 * (sum(started) - sum(finished)) / nullif(sum(started), 0), 1) as pct_left_during_load
from pages
group by day, device
order by day desc, device;

-- v_retention_d1 (0022)
-- D1/D7. The one place the bucket does arithmetic rather than labelling -
-- "came back the next day" is day+1 - so a boundary in the wrong zone moves
-- players between cohorts, not just between labels.
create or replace view v_retention_d1 as
with player_days as (
  select distinct user_id, (created_at at time zone 'Europe/Paris')::date as day from v_events_clean
),
-- first_day travels with every row instead of being looked up per player, which
-- is the whole difference: one sort by user_id, not one scan per cohort member.
dated as (
  select
    user_id,
    day,
    min(day) over (partition by user_id) as first_day
  from player_days
),
-- One row per player, carrying the verdict. Computing it here rather than in the
-- select below is what stops the D1 test from being evaluated twice.
per_player as (
  select
    user_id,
    first_day,
    bool_or(day = first_day + 1) as returned_d1
  from dated
  group by user_id, first_day
)
select
  first_day as cohort_day,
  count(*) as new_players,
  count(*) filter (where returned_d1) as returned_d1,
  round(100.0 * count(*) filter (where returned_d1) / nullif(count(*), 0), 1) as pct_d1
from per_player
group by 1
order by 1 desc;

-- v_funnel_users_daily (0027)
-- The by-day funnel: the table this was reported from.
create or replace view v_funnel_users_daily as
with per_user_day as (
  select
    user_id,
    (created_at at time zone 'Europe/Paris')::date as day,
    bool_or(event = 'view_home') as saw_menu,
    bool_or(event = 'view_track') as opened_track,
    bool_or(event = 'race_start') as started_race,
    bool_or(event = 'lap_finish') as finished_lap,
    bool_or(event = 'pause_open') as opened_pause
  from v_events_clean
  group by user_id, (created_at at time zone 'Europe/Paris')::date
)
select
  day,
  count(*) as players,
  count(*) filter (where opened_track) as opened_track,
  count(*) filter (where started_race) as started_race,
  count(*) filter (where finished_lap) as finished_lap,
  round(100.0 * count(*) filter (where opened_track) / nullif(count(*), 0), 1) as pct_opened_track,
  round(100.0 * count(*) filter (where started_race) / nullif(count(*), 0), 1) as pct_started_race,
  round(100.0 * count(*) filter (where finished_lap) / nullif(count(*), 0), 1) as pct_finished_lap,
  count(*) filter (where saw_menu and not opened_track) as left_from_menu,
  count(*) filter (where opened_pause) as opened_pause,
  round(100.0 * count(*) filter (where opened_pause) / nullif(count(*), 0), 1) as pct_opened_pause
from per_user_day
group by day
order by day desc;

-- v_menu_dwell (0027)
-- Menu deliberation time, per day.
create or replace view v_menu_dwell as
with per_user_day as (
  select
    user_id,
    (created_at at time zone 'Europe/Paris')::date as day,
    min(created_at) filter (where event = 'view_home') as home_at,
    min(created_at) filter (where event = 'view_track') as track_at,
    max(created_at) as last_at
  from v_events_clean
  group by user_id, (created_at at time zone 'Europe/Paris')::date
)
select
  day,
  case when track_at is not null then 'opened a track' else 'left from menu' end as outcome,
  count(*) as players,
  round(avg(extract(epoch from coalesce(track_at, last_at) - home_at))::numeric, 1) as avg_s,
  percentile_cont(0.5) within group (
    order by extract(epoch from coalesce(track_at, last_at) - home_at)
  )::numeric(10, 1) as median_s
from per_user_day
where home_at is not null
group by day, 2
order by day desc, 2;

-- v_quit_point (0029)
-- Where visits stop, per day.
create or replace view v_quit_point as
select
  (started_at at time zone 'Europe/Paris')::date as day,
  coalesce(track_slug, '(menu)') as track,
  case
    -- Ordered so the non-quits are claimed first: a page that moved on has often
    -- also finished a lap, and the lap is not why it ended.
    when not is_last_page or chose_next then 'moved on'
    when not started_race then 'never started'
    when last_event = 'lap_finish' then 'quit after a lap'
    when last_event = 'pause_open' then 'quit from pause'
    else 'quit mid-lap'
  end as outcome,
  count(*) as plays,
  -- Partitioned on the same coalesce the GROUP BY uses: a window may only see
  -- grouped expressions, and raw track_slug is not one of them here.
  round(100.0 * count(*) / nullif(
    sum(count(*)) over (partition by (started_at at time zone 'Europe/Paris')::date, coalesce(track_slug, '(menu)')),
    0), 1) as pct_of_track,
  percentile_disc(0.5) within group (order by laps) as median_laps,
  round(avg(laps), 1) as avg_laps,
  (percentile_cont(0.5) within group (order by active_ms) / 1000.0)::int as median_drive_s,
  round(avg(active_ms) / 1000.0)::int as avg_drive_s
from v_visit_pages
group by 1, 2, 3
order by 1 desc, 2, 3;

-- v_quit_lap (0029)
-- Which lap they stopped on, per day.
create or replace view v_quit_lap as
select
  (started_at at time zone 'Europe/Paris')::date as day,
  coalesce(track_slug, '(menu)') as track,
  least(laps, 10) as laps_done,          -- tail folded in; 10+ is one long session
  count(*) as plays,
  round(100.0 * count(*) / nullif(
    sum(count(*)) over (partition by (started_at at time zone 'Europe/Paris')::date, coalesce(track_slug, '(menu)')),
    0), 1) as pct_of_track,
  count(*) filter (where last_event = 'lap_finish') as ended_after_lap,
  count(*) filter (where last_event <> 'lap_finish') as ended_mid_lap,
  (percentile_cont(0.5) within group (order by active_ms) / 1000.0)::int as median_drive_s
from v_visit_pages
where is_last_page and not chose_next and started_race
group by 1, 2, 3
order by 1 desc, 2, 3;
