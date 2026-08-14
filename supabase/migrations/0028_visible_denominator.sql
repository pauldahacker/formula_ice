-- The visible columns were averaged over a different population than the driving
-- columns, so the two could not be compared - which is the only thing anyone ever
-- does with them.
--
-- 0019 filtered the driving aggregates to plays that reached gameplay:
--
--   round(avg(active_ms) filter (where active_ms > 0) / 1000.0)   -- gameplay only
--   round(avg(visible_ms) / 1000.0)                               -- ALL plays
--
-- but left the visible ones open. Visible time contains driving time, so visible
-- must be the larger number for every play. On 5 of the 6 days to 2026-08-12 the
-- reported visible MEDIAN came in below the driving median (08-09: 1m28 against
-- 1m34), which is arithmetically impossible per-play and was pure denominator: the
-- ~14% of plays that bounced before gameplay were in the visible average and out
-- of the driving one, dragging it under.
--
-- The dashboard tile read "avg visible time per play - menu and loading included",
-- inviting the reader to subtract one from the other and call the difference menu
-- overhead. That subtraction was measuring the bounce rate.
--
-- Filtered to match. The bounce-inclusive reading is not lost - it moves to two
-- appended columns, next to avg_s_all_plays, which is the same reading of the
-- driving clock and was already there. Appended at the END for the reason 0025
-- gives: CREATE OR REPLACE VIEW may add trailing columns but may not reorder,
-- rename or retype existing ones, and a drop would take the grants with it.
create or replace view v_playtime_daily as
select
  day,
  count(*) as plays,
  count(*) filter (where active_ms > 0) as played,
  round(avg(active_ms) filter (where active_ms > 0) / 1000.0)::int as avg_s,
  (percentile_cont(0.5) within group (order by active_ms)
     filter (where active_ms > 0) / 1000.0)::int as median_s,
  -- Same filter as the driving pair above. This is now "of the plays that reached
  -- gameplay, how long was the tab visible" - so avg_visible_s - avg_s is the menu
  -- and loading overhead it always claimed to be.
  round(avg(visible_ms) filter (where active_ms > 0) / 1000.0)::int as avg_visible_s,
  (percentile_cont(0.5) within group (order by visible_ms)
     filter (where active_ms > 0) / 1000.0)::int as median_visible_s,
  round(avg(active_ms) / 1000.0)::int as avg_s_all_plays,
  round(max(active_ms) / 1000.0)::int as longest_s,
  round(avg(laps) filter (where active_ms > 0), 1) as avg_laps,
  round(avg(pages), 1) as avg_pages,
  -- The old, unfiltered reading, kept because it is the honest measure of one real
  -- thing: how long a visit lasts when you count the people who never played.
  round(avg(visible_ms) / 1000.0)::int as avg_visible_s_all_plays,
  (percentile_cont(0.5) within group (order by visible_ms) / 1000.0)::int
    as median_visible_s_all_plays
from v_plays
group by day
order by day desc;

revoke all on v_playtime_daily from anon, authenticated;
grant select on v_playtime_daily to service_role;
