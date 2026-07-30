-- 0004 enabled RLS + the insert policy but forgot the table privileges this
-- project always grants explicitly (see the note in 0001). The identity column
-- also draws from a sequence, which inserters need usage on.

grant insert on events to anon, authenticated;
grant usage on sequence events_id_seq to anon, authenticated;
grant all on events to service_role;
grant usage, select on sequence events_id_seq to service_role;
