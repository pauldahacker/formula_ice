-- On 2026-08-07, 702 rows arrived in 22 minutes carrying no host, no device and
-- no viewport, one event per user, from 702 guest ids never seen before or since.
-- Those three columns are only sent by the build that shipped that morning, and
-- real clients from the same hour carry all of them - so this was either a
-- crawler on a stale bundle or a script posting straight at the table, which the
-- anon insert policy allows by design. It tripled the day's player count and
-- dropped the funnel from ~89% to 34.7%.
--
-- The cutoff is the first event from a DEPLOYED build - localhost excluded. The
-- first version of this migration used "the first host from anywhere", which the
-- developer's own dev server satisfied a full day before the deploy, so the rule
-- discarded ~5,000 rows of real players still on the old build. A dev machine is
-- a client too; only production says when production started reporting.
create or replace view v_host_cutoff as
select min(created_at) as at
from events
where host is not null and host not like 'localhost%' and host <> '127.0.0.1';

-- A null host before the deploy is the old build being honest. After it, every
-- genuine client sends one, so a null is noise.
--
-- Cost of the rule: a player still running a cached pre-deploy bundle is dropped
-- with it. That is a short tail against a burst of hundreds, and the tempting
-- alternative - "ignore players with one event" - would also throw away every
-- real bounce and flatter the funnel, which is the number this exists to keep
-- honest.
create or replace view v_events_clean as
select e.*
from events e
left join v_host_cutoff c on true
where e.host is not null or c.at is null or e.created_at < c.at;

-- What the rule removes, so it is never a silent correction. Check it after
-- applying: the window should match a burst you can point at, not a whole day.
-- A day of dropped rows means the cutoff is wrong again, not that players left.
create or replace view v_noise_daily as
select
  e.created_at::date as day,
  count(*) as dropped_rows,
  count(distinct e.user_id) as dropped_users,
  min(e.created_at)::time as first_at,
  max(e.created_at)::time as last_at,
  (select at from v_host_cutoff) as cutoff
from events e, v_host_cutoff c
where e.host is null and c.at is not null and e.created_at >= c.at
group by 1
order by 1 desc;

-- Same funnel as 0013, reading the cleaned events. Kept keyed on the player
-- rather than the session, for the reason 0013 gives: picking a track is a page
-- load, so session-keyed percentages compared menu loads against track loads.
create or replace view v_funnel_users_daily as
with per_user_day as (
  select
    user_id,
    created_at::date as day,
    bool_or(event = 'view_home') as saw_menu,
    bool_or(event = 'view_track') as opened_track,
    bool_or(event = 'race_start') as started_race,
    bool_or(event = 'lap_finish') as finished_lap
  from v_events_clean
  group by user_id, created_at::date
)
select
  day,
  count(*) as players,
  count(*) filter (where opened_track) as opened_track,
  count(*) filter (where started_race) as started_race,
  count(*) filter (where finished_lap) as finished_lap,
  round(100.0 * count(*) filter (where opened_track) / nullif(count(*), 0), 1) as pct_opened_track,
  round(100.0 * count(*) filter (where started_race) / nullif(count(*), 0), 1) as pct_started_race,
  round(100.0 * count(*) filter (where finished_lap) / nullif(count(*), 0), 1) as pct_finished_lap,
  count(*) filter (where saw_menu and not opened_track) as left_from_menu
from per_user_day
group by day
order by day desc;

-- Dwell too: the noise was hundreds of players who "left from menu" in zero
-- seconds, which is exactly the bucket this view exists to explain.
create or replace view v_menu_dwell as
with per_user_day as (
  select
    user_id,
    created_at::date as day,
    min(created_at) filter (where event = 'view_home') as home_at,
    min(created_at) filter (where event = 'view_track') as track_at,
    max(created_at) as last_at
  from v_events_clean
  group by user_id, created_at::date
)
select
  day,
  case when track_at is not null then 'opened a track' else 'left from menu' end as outcome,
  count(*) as players,
  round(avg(extract(epoch from coalesce(track_at, last_at) - home_at))::numeric, 1) as avg_s,
  percentile_cont(0.5) within group (
    order by extract(epoch from coalesce(track_at, last_at) - home_at)
  )::numeric(10, 1) as median_s
from per_user_day
where home_at is not null
group by day, 2
order by day desc, 2;

-- Left alone on purpose: v_sessions_by_source is where the noise is VISIBLE
-- (it buckets by host), and the lap-shaped views - v_trainer_gate,
-- v_player_progress, v_top_players - read lap_finish rows only, which the noise
-- never produced.
revoke all on v_host_cutoff, v_events_clean, v_noise_daily from anon, authenticated;
grant select on v_host_cutoff, v_events_clean, v_noise_daily to service_role;
