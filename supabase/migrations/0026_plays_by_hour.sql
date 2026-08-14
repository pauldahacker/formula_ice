-- When do people actually play?
--
-- Retroactive, and that is the point: this reads the created_at already stored on
-- every event, so it answers the question over the whole history the moment it is
-- applied. Nothing new has to be collected and no client change ships with it -
-- unlike pause_open (0025), which can only ever start counting from its deploy.
--
-- Built on v_plays (0019) rather than raw events, so one play is one visit's
-- driving session, segmented across the page load that opening a track causes.
-- Counting events instead would weight the chart by how chatty a session was.
--
-- Europe/Paris, not UTC. The hour of the day is the one number here that is
-- meaningless without a place to stand: the dashboard already renders every
-- timestamp in Paris (see parisParts in metrics.ts), and an hour column in UTC
-- beside a clock in local time is a trap. `at time zone` resolves DST per row, so
-- summer and winter plays both land on the hour they were actually played.
--
-- Grouped by day as well as hour so the dashboard's Since box filters it like
-- every other view. Note that `day` here is the PARIS date, where the other views
-- take the UTC one - they can disagree by a day for plays either side of
-- midnight, which is immaterial for a window measured in weeks and is the price
-- of the hour being local.
create or replace view v_plays_by_hour as
select
  (started_at at time zone 'Europe/Paris')::date as day,
  extract(hour from started_at at time zone 'Europe/Paris')::int as hour,
  count(*) as plays,
  -- Plays where the cube actually moved. The gap between the two is the shape of
  -- the "arrived and left" traffic, which may well have an hour of its own.
  count(*) filter (where active_ms > 0) as played
from v_plays
group by 1, 2
order by 1 desc, 2;

revoke all on v_plays_by_hour from anon, authenticated;
grant select on v_plays_by_hour to service_role;
