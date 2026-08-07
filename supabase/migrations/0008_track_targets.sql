-- The questions 0007 couldn't answer, because the numbers they need live in the
-- game's assets rather than the database: who clears Professor Ice, and which
-- medal a lap was worth. Mirrored here as a reference table so the SQL editor can
-- join against them - src/tracks.ts and public/tutors/*.json stay the source of
-- truth, and this has to be updated when a track's ladder or trainer lap changes.
create table if not exists track_targets (
  track_slug text primary key,
  display_name text not null,
  trainer_ms int not null,
  bronze_ms int not null,
  silver_ms int not null,
  gold_ms int not null,
  ice_ms int not null
);

insert into track_targets (track_slug, display_name, trainer_ms, bronze_ms, silver_ms, gold_ms, ice_ms)
values
  ('track2',    'Try Not To Drift',   15158, 14000, 13250, 12500, 11750),
  -- Re-recorded 2026-08-06: the old 15.383 lap was faster than the median
  -- player's best, so the typical player could never clear this gate.
  ('firstreal', 'Icy Corners',        16283, 14500, 13750, 13000, 12250),
  ('track3',    'Cold Cuts',          34217, 31000, 29500, 28000, 26500),
  ('forkspike', 'Try Not To Drift 2', 15809, 14500, 13750, 13000, 12250),
  ('bumpyride', 'Bumpy Slide',        17920, 17000, 16250, 15500, 14750)
on conflict (track_slug) do update set
  display_name = excluded.display_name,
  trainer_ms = excluded.trainer_ms,
  bronze_ms = excluded.bronze_ms,
  silver_ms = excluded.silver_ms,
  gold_ms = excluded.gold_ms,
  ice_ms = excluded.ice_ms;

-- Reference data, not player data, but it still has no business being readable
-- through the anon key: the game already ships these numbers in its bundle.
alter table track_targets enable row level security;
revoke all on track_targets from anon, authenticated;
grant select on track_targets to service_role;

-- The gate that decides whether a player ever sees the real leaderboard: their
-- best lap against Professor Ice, per track. pct_beat_trainer is the answer to
-- "how many players got past the tutorial wall" - the single number that says
-- whether the trainer time is set right.
create or replace view v_trainer_gate as
select
  t.track_slug,
  t.display_name,
  t.trainer_ms,
  count(distinct e.user_id) as players_who_finished_a_lap,
  count(distinct e.user_id) filter (where e.time_ms < t.trainer_ms) as beat_trainer,
  round(
    100.0 * count(distinct e.user_id) filter (where e.time_ms < t.trainer_ms)
      / nullif(count(distinct e.user_id), 0),
    1
  ) as pct_beat_trainer,
  count(distinct e.user_id) filter (where e.time_ms < t.bronze_ms) as earned_a_medal,
  min(e.time_ms) as fastest_lap_ms,
  percentile_cont(0.5) within group (order by e.time_ms) as median_lap_ms
from track_targets t
left join events e
  on e.track_slug = t.track_slug and e.event = 'lap_finish' and e.time_ms is not null
group by t.track_slug, t.display_name, t.trainer_ms
order by players_who_finished_a_lap desc;

-- One row per player per track: how far they got, and how many laps it took.
-- Use it to see whether people who clear the gate keep driving, or leave the
-- moment they're on the board.
create or replace view v_player_progress as
select
  e.user_id,
  t.track_slug,
  t.display_name,
  count(*) as laps,
  min(e.time_ms) as best_ms,
  min(e.time_ms) < t.trainer_ms as beat_trainer,
  case
    when min(e.time_ms) < t.ice_ms then 'ice'
    when min(e.time_ms) < t.gold_ms then 'gold'
    when min(e.time_ms) < t.silver_ms then 'silver'
    when min(e.time_ms) < t.bronze_ms then 'bronze'
    else null
  end as best_medal,
  min(e.created_at) as first_lap_at,
  max(e.created_at) as last_lap_at
from events e
join track_targets t on t.track_slug = e.track_slug
where e.event = 'lap_finish' and e.time_ms is not null
group by e.user_id, t.track_slug, t.display_name, t.trainer_ms, t.bronze_ms, t.silver_ms, t.gold_ms, t.ice_ms;

revoke all on v_trainer_gate, v_player_progress from anon, authenticated;
grant select on v_trainer_gate, v_player_progress to service_role;
