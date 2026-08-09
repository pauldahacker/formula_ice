# Metrics: every query, and how to read it

A catalogue of things you can paste into the **Supabase SQL editor**. Reads are
service-role only by design — the game can append to `events` and can never read
it back, so none of this is reachable from a browser.

## One-time setup

```bash
supabase db push
```

Applies `0007_metrics_views.sql`, `0008_track_targets.sql`,
`0009_events_host.sql`, `0010_events_device.sql`, `0011_trainer_gate_v2.sql`,
`0012_top_players.sql`, `0013_funnel_by_player.sql` and `0014_events_clean.sql`.
Or paste each file into the SQL editor, oldest first.

**0009 and 0010 must land before you ship a build that sends the new fields** —
PostgREST rejects an insert naming an unknown column (`400 PGRST204`), and
analytics is fire-and-forget, so the game would record nothing at all until the
migrations ran. Migrations first, then upload the build.

---

# 0. How much noise was dropped?

```sql
select * from v_noise_daily;
```

Since 0014 the funnel views read `v_events_clean`, which drops rows carrying no
`host` from after the moment clients started sending one — a crawler or a script
posting at the table looks exactly like that, and 702 such rows in 22 minutes on
7 August took a day's funnel from ~89% to 34.7%. This view is what they were.
Empty is the normal answer; a day with thousands is worth a support ticket.

# 1. Is anything being recorded?

Run this first whenever a number looks wrong. If the newest event is hours old,
nothing else on this page means anything.

```sql
select event, count(*) as rows, max(created_at) as newest
from events group by event order by newest desc;
```

---

# 2. Where do people stop? (the funnel)

```sql
select * from v_funnel_users_daily limit 14;
```

**Use this, not `v_funnel_daily`.** Opening a track is a full page load, and the
visit id only started surviving that navigation in the build shipped after
0013 — before it, every menu visit was a one-event session and the session funnel
was really comparing menu page loads against track page loads. This view groups
by player instead, so it measures a person's journey and works on every row
already collected.

Read it as three gaps, not one number:

| gap | what it means | what fixes it |
|---|---|---|
| `sessions` → `opened_track` | the landing page | landing players on a track instead of the menu |
| `opened_track` → `started_race` | the start screen | controls hint, loading time |
| `started_race` → `finished_lap` | the track itself | difficulty, a broken lap gate |

`pct_started_race` is your own read of CrazyGames' gameplay conversion, available
immediately instead of on their daily refresh.

Then find out *why* the ones who stopped at the menu stopped:

```sql
select * from v_menu_dwell where day >= date '2026-08-06';
```

A median of 0–3 seconds for `left from menu` means they were gone before the menu
meant anything — a thumbnail mismatch or a slow first frame, which only landing
in gameplay fixes. 5–15 seconds means they looked at the tiles and chose none,
which is a menu problem with a menu fix. The two diagnoses have opposite answers,
so run this before rebuilding anything.

For session-shaped questions — how long a visit lasted, laps per visit — use
`v_funnel_daily` and `v_sessions`, but only for days after the visit-id fix
shipped. Before that they count page loads.

# 3. Which of those are real players, not me?

```sql
select * from v_sessions_by_source where day > current_date - 8 order by day desc, sessions desc;
```

Buckets each session by host: `dev`, `itch`, `crazygames`, `github pages`. Rows
from before 0009 show as `unknown (pre-0009)` — those days mix development
reloads in with players and their absolute numbers are inflated.

# 4. Funnel for players only, ignoring dev traffic

```sql
select created_at::date as day,
       count(distinct session_id) as sessions,
       count(distinct session_id) filter (where event = 'view_track') as opened_track,
       count(distinct session_id) filter (where event = 'race_start')  as started_race,
       count(distinct session_id) filter (where event = 'lap_finish')  as finished_lap
from events
where host is not null and host not in ('localhost', '127.0.0.1')
group by 1 order by 1 desc limit 14;
```

Same shape as #2 with the noise removed. Only meaningful for days after 0009.

Until enough post-0009 data exists, the crude stand-in is a date cut at the
CrazyGames launch — it still contains your own dev sessions, but it drops the
itch and pre-launch history:

```sql
select * from v_funnel_daily where day >= date '2026-08-06';
```

Any query on this page takes the same treatment: add
`where created_at >= date '2026-08-06'` (events) or `where day >= …` (the daily
views).

---

# 5. Mobile or desktop?

```sql
select * from v_devices_daily where day > current_date - 8 order by day desc, sessions desc;
```

Sessions per day split into `touch` and `mouse` — the same split the game itself
uses to choose controls and layout, so the number matches what a player actually
got. `pct_drove` and `avg_laps_when_driving` are broken out per device, which is
the point: if touch sessions open the game and leave while mouse sessions drive,
the problem is the phone layout, not the game.

Rows from before 0010 read `unknown (pre-0010)`.

# 6. What window sizes does the layout actually meet?

```sql
select * from v_viewports;
```

Width buckets roughly follow the CSS breakpoints, plus a `short (<500)` height
flag — short embeds are where this HUD historically broke. Use it to decide which
sizes are worth testing, rather than guessing at breakpoints.

---

# 7. Which track is most popular?

```sql
select * from v_track_popularity;
```

Ordered by opens. Two things to look for: a track with many `opens` but low
`pct_open_to_start` (the preview sells better than the first corner), and a
`median_lap_ms` far from that track's ladder in `track_targets` (the medals are
authored for a different driver than the one actually playing).

# 8. Funnel for one track

```sql
select created_at::date as day,
       count(distinct session_id) filter (where event = 'view_track') as opened,
       count(distinct session_id) filter (where event = 'race_start') as started,
       count(distinct session_id) filter (where event = 'lap_finish') as finished
from events where track_slug = 'track2' group by 1 order by 1 desc limit 14;
```

Slugs: `track2`, `firstreal`, `track3`, `forkspike`, `bumpyride`.

---

# 9. Who gets past Professor Ice?

```sql
select display_name, players_started, players_finished_a_lap, pct_finished_a_lap,
       beat_trainer, pct_of_starters_beat_trainer, pct_of_finishers_beat_trainer,
       earned_a_medal, median_best_ms, trainer_ms
from v_trainer_gate order by players_started desc;
```

The most important numbers on this page. The leaderboard, the rival system and
the pre-race pick board are all locked behind the trainer time, so
`pct_of_starters_beat_trainer` is the share of players who ever see the
competitive half of the game.

Read the two percentages as different questions:

- `pct_of_starters_beat_trainer` — of everyone who pressed a key on that track.
  The honest gate number, and always the lower one.
- `pct_of_finishers_beat_trainer` — of those who completed at least one lap. This
  isolates the trainer TIME from the track's difficulty: a low number here means
  Professor Ice is too fast for the track, not that the track is too hard.

A `median_best_ms` **slower than `trainer_ms`** means the typical player never
beats the trainer there, whatever the percentages say. That's the clearest signal
a trainer lap needs re-recording.

`median_best_ms` is the median of each player's own best, one vote per player —
not the median lap, which the enthusiasts driving thirty laps would dominate.

# 10. Does clearing the gate keep people playing?

```sql
select beat_trainer, count(*) as players, round(avg(laps), 1) as avg_laps
from v_player_progress group by beat_trainer;
```

If players who beat the trainer drive far more laps, the gate is working as
motivation. If the two rows look alike, it's just a wall.

# 11. Your most engaged players

```sql
select player, laps, tracks_played, tracks_cleared, tracks_with_a_medal,
       first_seen, last_seen
from v_top_players order by last_seen desc limit 20;
```

Most recently active first — who is playing *now*, which is what you want while
watching a launch. Swap the last line for the other two readings:

```sql
order by laps desc limit 20        -- the most engaged players overall
order by first_seen desc limit 20  -- newest arrivals, however much they played
```

Names come from the same `players` table the leaderboards read, joined on the
guest id. `(no name yet)` means that player has never had a score submitted, so
there is no name on record — worth noticing rather than hiding, since they drove
laps without ever landing on a board.

Add `user_id` to the select when you need to look one of them up in `events`.

# 12. Medal spread on one track

```sql
select best_medal, count(*) as players
from v_player_progress where track_slug = 'track2'
group by best_medal order by count(*) desc;
```

`null` means they finished a lap but never reached bronze.

---

# 13. Do they come back? (D1 retention)

```sql
select * from v_retention_d1 limit 14;
```

By cohort day: new players, how many returned the next day, and the percentage.
CrazyGames considers 10–15% strong. Today's row is always 0 — its D1 window
hasn't happened yet.

# 14. How long do they actually play? (the CrazyGames number)

```sql
select * from v_playtime_daily;
```

`avg_s` is the only figure here comparable to CrazyGames' **"average time played
per play, excluding time away from the game"**, the one their best games hold
around 10 minutes. The client clock runs only between `gameplayStart` and
`gameplayStop` — the same pair the SDK is told about — and stops whenever the
page is hidden. Menu time, pauses and tabbed-away minutes are all out.

`active_ms` is cumulative and rides on every event, so a page reports its total
even when `session_end` never fires.

A play is a VISIT, not a page. Opening a track navigates, and the clock lives in
memory, so it restarts at 0 on each load - since 0019 `v_plays` segments a session
wherever the counter drops and sums the pages. `avg_pages` is how many loads a
typical visit takes; before that fix the daily average read a third short.

Since 0018 there are two clocks, because "excluding time away from the game" is
ambiguous and a player reading the track list has not gone anywhere:

| column | counts | ignores |
|---|---|---|
| `avg_s` | driving only | menu, pauses, loading, tabbed-away |
| `avg_visible_s` | every visible second | tabbed-away only |

CrazyGames' published figure should sit between them. Whichever it tracks, the
gap between the two is how much of a visit is spent not driving - which is its own
answer to "is the menu costing me playtime?". `avg_s_all_plays` is the strict
clock over every play including menu bounces, kept as the honest denominator.

Do not aim at `avg_driving_session_s` (§15) — it is first-event-to-last-event and
counts every idle minute, so it flatters this number badly.

# 15. How long is a session, really?

```sql
select date(started_at) as day,
       count(*) as sessions,
       round(avg(duration_s)) as avg_s,
       percentile_cont(0.5) within group (order by duration_s)::int as median_s,
       max(duration_s) as longest_s
from v_sessions where races_started > 0 group by 1 order by 1 desc limit 14;
```

Median matters more than average here — one long session skews the mean badly at
these volumes.

# 16. Look at a single session

```sql
select * from v_sessions order by started_at desc limit 20;
```

Then, for one of them:

```sql
select created_at, event, track_slug, time_ms from events
where session_id = '<paste session_id>' order by created_at;
```

The literal sequence of what a player did. Worth doing a few times — it catches
things no aggregate shows.

---

# What these numbers cannot tell you

- **`v_sessions` duration is first-event-to-last-event**, so five minutes of
  driving then ten idle ones reads as five. Since 0016, `v_playtime_daily`
  measures the real thing; the session views are kept for visit-shaped questions.
- **Sessions before the visit-id fix are page loads, not visits.** Picking a track
  navigates, and the old per-load id split one visit into two sessions. Anything
  session-shaped from those days undercounts visits and overcounts bounces; the
  player-keyed views (`v_funnel_users_daily`, `v_trainer_gate`, `v_top_players`)
  were never affected.
- **Day buckets are UTC; the dashboard's clock times are Paris.** Every `day` /
  `cohort_day` here comes from `created_at::date`, so a session between midnight
  and 02:00 Paris counts against the previous day. metrics.html renders individual
  timestamps in `Europe/Paris`, so a row can read `01:30` while sitting in the
  previous day's bucket. About 3.8% of events fall in that window.
- **Rows before 0009 have no `host`**, and rows before 0010 no `device` or
  viewport. Those days mix dev reloads with players and can't be split by device.
- **Inserts are fire-and-forget** and ad blockers eat some. Totals are a floor;
  prefer ratios.
- **A "player" is a guest id in localStorage.** Cleared storage, another browser
  or a private window each look like a new person, so retention reads low.
- **Impressions, CTR and rating live only in the CrazyGames dashboard** — they
  happen before your code runs.

# Maintenance

`track_targets` (0008) mirrors numbers that live in the game's assets:
[src/tracks.ts](../src/tracks.ts) for the medal ladders and `public/tutors/*.json`
for the trainer times. The game never reads this table, so re-recording a trainer
lap or retuning a ladder means editing it by hand — otherwise #7 and #10 quietly
compare against the old targets.

Adding a track means adding a row:

```sql
insert into track_targets values ('<slug>', '<name>', <trainer_ms>, <bronze>, <silver>, <gold>, <ice>)
on conflict (track_slug) do update set
  display_name = excluded.display_name, trainer_ms = excluded.trainer_ms,
  bronze_ms = excluded.bronze_ms, silver_ms = excluded.silver_ms,
  gold_ms = excluded.gold_ms, ice_ms = excluded.ice_ms;
```
