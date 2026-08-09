-- CrazyGames scores mobile gameplay conversion at 37.4% against desktop's 71.7%,
-- but once our own analytics fires, touch OUTPERFORMS mouse at every step
-- (92.7% open a track vs 82.3%). So ~60% of mobile loads never reach the first
-- event at all, and the loss is in the load. Nothing recorded said how long that
-- load takes, which made payload-vs-device an argument rather than a measurement.
--
-- load_ms is performance.now() at the event, i.e. milliseconds since navigation
-- start. Sent only on view_home / view_track (bundle downloaded and running) and
-- on the new `ready` event (page actually usable); null everywhere else, where the
-- same clock would just be session age.
alter table events add column if not exists load_ms integer;

-- Third time for the same trap: `select e.*` froze its column list at creation.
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

-- Medians and p90 rather than averages: one 40-second load on a bad connection
-- drags a mean far more than it changes what a typical player experienced.
create or replace view v_load_daily as
select
  created_at::date as day,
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

-- The population the dashboard cannot see is the one that left mid-load. This is
-- the closest proxy: reached the first event but never reported the page usable.
create or replace view v_load_abandon_daily as
with pages as (
  select
    session_id,
    created_at::date as day,
    coalesce(device, 'unknown') as device,
    count(*) filter (where event in ('view_home', 'view_track')) as started,
    count(*) filter (where event = 'ready') as finished
  from v_events_clean
  where load_ms is not null
  group by session_id, created_at::date, coalesce(device, 'unknown')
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

revoke all on v_load_daily, v_load_abandon_daily from anon, authenticated;
grant select on v_load_daily, v_load_abandon_daily to service_role;
