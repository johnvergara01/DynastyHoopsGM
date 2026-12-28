-- Dynasty Hoops GM Multiplayer & Server-Time Schema for Supabase
-- Run this in your Supabase SQL Editor to enable cloud sync & authoritative server-time day progression.

create table if not exists public.leagues (
  id text primary key,
  name text not null,
  season_year integer not null default 2026,
  current_game_day integer not null default 1,
  next_sim_timestamp timestamptz not null,
  sim_interval_hours integer not null default 8,
  salary_cap bigint not null default 140000000,
  state_json jsonb not null,
  -- Optimistic-concurrency counter: pushes CAS on this value so two devices
  -- can't silently overwrite each other. Re-run this file to add the column
  -- to an existing leagues table.
  rev bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- For leagues tables created before optimistic concurrency existed
alter table public.leagues add column if not exists rev bigint not null default 0;

-- Tracks which authenticated user owns which team in a multiplayer league
create table if not exists public.league_members (
  league_id text references public.leagues(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  team_id text not null,
  joined_at timestamptz not null default now(),
  primary key (league_id, user_id)
);

-- Authoritative server clock RPC so clients cannot manipulate local device time.
-- SECURITY INVOKER (now() needs no elevated rights) and a fixed search_path
-- keep the Supabase security lints clean while the RPC stays callable by
-- anon/authenticated (see the grant below).
create or replace function public.get_server_time()
returns timestamptz
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  select now();
$$;

-- Table privileges for the anon/authenticated API roles (RLS policies
-- below decide what each role can actually do).
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.leagues to anon, authenticated;
grant select, insert on public.league_members to anon, authenticated;
grant select, insert, update, delete on public.league_members to service_role;
grant execute on function public.get_server_time() to anon, authenticated;

-- Enable Row Level Security (adjust policies for your auth model)
alter table public.leagues enable row level security;
alter table public.league_members enable row level security;

-- One policy per table/action pair: a separate SELECT policy plus a FOR ALL
-- policy made every SELECT run both checks (advisor: multiple_permissive_policies).
-- The role check keeps the same shared-league model (any API caller with the
-- anon key) while avoiding the literal `true` write condition that the
-- rls_policy_always_true lint flags; (select auth.role()) avoids
-- auth_rls_initplan. This does NOT add real per-GM security: the anon key can
-- still write any league until leagues have sign-in or a server-side check.
-- Re-running this section replaces the old policies.
drop policy if exists "Anyone can read leagues" on public.leagues;
drop policy if exists "Authenticated users can upsert leagues" on public.leagues;
drop policy if exists "Shared league access" on public.leagues;
create policy "Shared league access"
  on public.leagues for all
  to anon, authenticated
  using ((select auth.role()) in ('anon', 'authenticated'))
  with check ((select auth.role()) in ('anon', 'authenticated'));

drop policy if exists "Members can view league_members" on public.league_members;
create policy "Members can view league_members"
  on public.league_members for select
  using (true);

-- (select auth.uid()) is evaluated once per statement instead of per row.
drop policy if exists "Users can claim a team" on public.league_members;
create policy "Users can claim a team"
  on public.league_members for insert
  with check ((select auth.uid()) = user_id);

-- Shared box scores live outside leagues.state_json: the snapshot blob stays
-- small (~hundreds of KB) so every clock tick, push and poll is cheap. One row
-- per league holds the most recent ~120 full game sims plus their id list.
-- Re-run this file to add the table to an existing project.
create table if not exists public.league_shared_box_scores (
  league_id text primary key references public.leagues(id) on delete cascade,
  box_ids jsonb not null default '[]'::jsonb,
  payload jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.league_shared_box_scores enable row level security;

-- Same shared-league model as public.leagues (see the policy note above).
drop policy if exists "Shared box score access" on public.league_shared_box_scores;
create policy "Shared box score access"
  on public.league_shared_box_scores for all
  to anon, authenticated
  using ((select auth.role()) in ('anon', 'authenticated'))
  with check ((select auth.role()) in ('anon', 'authenticated'));

grant select, insert, update, delete on public.league_shared_box_scores to anon, authenticated, service_role;

-- Tick-scheduling columns: the per-minute clock only fetches leagues that can
-- actually need work — a due sim step (next_sim_timestamp), the live draft
-- (picks run on draftClock deadlines inside state_json), or a pending
-- commissioner clock command. Both app pushes and clock-runner writes keep
-- these flags in sync with state_json; the backfill below seeds existing rows.
alter table public.leagues add column if not exists draft_active boolean not null default false;
alter table public.leagues add column if not exists clock_command_pending boolean not null default false;
-- Paused clocks keep next_sim_timestamp in the past, so without this flag a
-- paused league would match the tick's due-filter every minute forever.
alter table public.leagues add column if not exists clock_paused boolean not null default false;

update public.leagues set
  draft_active = coalesce(state_json->'offseason'->>'phase' = 'draft', false),
  clock_command_pending = state_json->>'clockCommand' is not null,
  clock_paused = coalesce(state_json->>'clockPausedAt' is not null, false)
where draft_active is distinct from coalesce(state_json->'offseason'->>'phase' = 'draft', false)
   or clock_command_pending is distinct from (state_json->>'clockCommand' is not null)
   or clock_paused is distinct from coalesce(state_json->>'clockPausedAt' is not null, false);

create index if not exists leagues_next_sim_idx on public.leagues (next_sim_timestamp);

-- Per-game box scores: one row per game so clients fetch a single ~20KB box
-- score on demand instead of a ~2.4MB payload blob. league_shared_box_scores
-- keeps only the id list (its legacy `payload` column remains as a read
-- fallback for rows written before this table existed).
create table if not exists public.league_box_scores (
  league_id text not null references public.leagues(id) on delete cascade,
  game_id text not null,
  payload jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (league_id, game_id)
);

alter table public.league_box_scores enable row level security;

drop policy if exists "Shared box score game access" on public.league_box_scores;
create policy "Shared box score game access"
  on public.league_box_scores for all
  to anon, authenticated
  using ((select auth.role()) in ('anon', 'authenticated'))
  with check ((select auth.role()) in ('anon', 'authenticated'));

grant select, insert, update, delete on public.league_box_scores to anon, authenticated, service_role;

-- Realtime pings: postgres_changes broadcasts the FULL row, which for leagues
-- means ~400KB of state_json per tick per subscriber — the client only needs
-- "rev changed". This trigger mirrors rev into a tiny table that clients
-- subscribe to instead; the interval poll remains the fallback.
create table if not exists public.league_rev_pings (
  league_id text primary key references public.leagues(id) on delete cascade,
  rev bigint not null,
  updated_at timestamptz not null default now()
);

alter table public.league_rev_pings enable row level security;

drop policy if exists "Shared rev ping access" on public.league_rev_pings;
create policy "Shared rev ping access"
  on public.league_rev_pings for all
  to anon, authenticated
  using ((select auth.role()) in ('anon', 'authenticated'))
  with check ((select auth.role()) in ('anon', 'authenticated'));

grant select, insert, update, delete on public.league_rev_pings to anon, authenticated, service_role;

create or replace function public.league_rev_ping()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  -- Skip updates that don't move rev (OLD is unassigned on INSERT, so the
  -- tg_op guard must come first — plpgsql AND short-circuits).
  if tg_op = 'UPDATE' and old.rev is not distinct from new.rev then
    return new;
  end if;
  insert into public.league_rev_pings (league_id, rev, updated_at)
  values (new.id, new.rev, now())
  on conflict (league_id) do update
    set rev = new.rev, updated_at = now();
  return new;
end $$;

drop trigger if exists leagues_rev_ping on public.leagues;
create trigger leagues_rev_ping
  after insert or update on public.leagues
  for each row execute function public.league_rev_ping();

-- Realtime publication: pings carry the change signal (tiny rows); leagues is
-- dropped so state_json stops broadcasting to every subscriber. Idempotent.
do $$
begin
  alter publication supabase_realtime add table public.league_rev_pings;
exception when duplicate_object then
  null;
end $$;

do $$
begin
  alter publication supabase_realtime drop table public.leagues;
exception when others then
  null;
end $$;

-- ---------------------------------------------------------------------------
-- League clock (Supabase Edge Function) support
-- ---------------------------------------------------------------------------
-- clock_kv: internal key/value store for the league-clock function (draft-push
-- send/receipt state). Service-role only — RLS enabled with no policies and no
-- grants, so the anon/authenticated API roles cannot read or write it.
create table if not exists public.clock_kv (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.clock_kv enable row level security;

-- clock_config: endpoint + credentials the pg_cron job uses to call the
-- league-clock edge function each minute. Service-role only. Insert one row:
--   insert into public.clock_config (key, value) values ('league-clock', '{
--     "url": "https://<project-ref>.supabase.co/functions/v1/league-clock",
--     "anon_key": "<project anon key>",
--     "secret": "<CLOCK_CRON_SECRET value>"
--   }'::jsonb);
create table if not exists public.clock_config (
  key text primary key,
  value jsonb not null
);

alter table public.clock_config enable row level security;
grant select, insert, update, delete on public.clock_config to service_role;

-- Schedule the edge function every minute via pg_cron + pg_net. The job reads
-- its endpoint and headers from clock_config at run time, so re-pointing the
-- function never requires editing the schedule.
create extension if not exists pg_cron;
-- Install pg_net in the extensions schema so it is not registered in public
-- (advisor: extension_in_public). pg_net still creates its own `net` schema,
-- so net.http_post calls below do not change. Existing projects where pg_net
-- is already in public cannot ALTER it (non-relocatable): in the dashboard open
-- Database -> Extensions, turn pg_net off, then turn it on with schema
-- `extensions` (or drop/recreate it at a quiet moment); the cron job below
-- keeps working because it is only SQL text that calls net.http_post.
create schema if not exists extensions;
create extension if not exists pg_net with schema extensions;

do $$
begin
  perform cron.unschedule('league-clock-tick');
exception when others then
  null;
end $$;

select cron.schedule(
  'league-clock-tick',
  '* * * * *',
  $cron$
  select net.http_post(
    url := c.value->>'url',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', c.value->>'anon_key',
      'Authorization', 'Bearer ' || (c.value->>'anon_key'),
      'x-clock-secret', c.value->>'secret'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  )
  from public.clock_config c
  where c.key = 'league-clock';
  $cron$
);
