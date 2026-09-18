-- Grand Prix's ladder, on the server: one row per player, holding where they
-- stand NOW. This is what the menu's rank board reads - the players holding the
-- same rank as you, by icicles (src/net/gpboard.ts, src/ui/rankboard.ts).
--
-- Until this migration the ladder lived only in each player's localStorage
-- (src/data/racemode.ts), so there was nobody else's number to show. It still
-- lives there: the local ladder is the one the game plays from, and this table
-- is a published copy of it, written by the submit-gp edge function after each
-- race. Nothing in the game READS its own row back, so a blocked network or a
-- rejected submit costs a player their place on the board and nothing else.
--
-- A parallel stack, like survival's (0041): its own table, its own function, no
-- write path shared with `scores`. Removing it is dropping this table.
--
-- NOT A RECORD, A STANDING. `scores` and `survival_scores` keep a best and only
-- ever improve; this row goes down as well as up, because icicles do. So there
-- is no "keep the better one" rule here - the function takes the new value if
-- it is PLAUSIBLE, and that check is the whole of the defence:
--
--   THERE IS NOTHING TO VERIFY A CLAIM AGAINST. A time-trial score arrives with
--   its ghost and can be re-simulated; a rating is just a number the client
--   says it has. What the function can bound is how FAST it moves: a race pays
--   at most 260 (an 80 win, the 120 margin cap and the 60 of the pull toward
--   pace, src/sim/racepace.ts) and takes at least ~40s, so a row may move 260
--   per race claimed, and may claim
--   one race per 30s since it was last written. A forged climb is therefore no
--   faster than a played one. It is still forgeable by anyone patient - say so
--   wherever this board is presented as more than it is.
--
-- `tier` is the rank HELD (src/sim/raceladder.ts heldRank), which is not always
-- the one the icicles alone would give: a rank is kept until 30 under its line.
-- Stored, because the board is "players of your rank" and that is the rank the
-- player sees on their own tile. The function checks it is one the icicles allow.
create table if not exists gp_ladder (
  user_id text primary key,
  icicles integer not null check (icicles between 0 and 1000),
  tier smallint not null check (tier between 0 and 4),
  races integer not null default 0 check (races >= 0),
  verified boolean not null default false,
  -- true: placed here by their time-trial pace and never raced Grand Prix (see below).
  seeded boolean not null default false,
  -- Where this player's ladder STARTED: 200 for a newcomer, their seed for a veteran, who
  -- begins Grand Prix at the rank their time-trial pace earned (src/net/gpboard.ts
  -- adoptSeed). submit-gp measures "how far could they have come" from here; it is never
  -- overwritten once the row is earned, or a veteran at 870 after one race reads as forged.
  start_icicles integer not null default 200 check (start_icicles between 0 and 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- The board's one query: a rank, best first. user_id breaks ties so a page
-- boundary is stable (0041 has the story of a name appearing on two pages).
-- `seeded` before user_id: level on icicles, a standing somebody earned comes first.
create index if not exists gp_ladder_board_idx on gp_ladder (tier, icicles desc, seeded, user_id);

-- The name comes from `players`, as on every other board, so a rename lands here too.
alter table gp_ladder drop constraint if exists gp_ladder_user_fk;
alter table gp_ladder
  add constraint gp_ladder_user_fk foreign key (user_id) references players(user_id) on delete cascade;

-- Read by anyone, written only by the function (service role). Same posture as 0041.
alter table gp_ladder enable row level security;
drop policy if exists gp_ladder_read on gp_ladder;
create policy gp_ladder_read on gp_ladder for select using (true);
grant select on gp_ladder to anon, authenticated;
grant all on gp_ladder to service_role;

-- EVERY TIME-TRIAL PLAYER HAS A RANK (Paul, 2026-09-18). The cubes you race in
-- Grand Prix are laps off the time-trial board, under their drivers' names - and
-- without this none of those names could ever appear on the rank board, which
-- would also have opened empty: "Nobody here yet" in every rank on launch day.
--
-- The rank is not invented. The ladder's scale IS the board: a rate of 0.70 means
-- "the laps 70% of the board are slower than" (src/sim/raceladder.ts), so a player
-- faster than 70% of the board is a 700-icicle Glacier by definition. Pace is
-- 1 - percent_rank of their best lap on each ACTIVE track at its CURRENT version,
-- averaged over the tracks they have a time on. NOT capped at the ladder's 980
-- ceiling: the top 2% of the board is ~120 players who would all tie there, a wall
-- of identical rows over the Blizzard board. To 1000 they keep their order, and
-- nothing earned can pass them - the fastest drivers in the game head its top rank.
--
-- `seeded` says which rows these are, for two reasons. The game can show them as
-- what they are - placed, not earned - rather than pass them off as Grand Prix
-- results. And a veteran STARTS Grand Prix at their seed (the game adopts it on a
-- first visit), so they are never in two places - Snowflake on their own tile and
-- Glacier on the board - and are spared ten races of walkovers. submit-gp measures
-- their first standings from `start_icicles`, not from 200. Their earned row then
-- replaces the seed for good: this function never touches a row that is not seeded.
--
-- DELIBERATELY NOT A TRIGGER ON `scores`, and submit-score is not touched. That
-- is the write path guarding a year of time-trial records, and no fault in a
-- rank board may ever be able to fail a score submit. So this is a function:
-- run once here, and again whenever wanted - by hand, or on a schedule
-- (`select cron.schedule('gp-seed', '17 4 * * *', 'select gp_seed_from_time_trial()')`
-- where pg_cron is enabled). Seeds are as fresh as its last run, which is enough:
-- they say roughly where someone drives, not what they did this morning.
create or replace function gp_seed_from_time_trial() returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  with lap as (
    select s.user_id,
           1 - percent_rank() over (partition by s.track_slug order by s.time_ms) as pace
    from scores s
    join tracks t on t.slug = s.track_slug and t.active and t.version = s.track_version
  ),
  pace as (
    select user_id, least(1000, greatest(0, round(avg(pace) * 1000)))::int as icicles
    from lap group by user_id
  )
  insert into gp_ladder (user_id, icicles, start_icicles, tier, races, seeded, updated_at)
  select p.user_id, p.icicles, p.icicles,
         case when p.icicles >= 850 then 4 when p.icicles >= 700 then 3
              when p.icicles >= 500 then 2 when p.icicles >= 300 then 1 else 0 end,
         0, true, now()
  from pace p
  join players pl on pl.user_id = p.user_id -- the board's names, and gp_ladder's foreign key
  on conflict (user_id) do update
    set icicles = excluded.icicles, start_icicles = excluded.start_icicles, tier = excluded.tier, updated_at = excluded.updated_at
    where gp_ladder.seeded; -- never a row somebody earned
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function gp_seed_from_time_trial() from public, anon, authenticated;
grant execute on function gp_seed_from_time_trial() to service_role;

select gp_seed_from_time_trial();

