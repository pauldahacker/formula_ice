-- Measure the loading loss instead of inferring it.
--
-- 0036 worked out that we only see ~56% of the mobile visits CrazyGames counts,
-- by inverting their percentages against our numerator. It then offered a
-- mechanism - that the game waits behind their mobile splash - which was a guess,
-- and the wrong place to look. The actual reason is in our own code and needs no
-- speculation: on the track path the first analytics event was `view_track`,
-- fired after the boot Promise.all resolved, which is after the whole ~205 kB
-- bundle had downloaded AND parsed. A visit that gave up during that download
-- left no row at all. Our denominator was people who had already finished loading.
--
-- src/main.ts now fires `arrive` at module top level, before init and before a
-- single game module is imported, so the download window is bracketed on both
-- sides. Three events now mark the boot:
--
--     arrive              main.js is running - the visit exists
--     view_track/_home    the whole bundle has downloaded and parsed
--     ready               the scene is built and the cube can be driven
--
-- This view is the funnel between them, which turns "is it the download size, or
-- is it the device?" into two numbers that can be read off separately rather than
-- argued about. It will be empty until a build carrying `arrive` is live, and the
-- dashboard says so rather than drawing an empty chart.
create or replace view v_load_funnel_daily as
with per_session as (
  select
    session_id,
    (min(created_at) at time zone 'Europe/Paris')::date as day,
    coalesce(min(device), 'unknown') as device,
    case
      when min(host) is null then 'unknown (pre-0009)'
      when min(host) in ('localhost', '127.0.0.1') then 'dev'
      when min(host) like '%itch%' then 'itch'
      when min(host) like '%crazygames%' then 'crazygames'
      else min(host)
    end as source,
    bool_or(event = 'arrive') as arrived,
    bool_or(event in ('view_track', 'view_home')) as bundle_done,
    bool_or(event = 'ready') as playable
  from v_events_clean
  group by session_id
)
select
  day,
  source,
  device,
  count(*) filter (where arrived) as arrivals,
  count(*) filter (where arrived and bundle_done) as got_the_bundle,
  count(*) filter (where arrived and playable) as got_to_play,
  -- Left while the bundle was still downloading. This is the one CrazyGames'
  -- "reduce the initial loading size" tip is aimed at, and the one that was
  -- invisible before `arrive` existed.
  round(
    100.0 * count(*) filter (where arrived and not bundle_done)
      / nullif(count(*) filter (where arrived), 0), 1
  ) as pct_left_downloading,
  -- Left after the bundle landed but before the scene finished building. This is
  -- the device-capability half: same bytes, slower phone. Separating the two is
  -- the whole point of the view, because they want completely different fixes.
  round(
    100.0 * count(*) filter (where arrived and bundle_done and not playable)
      / nullif(count(*) filter (where arrived), 0), 1
  ) as pct_left_building,
  round(
    100.0 * count(*) filter (where arrived and playable)
      / nullif(count(*) filter (where arrived), 0), 1
  ) as pct_reached_gameplay
from per_session
where arrived
group by day, source, device
order by day desc, arrivals desc;

revoke all on v_load_funnel_daily from anon, authenticated;
grant select on v_load_funnel_daily to service_role;

-- Keep v_gameplay_conversion_daily meaning what it has always meant.
--
-- Without this line its denominator would silently change the day `arrive` ships:
-- sessions that never finished loading would start appearing in v_events_clean,
-- join the visit count, and the number would drop by however much the loading
-- loss turns out to be - a genuine improvement in accuracy arriving as an
-- unexplained cliff in the middle of a chart, on the exact metric being watched
-- for a launch gate. So this view stays the POST-LOAD measurement it has been
-- since 0031, and stays comparable with every day before today.
--
-- The CrazyGames-comparable figure is now a multiplication rather than a guess:
-- this view's rate times v_load_funnel_daily's pct_reached_gameplay. The dashboard
-- does that, and shows both, so neither number has to pretend to be the other.
--
-- Only the one added line, `and e.event <> 'arrive'`; everything else is 0035
-- unchanged, and the column list is identical, so this remains a replace.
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
    and e.event <> 'arrive'
),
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
  round(100.0 * coalesce(p.plays_1min, 0) / nullif(p.plays, 0), 1) as pct_of_plays
from visits v
left join played p
  on p.source = v.source and p.day = v.day and p.device = v.device
order by v.day desc, v.visits desc;

revoke all on v_gameplay_conversion_daily from anon, authenticated;
grant select on v_gameplay_conversion_daily to service_role;

comment on view v_load_funnel_daily is
  'Boot funnel from the arrive beacon: arrivals -> bundle downloaded -> scene '
  'playable. pct_left_downloading is the initial-size problem; pct_left_building '
  'is the device-capability one. Empty before the build carrying `arrive` (0037).';
