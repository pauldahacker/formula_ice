-- Gameplay conversion, split by source and started at the clock.
--
-- 0031 got two things wrong against the figure CrazyGames actually reports.
--
-- ONE: it pooled every host. On 2026-08-12, 13,769 of 16,378 clean rows were
-- CrazyGames, 1,657 were localhost and 113 were itch - so the ratio was diluted
-- by dev sessions (which load the page constantly and rarely drive for a minute)
-- and by a second portal's traffic. CrazyGames scores only their own. Split by
-- the same source expression v_sessions_by_source (0009) already uses, so the two
-- views can never disagree about what "crazygames" means.
--
-- TWO: it counted visits from before the clock existed. active_ms first appears
-- on 2026-08-07T16:19Z; every visit before that is a real visit with no possible
-- play attached, so 2026-08-05 and -06 read 0% and 08-07 read 5.8%, and any total
-- spanning them was meaningless. The cutoff below drops those days from BOTH
-- sides rather than flattering the numerator - a visit that could not be measured
-- is not a visit that failed to convert.
--
-- What is left still reads a little above their number, and should: this
-- denominator counts visits whose bundle loaded and ran, while theirs counts
-- arrivals at the page, including the ones that left during loading. Measured,
-- in-bundle load abandonment is only 1.9-3.1% (0021), so most of that gap is
-- arrivals whose bundle never ran at all - ad blockers, instant bounces - which
-- this side cannot see by construction.
--
-- DROP then CREATE, where 0027 could get away with a replace. CREATE OR REPLACE
-- VIEW may append columns but may not rename or reorder the existing ones, and
-- this puts `source` first where 0031 had `day` - Postgres reads that as renaming
-- column 1 and refuses (42P16). Appending `source` at the end would have kept the
-- replace, but a source column tacked on after two ratio columns reads as an
-- afterthought in every query written against it, and this view is a leaf: only
-- the dashboard selects from it, so nothing depends on it and the drop is free.
-- The grants at the bottom are what a drop would otherwise lose.
drop view if exists v_gameplay_conversion_daily;

create view v_gameplay_conversion_daily as
with clock_start as (
  select min(created_at) as at from events where active_ms is not null
),
labelled as (
  select
    e.session_id,
    e.created_at,
    case
      when e.host is null then 'unknown (pre-0009)'
      when e.host in ('localhost', '127.0.0.1') then 'dev'
      when e.host like '%itch.zone%' or e.host like '%itch.io%' then 'itch'
      when e.host like '%crazygames%' then 'crazygames'
      when e.host like '%github.io%' then 'github pages'
      else e.host
    end as source
  from v_events_clean e, clock_start c
  where e.created_at >= c.at
),
-- One row per visit, carrying the source and the day it started. Source is per
-- EVENT on the table but per VISIT in fact - a session cannot straddle two
-- portals - so the first row of each session settles it, and the denominator and
-- the numerator agree by construction.
sess as (
  select distinct on (session_id)
    session_id,
    source,
    created_at::date as day
  from labelled
  order by session_id, created_at
),
visits as (
  select source, day, count(*) as visits
  from sess
  group by 1, 2
),
played as (
  select
    s.source,
    s.day,
    count(*) as plays,
    count(*) filter (where p.active_ms >= 60000) as plays_1min
  from v_plays p
  join sess s on s.session_id = p.session_id
  group by 1, 2
)
select
  v.source,
  v.day,
  v.visits,
  coalesce(p.plays, 0) as plays,
  coalesce(p.plays_1min, 0) as plays_1min,
  round(100.0 * coalesce(p.plays_1min, 0) / nullif(v.visits, 0), 1) as pct_gameplay_conversion,
  round(100.0 * coalesce(p.plays_1min, 0) / nullif(p.plays, 0), 1) as pct_of_plays
from visits v
left join played p
  on p.source = v.source and p.day = v.day
order by v.day desc, v.visits desc;

revoke all on v_gameplay_conversion_daily from anon, authenticated;
grant select on v_gameplay_conversion_daily to service_role;
