-- Survival's board. Its own table, deliberately.
--
-- `scores` is time-shaped in three ways that survival breaks: time_ms carries a
-- `> 0` check and an ASCENDING index because lower wins, there is a ghost_id FK
-- (survival records no ghost - a run is not a lap and there is nothing to race
-- against), and every view built on it - top_players, track_targets, the metrics
-- dashboard - reads the whole table with no notion of a mode. A `mode` column
-- would mean auditing all of them for a `where mode = 'trial'` and living with
-- the ones that were missed silently mixing metres into a time distribution.
--
-- SCORED ON METRES, LADDERED ON LAPS. Distance is the finer-grained of the two -
-- two runs that died on lap three are still separated by how far into it they
-- got - so it decides the board, exactly as it decides the local best
-- (src/data/survivalrecords.ts). Laps ride along because the medal ladder is
-- laps (src/data/survivalmedals.ts) and a row that could not say which rung it
-- reached would make the board and the medals disagree on the same run.
--
-- laps is stored 0-BASED, the way SurvivalState.lap and SurvivalBest.laps are.
-- The client adds one for display (lapReached). Storing the displayed number
-- here would put the +1 in two places and guarantee they drift.

create table if not exists survival_scores (
  track_slug text not null references tracks(slug),
  track_version int not null,
  user_id text not null,
  metres integer not null check (metres > 0),
  laps integer not null default 0 check (laps >= 0),
  verified boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (track_slug, track_version, user_id)
);

-- DESCENDING, which is the whole difference from scores_board_idx: the top of
-- this board is the largest metres, not the smallest time.
create index if not exists survival_scores_board_idx
  on survival_scores (track_slug, track_version, metres desc);

-- Display names live in `players`, one row per person across every board, and
-- the client reads them through a PostgREST embed (players(display_name)). That
-- embed needs a real foreign key to resolve, which is also what keeps a rename
-- from having to touch this table at all.
alter table survival_scores
  drop constraint if exists survival_scores_user_fk;
alter table survival_scores
  add constraint survival_scores_user_fk
  foreign key (user_id) references players(user_id) on delete cascade;

-- Public read, same as the time-trial board: a leaderboard is public competition
-- data. Writes are the submit-survival edge function's job (service role,
-- bypasses RLS) so an anon client can never post an unvalidated run.
alter table survival_scores enable row level security;
drop policy if exists survival_scores_read on survival_scores;
create policy survival_scores_read on survival_scores for select using (true);

-- Named explicitly, so reads work with "automatically expose new tables" off.
-- Rows are still gated by the policy above.
grant select on survival_scores to anon, authenticated;
grant all on survival_scores to service_role;
