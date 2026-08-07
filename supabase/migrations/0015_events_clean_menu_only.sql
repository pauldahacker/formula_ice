-- 0014 dropped every hostless row after the deploy. Checked against the data,
-- that was too wide: of 1,544 users caught on 2026-08-07, about 39 were real
-- people whose browsers were still serving the pre-deploy bundle - between them
-- they opened 39 tracks, started 33 races and finished 170 laps. Only the other
-- 1,505 were machines, and every one of those fired a single view_home.
--
-- So the signature isn't "sent no host". It's "sent no host AND never did
-- anything but load the menu". A crawler loads the page; a player drives.
create or replace view v_events_clean as
with cutoff as (select at from v_host_cutoff),
menu_only as (
  -- Judged on the user's hostless post-deploy rows alone: someone who reloaded
  -- onto the new build later is still a player, and their kept rows say so.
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

-- Same narrowing, so the report and the rule can't drift apart.
create or replace view v_noise_daily as
with cutoff as (select at from v_host_cutoff),
menu_only as (
  select e.user_id
  from events e, cutoff c
  where e.host is null and c.at is not null and e.created_at >= c.at
  group by e.user_id
  having count(*) filter (where e.event <> 'view_home') = 0
)
select
  e.created_at::date as day,
  count(*) as dropped_rows,
  count(distinct e.user_id) as dropped_users,
  min(e.created_at)::time as first_at,
  max(e.created_at)::time as last_at,
  (select at from cutoff) as cutoff
from events e, cutoff c
where e.host is null
  and c.at is not null
  and e.created_at >= c.at
  and exists (select 1 from menu_only m where m.user_id = e.user_id)
group by 1
order by 1 desc;
