-- Register track6 (Snow Splits) so submit-score accepts runs on it.
--
-- Not optional, and it fails quietly if forgotten: submit-score looks the slug up
-- in `tracks` with active = true before it will write anything, so an unregistered
-- map plays perfectly and then throws every lap away. No score, no ghost, no
-- board, and nothing on screen to say why - the same trap 0006 had to backfill
-- bumpyride out of.
--
-- The name here is a label for whoever reads the database; the game renders its
-- own from TRACKS in src/tracks.ts. Keep the two in step anyway - a support
-- question that has to be translated between them is a support question twice.
insert into tracks (slug, name) values ('track6', 'Snow Splits')
on conflict (slug) do nothing;
