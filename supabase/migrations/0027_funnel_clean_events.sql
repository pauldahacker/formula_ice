-- The player-keyed funnel was still counting crawlers.
--
-- 0014 built v_events_clean for one specific reason, in its own words: on
-- 2026-08-07 a burst of rows arrived carrying no host, no device and no viewport,
-- one event per user, from hundreds of guest ids never seen before or since. It
-- "tripled the day's player count and dropped the funnel from ~89% to 34.7%".
--
-- Every view written after that reads v_events_clean. v_funnel_users_daily does
-- not: 0013 predates 0014 by one migration and was never rebased, so the by-day
-- funnel - the table anyone actually reads - has been the last place in the
-- dashboard still showing the padded numbers. It reports 3,128 players for
-- 2026-08-07 against ~1,300 on the days either side, with 1,853 of them "left
-- from menu" and the opened rate collapsing to 40.3% on that one day. Those are
-- the crawler's fingerprints, not a bad day.
--
-- v_menu_dwell has the same fault and for the same reason: it is the other view
-- in 0013, and "how long did they deliberate before opening a track" is exactly
-- the number a thousand one-event bots ruin.
--
-- Column lists are unchanged and in the same order, including the two pause
-- columns 0025 appends - so this is a replace whichever of 0025/0027 has already
-- run, and it does not drop the grants.
create or replace view v_funnel_users_daily as
with per_user_day as (
  select
    user_id,
    created_at::date as day,
    bool_or(event = 'view_home') as saw_menu,
    bool_or(event = 'view_track') as opened_track,
    bool_or(event = 'race_start') as started_race,
    bool_or(event = 'lap_finish') as finished_lap,
    bool_or(event = 'pause_open') as opened_pause
  from v_events_clean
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
  count(*) filter (where saw_menu and not opened_track) as left_from_menu,
  count(*) filter (where opened_pause) as opened_pause,
  round(100.0 * count(*) filter (where opened_pause) / nullif(count(*), 0), 1) as pct_opened_pause
from per_user_day
group by day
order by day desc;

create or replace view v_menu_dwell as
with per_user_day as (
  select
    user_id,
    created_at::date as day,
    min(created_at) filter (where event = 'view_home') as home_at,
    min(created_at) filter (where event = 'view_track') as track_at,
    max(created_at) as last_at
  from v_events_clean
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
