-- v_retention_d1 stopped answering. On 2026-08-10, with ~89,000 clean event rows
-- behind it, every select against it came back `57014: canceling statement due to
-- statement timeout` - including the narrow one the dashboard sends
-- (`cohort_day=gte.<launch day>`), because the filter applies to the view's
-- OUTPUT and the whole thing has to be computed before there is anything to
-- filter. Every other view over the same source answers in under a second, so
-- this was never the data volume; it was the shape of the query.
--
-- The shape: 0007 asked "did this player come back?" as a correlated
-- `exists (select 1 from player_days d where d.user_id = f.user_id and ...)`,
-- once per cohort member. player_days is a CTE, so it is materialized without
-- indexes and each of those probes is a sequential scan of the whole thing. With
-- thousands of players against thousands of player-day rows that is already
-- quadratic, and the predicate is written out TWICE - once for returned_d1 and
-- again inside pct_d1 - so the planner runs the whole quadratic pass a second
-- time to compute a percentage of the number it just had.
--
-- The fix is to stop asking per player and let one pass answer for everyone. A
-- player's own day list already contains the answer: carry the first day beside
-- each row with a window function, then bool_or() the "is this first_day + 1"
-- test while grouping the player down to one row. Same three columns, same
-- meaning, same source (v_events_clean, per 0017 - crawlers must stay out of the
-- denominator), no correlated subquery anywhere.
create or replace view v_retention_d1 as
with player_days as (
  select distinct user_id, created_at::date as day from v_events_clean
),
-- first_day travels with every row instead of being looked up per player, which
-- is the whole difference: one sort by user_id, not one scan per cohort member.
dated as (
  select
    user_id,
    day,
    min(day) over (partition by user_id) as first_day
  from player_days
),
-- One row per player, carrying the verdict. Computing it here rather than in the
-- select below is what stops the D1 test from being evaluated twice.
per_player as (
  select
    user_id,
    first_day,
    bool_or(day = first_day + 1) as returned_d1
  from dated
  group by user_id, first_day
)
select
  first_day as cohort_day,
  count(*) as new_players,
  count(*) filter (where returned_d1) as returned_d1,
  round(100.0 * count(*) filter (where returned_d1) / nullif(count(*), 0), 1) as pct_d1
from per_player
group by 1
order by 1 desc;

-- events has no index on user_id: 0004 indexes (event, created_at) and 0009
-- (host, created_at), both chosen for time-window funnels. Everything player-
-- shaped - this view, the menu_only test inside v_events_clean, v_player_progress
-- - groups by user_id and falls back to a full scan plus sort. Cheap to add, and
-- the table is append-only from clients so the write cost is one index entry per
-- event.
create index if not exists events_user_created_idx on events (user_id, created_at);

revoke all on v_retention_d1 from anon, authenticated;
grant select on v_retention_d1 to service_role;
