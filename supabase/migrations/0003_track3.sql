-- Register track3 (Cold Knots) so submit-score accepts runs on it.
insert into tracks (slug, name) values ('track3', 'Cold Knots')
on conflict (slug) do nothing;
