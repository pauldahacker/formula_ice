-- Touch vs mouse, and the size of the window the game had to fit in. The game
-- already branches on `pointer: coarse` for its controls and its layout, so
-- recording the same split is what makes "mobile players bounce on this track"
-- answerable at all.
--
-- Deliberately NOT the user agent: the split the game cares about is input and
-- viewport, and a UA string is a fingerprint the privacy notice would then have
-- to describe. Same reason the viewport is stored as two ints, not a screen id.
alter table events add column if not exists device text;
alter table events add column if not exists viewport_w int;
alter table events add column if not exists viewport_h int;

-- Insert-only, same as 0004/0009, with the new free-text column bounded.
drop policy if exists events_insert on events;
create policy events_insert on events for insert to anon, authenticated
  with check (
    char_length(event) <= 32
    and (track_slug is null or char_length(track_slug) <= 64)
    and char_length(user_id) <= 80
    and (host is null or char_length(host) <= 120)
    and (device is null or char_length(device) <= 16)
  );

-- Who plays on what, per day. Sessions rather than events, so a long phone
-- session doesn't outweigh a short desktop one.
create or replace view v_devices_daily as
with per_session as (
  select
    session_id,
    min(created_at)::date as day,
    coalesce(min(device), 'unknown (pre-0010)') as device,
    max(viewport_w) as viewport_w,
    max(viewport_h) as viewport_h,
    count(*) filter (where event = 'race_start') as races_started,
    count(*) filter (where event = 'lap_finish') as laps_finished
  from events
  group by session_id
)
select
  day,
  device,
  count(*) as sessions,
  count(*) filter (where races_started > 0) as drove,
  round(100.0 * count(*) filter (where races_started > 0) / nullif(count(*), 0), 1) as pct_drove,
  round(avg(laps_finished) filter (where races_started > 0), 1) as avg_laps_when_driving
from per_session
group by day, device
order by day desc, sessions desc;

-- Window sizes, bucketed the way the CSS breakpoints are: what the layout has
-- to survive in the wild, as opposed to what it was designed against.
create or replace view v_viewports as
select
  coalesce(device, 'unknown (pre-0010)') as device,
  case
    when viewport_w is null then 'unknown'
    when viewport_w < 480 then '<480'
    when viewport_w < 700 then '480-699'
    when viewport_w < 1000 then '700-999'
    when viewport_w < 1400 then '1000-1399'
    else '1400+'
  end as width_bucket,
  case when viewport_h is null then 'unknown'
       when viewport_h < 500 then 'short (<500)'
       else 'normal' end as height_bucket,
  count(distinct session_id) as sessions
from events
group by 1, 2, 3
order by sessions desc;

revoke all on v_devices_daily, v_viewports from anon, authenticated;
grant select on v_devices_daily, v_viewports to service_role;
