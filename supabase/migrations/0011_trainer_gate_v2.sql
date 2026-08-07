-- v_trainer_gate, with the two things the first version got wrong.
--
-- 1. The denominator was "players who finished a lap", so anyone who opened the
--    track and gave up before completing one was invisible - which flatters the
--    gate exactly where it is failing. players_started is the honest base.
-- 2. median_lap_ms was the median over every lap ROW, so a player driving thirty
--    laps counted thirty times and the number tracked the enthusiasts rather than
--    the field. median_best_ms takes each player's own best first, which is the
--    thing pct_beat_trainer is actually about.
drop view if exists v_trainer_gate;

create view v_trainer_gate as
with per_player as (
  select track_slug, user_id, min(time_ms) as best_ms
  from events
  where event = 'lap_finish' and time_ms is not null
  group by track_slug, user_id
),
starters as (
  select track_slug, count(distinct user_id) as players_started
  from events where event = 'race_start'
  group by track_slug
)
select
  t.track_slug,
  t.display_name,
  t.trainer_ms,
  coalesce(s.players_started, 0) as players_started,
  count(p.user_id) as players_finished_a_lap,
  round(100.0 * count(p.user_id) / nullif(s.players_started, 0), 1) as pct_finished_a_lap,
  count(p.user_id) filter (where p.best_ms < t.trainer_ms) as beat_trainer,
  -- Of everyone who started: the share who ever saw the leaderboard unlock.
  round(100.0 * count(p.user_id) filter (where p.best_ms < t.trainer_ms)
    / nullif(s.players_started, 0), 1) as pct_of_starters_beat_trainer,
  -- Of those who got a lap in: how hard the gate is once you can complete a lap.
  round(100.0 * count(p.user_id) filter (where p.best_ms < t.trainer_ms)
    / nullif(count(p.user_id), 0), 1) as pct_of_finishers_beat_trainer,
  count(p.user_id) filter (where p.best_ms < t.bronze_ms) as earned_a_medal,
  -- Median of per-player BESTS: one vote per player, like the percentages above.
  percentile_cont(0.5) within group (order by p.best_ms)::int as median_best_ms,
  min(p.best_ms) as fastest_ms
from track_targets t
left join per_player p on p.track_slug = t.track_slug
left join starters s on s.track_slug = t.track_slug
group by t.track_slug, t.display_name, t.trainer_ms, t.bronze_ms, s.players_started
order by players_started desc;

revoke all on v_trainer_gate from anon, authenticated;
grant select on v_trainer_gate to service_role;
