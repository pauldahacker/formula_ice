-- active_ms (0016) stops at the menu, because gameplayStart/Stop is what it
-- brackets. CrazyGames says "excluding time away from the game", and a player
-- reading the track list has not gone anywhere - so their number is probably
-- closer to this one. Recorded side by side rather than guessed at.
alter table events add column if not exists visible_ms integer;

-- Same trap as 0016: `select e.*` was expanded when the view was created, so a
-- new column needs the view re-created to reach anything downstream.
create or replace view v_events_clean as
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

-- Dropped rather than replaced: the new columns belong beside their siblings,
-- and create-or-replace can only append to the end of the list.
drop view if exists v_playtime_daily;
drop view if exists v_plays;

create view v_plays as
select
  session_id,
  min(created_at)::date as day,
  min(created_at) as started_at,
  max(active_ms) as active_ms,
  max(visible_ms) as visible_ms,
  count(*) filter (where event = 'lap_finish') as laps
from v_events_clean
where active_ms is not null
group by session_id;

-- avg_s is the strict reading (driving only), avg_visible_s the loose one (every
-- visible second). CrazyGames' published figure should sit between them; whichever
-- it tracks, watch that one and treat the gap as how much of a visit is menu.
create view v_playtime_daily as
select
  day,
  count(*) as plays,
  count(*) filter (where active_ms > 0) as played,
  round(avg(active_ms) filter (where active_ms > 0) / 1000.0)::int as avg_s,
  (percentile_cont(0.5) within group (order by active_ms)
     filter (where active_ms > 0) / 1000.0)::int as median_s,
  round(avg(visible_ms) / 1000.0)::int as avg_visible_s,
  (percentile_cont(0.5) within group (order by visible_ms) / 1000.0)::int as median_visible_s,
  round(avg(active_ms) / 1000.0)::int as avg_s_all_plays,
  round(max(active_ms) / 1000.0)::int as longest_s,
  round(avg(laps) filter (where active_ms > 0), 1) as avg_laps
from v_plays
group by day
order by day desc;

revoke all on v_plays, v_playtime_daily from anon, authenticated;
grant select on v_plays, v_playtime_daily to service_role;
