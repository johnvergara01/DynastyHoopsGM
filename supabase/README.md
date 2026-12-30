# Dynasty Hoops GM Multiplayer Setup (Supabase)

The app runs fully in local mode without Supabase. Single-player leagues
(`league.multiplayer === false`) never touch the network at all — they never
create a Supabase user or touch league tables. To enable cloud sync and
multiplayer leagues:

## 1. Create a Supabase project

1. Go to https://supabase.com and create a free project.
2. In the dashboard, open **SQL Editor** and paste the entire contents of
   `schema.sql` in this folder, then run it. Re-running is safe (idempotent).
   This creates/updates:
   - `leagues` — shared league state (JSONB blob + `rev` concurrency counter +
     `security_version`)
   - `league_members` — the access gate: who can read or update a league, with
     `role` (`commissioner` / `member`), `gm_id`, `team_id` and `removed_at`
   - `league_secrets` — optional league password hashes (bcrypt), service-role only
   - `league_join_attempts` / `service_config` — rate limits and the legacy
     rejoin deadline, service-role only
   - `league_shared_box_scores` / `league_box_scores` / `league_rev_pings` —
     shared box scores and tiny Realtime change pings
   - `clock_kv` / `clock_config` — league-clock Edge Function state
   - `get_server_time()` — authoritative server clock RPC (public, read-only)
   - `is_league_member()` (RLS helper), `create_league_tx`,
     `verify_league_password`, `set_league_password_tx`,
     `transfer_league_commissioner_tx`, rate-limit helpers, payload size-cap
     triggers and the locked member-only RLS policies
   - the `league-clock-tick` pg_cron job (requires the `clock_config` row below)
3. In **Authentication → Providers**, enable **Anonymous sign-ins**. Every
   install signs in silently — there is no login screen. Do not enable other
   providers in this security phase.
4. Deploy both Edge Functions (sources are bundled with esbuild):

   ```sh
   npm run build:clock-function
   npm run build:league-admin-function
   npx supabase functions deploy league-admin --yes
   npx supabase functions deploy league-clock --yes
   ```

   `league-clock` additionally requires `x-clock-secret` matching the
   `CLOCK_CRON_SECRET` function secret (and matching `clock_config.value.secret`).
   `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided automatically.
   See [MULTIPLAYER.md](../MULTIPLAYER.md#edge-function-clock-recommended) for
   the clock deployment steps and `clock_config` row.

## 2. Configure the app

Create a `.env` file in the **repo root** (not committed; `EXPO_PUBLIC_*` vars
are public-by-design anyway):

```
EXPO_PUBLIC_SUPABASE_URL=https://YOUR-PROJECT.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=eyJhbGciOi...your-anon-key...
```

Find both values in Supabase: **Project Settings → API**. The publishable key
is public by design; access is enforced by RLS + membership, never by the key.

For draft push notifications in native builds, also set
`EXPO_PUBLIC_EAS_PROJECT_ID` (your Expo project ID from `eas init`).

Restart the dev server (`npx expo start`) — `EXPO_PUBLIC_*` vars are inlined
at bundle time.

For EAS builds, add the same vars under `env` in `eas.json` or as EAS
secrets/environment variables. Never put `SUPABASE_SERVICE_ROLE_KEY` in the
app, `eas.json`, or git — it is for Edge Functions and scripts only.

## 3. Play multiplayer

1. On the main menu choose **Multiplayer → Create League**. Optional: set a
   league password (8–72 characters). The league row is created on the server
   when you pick your franchise; you become commissioner and receive a random
   `league-...` invite code (about 140 bits of entropy).
2. Friends choose **Multiplayer → Join League**, paste the invite code (or the
   whole invite message) and enter the password if one is set. The app signs in
   anonymously per install and joins through the `league-admin` function.
3. After joining, the franchise picker opens; selecting a team claims it
   (`ownerUserId` = that device's GM id). Teams claimed by other GMs are
   tagged **OTHER GM**.
4. Each device manages only its own franchise. CPU teams ignore claimed teams.
5. The commissioner manages access from **Settings → League & Cloud → League
   access**: set/clear the optional password, list members, remove a member
   (blocks rejoin for that user), restore a removed member, or transfer the
   commissioner role.

## Scheduled league clock (Edge Function)

The shared clock runs as a Supabase Edge Function invoked every minute by
pg_cron — no external host needed. Source: `scripts/clockEdge.ts`; rebuild the
bundle with `npm run build:clock-function` after engine changes. The Node
runner (`npm run clock:league -- --all`, `compose.clock.yml`) remains a
fallback; only one clock should run per league. Both runners share
`src/storage/leagueClockTick.ts`.

Idle leagues: a shared league auto-pauses when a full season passes with no
claimed-GM action, shows a Settings notice with the delete date, and is deleted
10 days after that pause unless a GM acts. Any claimed GM's action (or a join)
resumes an idle-paused league; manual pauses are never auto-deleted. The same
tick also deletes anonymous auth users older than 30 days that have no league
membership row (at most once per day).

## Security model

- **Identity:** silent Supabase anonymous user per install (`signInAnonymously`),
  stored in AsyncStorage. Runs lazily only when a cloud operation needs it —
  never at startup and never for single-player leagues. A lost session requires
  rejoining with the invite code (and password).
- **Access:** `league_members` is the only source of truth. RLS lets only
  authenticated, active members read/update their league and box scores;
  `anon` has no league access. Members can only `SELECT` their own membership
  row. Clients never insert `leagues` rows and never write memberships or
  roles — only `league-admin` (service role) does, after verifying the caller's
  user JWT with `auth.getUser`.
- **Invites & passwords:** new leagues get a random `league-...` invite code.
  Passwords are optional, stored only as bcrypt hashes in `league_secrets`
  (service-role only) and checked server-side. `league-admin` rate-limits failed
  joins (per user, IP, league) and league creations; defaults are 50 failed
  joins per window, 50 creations per user, 200 per IP and 5000 global
  (env-overridable via `JOIN_FAIL_LIMIT`, `CREATE_USER_LIMIT`,
  `CREATE_IP_LIMIT`, `CREATE_GLOBAL_LIMIT` on the function). League creation is
  idempotent: the client's pending league id is sent as `clientToken` and
  stored in `league_creation_keys`, so retries return the same league; orphan
  keys are pruned after one hour. Payload caps: `state_json`
  ≤ 2 MB (legacy inline `sharedBoxScores` excluded), per-game box score ≤
  250 KB, request body ≤ 3 MB.
- **Commissioner role:** set on creation; server-checked for `set-password`,
  `remove-member`, `unban-member`, `transfer-commissioner`. The last active
  commissioner cannot be removed.
- **Legacy leagues (`security_version = 0`):** old rows stay joinable by their
  existing `league-...` id through `league-admin` until
  `service_config.legacy_join_until` (default 30 days after first applying
  `schema.sql`; adjust in SQL). After the deadline a legacy league requires a
  password. Existing saves auto-rejoin with their stored GM id; if a password
  is required the app shows a saved-league rejoin prompt.
- **Cutover:** apply the schema + deploy `league-admin`/hardened `league-clock`
  first (additive), ship a new app build, then apply the locked policies from
  `schema.sql`. Old app builds can no longer sync cloud leagues after the lock
  (they keep local play). Run `npm run verify:supabase-security` with local env
  keys (`EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`,
  `SUPABASE_SERVICE_ROLE_KEY`, optionally `CLOCK_CRON_SECRET`) to check anon
  denial, member-only access, commissioner checks, limits, Realtime and the
  clock secret.

## Known limitations

- Members trust each other inside a shared save: a member can still edit
  `ownerUserId`, `commissionerUserId` or another team's data inside
  `state_json`. Per-team server validation/anti-cheat is out of scope for v1.
- Push tokens (`Team.draftPushToken`) stay in shared `state_json`, readable by
  all members (accepted v1 limit).
- Removing a member does not reassign their team or clear `ownerUserId`; the
  commissioner reassigns it in-game. Removing a member only fully blocks them
  when the league also has a password (a new anonymous user can join with a
  bare invite code); set a new password when removing someone.
- No permanent accounts, email recovery or account linking yet. A device that
  loses its anonymous session must rejoin with code + password.
- Secret key rotation: deleting a league from the app is not offered; use the
  dashboard/service role. Invite-code rotation is not in the app.
- Draft push needs a native build (`eas build`) — Expo Go cannot receive
  remote notifications.
