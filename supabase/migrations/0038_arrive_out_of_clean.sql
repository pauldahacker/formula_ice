-- Keep the `arrive` beacon out of every view that counts visitors.
--
-- 0037 guarded v_gameplay_conversion_daily against it and stopped there, which was
-- not far enough. v_events_clean is the stream almost everything reads, so the
-- first day `arrive` ships, every view that counts distinct sessions or users
-- would silently take in the people who left during the download:
--
--   v_funnel_users_daily   players jumps, and every pct_ in the table drops
--   v_retention_d1         cohorts grow by people who never loaded, D1 falls
--   v_sessions_by_source   sessions rises
--   v_devices_daily        sessions rises, pct_drove falls
--   v_quit_point           a new "quit" population that never saw the game
--   v_play_segments        arrive carries active_ms = 0, so it would land in the
--                          segment stream as a zero-length play
--
-- Every one of those is a real accuracy gain arriving as an unexplained cliff in
-- the middle of a chart. Guarding them one at a time is six more chances to miss
-- one, so guard the stream instead: v_events_clean keeps its name, its columns and
-- its crawler filtering, and simply stops carrying arrivals. Nothing downstream
-- changes or needs to know.
--
-- The filtering itself moves up into v_events_clean_all, unchanged from 0021 - the
-- 0014 crawler cutoff and the 0015 null-host menu-only rule - so the funnel gets
-- arrivals with the same crawlers already removed. Without that it would read a
-- burst of bots as a wave of players giving up on the download.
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

revoke all on v_events_clean_all from anon, authenticated;
grant select on v_events_clean_all to service_role;

-- Same columns in the same order as 0021, so this is a replace and every view
-- built on it keeps working and keeps its meaning.
create or replace view v_events_clean as
select * from v_events_clean_all where event <> 'arrive';

-- The one view that wants arrivals, pointed at the stream that has them.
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
  from v_events_clean_all
  group by session_id
)
select
  day,
  source,
  device,
  count(*) filter (where arrived) as arrivals,
  count(*) filter (where arrived and bundle_done) as got_the_bundle,
  count(*) filter (where arrived and playable) as got_to_play,
  round(
    100.0 * count(*) filter (where arrived and not bundle_done)
      / nullif(count(*) filter (where arrived), 0), 1
  ) as pct_left_downloading,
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

comment on view v_events_clean_all is
  'v_events_clean plus the `arrive` beacon. Use this only to measure the boot '
  'funnel; anything counting visitors wants v_events_clean, which excludes '
  'arrivals so its history stays comparable (0038).';
