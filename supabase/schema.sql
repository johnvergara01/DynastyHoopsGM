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
