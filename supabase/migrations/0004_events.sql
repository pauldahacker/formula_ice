-- Minimal funnel analytics: page views, race starts, lap finishes. Anonymous
-- (guest id only, same identity string as scores), insert-only from clients -
-- reads happen in the dashboard / SQL editor with the service role.

create table if not exists events (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  session_id uuid not null,
  user_id text not null,
  event text not null,
  track_slug text,
  time_ms int
);

-- Query pattern is per-event funnels over time windows.
create index if not exists events_event_created_idx on events (event, created_at);

alter table events enable row level security;

-- Anyone may append (anon key), nobody may read/change through the API.
drop policy if exists events_insert on events;
create policy events_insert on events for insert to anon, authenticated
  with check (
    char_length(event) <= 32
    and (track_slug is null or char_length(track_slug) <= 64)
    and char_length(user_id) <= 80
  );
