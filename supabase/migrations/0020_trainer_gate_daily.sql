-- v_trainer_gate is all-time, so every wave of new arrivals drags the median and
-- the percentages with it: on 2026-08-08 the gate looked worse on all five tracks,
-- including the one whose trainer had not been touched. That was the audience
-- widening, not the game getting harder, and the all-time view cannot say so.
--
-- Same columns, one row per track per cohort day - the day a player first raced or
-- first finished a lap there. Filter it to read the gate over a window; filter it
-- to the day a trainer was re-recorded to read the gate under that trainer only,
-- which is also the answer to track_targets holding one time and rescoring history.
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
  p.first_at::date as cohort_day,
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
group by t.track_slug, t.display_name, t.trainer_ms, t.bronze_ms, p.first_at::date
order by cohort_day desc, players_started desc;

revoke all on v_trainer_gate_daily from anon, authenticated;
grant select on v_trainer_gate_daily to service_role;
