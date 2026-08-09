-- CrazyGames reports "average time played per play, excluding time away from the
-- game". Our own avg_driving_session_s is first-event-to-last-event, which counts
-- menu time, pauses and tabbed-away minutes - so it is not the same number and
-- cannot be aimed at their 10m benchmark. active_ms is: the client clock runs
-- only between gameplayStart and gameplayStop, and only while the page is visible.
alter table events add column if not exists active_ms integer;

-- Must be re-created, not left alone: 0015 defined it as `select e.*`, which
-- Postgres expanded to the column list of the day. Without this, active_ms never
-- reaches any view that reads it.
create or replace view v_events_clean as
with cutoff as (select at from v_host_cutoff),
menu_only as (
  select e.user_id
  from events e, cutoff c
  where e.host is null and c.at is not null and e.created_at >= c.at
  group by e.user_id
  having count(*) filter (where e.event <> 'view_home') = 0
)
select e.*
from events e
left join cutoff c on true
where e.host is not null
  or c.at is null
  or e.created_at < c.at
  or not exists (select 1 from menu_only m where m.user_id = e.user_id);

-- One row per play. active_ms is cumulative on the client, so the largest value
-- a visit ever sent is that visit's total - no dependence on session_end landing.
create or replace view v_plays as
select
  session_id,
  min(created_at)::date as day,
  min(created_at) as started_at,
  max(active_ms) as active_ms,
  count(*) filter (where event = 'lap_finish') as laps
from v_events_clean
where active_ms is not null
group by session_id;

-- avg_s is the CrazyGames-comparable figure: plays that reached gameplay at all.
-- avg_s_all_plays keeps the honest denominator next to it, since a menu bounce is
-- still a play on their side of the glass.
create or replace view v_playtime_daily as
select
  day,
  count(*) as plays,
  count(*) filter (where active_ms > 0) as played,
  round(avg(active_ms) filter (where active_ms > 0) / 1000.0)::int as avg_s,
  (percentile_cont(0.5) within group (order by active_ms)
     filter (where active_ms > 0) / 1000.0)::int as median_s,
  round(avg(active_ms) / 1000.0)::int as avg_s_all_plays,
  round(max(active_ms) / 1000.0)::int as longest_s,
  round(avg(laps) filter (where active_ms > 0), 1) as avg_laps
from v_plays
group by day
order by day desc;

revoke all on v_plays, v_playtime_daily from anon, authenticated;
grant select on v_plays, v_playtime_daily to service_role;
