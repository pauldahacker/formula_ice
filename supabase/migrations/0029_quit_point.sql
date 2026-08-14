-- Where does the 90 seconds end?
--
-- Six days and 6,020 gameplay sessions in, the median driving time has not moved
-- more than 6s - through eased medal times, easier trainers, the Professor Ice
-- gate removal and hints. Every one of those was a difficulty intervention, so
-- the flatness says difficulty is not what is ending the session. This asks the
-- question those changes assumed the answer to: at the moment a player leaves,
-- had they just finished a lap, or were they part way through one?
--
-- The two want opposite fixes. A quit on the beat after lap_finish is a player
-- who got a clean look at the game and chose not to take another - a hook
-- problem, answered with a reason to keep going. A quit mid-lap is friction:
-- they hit something they did not enjoy and bailed without waiting for the lap
-- to resolve. Averaged together they are one number that recommends nothing.
--
-- THREE THINGS THE RAW ROWS WILL GET WRONG IF YOU QUERY THEM DIRECTLY.
--
-- 1. session_end is not the last event. It fires on pagehide AND on every
--    visibilitychange to hidden (analytics.ts), so tabbing away mid-race writes
--    one, and it is the last row of nearly every page. Taking max(created_at)
--    naively answers "did they leave?" with "yes, they left" for everyone.
--    Excluded here, along with ready and the quality_tier_* probes, which are
--    build telemetry the player did not cause.
--
-- 2. A page that ends in next_track is not a quit. Opening another track is a
--    navigation, and the visit continues on the next page - counting it as a
--    departure would score the game's best outcome as a loss. Only the LAST page
--    of a visit is a real ending; the earlier ones are bucketed as 'moved on' so
--    the two are visible side by side rather than blended.
--
-- 3. A visit is not a page. The client clock is in-memory and restarts at 0 on
--    navigation, so pages are recovered by the same reset-detection 0019 uses -
--    within a page active_ms only grows, so a row below its predecessor begins a
--    new one. Kept deliberately identical to 0019 so plays reconcile between the
--    two views, with one refinement: ties on created_at break on id, which is
--    monotonic. 0019 notes that interleaved rows land in the wrong segment
--    harmlessly; here the last event of a page is the whole answer, so a tie
--    resolved arbitrarily is not harmless.

-- Pages, with what happened on each. One row per page of every visit.
create or replace view v_visit_pages as
with marked as (
  select
    id, session_id, user_id, created_at, event, track_slug, active_ms,
    case
      when active_ms < lag(active_ms) over (
        partition by session_id order by created_at, id
      ) then 1 else 0
    end as reset
  from v_events_clean
  where active_ms is not null
),
paged as (
  select *,
    sum(reset) over (partition by session_id order by created_at, id) as page
  from marked
),
per_page as (
  select
    session_id,
    page,
    min(user_id) as user_id,
    min(created_at) as started_at,
    max(active_ms) as active_ms,
    -- The track the page was about: first slug anyone sent on it. view_track
    -- carries it on load, so a page with no slug at all is the menu.
    (array_agg(track_slug order by created_at, id)
       filter (where track_slug is not null))[1] as track_slug,
    count(*) filter (where event = 'lap_finish') as laps,
    bool_or(event = 'race_start') as started_race,
    bool_or(event = 'pause_open') as opened_pause,
    bool_or(event = 'next_track') as chose_next,
    -- Point 1 above. Null only if the page held nothing but session_end/ready.
    (array_agg(event order by created_at desc, id desc) filter (
      where event not in ('session_end', 'ready')
        and event not like 'quality_tier_%'
    ))[1] as last_event
  from paged
  group by session_id, page
)
select
  p.*,
  p.page = max(p.page) over (partition by p.session_id) as is_last_page
from per_page p;

-- The answer, one row per (day, track, outcome).
create or replace view v_quit_point as
select
  started_at::date as day,
  coalesce(track_slug, '(menu)') as track,
  case
    -- Ordered so the non-quits are claimed first: a page that moved on has often
    -- also finished a lap, and the lap is not why it ended.
    when not is_last_page or chose_next then 'moved on'
    when not started_race then 'never started'
    when last_event = 'lap_finish' then 'quit after a lap'
    when last_event = 'pause_open' then 'quit from pause'
    else 'quit mid-lap'
  end as outcome,
  count(*) as plays,
  -- Partitioned on the same coalesce the GROUP BY uses: a window may only see
  -- grouped expressions, and raw track_slug is not one of them here.
  round(100.0 * count(*) / nullif(
    sum(count(*)) over (partition by started_at::date, coalesce(track_slug, '(menu)')),
    0), 1) as pct_of_track,
  percentile_disc(0.5) within group (order by laps) as median_laps,
  round(avg(laps), 1) as avg_laps,
  (percentile_cont(0.5) within group (order by active_ms) / 1000.0)::int as median_drive_s,
  round(avg(active_ms) / 1000.0)::int as avg_drive_s
from v_visit_pages
group by 1, 2, 3
order by 1 desc, 2, 3;

-- Where in the run it ends. Only real endings on a track that saw a race, so the
-- distribution is over players who actually drove: laps = 0 is a player who
-- started and never completed a circuit, which is the bucket most worth watching.
create or replace view v_quit_lap as
select
  started_at::date as day,
  coalesce(track_slug, '(menu)') as track,
  least(laps, 10) as laps_done,          -- tail folded in; 10+ is one long session
  count(*) as plays,
  round(100.0 * count(*) / nullif(
    sum(count(*)) over (partition by started_at::date, coalesce(track_slug, '(menu)')),
    0), 1) as pct_of_track,
  count(*) filter (where last_event = 'lap_finish') as ended_after_lap,
  count(*) filter (where last_event <> 'lap_finish') as ended_mid_lap,
  (percentile_cont(0.5) within group (order by active_ms) / 1000.0)::int as median_drive_s
from v_visit_pages
where is_last_page and not chose_next and started_race
group by 1, 2, 3
order by 1 desc, 2, 3;

revoke all on v_visit_pages, v_quit_point, v_quit_lap from anon, authenticated;
grant select on v_visit_pages, v_quit_point, v_quit_lap to service_role;
