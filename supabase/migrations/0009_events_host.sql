-- Every event so far is missing the one dimension the numbers need most: WHERE
-- the session ran. A lap driven on crazygames.com, a lap on itch and a lap on
-- localhost while developing all land in the same table looking identical, so
-- every funnel is a mix of players and of the developer reloading the page.
--
-- Backfilling is impossible - the information was never sent. Rows from before
-- this migration keep host = null, which is why the views below say "unknown"
-- rather than pretending they were production traffic.
alter table events add column if not exists host text;

create index if not exists events_host_created_idx on events (host, created_at);

-- Same insert-only posture as 0004; host is bounded like the other free text.
drop policy if exists events_insert on events;
create policy events_insert on events for insert to anon, authenticated
  with check (
    char_length(event) <= 32
    and (track_slug is null or char_length(track_slug) <= 64)
    and char_length(user_id) <= 80
    and (host is null or char_length(host) <= 120)
  );

-- Where a session ran, in the terms you actually care about. The game runs in an
-- iframe on the portals, so this is the frame's own host (their CDN), not the
-- page around it - which is still enough to tell the three apart.
create or replace view v_sessions_by_source as
select
  case
    when host is null then 'unknown (pre-0009)'
    when host in ('localhost', '127.0.0.1') then 'dev'
    when host like '%itch.zone%' or host like '%itch.io%' then 'itch'
    when host like '%crazygames%' then 'crazygames'
    when host like '%github.io%' then 'github pages'
    else host
  end as source,
  created_at::date as day,
  count(distinct session_id) as sessions,
  count(distinct user_id) as players,
  count(*) filter (where event = 'race_start') as races_started,
  count(*) filter (where event = 'lap_finish') as laps_finished
from events
group by 1, 2
order by 2 desc, sessions desc;

revoke all on v_sessions_by_source from anon, authenticated;
grant select on v_sessions_by_source to service_role;
