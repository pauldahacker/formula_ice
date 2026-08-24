-- How long a visit actually LASTED, which is not how long its tab was open.
--
-- 0043 measured a session as last event minus first event, and one row on the
-- dashboard showed what is wrong with that:
--
--   Guest-72499   1 run, 6,397m   session start 14:06, 26m24s
--
-- read against their own event stream:
--
--   14:06:10  arrive / view_home        the visit begins
--   14:09:40  view_track track2         they pick a map
--   14:09:42  race_start
--   14:10:10  survival_medal lap 3      ...4, 6 and 7 over the next fifty seconds
--   14:11:45  survival_end  6,397m      the run ends
--   14:12:45  view_home                 back to the menu
--   14:13:18  session_end               and from here, nothing but beacons
--   14:32:27  session_end
--   14:32:34  session_end
--
-- The last twenty minutes are an idle tab. `session_end` fires on every
-- visibilitychange as well as pagehide (net/analytics.ts), so a page left open in
-- a background tab keeps stamping the session with a later end - and the visit
-- that contained two minutes of driving reported twenty-six.
--
-- THE CLOCK THAT ALREADY KNOWS. active_ms runs only between gameplayStart and
-- gameplayStop and only while the page is visible, which is why every playtime
-- number on the dashboard is built on it. It resets on navigation because it lives
-- in memory, so 0019 segments a session at each drop and sums the pages; that is
-- reproduced below rather than joined to v_plays, because v_plays is unbounded and
-- this view is deliberately capped at 30 days.
--
-- ...WITH ONE REPAIR 0019 DOES NOT MAKE, and the same visit demonstrates it. Two
-- session_end beacons fire per navigation (pagehide AND visibilitychange, see
-- analytics.ts) and the second one can land after the next page has started:
--
--   12:12:45.739  session_end  active_ms=124758   <- old page
--   12:12:45.741  arrive       active_ms=0        <- new page, 2ms later
--   12:12:45.777  session_end  active_ms=124758   <- old page again, 36ms late
--   12:12:45.783  view_home    active_ms=0
--
-- Segmenting on drops alone reads that as THREE pages - 124758, then 124758 again,
-- then 0 - and sums the visit to 4m10s when the player drove 2m05s. 0019 calls
-- interleaving harmless because it assumed a straggler carries a SMALLER value
-- than its segment's max; a straggler carrying the old page's TOTAL doubles it.
--
-- THE RULE: a session_end is the only event that can arrive after its own page is
-- gone, so it is the only one treated with suspicion. Its value counts as this
-- page's clock only when it EXCEEDS the page before - otherwise it is the previous
-- page repeating itself and the page keeps whatever its ordinary events reported.
-- Every other event is taken at face value.
--
-- Not "drop a page whose max equals the last one": measured against the live
-- table, a straggler often differs by a few milliseconds (1,966,314 against
-- 1,966,306 on one visit) because the two beacons sample the clock independently,
-- and exact equality caught barely half of them.
--
-- Replayed over the 20 most recent sessions on 2026-08-19, in seconds of driving:
--
--   rule                                    total    worst single visit
--   0019 as it stands                       10,683   4,521 (2.7x its truth)
--   this one                                 8,089   2,555
--   dropping beacons entirely                6,872   1,666  <- undercounts
--
-- The third column is why beacons are not simply discarded: active_ms accrues
-- while the game is up and visible, so a player idling at a standing start is
-- accruing time that no other event will ever report. The beacon is the only
-- witness to the tail of a page, and the rule above keeps it.
--
-- NOTE that v_plays itself still has this, so the playtime section reads high on
-- visits that navigate - about 30% high across those same sessions. Fixing it
-- there moves a number CrazyGames is compared against, which is a decision rather
-- than a tidy-up.
--
-- Appended columns, not inserted: CREATE OR REPLACE VIEW matches the old column
-- list positionally, which 0044 learned the hard way (42P16). session_s stays,
-- because "tab open for 26 minutes" is still a true fact about the visit - it is
-- just not the answer to "how long did they play".
create or replace view v_player_last_session as
with recent as (
  select user_id, session_id, created_at, event, track_slug, time_ms, active_ms, visible_ms
  from v_events_clean
  where session_id is not null
    and created_at > now() - interval '30 days'
),
-- Per-page segmentation, exactly as 0019 does it: within a page the counter only
-- grows, so a row lower than the one before it is a new page load.
marked as (
  select
    session_id, created_at, event, active_ms, visible_ms,
    case
      when active_ms < lag(active_ms) over (partition by session_id order by created_at)
      then 1 else 0
    end as reset
  from recent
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
    -- What the page's ordinary events reported, and what its beacons did. Kept
    -- apart so the rule in the header can decide whether to believe the beacon.
    coalesce(max(active_ms) filter (where event <> 'session_end'), 0) as base_active,
    coalesce(max(active_ms) filter (where event = 'session_end'), 0) as tail_active,
    max(active_ms) as any_active,
    max(visible_ms) as visible_ms
  from paged
  group by session_id, page
),
judged as (
  select
    session_id,
    greatest(
      base_active,
      case
        when lag(any_active) over (partition by session_id order by page) is null
          or tail_active > lag(any_active) over (partition by session_id order by page)
        then tail_active
        else 0
      end
    ) as active_ms,
    visible_ms
  from per_page
),
clocks as (
  select session_id, sum(active_ms) as active_ms, sum(visible_ms) as visible_ms
  from judged
  group by session_id
),
per_session as (
  select
    r.user_id,
    r.session_id,
    min(r.created_at) as started_at,
    max(r.created_at) as ended_at,
    -- Distinct tracks RACED, not opened: a track someone looked at and backed out
    -- of is not a track they played, and the menu fires view_track for both.
    count(distinct r.track_slug) filter (where r.event = 'race_start') as tracks,
    -- Races minus tracks is how much of it was retrying the same map, which is the
    -- half of "did they replay" that a distinct count cannot say on its own.
    count(*) filter (where r.event = 'race_start') as races,
    count(*) filter (where r.event = 'lap_finish') as laps,
    min(r.time_ms) filter (where r.event = 'lap_finish' and r.time_ms > 0) as best_lap_ms,
    count(*) filter (where r.event = 'survival_end') as survival_runs,
    max(r.time_ms) filter (where r.event = 'survival_end') as best_metres
  from recent r
  group by 1, 2
)
select distinct on (p.user_id)
  p.user_id,
  p.session_id,
  p.started_at,
  p.ended_at,
  extract(epoch from (p.ended_at - p.started_at))::int as session_s,
  p.tracks,
  p.races,
  p.laps,
  p.best_lap_ms,
  p.survival_runs,
  p.best_metres,
  -- The two that matter: driving, and page-visible. Both null-safe, because a
  -- visit that never reached gameplay has no active_ms rows at all.
  coalesce(c.active_ms, 0) / 1000 as active_s,
  coalesce(c.visible_ms, 0) / 1000 as visible_s
from per_session p
left join clocks c on c.session_id = p.session_id
order by p.user_id, p.ended_at desc;

comment on view v_player_last_session is
  'Each player''s most recent visit and what happened in it: tracks raced, races, '
  'laps, best lap, survival runs, best distance, and three clocks - active_s is '
  'gameplay only (the one to read), visible_s is the page being looked at, and '
  'session_s is first event to last, which an idle background tab inflates. '
  'Sessions are sessionStorage visit ids; limited to the last 30 days for speed.';
