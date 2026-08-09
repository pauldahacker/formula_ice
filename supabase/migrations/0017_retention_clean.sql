-- 0007 built this on raw `events`, which was right before crawlers found the
-- table. On 2026-08-07 it counted 2,579 new players where the funnel counted 937:
-- 1,635 of the difference were the menu-only machines 0015 already knows how to
-- drop. Left alone, every future D1 divides real returners by a denominator that
-- is two-thirds noise and reports ~2.7x worse than the truth.
--
-- Same columns in the same order, so this replaces cleanly. Only the source
-- changes: v_events_clean instead of events.
create or replace view v_retention_d1 as
with player_days as (
  select distinct user_id, created_at::date as day from v_events_clean
),
first_seen as (
  select user_id, min(day) as first_day from player_days group by user_id
)
select
  f.first_day as cohort_day,
  count(*) as new_players,
  count(*) filter (
    where exists (
      select 1 from player_days d
      where d.user_id = f.user_id and d.day = f.first_day + 1
    )
  ) as returned_d1,
  round(
    100.0 * count(*) filter (
      where exists (
        select 1 from player_days d
        where d.user_id = f.user_id and d.day = f.first_day + 1
      )
    ) / nullif(count(*), 0),
    1
  ) as pct_d1
from first_seen f
group by 1
order by 1 desc;

revoke all on v_retention_d1 from anon, authenticated;
grant select on v_retention_d1 to service_role;
