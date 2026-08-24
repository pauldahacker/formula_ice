-- What survival mode does to players, from the events it already sends.
--
-- READ time_ms CAREFULLY HERE. The events table has one numeric column and the
-- two modes fill it with different quantities: on lap_finish it is milliseconds,
-- on survival_end it is METRES, and on survival_medal it is the LAP REACHED, as
-- displayed (state.lap + 1). Nothing renames it - one column shared by three
-- meanings is the price of not migrating the table for a prototype - so every
-- view below states which one it is reading and none of them ever mixes two.
--
-- WHY THIS IS ITS OWN FILE and not a mode flag threaded through the funnel: the
-- events a survival run fires are view_track, race_start, survival_medal and
-- survival_end, and the first two are IDENTICAL to time trial's. There is no mode
-- column, so no view here can say how many races STARTED in survival - only how
-- many ended, which is a run that killed the cube rather than one abandoned. That
-- is the known blind spot; it is why nothing below is called a conversion.
--
-- Distance is the score (survivalrecords.ts, and the 0041 board), so distance is
-- what the first three count. Laps live in survival_scores and are what the medal
-- ladder is built on - v_survival_board at the bottom folds them into counts. The
-- thresholds themselves stay in the client (src/data/survivalmedals.ts), so
-- mapping a lap to a tier is its job and there is no second copy here.

-- One row per Paris day per track. Counts and sums pool across days; the median
-- and p90 do not, and the dashboard only ever prints them per row for that reason.
create or replace view v_survival_daily as
select
  (e.created_at at time zone 'Europe/Paris')::date as day,
  e.track_slug,
  coalesce(t.display_name, e.track_slug) as display_name,
  count(*) as runs,
  count(distinct e.user_id) as players,
  -- time_ms is metres on this event. Named for what it holds, not for the column.
  percentile_cont(0.5) within group (order by e.time_ms)::int as median_metres,
  percentile_cont(0.9) within group (order by e.time_ms)::int as p90_metres,
  max(e.time_ms)::int as best_metres,
  sum(e.time_ms)::bigint as total_metres
from v_events_clean e
left join track_targets t on t.track_slug = e.track_slug
where e.event = 'survival_end'
  and e.time_ms is not null
  and e.track_slug is not null
group by 1, 2, 3
order by 1 desc;

revoke all on v_survival_daily from anon, authenticated;
grant select on v_survival_daily to service_role;

comment on view v_survival_daily is
  'Survival runs that ended, per track per day: how many, by how many players, and '
  'how far they got. time_ms carries metres on survival_end. A run abandoned '
  'without dying fires nothing and is absent.';

-- How far a run gets, as bands rather than as a median - the shape is the finding.
-- A median of 600m says nothing about whether that is everyone landing near 600 or
-- half the runs dying in the first corner while the other half go for miles, and
-- the two ask for opposite changes. Bands sum across days and tracks, which the
-- median above cannot.
create or replace view v_survival_distance as
select
  (e.created_at at time zone 'Europe/Paris')::date as day,
  e.track_slug,
  case
    when e.time_ms < 250 then 0
    when e.time_ms < 500 then 1
    when e.time_ms < 1000 then 2
    when e.time_ms < 2000 then 3
    when e.time_ms < 4000 then 4
    else 5
  end as band,
  count(*) as runs
from v_events_clean e
where e.event = 'survival_end'
  and e.time_ms is not null
  and e.track_slug is not null
group by 1, 2, 3
order by 1 desc, 3;

revoke all on v_survival_distance from anon, authenticated;
grant select on v_survival_distance to service_role;

comment on view v_survival_distance is
  'Distance reached per survival run, in six bands (<250m, <500m, <1k, <2k, <4k, '
  '4k+), per track per day. Band edges are metres; the labels live in metrics.ts.';

-- One row per player per track, so "did they go again" is answerable. Dated by
-- FIRST run, matching v_player_progress, so the Since box selects a cohort of
-- arrivals rather than everyone who happened to be active in the window.
create or replace view v_survival_players as
select
  e.user_id,
  e.track_slug,
  coalesce(t.display_name, e.track_slug) as display_name,
  count(*) as runs,
  max(e.time_ms)::int as best_metres,
  min(e.created_at) as first_run_at,
  max(e.created_at) as last_run_at
from v_events_clean e
left join track_targets t on t.track_slug = e.track_slug
where e.event = 'survival_end'
  and e.time_ms is not null
  and e.track_slug is not null
group by 1, 2, 3;

revoke all on v_survival_players from anon, authenticated;
grant select on v_survival_players to service_role;

comment on view v_survival_players is
  'One row per player per track in survival: runs finished, best distance, and the '
  'window they ran in. Retry rate comes from `runs`; a player who ran two tracks '
  'has two rows, exactly as v_player_progress does it.';

-- The standing board, folded to one row per (track, lap) so the dashboard can
-- count tiers without reading the table itself. Not a convenience: PostgREST caps
-- a plain select at max-rows, so counting the rungs client-side would silently
-- under-report the moment the board outgrows one page - and an under-reported
-- ladder looks exactly like a mode nobody is getting anywhere in.
--
-- Laps, not tiers. The thresholds are authored per track in the client
-- (tracks.ts -> survivalMedals) and this view has no business holding a second
-- copy of them; laps are the raw fact and the mapping stays in one place.
create or replace view v_survival_board as
select
  s.track_slug,
  coalesce(t.display_name, s.track_slug) as display_name,
  s.laps,
  count(*) as players,
  max(s.metres)::int as best_metres
from survival_scores s
left join track_targets t on t.track_slug = s.track_slug
group by 1, 2, 3
order by 1, 3;

revoke all on v_survival_board from anon, authenticated;
grant select on v_survival_board to service_role;

comment on view v_survival_board is
  'survival_scores folded to one row per track per lap count: how many players '
  'hold a best that reached that lap, and the furthest any of them went. laps is '
  '0-BASED as stored - the client adds one (lapReached) before matching it '
  'against the authored ladder.';
