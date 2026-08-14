-- Gameplay conversion counted per PLAY, which is what CrazyGames counts.
--
-- Their wording is "plays with a duration of at least 1 min compared to visits of
-- the game page", and the word doing the damage was `plays`. This view was
-- counting VISITS that had driven for a minute in total - one row per session,
-- because it read v_plays, and v_plays deliberately stitches a visit's page loads
-- back into a single play (0019).
--
-- That stitching is right for "how long is a visit", which is what 0019 was for.
-- It is wrong here. Opening a track in this game is a full page navigation, so
-- every track a player opens is its own gameplayStart -> gameplayStop pair, and
-- their SDK scores each of those as a play. A visit that drives three tracks for
-- ninety seconds each is three plays to them and one to us - so our numerator was
-- missing every play after the first, while the denominator was unaffected.
--
-- The size of it, over their own window (2026-08-06 to -11, CrazyGames only):
--
--     numerator                    mouse     touch
--     visits >= 1 min             57.41%    60.83%     <- what this view said
--     gameplay segments >= 1 min  73.81%    73.44%     <- what it says now
--
-- against the 70.01% desktop they report for that window. The remaining ~4 points
-- are the denominator, and they are expected in this direction: ours counts visits
-- whose bundle loaded and ran, theirs counts arrivals at the page including the
-- ones that left during loading. Pulling the other way, their window includes
-- 2026-08-06 and the morning of the 7th, which this view drops because active_ms
-- did not exist yet and every visit in them would count as a failure to convert.
-- Two known biases of opposite sign, both small; the number is now close enough to
-- theirs to be read as the same measurement rather than a different one.
--
-- CORRECTION, added after this migration was applied. It said here that touch and
-- mouse landing within half a point of each other was simply how this game
-- converts. That was wrong, and 0036 documents what is actually going on: their
-- own figures for the same window are 70.01% desktop against 40.56% mobile, and
-- inverting those against this numerator shows we only ever see about 56% of
-- their mobile visits against 94% of their desktop ones. The two devices look
-- alike here because the mobile denominator arrives pre-filtered - not because
-- mobile players behave like desktop ones. The SQL below is unaffected: it counts
-- what it can see, correctly. See 0036 for why it cannot see the rest.

-- One row per gameplay segment: a single gameplayStart -> gameplayStop, which for
-- this game is one track opened. It is v_plays' own per_page CTE (0019), lifted
-- out so the conversion view can count what their SDK counts while v_plays goes on
-- reporting per-visit playtime, which is the right unit for every other question.
--
-- The segment boundary is a DROP in active_ms. That clock is cumulative within a
-- page and starts again from zero on the next one, so a value lower than the row
-- before it can only mean a fresh load. No page id is needed, and none is
-- available: the events table has no such column.
create or replace view v_play_segments as
with marked as (
  select
    session_id,
    created_at,
    event,
    active_ms,
    visible_ms,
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
)
select
  session_id,
  page,
  (min(created_at) at time zone 'Europe/Paris')::date as day,
  min(created_at) as started_at,
  -- max, not sum: the clock is cumulative within the page, so its last reading is
  -- the segment's whole duration.
  max(active_ms) as active_ms,
  max(visible_ms) as visible_ms,
  count(*) filter (where event = 'lap_finish') as laps
from paged
group by session_id, page;

revoke all on v_play_segments from anon, authenticated;
grant select on v_play_segments to service_role;

-- Same view as 0033/0034, same columns in the same order, with v_plays swapped for
-- v_play_segments in the numerator. A replace, so the grants stay.
create or replace view v_gameplay_conversion_daily as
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
-- One row per VISIT still, carrying the source, the device and the day it started.
-- The denominator is unchanged and has to be: their ratio is plays over visits, so
-- only the numerator counts segments.
sess as (
  select distinct on (session_id)
    session_id,
    source,
    coalesce(device, 'unknown') as device,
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
  from v_play_segments p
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
  -- Now plays over plays on both sides, so it reads as "of the tracks that were
  -- opened, how many held someone for a minute" - a per-track question, which is
  -- the one worth asking of a game whose tracks are separate page loads.
  round(100.0 * coalesce(p.plays_1min, 0) / nullif(p.plays, 0), 1) as pct_of_plays
from visits v
left join played p
  on p.source = v.source and p.day = v.day and p.device = v.device
order by v.day desc, v.visits desc;

revoke all on v_gameplay_conversion_daily from anon, authenticated;
grant select on v_gameplay_conversion_daily to service_role;
