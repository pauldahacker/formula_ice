-- The funnel, keyed on the PLAYER instead of the page load.
--
-- v_funnel_daily (0007) counts sessions, and until the sessionStorage visit id
-- shipped, picking a track was a full page load that minted a new session_id.
-- So the menu and the track a player chose landed in two different sessions:
-- every menu visit looked like a bounce, and "sessions that opened a track" was
-- really "page loads that were track pages". The percentages it produced were
-- not a funnel at all.
--
-- Guest ids live in localStorage and survive the navigation, so grouping by
-- user_id measures what was meant: of the people who showed up on a day, how
-- many reached a track, a standing start, a finished lap. Works retroactively on
-- every row already collected.
create or replace view v_funnel_users_daily as
with per_user_day as (
  select
    user_id,
    created_at::date as day,
    bool_or(event = 'view_home') as saw_menu,
    bool_or(event = 'view_track') as opened_track,
    bool_or(event = 'race_start') as started_race,
    bool_or(event = 'lap_finish') as finished_lap
  from events
  group by user_id, created_at::date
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
  -- Players who only ever saw the menu that day. The honest version of the number
  -- the session funnel was wrongly reporting.
  count(*) filter (where saw_menu and not opened_track) as left_from_menu
from per_user_day
group by day
order by day desc;

-- How long a player deliberated before opening a track, and how long the ones
-- who left hung around. Separates "gone before the page rendered" (a thumbnail
-- mismatch, or a slow load) from "looked at the tiles and chose none" (the menu
-- failing to sell) - two problems with opposite fixes.
create or replace view v_menu_dwell as
with per_user_day as (
  select
    user_id,
    created_at::date as day,
    min(created_at) filter (where event = 'view_home') as home_at,
    min(created_at) filter (where event = 'view_track') as track_at,
    max(created_at) as last_at
  from events
  group by user_id, created_at::date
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

revoke all on v_funnel_users_daily, v_menu_dwell from anon, authenticated;
grant select on v_funnel_users_daily, v_menu_dwell to service_role;
