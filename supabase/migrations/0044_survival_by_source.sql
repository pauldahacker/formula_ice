-- Split survival's numbers by where they were played.
--
-- 0042 pooled every host, and on a mode this young that is the difference between
-- a finding and a mirage: the first read of the dashboard showed 159 runs by 18
-- players with a furthest run of 53,667m, and nothing on the page could say
-- whether that was an audience or the developer testing on localhost with a
-- 53km session. Every other view that answers a "how many people" question has
-- carried `source` since 0009 for exactly this reason; survival should not be the
-- one that does not.
--
-- Same case expression as 0009 and 0032, deliberately copied rather than shared:
-- those two already repeat it, and a third copy is cheaper than a function that
-- every view would have to be rewritten to call.
--
-- Replaces, not drops - the grants are service-role-only and a dropped view loses
-- them (0034 makes the same point). The price of that is where `source` can go:
-- CREATE OR REPLACE VIEW may only APPEND columns, never insert one, and putting it
-- fourth - next to the other dimensions, which is where it reads best - failed with
--
--   42P16: cannot change name of view column "runs" to "source"
--
-- because Postgres matches the new column list against the old one positionally.
-- So it goes last in both views below. Nothing reads these by position: PostgREST
-- returns objects and metricsplayers/survivalmetrics take columns by name.
--
-- Grouped by the ALIAS rather than by ordinal, for the same reason: the ordinals
-- moved when the column did, and `group by 1, 2, 3, 9` silently pointed at
-- total_metres. `source` is not a column of either table underneath, so the name
-- can only resolve to the output column.
create or replace view v_survival_daily as
select
  (e.created_at at time zone 'Europe/Paris')::date as day,
  e.track_slug,
  coalesce(t.display_name, e.track_slug) as display_name,
  count(*) as runs,
  count(distinct e.user_id) as players,
  -- time_ms is metres on this event. Named for what it holds, not for the column.
  percentile_cont(0.5) within group (order by e.time_ms)::int as median_metres,
  percentile_cont(0.9) within group (order by e.time_ms)::int as p90_metres,
  max(e.time_ms)::int as best_metres,
  sum(e.time_ms)::bigint as total_metres,
  -- Appended, not slotted in beside the other dimensions - see the header.
  case
    when e.host is null then 'unknown (pre-0009)'
    when e.host in ('localhost', '127.0.0.1') then 'dev'
    when e.host like '%itch.zone%' or e.host like '%itch.io%' then 'itch'
    when e.host like '%crazygames%' then 'crazygames'
    when e.host like '%github.io%' then 'github pages'
    else e.host
  end as source
from v_events_clean e
left join track_targets t on t.track_slug = e.track_slug
where e.event = 'survival_end'
  and e.time_ms is not null
  and e.track_slug is not null
group by 1, 2, 3, source
order by 1 desc;

comment on view v_survival_daily is
  'Survival runs that ended, per track per day PER SOURCE: how many, by how many '
  'players, and how far they got. time_ms carries metres on survival_end. A run '
  'abandoned without dying fires nothing and is absent.';

-- The distribution too, or the histogram under the tiles would still be pooling
-- dev runs into the shape it is drawing.
create or replace view v_survival_distance as
select
  (e.created_at at time zone 'Europe/Paris')::date as day,
  e.track_slug,
  case
    when e.time_ms < 250 then 0
    when e.time_ms < 500 then 1
    when e.time_ms < 1000 then 2
    when e.time_ms < 2000 then 3
    when e.time_ms < 4000 then 4
    else 5
  end as band,
  count(*) as runs,
  -- Last, for the same reason as above: the 0042 shape ends at `runs`.
  case
    when e.host is null then 'unknown (pre-0009)'
    when e.host in ('localhost', '127.0.0.1') then 'dev'
    when e.host like '%itch.zone%' or e.host like '%itch.io%' then 'itch'
    when e.host like '%crazygames%' then 'crazygames'
    when e.host like '%github.io%' then 'github pages'
    else e.host
  end as source
from v_events_clean e
where e.event = 'survival_end'
  and e.time_ms is not null
  and e.track_slug is not null
group by 1, 2, 3, source
order by 1 desc, 3;

comment on view v_survival_distance is
  'Distance reached per survival run, in six bands (<250m, <500m, <1k, <2k, <4k, '
  '4k+), per track per day per source. Band edges are metres; the labels live in '
  'metricslib''s caller (survivalmetrics.ts).';
