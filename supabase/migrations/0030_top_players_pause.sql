-- Did this player ever open the pause menu?
--
-- The funnel (0025) answers it as a percentage; this answers it per player, next
-- to their laps and their medals. That is the reading that says whether the ones
-- who stay are the ones who found the menu - a player with 40 laps on one track
-- and "no" here has never been shown that other tracks exist.
--
-- Joined as a pre-aggregated set rather than an EXISTS in the select list: this
-- view aggregates over EVERY player before the dashboard takes its 25, so a
-- correlated subquery would run once per group. `pause_open` is a small slice of
-- the table, so one scan of it hash-joins onto the groups for nothing.
--
-- At most one row per user_id, so the join cannot fan out and the counts above it
-- are unchanged. Appended at the end of the select list, so this stays a replace
-- (see 0027 for why that matters).
--
-- Reads v_events_clean, not events - the crawlers that padded 2026-08-07 have no
-- business in a per-player list either.
--
-- Everyone reads "no" until a build carrying the pause_open event is live, which
-- is a different statement from "never paused". The dashboard says so in the
-- section note rather than letting the column imply it.
create or replace view v_top_players as
select
  coalesce(pl.display_name, '(no name yet)') as player,
  p.user_id,
  count(*) as tracks_played,
  sum(p.laps) as laps,
  count(*) filter (where p.beat_trainer) as tracks_cleared,
  count(*) filter (where p.best_medal is not null) as tracks_with_a_medal,
  min(p.first_lap_at) as first_seen,
  max(p.last_lap_at) as last_seen,
  bool_or(pz.user_id is not null) as opened_pause
from v_player_progress p
left join players pl on pl.user_id = p.user_id
left join (
  select distinct user_id from v_events_clean where event = 'pause_open'
) pz on pz.user_id = p.user_id
group by pl.display_name, p.user_id
order by laps desc;

revoke all on v_top_players from anon, authenticated;
grant select on v_top_players to service_role;
