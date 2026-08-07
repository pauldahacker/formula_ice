-- Engaged players by name rather than by guest id. `players` is the same table
-- the boards read names from (0002), keyed by the identical `guest:<uuid>` string
-- the events carry, so this is a plain join - no id mangling anywhere.
--
-- A player with no row there has never had a score submitted, so there is no name
-- to show; they finished laps only on a track where they never set a PB, or the
-- submit was blocked. Shown as "(no name yet)" rather than dropped, since those
-- are exactly the players worth noticing.
create or replace view v_top_players as
select
  coalesce(pl.display_name, '(no name yet)') as player,
  p.user_id,
  count(*) as tracks_played,
  sum(p.laps) as laps,
  count(*) filter (where p.beat_trainer) as tracks_cleared,
  count(*) filter (where p.best_medal is not null) as tracks_with_a_medal,
  min(p.first_lap_at) as first_seen,
  max(p.last_lap_at) as last_seen
from v_player_progress p
left join players pl on pl.user_id = p.user_id
group by pl.display_name, p.user_id
order by laps desc;

revoke all on v_top_players from anon, authenticated;
grant select on v_top_players to service_role;
