-- 0016 assumed a visit was one page. It isn't: opening a track navigates, and the
-- client clock is in-memory, so it restarts at 0 on every load. max(active_ms) per
-- session therefore reported the longest single PAGE, not the visit - on 2026-08-07,
-- 16 of 35 sessions reset at least once and the daily average read 1m48s against a
-- true 2m27s.
--
-- The reset is self-describing: within a page the counter only ever grows, so a row
-- lower than the one before it is a new page. Segment on that, take each page's
-- max, sum the pages. Rows can interleave across a navigation (the new page's first
-- event can beat the old page's pagehide by a few ms) - harmless, since a value
-- absorbed into the wrong segment is smaller than that segment's own max.
--
-- Stays correct if the client is ever changed to persist the clock across
-- navigation: the counter would simply never drop, leaving one segment per visit.
drop view if exists v_playtime_daily;
drop view if exists v_plays;

create view v_plays as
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
  min(started_at)::date as day,
  min(started_at) as started_at,
  sum(active_ms) as active_ms,
  sum(visible_ms) as visible_ms,
  sum(laps) as laps,
  count(*) as pages
from per_page
group by session_id;

create view v_playtime_daily as
select
  day,
  count(*) as plays,
  count(*) filter (where active_ms > 0) as played,
  round(avg(active_ms) filter (where active_ms > 0) / 1000.0)::int as avg_s,
  (percentile_cont(0.5) within group (order by active_ms)
     filter (where active_ms > 0) / 1000.0)::int as median_s,
  round(avg(visible_ms) / 1000.0)::int as avg_visible_s,
  (percentile_cont(0.5) within group (order by visible_ms) / 1000.0)::int as median_visible_s,
  round(avg(active_ms) / 1000.0)::int as avg_s_all_plays,
  round(max(active_ms) / 1000.0)::int as longest_s,
  round(avg(laps) filter (where active_ms > 0), 1) as avg_laps,
  round(avg(pages), 1) as avg_pages
from v_plays
group by day
order by day desc;

revoke all on v_plays, v_playtime_daily from anon, authenticated;
grant select on v_plays, v_playtime_daily to service_role;
