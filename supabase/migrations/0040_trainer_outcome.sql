-- What happens on either side of beating Professor Ice.
--
-- The gate view answers "how many get through". This answers the question that
-- actually decides whether the gate is worth having: of the people who reach it,
-- who gives up in front of it, and of the people who clear it, does anything
-- change afterwards.
--
-- Four outcomes, one row per player per track, over players who finished at least
-- one lap there - a player who never finished a lap never met the gate and would
-- only dilute the denominator with a different problem:
--
--   gave_up      finished a lap, never cleared the trainer's time
--   kept_racing  cleared it, then drove more laps on the same track
--   moved_on     cleared it, then opened a different track
--   stopped      cleared it, then nothing - the session ends on the win
--
-- kept_racing and moved_on are not exclusive and are not counted as if they were:
-- a player who does both is the best outcome there is, and forcing them into one
-- bucket would hide it. `stopped` is the genuinely exclusive one - it is defined
-- as neither of the others - so gave_up + kept_racing + moved_on + stopped will
-- exceed the player count wherever people did both, by design.
--
-- WHAT THIS IS FOR. The medal celebration - the frozen cube, and the pause panel
-- it hands over to, pointing at the board - is not deployed yet. So the numbers
-- this returns today describe beating Professor Ice WITHOUT any of that: the gate
-- opening in silence, which is what it has always done. That makes this a
-- baseline, and the same view read a week after the celebration ships is the
-- before-and-after. Set Since to the deploy day to cut it cleanly.
--
-- Joined against track_targets, so it follows the EASED trainers (0039)
-- automatically - the bar this measures is always the bar the game is asking for.
create or replace view v_trainer_outcome as
with lap as (
  select e.user_id, e.track_slug, e.created_at, e.time_ms
  from v_events_clean e
  where e.event = 'lap_finish'
    and e.time_ms is not null
    and e.track_slug is not null
),
-- Everyone who finished a lap on a track: the population that met the gate.
met as (
  select distinct user_id, track_slug, min(created_at) over (partition by user_id, track_slug) as first_lap_at
  from lap
),
-- The instant each player first cleared the bar. `<=` matches medalFor, which is
-- also inclusive - a lap that ties the trainer takes bronze.
beat as (
  select l.user_id, l.track_slug, min(l.created_at) as beat_at
  from lap l
  join track_targets t on t.track_slug = l.track_slug
  where l.time_ms <= t.trainer_ms
  group by 1, 2
),
-- What each of those players did afterwards, anywhere in the game. Everything is
-- measured strictly AFTER beat_at, so the winning lap itself never counts as
-- evidence that they carried on.
after as (
  select
    b.user_id,
    b.track_slug,
    b.beat_at,
    count(*) filter (
      where e.event = 'lap_finish' and e.track_slug = b.track_slug and e.created_at > b.beat_at
    ) as laps_after,
    count(*) filter (
      -- A different track OPENED, not merely a next_track click: the click is the
      -- intent and the view_track is the arrival, and only the arrival means they
      -- actually went.
      where e.event = 'view_track' and e.track_slug is distinct from b.track_slug and e.created_at > b.beat_at
    ) as other_tracks_after
  from beat b
  join v_events_clean e on e.user_id = b.user_id
  group by 1, 2, 3
)
select
  m.track_slug,
  t.display_name,
  (m.first_lap_at at time zone 'Europe/Paris')::date as day,
  count(*) as finished_a_lap,
  count(*) filter (where b.user_id is null) as gave_up,
  count(*) filter (where b.user_id is not null) as beat_trainer,
  count(*) filter (where a.laps_after > 0) as kept_racing,
  count(*) filter (where a.other_tracks_after > 0) as moved_on,
  count(*) filter (
    where b.user_id is not null and coalesce(a.laps_after, 0) = 0 and coalesce(a.other_tracks_after, 0) = 0
  ) as stopped,
  -- Of the people who MET the gate, how many it turned away. The headline number:
  -- a gate that sends most of its traffic home is a wall.
  round(100.0 * count(*) filter (where b.user_id is null) / nullif(count(*), 0), 1) as pct_gave_up,
  -- And of the people who cleared it, how many the win kept in the game. Divided
  -- by the winners rather than by everyone, or an unfair gate would flatter itself
  -- by shrinking its own denominator.
  round(
    100.0 * count(*) filter (where a.laps_after > 0 or a.other_tracks_after > 0)
      / nullif(count(*) filter (where b.user_id is not null), 0),
    1
  ) as pct_carried_on
from met m
join track_targets t on t.track_slug = m.track_slug
left join beat b on b.user_id = m.user_id and b.track_slug = m.track_slug
left join after a on a.user_id = m.user_id and a.track_slug = m.track_slug
group by m.track_slug, t.display_name, 3
order by 3 desc, finished_a_lap desc;

revoke all on v_trainer_outcome from anon, authenticated;
grant select on v_trainer_outcome to service_role;

comment on view v_trainer_outcome is
  'Either side of the Professor Ice gate, per track per day: who gave up in front '
  'of it, and of those who cleared it, who kept racing / moved to another track / '
  'stopped. kept_racing and moved_on overlap by design. Measured against the eased '
  'trainers via track_targets. A baseline until the medal celebration ships.';
