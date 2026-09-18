-- Stamp every event with the MODE it was played in, and build the overview page's
-- views on top of it.
--
-- Until now nothing in the events table said survival or trial. view_track,
-- race_start, pause_open and session_end fire identically in both modes; only the
-- endings differ (lap_finish is trial, survival_end is survival), and a player who
-- opened a track and quit mid-run is in neither. So "how many people play each
-- mode" was a guess from endings, and the survival page's header says so. From
-- this migration on the client sends `mode` on every row (net/analytics.ts reads
-- currentMode(), the same function the game branches on), and the views below
-- fall back to the ending-based inference, LABELLED as inferred, for older rows.
--
-- Column appended, not inserted, and v_events_clean_all / v_events_clean are
-- re-created so the `e.*` they were built with picks the new column up: a view's
-- star is expanded at creation time, and every playtime view reads through the
-- clean one. CREATE OR REPLACE may only append columns, and `mode` is last in the
-- table, so both re-creations are legal (0044 has the 42P16 story).
alter table events add column if not exists mode text;

-- GRAND PRIX RESULTS. race_finish fires when a Grand Prix race ends, race_quit
-- when one is restarted before its end. time_ms is the three-lap time on
-- race_finish (null when the cube melted) and how far into the race on
-- race_quit. These columns carry the rest; they are null on every other event.
-- mode on both, as on everything from the race page, is 'grandprix'.
alter table events add column if not exists race_position int;
alter table events add column if not exists race_field int;
alter table events add column if not exists race_icicles int;

-- Insert-only, same posture as 0004/0009/0010; the new column is an enum in all
-- but name, so the policy says so rather than bounding a length.
drop policy if exists events_insert on events;
create policy events_insert on events for insert to anon, authenticated
  with check (
    char_length(event) <= 32
    and (track_slug is null or char_length(track_slug) <= 64)
    and char_length(user_id) <= 80
    and (host is null or char_length(host) <= 120)
    and (device is null or char_length(device) <= 16)
    and (mode is null or mode in ('trial', 'survival', 'grandprix'))
    and (race_position is null or race_position between 1 and 64)
    and (race_field is null or race_field between 1 and 64)
    and (race_icicles is null or race_icicles between 0 and 1000)
  );

-- Verbatim from 0038, re-run so `mode` flows through.
create or replace view v_events_clean_all as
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

create or replace view v_events_clean as
select * from v_events_clean_all where event <> 'arrive';

-- ONE ROW PER PAGE LOAD, with its mode and its driving clock. The number this
-- whole migration exists for is "time spent in survival against time trial", and
-- a visit cannot give it: a player who toggles modes mid-visit has one clock over
-- both. A PAGE can. active_ms lives in memory and resets on navigation (0019),
-- and the mode is decided when a track page loads and never changes until the
-- next one (setMode is only reachable from the menu toggle), so one page is one
-- mode, and its clock is that mode's time.
--
-- Segmentation is 0019's (a drop in active_ms starts a page) with 0045's
-- straggler repair: a session_end can land after the next page has begun, still
-- carrying the OLD page's total, and counts only when it exceeds the page before.
-- The straggler also carries the old page's mode, so the page's mode is read from
-- its ordinary events first. Pages before the stamp are inferred from their own
-- endings, which is exact for a page that finished anything.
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

-- ONE ROW PER VISIT: who, where, what mode, and how long they drove IN EACH
-- MODE. The overview reads these directly (paged, so the window is exact); the
-- daily view below is the same thing rolled up for SQL.
--
-- `mode` is the visit's: 'survival', 'trial', 'both', or the same three suffixed
-- '(inferred)' when the rows predate the stamp and only the endings can say.
-- 'unknown' is a pre-stamp visit that started a race and finished nothing;
-- 'none' never started one. survival_ms / trial_ms come from v_pages (inferred
-- pages count toward their mode; pages with no mode at all go to untagged_ms),
-- and active_ms is their total, so it carries 0045's repair and reads a little
-- lower than v_plays on visits that navigated. Null when the visit predates the
-- clock.
--
-- The source case is the 0009/0032/0044 one plus the portals added since; copied
-- rather than shared for the reason 0044 gives.
create or replace view v_visits as
with per as (
  select
    session_id,
    min(user_id) as user_id,
    min(created_at) as started_at,
    (min(created_at) at time zone 'Europe/Paris')::date as day,
    min(host) as host,
    coalesce(min(device), 'unknown') as device,
    count(*) filter (where event = 'race_start') as races,
    count(*) filter (where event = 'race_start' and mode = 'trial') as trial_races,
    count(*) filter (where event = 'race_start' and mode = 'survival') as survival_races,
    count(*) filter (where event = 'race_start' and mode = 'grandprix') as gp_races,
    count(*) filter (where event = 'race_finish') as gp_finishes,
    count(*) filter (where event = 'race_finish' and time_ms is null) as gp_melts,
    count(*) filter (where event = 'race_quit') as gp_quits,
    count(*) filter (where event = 'lap_finish') as laps,
    count(*) filter (where event = 'survival_end') as melts,
    count(*) filter (where event = 'pause_open') as pauses
  from v_events_clean
  group by session_id
),
clocks as (
  select
    session_id,
    sum(active_ms) as active_ms,
    sum(active_ms) filter (where mode like 'survival%') as survival_ms,
    sum(active_ms) filter (where mode like 'trial%') as trial_ms,
    sum(active_ms) filter (where mode = 'grandprix') as gp_ms,
    sum(active_ms) filter (where mode is null) as untagged_ms
  from v_pages
  group by session_id
),
firsts as (select user_id, min(started_at) as first_at from per group by user_id)
select
  p.session_id,
  p.user_id,
  p.started_at,
  p.day,
  case
    when p.host is null then 'unknown (pre-0009)'
    when p.host in ('localhost', '127.0.0.1') then 'dev'
    when p.host like '%itch.zone%' or p.host like '%itch.io%' then 'itch'
    when p.host like '%crazygames%' then 'crazygames'
    when p.host like '%y8%' then 'y8'
    when p.host like '%ungrounded%' or p.host like '%newgrounds%' then 'newgrounds'
    when p.host like '%poki%' then 'poki'
    when p.host like '%github.io%' then 'github pages'
    else p.host
  end as source,
  p.device,
  case
    when (p.trial_races > 0)::int + (p.survival_races > 0)::int + (p.gp_races > 0)::int > 1 then 'both'
    when p.gp_races > 0 then 'grandprix'
    when p.survival_races > 0 then 'survival'
    when p.trial_races > 0 then 'trial'
    when p.laps > 0 and p.melts > 0 then 'both (inferred)'
    when p.melts > 0 then 'survival (inferred)'
    when p.laps > 0 then 'trial (inferred)'
    when p.races > 0 then 'unknown'
    else 'none'
  end as mode,
  p.races,
  p.laps,
  p.melts,
  p.pauses,
  c.active_ms,
  coalesce(c.survival_ms, 0) as survival_ms,
  coalesce(c.trial_ms, 0) as trial_ms,
  coalesce(c.untagged_ms, 0) as untagged_ms,
  p.started_at = f.first_at as first_visit,
  p.gp_races,
  p.gp_finishes,
  p.gp_melts,
  p.gp_quits,
  coalesce(c.gp_ms, 0) as gp_ms
from per p
join firsts f on f.user_id = p.user_id
left join clocks c on c.session_id = p.session_id;

-- THE DAILY ROLL-UP the overview reads. One row per day x source x mode, so the
-- page can filter by portal, pool a window, and still split every number by
-- mode. Driving-time bands instead of a median: medians do not pool across days,
-- and a distribution of "drove under a minute / 1-5 / 5-10 / over 10" is what the
-- first-minute question actually needs. `min1` is the CrazyGames conversion
-- numerator (0031): a visit that drove 60s or more.
create or replace view v_visits_daily as
select
  day,
  source,
  mode,
  count(*) as visits,
  count(distinct user_id) as players,
  count(distinct user_id) filter (where first_visit) as new_players,
  count(*) filter (where races > 0) as drove,
  count(*) filter (where active_ms >= 60000) as min1,
  count(*) filter (where races > 0 and active_ms < 60000) as under_1m,
  count(*) filter (where active_ms >= 60000 and active_ms < 300000) as m1_5,
  count(*) filter (where active_ms >= 300000 and active_ms < 600000) as m5_10,
  count(*) filter (where active_ms >= 600000) as over_10m,
  coalesce(sum(active_ms) filter (where races > 0), 0) as active_ms,
  sum(survival_ms) as survival_ms,
  sum(trial_ms) as trial_ms,
  sum(gp_ms) as gp_ms,
  sum(gp_races) as gp_races,
  sum(gp_finishes) as gp_finishes,
  sum(races) as races,
  sum(laps) as laps,
  sum(melts) as melts
from v_visits
group by 1, 2, 3
order by 1 desc, 4 desc;

-- DAY-ONE RETURN BY FIRST MODE: does the mode someone lands in change whether
-- they come back tomorrow? Cohort = first visit, keyed to that visit's mode and
-- source, returned = any visit the next Paris day. Same rule as v_retention_d1
-- (0022), with the split it lacks.
create or replace view v_retention_by_mode as
with first_visits as (
  select user_id, day, source, mode from v_visits where first_visit
),
returned as (
  select f.user_id
  from first_visits f
  where exists (select 1 from v_visits v where v.user_id = f.user_id and v.day = f.day + 1)
)
select
  f.day as cohort_day,
  f.source,
  f.mode,
  count(*) as new_players,
  count(*) filter (where r.user_id is not null) as returned_d1
from first_visits f
left join returned r on r.user_id = f.user_id
group by 1, 2, 3
order by 1 desc;

-- PER TRACK PER MODE: what people race and what they finish. A finish is the
-- ending the mode owns, so the ratio is laps per race for trial and a melt rate
-- for survival. Rows without a stamp land in 'unknown' - races AND finishes, so
-- the page can leave the pre-0046 era out as one piece rather than counting a
-- melt whose race it cannot see.
create or replace view v_tracks_by_mode_daily as
select
  (e.created_at at time zone 'Europe/Paris')::date as day,
  case
    when e.host is null then 'unknown (pre-0009)'
    when e.host in ('localhost', '127.0.0.1') then 'dev'
    when e.host like '%itch.zone%' or e.host like '%itch.io%' then 'itch'
    when e.host like '%crazygames%' then 'crazygames'
    when e.host like '%y8%' then 'y8'
    when e.host like '%ungrounded%' or e.host like '%newgrounds%' then 'newgrounds'
    when e.host like '%poki%' then 'poki'
    when e.host like '%github.io%' then 'github pages'
    else e.host
  end as source,
  coalesce(e.mode, 'unknown') as mode,
  e.track_slug,
  count(*) filter (where e.event = 'race_start') as races,
  count(*) filter (where e.event in ('lap_finish', 'survival_end', 'race_finish')) as finishes,
  count(distinct e.user_id) filter (where e.event = 'race_start') as players
from v_events_clean e
where e.track_slug is not null and e.event in ('race_start', 'lap_finish', 'survival_end', 'race_finish')
group by 1, 2, 3, 4
order by 1 desc;

-- GRAND PRIX, PER RACE: how races end, where players finish, and how the
-- rating moves - per day, portal and track.
create or replace view v_races_daily as
select
  (e.created_at at time zone 'Europe/Paris')::date as day,
  case
    when e.host is null then 'unknown (pre-0009)'
    when e.host in ('localhost', '127.0.0.1') then 'dev'
    when e.host like '%itch.zone%' or e.host like '%itch.io%' then 'itch'
    when e.host like '%crazygames%' then 'crazygames'
    when e.host like '%y8%' then 'y8'
    when e.host like '%ungrounded%' or e.host like '%newgrounds%' then 'newgrounds'
    when e.host like '%poki%' then 'poki'
    when e.host like '%github.io%' then 'github pages'
    else e.host
  end as source,
  e.track_slug,
  count(*) filter (where e.event = 'race_finish' and e.time_ms is not null) as finished,
  count(*) filter (where e.event = 'race_finish' and e.time_ms is null) as melted,
  count(*) filter (where e.event = 'race_quit') as quit,
  count(distinct e.user_id) as players,
  count(*) filter (where e.event = 'race_finish' and e.race_position = 1) as wins,
  count(*) filter (where e.event = 'race_finish' and e.time_ms is not null and e.race_position <= 3) as podiums,
  round(avg(e.race_position::numeric / nullif(e.race_field, 0)) filter (where e.event = 'race_finish'), 3) as avg_place_share,
  round(avg(e.time_ms) filter (where e.event = 'race_finish' and e.time_ms is not null))::int as avg_race_ms,
  round(avg(e.time_ms) filter (where e.event = 'race_quit'))::int as avg_quit_after_ms,
  max(e.race_icicles) as top_icicles
from v_events_clean e
where e.event in ('race_finish', 'race_quit')
group by 1, 2, 3
order by 1 desc;

revoke all on v_pages, v_visits, v_visits_daily, v_retention_by_mode, v_tracks_by_mode_daily, v_races_daily from anon, authenticated;
grant select on v_pages, v_visits, v_visits_daily, v_retention_by_mode, v_tracks_by_mode_daily, v_races_daily to service_role;

comment on view v_visits_daily is
  'One row per Paris day x source x visit mode. mode is survival/trial/both from the '
  'events'' own stamp, or the same suffixed (inferred) when only the endings could say. '
  'min1 = visits that drove 60s or more (the CrazyGames conversion numerator); the four '
  'band columns split visits that drove by driving time; active_ms sums driving time '
  'over visits that raced, and survival_ms / trial_ms split it by the mode of the page '
  'it was driven on.';
