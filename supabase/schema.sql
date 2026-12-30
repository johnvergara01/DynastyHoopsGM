-- Dynasty Hoops GM Multiplayer Security Schema for Supabase
-- Run this in your Supabase SQL Editor to enable cloud sync, authoritative
-- server-time day progression and member-gated league access.
--
-- Access model (SUPABASE_SECURITY_PLAN.md):
--  * Every install signs in anonymously; auth.uid() identifies the user.
--  * league_members is the only source of access. Only the league-admin Edge
--    Function (service role) creates leagues, memberships and roles.
--  * RLS policies allow authenticated members only; anon gets no league rows.
--  * league_secrets (password hashes), league_join_attempts and service_config
--    are service-role only.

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
  -- 0 = legacy pre-lock league (predictable id, bounded rejoin window);
  -- 1 = created through league-admin with a random invite code.
  security_version integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- For leagues tables created before optimistic concurrency / security version existed
alter table public.leagues add column if not exists rev bigint not null default 0;
alter table public.leagues add column if not exists security_version integer not null default 0;

-- Tracks which authenticated user can access which league. Membership is
-- access-level; team ownership stays in state_json (gm_id records the local GM
-- id for legacy mapping and member lists).
create table if not exists public.league_members (
  league_id text references public.leagues(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  team_id text,
  gm_id text,
  role text not null default 'member' check (role in ('commissioner', 'member')),
  joined_at timestamptz not null default now(),
  -- null = active; set when a commissioner removes a member (blocks rejoin).
  removed_at timestamptz,
  primary key (league_id, user_id)
);
alter table public.league_members alter column team_id drop not null;
alter table public.league_members add column if not exists gm_id text;
alter table public.league_members add column if not exists role text not null default 'member';
alter table public.league_members add column if not exists removed_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'league_members_role_check'
      and conrelid = 'public.league_members'::regclass
  ) then
    alter table public.league_members
      add constraint league_members_role_check check (role in ('commissioner', 'member'));
  end if;
end $$;

create index if not exists league_members_user_idx on public.league_members (user_id);

-- Optional league password hashes (bcrypt via pgcrypto). Service-role only.
create table if not exists public.league_secrets (
  league_id text primary key references public.leagues(id) on delete cascade,
  password_hash text not null,
  updated_at timestamptz not null default now()
);

-- Rate-limit counters (failed joins, league creations). Service-role only.
create table if not exists public.league_join_attempts (
  key text primary key,
  count integer not null default 0,
  window_start timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Idempotency keys for league creation (client retry token -> league id).
-- Service-role only; lets a retried create-league call return the same league
-- instead of creating a duplicate, and is cleaned up with the league.
create table if not exists public.league_creation_keys (
  token text primary key,
  -- No foreign key: the token is claimed just before the league row is
  -- created, so concurrent retries can resolve to the same league id.
  league_id text not null,
  created_at timestamptz not null default now()
);

-- Server-side configuration (for example the legacy rejoin deadline).
-- Service-role only.
create table if not exists public.service_config (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

-- Authoritative server clock RPC so clients cannot manipulate local device time.
-- SECURITY INVOKER (now() needs no elevated rights) and a fixed search_path
-- keep the Supabase security lints clean while the RPC stays callable by
-- anon/authenticated (single-player OffseasonTab calls it too).
create or replace function public.get_server_time()
returns timestamptz
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  select now();
$$;

-- pgcrypto lives in the extensions schema (avoids extension_in_public lint).
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- Membership helper used by RLS policies and Realtime. SECURITY DEFINER avoids
-- recursive RLS lookups on league_members; authenticated callers only.
create or replace function public.is_league_member(p_league_id text)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1
    from public.league_members m
    where m.league_id = p_league_id
      and m.user_id = auth.uid()
      and m.removed_at is null
  );
$$;

-- Server-side password check (bcrypt). Service-role only.
create or replace function public.verify_league_password(
  p_league_id text,
  p_password text
)
returns boolean
language sql
stable
security definer
set search_path = extensions, pg_catalog, public
as $$
  select coalesce(
    (
      select s.password_hash = extensions.crypt(p_password, s.password_hash)
      from public.league_secrets s
      where s.league_id = p_league_id
    ),
    false
  );
$$;

-- Transactional league creation: league row (security_version 1), creator
-- commissioner membership and optional password hash. Service-role only.
create or replace function public.create_league_tx(
  p_id text,
  p_name text,
  p_season_year integer,
  p_current_game_day integer,
  p_next_sim_timestamp timestamptz,
  p_sim_interval_hours integer,
  p_salary_cap bigint,
  p_state_json jsonb,
  p_draft_active boolean,
  p_clock_command_pending boolean,
  p_clock_paused boolean,
  p_gm_id text,
  p_user_id uuid,
  p_password text default null
)
returns void
language plpgsql
security definer
set search_path = extensions, pg_catalog, public
as $$
declare
  v_bytes integer;
begin
  if p_id is null or p_id !~ '^league-[A-Za-z0-9]{16,40}$' then
    raise exception 'invalid_input';
  end if;
  if p_name is null or length(p_name) = 0 or length(p_name) > 60 then
    raise exception 'invalid_input';
  end if;
  if p_gm_id is null or length(p_gm_id) = 0 or length(p_gm_id) > 80 then
    raise exception 'invalid_input';
  end if;
  if p_user_id is null then
    raise exception 'invalid_input';
  end if;
  if p_state_json is null or jsonb_typeof(p_state_json) <> 'object' then
    raise exception 'invalid_input';
  end if;
  v_bytes := octet_length(
    (
      case
        when p_state_json ? 'sharedBoxScores' then p_state_json - 'sharedBoxScores'
        else p_state_json
      end
    )::text
  );
  if v_bytes > 2097152 then
    raise exception 'state_too_large';
  end if;
  if p_password is not null and p_password <> '' then
    if octet_length(convert_to(p_password, 'UTF8')) < 8
       or octet_length(convert_to(p_password, 'UTF8')) > 72 then
      raise exception 'invalid_input';
    end if;
  end if;

  insert into public.leagues (
    id, name, season_year, current_game_day, next_sim_timestamp,
    sim_interval_hours, salary_cap, state_json, rev, security_version,
    draft_active, clock_command_pending, clock_paused
  ) values (
    p_id, p_name, coalesce(p_season_year, 2026), coalesce(p_current_game_day, 1),
    coalesce(p_next_sim_timestamp, now() + interval '8 hours'),
    coalesce(p_sim_interval_hours, 8), coalesce(p_salary_cap, 140000000),
    p_state_json, 0, 1,
    coalesce(p_draft_active, false), coalesce(p_clock_command_pending, false),
    coalesce(p_clock_paused, false)
  );

  insert into public.league_members (league_id, user_id, gm_id, role)
  values (p_id, p_user_id, p_gm_id, 'commissioner');

  if p_password is not null and p_password <> '' then
    insert into public.league_secrets (league_id, password_hash)
    values (p_id, extensions.crypt(p_password, extensions.gen_salt('bf', 10)));
  end if;
end $$;

-- Sets or clears a league password hash. Service-role only (the Edge Function
-- checks the caller's commissioner membership first).
create or replace function public.set_league_password_tx(
  p_league_id text,
  p_password text
)
returns void
language plpgsql
security definer
set search_path = extensions, pg_catalog, public
as $$
declare
  v_bytes integer;
begin
  if p_password is null or p_password = '' then
    delete from public.league_secrets where league_id = p_league_id;
    return;
  end if;
  v_bytes := octet_length(convert_to(p_password, 'UTF8'));
  if v_bytes < 8 or v_bytes > 72 then
    raise exception 'invalid_input';
  end if;
  insert into public.league_secrets (league_id, password_hash, updated_at)
  values (p_league_id, extensions.crypt(p_password, extensions.gen_salt('bf', 10)), now())
  on conflict (league_id) do update
    set password_hash = excluded.password_hash, updated_at = now();
end $$;

-- Atomic commissioner transfer: exactly one active commissioner after the call.
-- Locks the league row first (same order as join/remove) so concurrent
-- transfers cannot promote two commissioners. Mirrors the new commissioner's
-- GM id into state_json and bumps rev so every device agrees. A legacy member
-- with no gm_id must first backfill it through a join (backfill_member_gm_tx);
-- otherwise the transfer is rejected instead of guessing from team_id or
-- leaving the DB role and state_json out of sync.
create or replace function public.transfer_league_commissioner_tx(
  p_league_id text,
  p_new_user uuid
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_commissioners integer;
  v_new_gm text;
begin
  perform 1 from public.leagues where id = p_league_id for update;
  if not found then
    raise exception 'invalid_input';
  end if;
  select count(*) into v_commissioners
  from public.league_members
  where league_id = p_league_id
    and role = 'commissioner'
    and removed_at is null;
  if v_commissioners < 1 then
    raise exception 'invalid_input';
  end if;
  select gm_id into v_new_gm
  from public.league_members
  where league_id = p_league_id
    and user_id = p_new_user
    and removed_at is null
  for update;
  if not found then
    raise exception 'invalid_input';
  end if;
  if v_new_gm is null or v_new_gm = '' then
    raise exception 'invalid_input';
  end if;
  update public.league_members
    set role = 'member'
    where league_id = p_league_id and role = 'commissioner' and removed_at is null;
  update public.league_members
    set role = 'commissioner'
    where league_id = p_league_id and user_id = p_new_user and removed_at is null;
  update public.leagues
    set state_json = jsonb_set(
          coalesce(state_json, '{}'::jsonb),
          '{commissionerUserId}',
          to_jsonb(v_new_gm),
          true
        ),
        rev = rev + 1,
        updated_at = now()
    where id = p_league_id;
end $$;

-- Atomic member removal: keeps the membership row as a rejoin block, frees
-- the member's franchise (matched by their verified gm_id; ownerUserId null),
-- clears their push token and draft watchlist, and bumps rev so clients pull
-- the updated snapshot. Also repairs rows removed by the old edge function
-- (removed_at set but team still locked). Rechecks the last-commissioner rule
-- under the league lock. A legacy row with no gm_id never falls back to a
-- stored team_id: that id can be stale and point at another GM's team.
-- Service-role only.
create or replace function public.remove_league_member_tx(
  p_league_id text,
  p_user_id uuid
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_gm_id text;
  v_team_id text;
  v_removed timestamptz;
  v_role text;
  v_commissioners integer;
  v_state jsonb;
  v_team jsonb;
  v_out jsonb := '[]'::jsonb;
  v_changed boolean := false;
  v_match boolean;
  v_next_comm text;
  v_comm_changed boolean := false;
  v_desired jsonb;
begin
  select state_json into v_state
  from public.leagues
  where id = p_league_id
  for update;
  if not found then
    raise exception 'invalid_input';
  end if;
  select gm_id, team_id, removed_at, role
    into v_gm_id, v_team_id, v_removed, v_role
  from public.league_members
  where league_id = p_league_id and user_id = p_user_id
  for update;
  if not found then
    raise exception 'invalid_input';
  end if;
  if v_removed is null then
    if v_role = 'commissioner' then
      select count(*) into v_commissioners
      from public.league_members
      where league_id = p_league_id
        and role = 'commissioner'
        and removed_at is null;
      if v_commissioners <= 1 then
        raise exception 'invalid_input';
      end if;
    end if;
    update public.league_members
      set removed_at = now(), team_id = null
      where league_id = p_league_id and user_id = p_user_id;
  elsif v_team_id is not null then
    update public.league_members
      set team_id = null
      where league_id = p_league_id and user_id = p_user_id;
  end if;
  -- Normalize the mirror to the preferred active DB commissioner after any
  -- removal (active or repeat; commissioner or not). Only change it when it
  -- differs, so a stale mirror can never hide the real commissioner's controls.
  if v_state is not null then
    select gm_id into v_next_comm
    from public.league_members
    where league_id = p_league_id
      and role = 'commissioner'
      and removed_at is null
    order by (coalesce(gm_id, '') <> '') desc, joined_at asc
    limit 1;
    if found then
      v_desired := case
        when v_next_comm is not null and v_next_comm <> '' then to_jsonb(v_next_comm)
        else 'null'::jsonb
      end;
      if (v_state->'commissionerUserId') is distinct from v_desired then
        v_state := jsonb_set(v_state, '{commissionerUserId}', v_desired, true);
        v_comm_changed := true;
      end if;
    end if;
  end if;
  -- Team ownership is cleared only by the member's verified gm_id. A recorded
  -- membership team_id is informational and is never trusted for ownership
  -- (a stale value could point at another GM's team); a legacy null-gm member's
  -- stuck team is freed explicitly by the commissioner with release-team.
  if v_state is not null and jsonb_typeof(v_state->'teams') = 'array'
     and v_gm_id is not null and v_gm_id <> '' then
    for v_team in select value from jsonb_array_elements(v_state->'teams') loop
      if jsonb_typeof(v_team) = 'object'
         and (v_team->>'ownerUserId') = v_gm_id then
        v_team := (v_team - 'draftPushToken' - 'draftWatchlistIds')
          || jsonb_build_object('ownerUserId', null);
        v_changed := true;
      end if;
      v_out := v_out || jsonb_build_array(v_team);
    end loop;
  end if;
  if v_changed or v_comm_changed then
    update public.leagues
      set state_json = case
            when v_changed and v_state is not null and jsonb_typeof(v_state->'teams') = 'array'
              then jsonb_set(v_state, '{teams}', v_out, true)
            else v_state
          end,
          rev = rev + 1,
          updated_at = now()
      where id = p_league_id;
  end if;
end $$;

-- Atomic join: locks the league row, computes the role under the lock (legacy
-- leagues promote only the stored commissioner or the first rejoin when no
-- active commissioner exists, so concurrent legacy joins cannot create two),
-- rejects a league whose teams are all owned, rejects a gmId that another
-- active member or an existing team already uses, claims the first open team
-- for p_gm_id in state_json, inserts the membership and bumps rev. Service-role
-- only. The old 4-argument version (caller-supplied role) is dropped.
drop function if exists public.join_league_tx(text, uuid, text, text);
create or replace function public.join_league_tx(
  p_league_id text,
  p_user_id uuid,
  p_gm_id text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_gm text := trim(coalesce(p_gm_id, ''));
  v_state jsonb;
  v_security_version integer := 0;
  v_stored_comm text;
  v_role text := 'member';
  v_team jsonb;
  v_out jsonb := '[]'::jsonb;
  v_claimed boolean := false;
  v_paused_at timestamptz;
  v_idle_paused_at timestamptz;
  v_elapsed interval := interval '0';
  v_new_state jsonb;
begin
  select state_json, coalesce(security_version, 0), idle_paused_at
    into v_state, v_security_version, v_idle_paused_at
  from public.leagues
  where id = p_league_id
  for update;
  if not found then
    raise exception 'invalid_input';
  end if;
  if exists (
    select 1 from public.league_members
    where league_id = p_league_id and user_id = p_user_id and removed_at is null
  ) then
    return;
  end if;
  if exists (
    select 1 from public.league_members
    where league_id = p_league_id and user_id = p_user_id and removed_at is not null
  ) then
    raise exception 'access_removed';
  end if;
  if v_gm = '' or length(v_gm) > 80 then
    raise exception 'invalid_input';
  end if;
  -- Reserve a gmId against every membership row, removed rows included: a
  -- removed member keeps their gm_id, and a new user must not reuse it (if
  -- that member is later restored, two active members would share one team).
  if exists (
    select 1 from public.league_members
    where league_id = p_league_id and gm_id = v_gm
  ) then
    raise exception 'invalid_input';
  end if;
  if v_state is null or jsonb_typeof(v_state->'teams') <> 'array' then
    raise exception 'invalid_input';
  end if;
  for v_team in select value from jsonb_array_elements(v_state->'teams') loop
    if jsonb_typeof(v_team) = 'object'
       and coalesce(v_team->>'ownerUserId', '') = v_gm then
      raise exception 'invalid_input';
    end if;
  end loop;
  if v_security_version < 1
     and not exists (
       select 1 from public.league_members
       where league_id = p_league_id
         and role = 'commissioner'
         and removed_at is null
     ) then
    if v_state is not null and jsonb_typeof(v_state->'commissionerUserId') = 'string' then
      v_stored_comm := v_state->>'commissionerUserId';
    end if;
    if v_stored_comm is null or v_stored_comm = ''
       or (v_gm <> '' and v_stored_comm = v_gm) then
      v_role := 'commissioner';
    end if;
  end if;
  for v_team in select value from jsonb_array_elements(v_state->'teams') loop
    if not v_claimed
       and jsonb_typeof(v_team) = 'object'
       and coalesce(v_team->>'ownerUserId', '') = ''
       and coalesce(v_team->>'id', '') <> '' then
      v_team := (v_team - 'draftPushToken' - 'draftWatchlistIds')
        || jsonb_build_object('ownerUserId', v_gm);
      v_claimed := true;
    end if;
    v_out := v_out || jsonb_build_array(v_team);
  end loop;
  if not v_claimed then
    raise exception 'league_full';
  end if;
  -- Team ownership stays in state_json; membership team_id is informational
  -- and stays null so it cannot point at a different team after the GM moves.
  insert into public.league_members (league_id, user_id, team_id, gm_id, role)
  values (p_league_id, p_user_id, null, v_gm, v_role);
  v_new_state := jsonb_set(v_state, '{teams}', v_out, true);
  -- Joining an idle-paused league resumes it: clear the pause, shift pending
  -- deadlines by the paused time, and cancel the idle deletion timer. Otherwise
  -- the new GM could not resume (not commissioner) and the league would still
  -- be deleted while they are playing. A manual pause (idle_paused_at is null)
  -- stays paused; only an idle pause is undone on join.
  if v_idle_paused_at is not null then
    if v_state is not null and jsonb_typeof(v_state->'clockPausedAt') = 'string' then
      begin
        v_paused_at := (v_state->>'clockPausedAt')::timestamptz;
      exception when others then
        v_paused_at := null;
      end;
    end if;
    if v_paused_at is null then
      v_paused_at := v_idle_paused_at;
    end if;
  end if;
  if v_paused_at is not null then
    v_elapsed := now() - v_paused_at;
    if v_elapsed < interval '0' then v_elapsed := interval '0'; end if;
    v_new_state := v_new_state - 'clockPausedAt';
    if jsonb_typeof(v_new_state->'offseason'->'draftClock'->'deadline') = 'string' then
      begin
        v_new_state := jsonb_set(
          v_new_state,
          '{offseason,draftClock,deadline}',
          to_jsonb((v_new_state->'offseason'->'draftClock'->>'deadline')::timestamptz + v_elapsed)
        );
      exception when others then
        null;
      end;
    end if;
  end if;
  update public.leagues
    set state_json = v_new_state,
        next_sim_timestamp = case when v_paused_at is not null
          then next_sim_timestamp + v_elapsed else next_sim_timestamp end,
        clock_paused = case when v_paused_at is not null then false else clock_paused end,
        idle_paused_at = case when v_paused_at is not null then null else idle_paused_at end,
        rev = rev + 1,
        updated_at = now()
    where id = p_league_id;
end $$;

-- Safe backfill of a legacy active member's missing gm_id, called when the
-- member rejoins with their device gmId. Locks the league row, then accepts
-- the gmId only when no other membership row uses it and no team in state_json
-- is owned by it. A recorded membership team_id is never trusted for ownership
-- (a stale value could adopt another GM's identity and let removal steal their
-- team). A legacy member whose own team blocks backfill gets unstuck through
-- the commissioner release-team action, then rejoins to backfill. Silent
-- no-op when the backfill is not allowed.
create or replace function public.backfill_member_gm_tx(
  p_league_id text,
  p_user_id uuid,
  p_gm_id text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_state jsonb;
  v_gm text := coalesce(p_gm_id, '');
  v_current_gm text;
  v_removed timestamptz;
begin
  select state_json into v_state
  from public.leagues
  where id = p_league_id
  for update;
  if not found then
    return;
  end if;
  select gm_id, removed_at
    into v_current_gm, v_removed
  from public.league_members
  where league_id = p_league_id and user_id = p_user_id
  for update;
  if not found or v_removed is not null
     or (v_current_gm is not null and v_current_gm <> '') then
    return;
  end if;
  if v_gm = '' or length(v_gm) > 80 then
    return;
  end if;
  if exists (
    select 1 from public.league_members
    where league_id = p_league_id
      and user_id <> p_user_id
      and gm_id = v_gm
  ) then
    return;
  end if;
  if v_state is not null and jsonb_typeof(v_state->'teams') = 'array' then
    if exists (
      select 1 from jsonb_array_elements(v_state->'teams') t
      where jsonb_typeof(t) = 'object'
        and coalesce(t->>'ownerUserId', '') = v_gm
    ) then
      return;
    end if;
  end if;
  update public.league_members
    set gm_id = v_gm
    where league_id = p_league_id and user_id = p_user_id;
end $$;

-- Atomic unban: locks the league row, verifies the target row exists, and
-- refuses to restore a member whose gm_id is now used by another active
-- member. Restores removed_at = null. A restored legacy commissioner is
-- demoted to member when another active commissioner exists (so two active
-- rows never share one role), and the state_json.commissionerUserId mirror is
-- aligned with the active DB commissioner. Service-role only.
create or replace function public.unban_league_member_tx(
  p_league_id text,
  p_user_id uuid
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_gm text;
  v_removed timestamptz;
  v_role text;
  v_state jsonb;
  v_other_comm boolean := false;
  v_next_comm text;
  v_desired jsonb;
begin
  perform 1 from public.leagues where id = p_league_id for update;
  if not found then
    raise exception 'invalid_input';
  end if;
  select gm_id, removed_at, role into v_gm, v_removed, v_role
  from public.league_members
  where league_id = p_league_id and user_id = p_user_id
  for update;
  if not found then
    raise exception 'invalid_input';
  end if;
  if v_removed is null then
    return;
  end if;
  if v_gm is not null and v_gm <> '' and exists (
    select 1 from public.league_members
    where league_id = p_league_id
      and user_id <> p_user_id
      and gm_id = v_gm
      and removed_at is null
  ) then
    raise exception 'gm_id_in_use';
  end if;
  if v_role = 'commissioner' then
    select exists (
      select 1 from public.league_members
      where league_id = p_league_id
        and user_id <> p_user_id
        and role = 'commissioner'
        and removed_at is null
    ) into v_other_comm;
    if v_other_comm then
      update public.league_members
        set removed_at = null, role = 'member'
        where league_id = p_league_id and user_id = p_user_id;
    else
      update public.league_members
        set removed_at = null
        where league_id = p_league_id and user_id = p_user_id;
    end if;
  else
    update public.league_members
      set removed_at = null
      where league_id = p_league_id and user_id = p_user_id;
  end if;
  -- Align the mirror with the preferred active DB commissioner after any
  -- unban (non-commissioner rows included), only when it differs.
  select state_json into v_state
  from public.leagues
  where id = p_league_id;
  if v_state is not null then
    select gm_id into v_next_comm
    from public.league_members
    where league_id = p_league_id
      and role = 'commissioner'
      and removed_at is null
    order by (coalesce(gm_id, '') <> '') desc, joined_at asc
    limit 1;
    if found then
      v_desired := case
        when v_next_comm is not null and v_next_comm <> '' then to_jsonb(v_next_comm)
        else 'null'::jsonb
      end;
      if (v_state->'commissionerUserId') is distinct from v_desired then
        update public.leagues
          set state_json = jsonb_set(v_state, '{commissionerUserId}', v_desired, true),
              rev = rev + 1,
              updated_at = now()
          where id = p_league_id;
      end if;
    end if;
  end if;
end $$;

-- Atomic team release: commissioner-only via the Edge Function. Locks the
-- league row, verifies the team exists in state_json, then clears ownership
-- and strips its push token and draft watchlist so a stuck legacy team can be
-- freed without trusting a stale membership team_id. Service-role only.
create or replace function public.release_league_team_tx(
  p_league_id text,
  p_team_id text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_state jsonb;
  v_team jsonb;
  v_out jsonb := '[]'::jsonb;
  v_found boolean := false;
  v_changed boolean := false;
begin
  select state_json into v_state
  from public.leagues
  where id = p_league_id
  for update;
  if not found then
    raise exception 'invalid_input';
  end if;
  if p_team_id is null or p_team_id = '' or length(p_team_id) > 80 then
    raise exception 'invalid_input';
  end if;
  if v_state is null or jsonb_typeof(v_state->'teams') <> 'array' then
    raise exception 'invalid_input';
  end if;
  for v_team in select value from jsonb_array_elements(v_state->'teams') loop
    if jsonb_typeof(v_team) = 'object'
       and coalesce(v_team->>'id', '') = p_team_id then
      v_found := true;
      if coalesce(v_team->>'ownerUserId', '') <> ''
         or v_team ? 'draftPushToken'
         or v_team ? 'draftWatchlistIds' then
        v_team := (v_team - 'draftPushToken' - 'draftWatchlistIds')
          || jsonb_build_object('ownerUserId', null);
        v_changed := true;
      end if;
    end if;
    v_out := v_out || jsonb_build_array(v_team);
  end loop;
  if not v_found then
    raise exception 'invalid_input';
  end if;
  -- Clear stale informational team_id values (legacy rows included) so
  -- member lists stop showing the freed team.
  update public.league_members
    set team_id = null
    where league_id = p_league_id and team_id = p_team_id;
  if v_changed then
    update public.leagues
      set state_json = jsonb_set(state_json, '{teams}', v_out, true),
          rev = rev + 1,
          updated_at = now()
      where id = p_league_id;
  end if;
end $$;

-- Rate limiting helpers (service-role only). Windows reset lazily.
create or replace function public.rate_limit_check(
  p_key text,
  p_limit integer,
  p_window_seconds integer
)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select coalesce(
    (
      select a.count < p_limit
      from public.league_join_attempts a
      where a.key = p_key
        and a.window_start > now() - make_interval(secs => p_window_seconds)
    ),
    true
  );
$$;

create or replace function public.rate_limit_bump(
  p_key text,
  p_window_seconds integer
)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_count integer;
begin
  insert into public.league_join_attempts (key, count, window_start, updated_at)
  values (p_key, 1, now(), now())
  on conflict (key) do update
    set count = case
          when public.league_join_attempts.window_start
               > now() - make_interval(secs => p_window_seconds)
            then public.league_join_attempts.count + 1
          else 1
        end,
        window_start = case
          when public.league_join_attempts.window_start
               > now() - make_interval(secs => p_window_seconds)
            then public.league_join_attempts.window_start
          else now()
        end,
        updated_at = now()
    returning count into v_count;
  return v_count;
end $$;

create or replace function public.prune_rate_limits()
returns void
language sql
security definer
set search_path = pg_catalog, public
as $$
  delete from public.league_join_attempts where updated_at < now() - interval '2 days';
  delete from public.league_creation_keys k
   where k.created_at < now() - interval '1 hour'
     and not exists (select 1 from public.leagues l where l.id = k.league_id);
$$;

-- Payload size caps: state_json 2MB (legacy inline sharedBoxScores excluded),
-- per-game box score 250KB, legacy shared payload 2MB.
create or replace function public.enforce_league_limits()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  if new.name is null or length(new.name) > 60 then
    raise exception 'invalid_input';
  end if;
  if octet_length(
    (
      case
        when new.state_json ? 'sharedBoxScores' then new.state_json - 'sharedBoxScores'
        else new.state_json
      end
    )::text
  ) > 2097152 then
    raise exception 'state_too_large';
  end if;
  return new;
end $$;

drop trigger if exists leagues_enforce_limits on public.leagues;
create trigger leagues_enforce_limits
  before insert or update on public.leagues
  for each row execute function public.enforce_league_limits();

-- Shared box scores live outside leagues.state_json: the snapshot blob stays
-- small (~hundreds of KB) so every clock tick, push and poll is cheap.
create table if not exists public.league_shared_box_scores (
  league_id text primary key references public.leagues(id) on delete cascade,
  box_ids jsonb not null default '[]'::jsonb,
  payload jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- Per-game box scores: one row per game so clients fetch a single ~20KB box
-- score on demand instead of a ~2.4MB payload blob.
create table if not exists public.league_box_scores (
  league_id text not null references public.leagues(id) on delete cascade,
  game_id text not null,
  payload jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (league_id, game_id)
);

create or replace function public.enforce_box_score_limits()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  if new.payload is not null and octet_length(new.payload::text) > 262144 then
    raise exception 'payload_too_large';
  end if;
  return new;
end $$;

drop trigger if exists league_box_scores_enforce_limits on public.league_box_scores;
create trigger league_box_scores_enforce_limits
  before insert or update on public.league_box_scores
  for each row execute function public.enforce_box_score_limits();

create or replace function public.enforce_shared_box_limits()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  if new.payload is not null and octet_length(new.payload::text) > 2097152 then
    raise exception 'payload_too_large';
  end if;
  return new;
end $$;

drop trigger if exists league_shared_box_scores_enforce_limits on public.league_shared_box_scores;
create trigger league_shared_box_scores_enforce_limits
  before insert or update on public.league_shared_box_scores
  for each row execute function public.enforce_shared_box_limits();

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
-- Idle-league cleanup: set by the clock runner when it auto-pauses a league
-- for a season without GM actions. Cleared on resume. Leagues with this
-- timestamp older than 10 days are deleted by the clock sweep.
alter table public.leagues add column if not exists idle_paused_at timestamptz;
create index if not exists leagues_idle_paused_idx on public.leagues (idle_paused_at) where idle_paused_at is not null;

update public.leagues set
  draft_active = coalesce(state_json->'offseason'->>'phase' = 'draft', false),
  clock_command_pending = state_json->>'clockCommand' is not null,
  clock_paused = coalesce(state_json->>'clockPausedAt' is not null, false)
where draft_active is distinct from coalesce(state_json->'offseason'->>'phase' = 'draft', false)
   or clock_command_pending is distinct from (state_json->>'clockCommand' is not null)
   or clock_paused is distinct from coalesce(state_json->>'clockPausedAt' is not null, false);

create index if not exists leagues_next_sim_idx on public.leagues (next_sim_timestamp);

-- Realtime pings: postgres_changes broadcasts the FULL row, which for leagues
-- means ~400KB of state_json per tick per subscriber — the client only needs
-- "rev changed". A SECURITY DEFINER trigger mirrors rev into a tiny table that
-- members subscribe to; clients have no write access.
create table if not exists public.league_rev_pings (
  league_id text primary key references public.leagues(id) on delete cascade,
  rev bigint not null,
  updated_at timestamptz not null default now()
);

create or replace function public.league_rev_ping()
returns trigger
language plpgsql
security definer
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

-- ---------------------------------------------------------------------------
-- Row Level Security: members only (authenticated); anon has no league access.
-- ---------------------------------------------------------------------------
alter table public.leagues enable row level security;
alter table public.league_members enable row level security;
alter table public.league_shared_box_scores enable row level security;
alter table public.league_box_scores enable row level security;
alter table public.league_rev_pings enable row level security;
alter table public.league_secrets enable row level security;
alter table public.league_join_attempts enable row level security;
alter table public.league_creation_keys enable row level security;
alter table public.service_config enable row level security;

-- Drop legacy open policies and any prior versions of the locked policies.
drop policy if exists "Anyone can read leagues" on public.leagues;
drop policy if exists "Authenticated users can upsert leagues" on public.leagues;
drop policy if exists "Shared league access" on public.leagues;
drop policy if exists "Members can read leagues" on public.leagues;
drop policy if exists "Members can update leagues" on public.leagues;
drop policy if exists "Members can view league_members" on public.league_members;
drop policy if exists "Users can claim a team" on public.league_members;
drop policy if exists "Users can view own membership" on public.league_members;
drop policy if exists "Shared box score access" on public.league_shared_box_scores;
drop policy if exists "Members can access shared box scores" on public.league_shared_box_scores;
drop policy if exists "Shared box score game access" on public.league_box_scores;
drop policy if exists "Members can access box score games" on public.league_box_scores;
drop policy if exists "Shared rev ping access" on public.league_rev_pings;
drop policy if exists "Members can read rev pings" on public.league_rev_pings;

create policy "Members can read leagues"
  on public.leagues for select
  to authenticated
  using (public.is_league_member(id));

create policy "Members can update leagues"
  on public.leagues for update
  to authenticated
  using (public.is_league_member(id))
  with check (public.is_league_member(id));

create policy "Users can view own membership"
  on public.league_members for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy "Members can access shared box scores"
  on public.league_shared_box_scores for all
  to authenticated
  using (public.is_league_member(league_id))
  with check (public.is_league_member(league_id));

create policy "Members can access box score games"
  on public.league_box_scores for all
  to authenticated
  using (public.is_league_member(league_id))
  with check (public.is_league_member(league_id));

create policy "Members can read rev pings"
  on public.league_rev_pings for select
  to authenticated
  using (public.is_league_member(league_id));

-- league_secrets, league_join_attempts, service_config: RLS enabled with NO
-- policies; only service_role grants below let Edge Functions use them.

-- ---------------------------------------------------------------------------
-- Privileges: revoke everything from PUBLIC/anon/authenticated first, then
-- grant the minimum each role needs. service_role bypasses RLS but still
-- needs explicit grants (the 2026-12-28 missing-grants bug).
-- ---------------------------------------------------------------------------
revoke all on public.leagues, public.league_members, public.league_shared_box_scores,
  public.league_box_scores, public.league_rev_pings, public.league_secrets,
  public.league_join_attempts, public.league_creation_keys, public.service_config
  from public, anon, authenticated;

revoke all on function public.is_league_member(text) from public, anon, authenticated;
revoke all on function public.verify_league_password(text, text) from public, anon, authenticated;
revoke all on function public.create_league_tx(text, text, integer, integer, timestamptz, integer, bigint, jsonb, boolean, boolean, boolean, text, uuid, text) from public, anon, authenticated;
revoke all on function public.set_league_password_tx(text, text) from public, anon, authenticated;
revoke all on function public.transfer_league_commissioner_tx(text, uuid) from public, anon, authenticated;
revoke all on function public.remove_league_member_tx(text, uuid) from public, anon, authenticated;
revoke all on function public.join_league_tx(text, uuid, text) from public, anon, authenticated;
revoke all on function public.backfill_member_gm_tx(text, uuid, text) from public, anon, authenticated;
revoke all on function public.unban_league_member_tx(text, uuid) from public, anon, authenticated;
revoke all on function public.release_league_team_tx(text, text) from public, anon, authenticated;
revoke all on function public.rate_limit_check(text, integer, integer) from public, anon, authenticated;
revoke all on function public.rate_limit_bump(text, integer) from public, anon, authenticated;
revoke all on function public.prune_rate_limits() from public, anon, authenticated;
revoke all on function public.league_rev_ping() from public, anon, authenticated;
revoke all on function public.enforce_league_limits() from public, anon, authenticated;
revoke all on function public.enforce_box_score_limits() from public, anon, authenticated;
revoke all on function public.enforce_shared_box_limits() from public, anon, authenticated;
revoke all on function public.get_server_time() from public;

grant usage on schema public to anon, authenticated;

grant select on public.leagues to authenticated;
-- Column-level update grant: members can write the snapshot and clock flags,
-- but not security_version or idle_paused_at (a member could otherwise set an
-- old idle timestamp and get every league deleted by the cleanup sweep).
revoke update on public.leagues from authenticated;
grant update (name, season_year, current_game_day, next_sim_timestamp,
  sim_interval_hours, salary_cap, state_json, rev, updated_at, draft_active,
  clock_command_pending, clock_paused) on public.leagues to authenticated;
grant select on public.league_members to authenticated;
grant select, insert, update, delete on public.league_shared_box_scores to authenticated;
grant select, insert, update, delete on public.league_box_scores to authenticated;
grant select on public.league_rev_pings to authenticated;

grant execute on function public.is_league_member(text) to authenticated;
grant execute on function public.get_server_time() to anon, authenticated;

grant all on public.leagues, public.league_members, public.league_shared_box_scores,
  public.league_box_scores, public.league_rev_pings, public.league_secrets,
  public.league_join_attempts, public.league_creation_keys, public.service_config
  to service_role;

grant execute on function public.is_league_member(text) to service_role;
grant execute on function public.verify_league_password(text, text) to service_role;
grant execute on function public.create_league_tx(text, text, integer, integer, timestamptz, integer, bigint, jsonb, boolean, boolean, boolean, text, uuid, text) to service_role;
grant execute on function public.set_league_password_tx(text, text) to service_role;
grant execute on function public.transfer_league_commissioner_tx(text, uuid) to service_role;
grant execute on function public.remove_league_member_tx(text, uuid) to service_role;
grant execute on function public.join_league_tx(text, uuid, text) to service_role;
grant execute on function public.backfill_member_gm_tx(text, uuid, text) to service_role;
grant execute on function public.unban_league_member_tx(text, uuid) to service_role;
grant execute on function public.release_league_team_tx(text, text) to service_role;
grant execute on function public.rate_limit_check(text, integer, integer) to service_role;
grant execute on function public.rate_limit_bump(text, integer) to service_role;
grant execute on function public.prune_rate_limits() to service_role;
grant execute on function public.get_server_time() to service_role;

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

-- Legacy rejoin window: existing rows created before the lock
-- (security_version = 0) can be rejoined by code through league-admin until
-- this deadline (default 30 days from first apply). After the deadline a
-- legacy league requires a password. Adjust with:
--   update public.service_config set value = to_jsonb(now() + interval '60 days')
--   where key = 'legacy_join_until';
insert into public.service_config (key, value)
values ('legacy_join_until', to_jsonb(now() + interval '30 days'))
on conflict (key) do nothing;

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
revoke all on public.clock_kv, public.clock_config from public, anon, authenticated;
grant select, insert, update, delete on public.clock_kv, public.clock_config to service_role;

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
