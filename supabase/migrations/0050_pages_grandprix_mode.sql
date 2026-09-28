-- Grand Prix driving time was booked to SURVIVAL.
--
-- Found 2026-09-19 on the overview: every Grand Prix visit read gp_ms = 0 and
-- carried its whole clock in survival_ms (five visits out of five, e.g. 350,900ms
-- driven in six Grand Prix races with 233,404 of it filed under survival).
--
-- WHY. v_pages cuts a visit into pages where active_ms DROPS. The menu never runs
-- the gameplay clock, so menu (0, 0, 0) -> race.html (0, 1200, ...) has no drop and
-- the two are one "page". Its mode was max(mode), and max() of text is
-- alphabetical: the menu's 'survival' stamp (data/mode.ts still says survival
-- there) beats 'grandprix'. Time trial never showed it because 'trial' sorts last.
--
-- THE FIX. The clock only runs while a race is on, so the page's mode is the mode
-- of the race it started: race_start first, then what 0046 did. Same columns in
-- the same order, so CREATE OR REPLACE is allowed and v_visits, v_visits_daily and
-- v_retention_by_mode (which read this view) pick it up with no change of theirs.
-- Everything else is 0049's text.
create or replace view v_pages as
with marked as (
  select
    session_id, user_id, created_at, event, host, device, mode, active_ms,
    case when active_ms < lag(active_ms) over (partition by session_id order by created_at) then 1 else 0 end as reset
  from v_events_clean
  where active_ms is not null
),
paged as (
  select *, sum(reset) over (partition by session_id order by created_at) as page from marked
),
per_page as (
  select
    session_id,
    page,
    min(user_id) as user_id,
    min(created_at) as started_at,
    min(host) as host,
    min(device) as device,
    coalesce(
      max(mode) filter (where event = 'race_start'),
      max(mode) filter (where event <> 'session_end'),
      max(mode),
      case
        when bool_or(event = 'lap_finish') then 'trial (inferred)'
        when bool_or(event = 'survival_end') then 'survival (inferred)'
      end
    ) as mode,
    count(*) filter (where event = 'race_start') as races,
    count(*) filter (where event = 'lap_finish') as laps,
    count(*) filter (where event = 'survival_end') as melts,
    coalesce(max(active_ms) filter (where event <> 'session_end'), 0) as base_active,
    coalesce(max(active_ms) filter (where event = 'session_end'), 0) as tail_active,
    max(active_ms) as any_active
  from paged
  group by session_id, page
)
select
  session_id, page, user_id, started_at, host, device, mode, races, laps, melts,
  greatest(
    base_active,
    case
      when lag(any_active) over (partition by session_id order by page) is null
        or tail_active > lag(any_active) over (partition by session_id order by page)
      then tail_active
      else 0
    end
  ) as active_ms
from per_page;

revoke all on v_pages from anon, authenticated;
grant select on v_pages to service_role;

-- THE OVERVIEW IN ONE QUERY. PostgREST caps an answer at 1000 rows, and a view is
-- computed whole for every page of it: the overview asked for v_visits sixteen
-- times at about four seconds each (measured, 2026-09-19), and two pages at once
-- only made each one twice as slow. A function that answers with ONE json value is
-- not rows, so it is not capped: the view is computed once. `first_visit` stays
-- all-time - it is decided inside v_visits, before this filter. The page falls back
-- to paging when this is not there yet (dev/metricslib.ts visitsSince).
create or replace function visits_since(since timestamptz)
returns json
language sql
stable
as $$
  select coalesce(json_agg(v), '[]'::json)
  from (
    select user_id, day, started_at, source, device, mode, races, active_ms, gp_ms, trial_ms,
           first_visit, gp_races, gp_finishes
    from v_visits
    where started_at >= since
    order by started_at
  ) v
$$;

-- The service key only, like every metrics view: this is every visit ever made.
revoke all on function visits_since(timestamptz) from public, anon, authenticated;
grant execute on function visits_since(timestamptz) to service_role;
