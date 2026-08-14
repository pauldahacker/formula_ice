-- Gameplay conversion, now also split by device.
--
-- CrazyGames scores touch and mouse separately and the two are nothing alike:
-- their own published benchmark puts mobile gameplay conversion around 37%
-- against desktop around 71%. A single pooled number therefore moves whenever the
-- traffic mix moves - a weekend that skews mobile drops the figure without a line
-- of the game having changed - and it hides the case that actually matters, which
-- is one device converting badly while the other carries the average.
--
-- Everything else is 0032 unchanged: same source labelling, same clock cutoff,
-- same numerator. This adds a dimension, it does not redefine the ratio, so the
-- per-day totals across both devices still equal what 0032 reported.
--
-- DROP then CREATE for the same reason 0032 needed it: `device` belongs beside
-- `source` and `day`, not tacked on after two ratio columns, and CREATE OR
-- REPLACE VIEW cannot insert a column in the middle - it reads the shift as
-- renaming columns 3 onward and refuses with 42P16. This view is a leaf, selected
-- from only by the dashboard, so nothing depends on it and the drop costs
-- nothing but the grants, which the bottom of this file restores.
drop view if exists v_gameplay_conversion_daily;

create view v_gameplay_conversion_daily as
with clock_start as (
  select min(created_at) as at from events where active_ms is not null
),
labelled as (
  select
    e.session_id,
    e.created_at,
    e.device,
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
-- One row per visit, carrying the source, the device and the day it started.
-- Both are per EVENT on the table but per VISIT in fact: a session cannot
-- straddle two portals, and nobody swaps mouse for touch mid-visit. Taking the
-- first row of each session settles both at once, and - the reason this stays a
-- table rather than becoming two group-bys - it makes the denominator and the
-- numerator agree by construction. Counting visits straight off the events would
-- let a session whose device column arrived a beat late land in 'unknown' on one
-- side of the ratio and in 'touch' on the other.
sess as (
  select distinct on (session_id)
    session_id,
    source,
    coalesce(device, 'unknown') as device,
    -- Paris, like every other daily bucket (0034). Not the session's zone, which
    -- is UTC: that cuts the day two hours early and files the first two hours of
    -- a Paris day under the one before it.
    (created_at at time zone 'Europe/Paris')::date as day
  from labelled
  order by session_id, created_at
),
visits as (
  select source, day, device, count(*) as visits
  from sess
  group by 1, 2, 3
),
played as (
  select
    s.source,
    s.day,
    s.device,
    count(*) as plays,
    count(*) filter (where p.active_ms >= 60000) as plays_1min
  from v_plays p
  join sess s on s.session_id = p.session_id
  group by 1, 2, 3
)
select
  v.source,
  v.day,
  v.device,
  v.visits,
  coalesce(p.plays, 0) as plays,
  coalesce(p.plays_1min, 0) as plays_1min,
  round(100.0 * coalesce(p.plays_1min, 0) / nullif(v.visits, 0), 1) as pct_gameplay_conversion,
  round(100.0 * coalesce(p.plays_1min, 0) / nullif(p.plays, 0), 1) as pct_of_plays
from visits v
left join played p
  on p.source = v.source and p.day = v.day and p.device = v.device
order by v.day desc, v.visits desc;

revoke all on v_gameplay_conversion_daily from anon, authenticated;
grant select on v_gameplay_conversion_daily to service_role;
