-- Register forkspike (Try Not To Drift 2) so submit-score accepts runs on it.
insert into tracks (slug, name) values ('forkspike', 'Try Not To Drift 2')
on conflict (slug) do nothing;

-- Backfill bumpyride, which was inserted straight into the live database and so
-- existed nowhere in this folder: a database rebuilt from these migrations came
-- up without it, and every run on that track would have 404'd as an unknown one.
insert into tracks (slug, name) values ('bumpyride', 'Bumpy Slide')
on conflict (slug) do nothing;

-- The names here are labels for whoever reads the database - the game renders
-- its own from TRACKS in src/tracks.ts - but three of them were the working
-- titles the maps shipped under and no longer match what a player is told they
-- are playing, which makes every support question harder than it needs to be.
update tracks set name = 'Icy Corners' where slug = 'firstreal';
update tracks set name = 'Cold Cuts' where slug = 'track3';
update tracks set name = 'Bumpy Slide' where slug = 'bumpyride';
