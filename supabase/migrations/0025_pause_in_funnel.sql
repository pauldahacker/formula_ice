-- Does anyone open the pause menu?
--
-- Pause is the only door to the rest of the game. The full leaderboard, the rival
-- picker and the way to another track all live behind it, so a player who never
-- opens it plays one map against nobody and leaves. That is the suspicion this
-- column is here to confirm or kill: 87% of players never left the track they
-- landed on, and if the pause-open rate is of the same order, the tile in the
-- pause panel is not the fix - being findable is.
--
-- Appended to the funnel rather than given its own view, because the question is
-- a share of the same denominator the rest of the funnel uses: of the people who
-- showed up that day, how many got this far.
--
-- The new columns go at the END of the select list on purpose. CREATE OR REPLACE
-- VIEW may add columns but may not reorder, rename or retype the existing ones,
-- so appending is what lets this run as a replace instead of a drop - which would
-- take v_funnel_users_daily's grants with it.
create or replace view v_funnel_users_daily as
with per_user_day as (
  select
    user_id,
    created_at::date as day,
    bool_or(event = 'view_home') as saw_menu,
    bool_or(event = 'view_track') as opened_track,
    bool_or(event = 'race_start') as started_race,
    bool_or(event = 'lap_finish') as finished_lap,
    bool_or(event = 'pause_open') as opened_pause
  from events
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
  -- Players who only ever saw the menu that day. The honest version of the number
  -- the session funnel was wrongly reporting.
  count(*) filter (where saw_menu and not opened_track) as left_from_menu,
  -- Appended (see above). Counted against everyone who showed up, not against the
  -- ones who started a race: a player who opens pause on the start screen has
  -- still found it, and finding it is what this measures.
  count(*) filter (where opened_pause) as opened_pause,
  round(100.0 * count(*) filter (where opened_pause) / nullif(count(*), 0), 1) as pct_opened_pause
from per_user_day
group by day
order by day desc;

-- Unchanged by this migration, but a replace does not carry grants forward on its
-- own if the view were ever dropped and recreated by hand - restated so the
-- permissions are wherever the view is.
revoke all on v_funnel_users_daily from anon, authenticated;
grant select on v_funnel_users_daily to service_role;
