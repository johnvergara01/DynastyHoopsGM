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

-- Authoritative server clock RPC so clients cannot manipulate local device time
create or replace function public.get_server_time()
returns timestamptz
language sql
stable
security definer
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

create policy "Anyone can read leagues"
  on public.leagues for select
  using (true);

create policy "Authenticated users can upsert leagues"
  on public.leagues for all
  using (auth.role() = 'authenticated' or auth.role() = 'anon')
  with check (auth.role() = 'authenticated' or auth.role() = 'anon');

create policy "Members can view league_members"
  on public.league_members for select
  using (true);

create policy "Users can claim a team"
  on public.league_members for insert
  with check (auth.uid() = user_id);
