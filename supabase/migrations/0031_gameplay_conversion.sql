-- CrazyGames' gameplay conversion, computed locally.
--
-- Their definition: the ratio of plays lasting at least a minute to visits of the
-- game page. It is the number their quality score moves on, so it is worth having
-- a local read of it rather than waiting on their dashboard - and unlike theirs,
-- this one can be cut by day and by Since box.
--
-- Numerator: plays from v_plays with at least 60s on the clock. That clock is
-- already the CrazyGames-comparable one - 0016 runs it only between gameplayStart
-- and gameplayStop and only while the page is visible, so menu time, pauses and
-- tabbed-away minutes are all excluded. A play is one visit's driving, stitched
-- back together across the page load that opening a track causes (0019).
--
-- Denominator: distinct session_id, which is the visit id held in sessionStorage.
-- It survives the menu -> track navigation, so a player who browses the menu and
-- then races counts once, not twice - the thing 0013 had to fix in the funnel.
-- Sessions with no play at all are exactly what belongs in a denominator here:
-- they are the visits that never got to gameplay.
--
-- The whole embed counts as the game page, menu included, because that is what a
-- visitor lands on - the same thing CrazyGames is counting on their side.
--
-- Clean events, so the 2026-08-07 crawler burst (0014) cannot deflate the ratio
-- by inventing visits that were never going to play.
create or replace view v_gameplay_conversion_daily as
with visits as (
  select
    created_at::date as day,
    count(distinct session_id) as visits
  from v_events_clean
  group by 1
),
played as (
  select
    day,
    count(*) as plays,
    count(*) filter (where active_ms >= 60000) as plays_1min
  from v_plays
  group by 1
)
select
  v.day,
  v.visits,
  coalesce(p.plays, 0) as plays,
  coalesce(p.plays_1min, 0) as plays_1min,
  round(100.0 * coalesce(p.plays_1min, 0) / nullif(v.visits, 0), 1) as pct_gameplay_conversion,
  -- The other half of the story: of the visits that did play at all, how many
  -- stayed a minute. A low conversion with a high figure here is a loading or
  -- first-30-seconds problem; low on both is a "never reached gameplay" problem,
  -- and the two want opposite fixes.
  round(100.0 * coalesce(p.plays_1min, 0) / nullif(p.plays, 0), 1) as pct_of_plays
from visits v
left join played p on p.day = v.day
order by v.day desc;

revoke all on v_gameplay_conversion_daily from anon, authenticated;
grant select on v_gameplay_conversion_daily to service_role;
