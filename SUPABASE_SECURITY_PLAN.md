# Supabase Security Hardening Plan

**Status:** Implemented in code and applied to the live project (2026-12-28); live verification passed 76/76 after the 2026-12-29 audit fixes. Remaining: ship/install the new app build, announce the update, close the legacy window later.
**Created:** 2026-12-28
**Scope:** Supabase schema, Edge Functions, and cloud client code. No change to local/single-player play.

> Implementation note: the schema, `league-admin` Edge Function, hardened
> `league-clock`, client session/create/join/membership/terminal-error code,
> settings password/member controls, saved-league rejoin prompt, pending
> creation retry, docs and `scripts/verifySupabaseSecurity.ts` are in the repo
> and pass local checks (`tsc`, lint, unit + UI tests, both Edge bundles).
> Live deployment done 2026-12-28 (project `hxxhgupffausmdggwxbp`): anonymous
> sign-ins enabled, `supabase/schema.sql` applied (RLS lock live, legacy join
> window open until 2027-01-27), `league-admin` + hardened `league-clock`
> deployed, `CLOCK_CRON_SECRET` matches `clock_config`, and
> `npm run verify:supabase-security` passed 76/76 checks (2026-12-29 audit rerun). The deployed
> `league-clock` keeps ticking. Remaining: install the new app build on the
> player devices, announce the update, and close the legacy window later.
> Old builds cannot sync cloud leagues after the RLS lock.

## 1. Goal

Protect shared leagues and Supabase limits from bad actors without adding a visible login or account system for friends.

Two problems must be solved together:

1. **Access:** only people invited to a league can read or change it.
2. **Abuse:** attackers cannot fill tables, delete data, spam functions, or guess invite codes.

A password check in the app does not solve either problem. The database must enforce access.

## 2. Current State (verified against code on 2026-12-28)

| Area | Current behavior | Risk |
|---|---|---|
| API key | `EXPO_PUBLIC_SUPABASE_ANON_KEY` is a publishable key (`sb_publishable_...`) shipped in every app build | Public by design; never a secret |
| `leagues` RLS | `"Shared league access"` allows `anon, authenticated` to SELECT, INSERT, UPDATE, DELETE every row | Anyone with the public key can list, read, overwrite, or delete all leagues |
| `league_shared_box_scores`, `league_box_scores` | Same open `anon, authenticated` policy for all commands | Anyone can read, wipe, or fill box scores |
| `league_rev_pings` | Same open policy; trigger `league_rev_ping()` runs with caller rights | Anyone can insert fake pings or delete them |
| `league_members` | Table exists, grants SELECT/INSERT; SELECT policy is `using (true)`; app never reads or writes it; `team_id` is NOT NULL; no role or removal state | Not used for access control; client could insert/read rows |
| League IDs | `league-${Date.now().toString(36)}` in `src/storage/leagueFactory.ts` | Predictable; in practice all rows are listable, so guessing is not needed |
| Device identity | Local GM id `mp-...` in AsyncStorage (`localStore.ts`); `ownerUserId`/`commissionerUserId` stored in `state_json` | Not verified by the server; spoofable |
| Join flow | Client calls `pullLeagueFromCloud(leagueId)` directly | No server-side invite check; membership not required |
| Cloud writes | Client directly inserts/updates `leagues` (`pushSnapshotToCloud` insert at `cloudSync.ts:110-118`, `forcePushSnapshotToCloud` insert at `:167-175`) and upserts/deletes box scores (`cloudBoxScores.ts`) | Open as long as the public key works; both insert branches must be removed or disabled |
| Server time RPC | `get_server_time()` callable by `anon, authenticated` | Harmless read-only time |
| Clock function | `league-clock` checks `x-clock-secret` against `CLOCK_CRON_SECRET` (401 without it) and uses the service role inside (`scripts/clockEdge.ts`) | Good; confirm the deployed secret matches `clock_config`, use a constant-time compare, remove `serviceKeyPrefix` from `x-clock-diag` output |
| Function gateway | Project uses the new publishable key; `verify_jwt` on the gateway does not prove a signed-in user (it also accepts API keys) | Each user-facing function must verify the caller's user token itself; do not rely on `verify_jwt` alone |
| Size/rate limits | No cap on `state_json`, box score payloads, league count, or join attempts | Quota/billing abuse and oversized writes |
| Realtime | Client subscribes to `league_rev_pings` | After locking, needs an authenticated member SELECT grant + policy, and a negative test for non-members |
| Hidden service key | `.env` holds only URL + publishable key; `service_role` used only by scripts/Edge Function | Keep it out of app, `eas.json`, and git |
| Push tokens | `Team.draftPushToken` lives in shared `state_json` | Every league member can read other members' push tokens (accepted v1 limitation; see §8) |
| Legacy flag | `league.multiplayer === false` = local; absent/true = cloud (`leagueSyncsToCloud`) | Old saves without the flag must go through the legacy membership path |

The clock is **not** publicly callable without `x-clock-secret`; that concern is already handled in code. The main hole is the open RLS policies and direct client writes.

## 3. Target Access Model

### 3.1 Identity: silent anonymous Supabase users

- Every install gets a Supabase **anonymous user** via `supabase.auth.signInAnonymously()`. No email, phone, or login UI.
- The session is stored in AsyncStorage by `@supabase/supabase-js` (already configured with `persistSession: true`, `autoRefreshToken: true`).
- Anonymous users use the `authenticated` database role and have a real `auth.uid()`. Unauthenticated callers (only the publishable key) use the `anon` role and get no league access.
- Sign-in runs lazily only when a cloud operation needs it, never at app startup and never for single-player leagues.
- Supabase's anonymous sign-in rate limit applies (default 30/hour per IP). Lower it in the dashboard if desired.
- Enable **Anonymous sign-ins** in Supabase Dashboard → Authentication → Providers.
- **Do not enable permanent sign-in providers in this phase.** A future phase can link an email or OAuth identity to the same user if durable accounts are needed.

### 3.2 Membership is the gate

- `league_members` is the only source of truth for who can access a league: primary key `(league_id, user_id)` where `user_id = auth.uid()`.
- Update the table for this model:
  - add `role text not null default 'member' check (role in ('commissioner', 'member'))`;
  - make `team_id` nullable (team ownership stays in `state_json` for gameplay; membership is access-level);
  - add `gm_id text` to record the local GM id used for legacy mapping and member lists;
  - add `removed_at timestamptz` (null = active). Removing a member sets `removed_at` instead of deleting the row, so the same user cannot rejoin.
- An active membership means `removed_at is null`. `is_league_member()` checks this.
- Membership is created and changed only by a server-side Edge Function using the service role. Clients may `SELECT` only their own membership rows.
- Access to a league's data requires an existing membership row:
  - `leagues`: `SELECT`, `UPDATE` for members only. No client `INSERT` or `DELETE`.
  - `league_shared_box_scores`, `league_box_scores`: `SELECT`, `INSERT`, `UPDATE`, `DELETE` for members only.
  - `league_rev_pings`: `SELECT` for members only. The trigger writes pings as `SECURITY DEFINER` with a fixed `search_path`; clients have no write grant.
  - `league_members`: `SELECT` own rows only. No client writes.
  - `league_secrets`, `league_join_attempts`: RLS enabled, no policies and no grants to `anon`/`authenticated`/`PUBLIC`; only `service_role` (Edge Functions) can use them.
- Grants:
  - `REVOKE ALL` on every league table and function from `PUBLIC`, `anon`, and `authenticated` first, then grant only what each policy needs to `authenticated` and what `service_role` needs.
  - `service_role` bypasses RLS but still needs explicit table/function grants on new and existing tables (the missing-grants bug on 2026-12-28).
  - Keep `get_server_time()` callable by `anon`/`authenticated` (read-only server time, no data; used even on single-player paths such as OffseasonTab, so it must not require auth).
- Membership helper for policies and Realtime:
  - `public.is_league_member(p_league_id text)` is `SECURITY DEFINER`, `STABLE`, `SET search_path = pg_catalog, public`, and checks `auth.uid()` against `league_members`.
  - `REVOKE ALL ON FUNCTION` from `PUBLIC`, `anon`; `GRANT EXECUTE` to `authenticated` only.
  - Policies use `to authenticated` with `using (public.is_league_member(id))` (and matching `with check` on UPDATE). This avoids recursive RLS lookups and keeps `anon` out at the `TO` clause.
- Password/crypto functions live in `public` (or a private schema) and are executable only by `service_role`; revoke from `PUBLIC`, `anon`, `authenticated`. Qualify `pgcrypto` as `extensions.crypt` / `extensions.gen_salt` after confirming where the extension is installed.
- Keep `get_server_time()` `SECURITY INVOKER` with `search_path = pg_catalog`.

**Trust boundary to state clearly:** members are trusted with the shared league snapshot, same as today. A member can still edit `ownerUserId`, `commissionerUserId`, or another team's data inside `state_json`. Per-team fairness or anti-cheat validation is out of scope for this plan and would require server-side action validation.

### 3.3 Invites and optional password

- New multiplayer leagues get a server-generated invite code: `league-` + at least 20 random base62 characters from a cryptographic random source (about 120+ bits). Do not use `Date.now()`.
- The invite code is the league's lookup key (no public listing). Only members can read a league row, so non-members cannot enumerate leagues.
- A league can optionally have a password:
  - Store only a bcrypt hash in `league_secrets` (`extensions.crypt(password, extensions.gen_salt('bf', 10))`), never plain text, never in `state_json`, and never readable by clients.
  - Enforce 8–72 UTF-8 **bytes** (bcrypt's 72-byte limit, measured with `TextEncoder`); reject empty or oversized input.
  - Verify inside the Edge Function through a `service_role`-only RPC; compare with the database `crypt()` result, not in client code.
- The password is optional. The high-entropy invite code is the primary barrier; the password adds a second check when a code is shared or leaked.
- Joining always goes through the Edge Function: code lookup, optional password check, rate limit, membership insert. Joining returns success only; the client then pulls the league through normal member RLS.
- Removing a member is only a full block when the league also has a password (or the code is changed). A bad actor can create a new anonymous user and join again with the same code, so `remove-member` prompts the commissioner to set a new password at the same time. The removed user's old session is blocked by `removed_at`; removal also frees their team claim in `state_json` (and strips the team's push token and draft watchlist) so the franchise is not permanently locked.

### 3.4 Commissioner role

- Each league has at least one commissioner membership (`league_members.role = 'commissioner'`).
- `create-league` makes the creator the commissioner; its `gm_id` is the local GM id supplied at creation.
- Commissioner-only actions: `set-password`, `remove-member`, `unban-member`, `release-team`, `transfer-commissioner` (promote another active member to commissioner and demote self, keeping exactly one active commissioner), plus `list-members` for members (`user_id`, `gm_id`, `team_id`, `role`, `joined_at`; commissioners also see `removed_at` so they can review/unban). The Edge Function checks the caller's active membership row server-side; the client flag/state is never trusted.
- Legacy rows: on legacy rejoin, the server assigns `role = 'commissioner'` only when the caller supplies a local GM id that matches the stored `state_json.commissionerUserId` AND no commissioner membership exists yet. Otherwise they join as `member`. If no stored commissioner exists (very old league), the first legacy rejoin becomes commissioner. This mirrors the old rules while keeping role checks server-side; it is not a stronger proof than the old code-only model.

### 3.5 Edge Functions

1. **New `league-admin` function** (new `scripts/leagueAdminEdge.ts`, bundled with esbuild like the clock):
   - Deployed for client calls. Platform JWT checks alone are not proof of a user, so the handler must extract the `Authorization: Bearer <token>` value, reject API-key tokens, call `supabase.auth.getUser(token)` with the service client, and use only the returned `user.id`. Never trust a user id from the request body.
   - Input/output contract:
     - `create-league`: body `{ name, stateJson, gmId, password? }`. Validate name (`<= 60` chars), `stateJson` is an object with supported `schemaVersion` and within size cap, optional password 8–72 UTF-8 bytes, `gmId` format. Rate-limit create. Generate random invite id. Insert the league (`security_version 1`), creator membership (`role = 'commissioner'`, `gm_id`), and optional password hash through one `service_role`-only transactional RPC (`public.create_league_tx`) so no partial rows are left on failure. Return `{ leagueId }`.
     - `join-league`: body `{ code, password?, gmId? }`. Normalize code; rate-limit failed attempts (per user, per IP, per league) before any password comparison. Look up league; if missing, the password is wrong, or the caller's existing membership row has `removed_at` set, return a generic `invalid_code_or_password` (or `access_removed`, without revealing whether the code exists). If valid: for legacy leagues (`security_version = 0`) apply the optional migration deadline; then `join_league_tx` locks the league row, computes the role under the lock (legacy leagues promote only the stored commissioner or the first rejoin when no active commissioner exists, so concurrent legacy joins create exactly one commissioner), rejects a full league (only unowned teams count as open; a caller-supplied `gmId` matching an owner never passes), rejects a `gmId` already used by any membership row (removed rows included) or an owned team, claims the first open team in `state_json` for `p_gm_id`, inserts the membership and bumps `rev` atomically (concurrent joins for the last open team are serialized). Existing active members return early; a legacy member with no `gm_id` calls `backfill_member_gm_tx`, which locks the league row and accepts the gmId only when no other membership uses it (removed rows included) and no team in `state_json` is owned by it (a recorded `team_id` is never trusted for ownership; a stuck team is freed with `release-team`, then the member rejoins to backfill and claims an open team). Return `{ leagueId, role }` only. Never return league state.
     - `set-password`: body `{ leagueId, password? }`. Requires caller membership with `role = 'commissioner'`; upsert/delete hash in `league_secrets`; changing the password does not remove existing members. Allow clearing the password (`null`/empty) only if an invite code remains the gate.
     - `remove-member`: body `{ leagueId, memberUserId }`. Requires commissioner; `remove_league_member_tx` locks the league row, rechecks the last active commissioner, sets `removed_at = now()` and clears membership `team_id`, frees the removed GM's team claim in `state_json` matched by their verified `gm_id` (`ownerUserId: null`, strips `draftPushToken` and `draftWatchlistIds`), and bumps `rev`; returns `{ removed: true }`. Team ownership is cleared only by the member's verified `gm_id`; a recorded membership `team_id` is informational and is never trusted for ownership (a stale `team_id` pointing at another GM's team must not clear it). A member with no `gm_id` clears no team; the removal success notice tells the commissioner to free a stuck team with `release-team` (Settings → League Access → Claimed teams → FREE). Cloud startup does not auto-claim a team, so a freed team stays free on the old owner's next launch. After any removal (commissioner or non-commissioner, active or repeated on an already-removed row) the transaction aligns a differing `state_json.commissionerUserId` to the preferred active DB commissioner (preferring a row with a `gm_id`, oldest join first) and bumps `rev` only when the mirror changes. Repeating it on an already-removed row also frees a team left locked by the old flow. The removed device's next request gets 403 and a clear "access removed" message. Advise the commissioner to set a new password at the same time, because a new anonymous user can still join with the code while no password is set.
     - `unban-member`: body `{ leagueId, memberUserId }`. Requires commissioner; `unban_league_member_tx` locks the league row, verifies the target row exists (missing row returns `invalid_input`), refuses to restore a member whose `gm_id` is now used by another active member (`invalid_input` with a clear message), and clears `removed_at` so a legitimate member can rejoin after reinstalling while keeping the same user id (or after a mistaken removal). A removed member's `gm_id` stays reserved while they are removed, so a new user cannot take it and collide on unban. A restored legacy commissioner is demoted to `member` when another active commissioner exists. After any unban (commissioner or non-commissioner) the transaction aligns a differing `state_json.commissionerUserId` to the preferred active DB commissioner (preferring a row with a `gm_id`, oldest join first) and bumps `rev` only when the mirror changes; if no other active commissioner exists, a restored commissioner is the active one and the mirror is aligned to their `gm_id` (or null).
     - `release-team`: body `{ leagueId, teamId }`. Requires commissioner; `release_league_team_tx` locks the league row, verifies the team exists in `state_json` (unknown team returns `invalid_input`), clears `ownerUserId`, strips `draftPushToken` and `draftWatchlistIds`, clears `team_id` on membership rows pointing at that team (legacy rows included), and bumps `rev`. This is the supported way to free a stuck team left by a legacy null-`gm_id` member without trusting a stale membership `team_id`.
     - `list-members`: body `{ leagueId }`. Requires active membership; returns active rows (`user_id`, `gm_id`, `team_id`, `role`, `joined_at`); commissioners also get `removed_at`.
     - `transfer-commissioner`: body `{ leagueId, newCommissionerUserId }`. Requires current commissioner and a target active member; `transfer_league_commissioner_tx` locks the league row (concurrent transfers serialize), updates both roles atomically (old commissioner becomes `member`, target becomes `commissioner`), rejects a legacy member whose `gm_id` is missing (it must first be safely backfilled through `backfill_member_gm_tx`), and mirrors the new GM id into `state_json.commissionerUserId` while bumping `rev`.
     - `register-push-token` (optional follow-up in §8, not v1).
   - Request body size cap (for example 3 MB to allow a 2 MB state plus JSON overhead) and strict JSON validation.
   - Never log passwords, hashes, invite codes, or tokens.
   - Error contract: `invalid_code_or_password`, `rate_limited`, `access_denied`, `update_required`, `invalid_input`, `server_error`.
2. **`league-clock` hardening**:
   - Confirm `CLOCK_CRON_SECRET` is set on the deployed function and matches `clock_config.value->>'secret'` before the lock.
   - Use a timing-safe comparison for `x-clock-secret`.
   - Remove `serviceKeyPrefix` from the `x-clock-diag` response (or remove the diagnostic branch).
   - Keep the service role inside the function only. `clock_kv` and `clock_config` stay service-role only.
3. **Rate limiting**:
   - Use a service-role-only table `league_join_attempts` keyed by scope/user/IP/league with counters and windows. Count **failed** join attempts and **all** create attempts; successful legitimate joins during a friend-group rejoin must not lock the group behind one shared IP.
   - Suggested defaults: 10 failed joins per 15 minutes per user and per IP; 3 league creations per day per user and per IP, plus a global cap. Temporary lockout after repeated wrong passwords.
   - Prune old rows on each call.
   - Legacy rejoin window uses a separate, higher successful-join allowance.

### 3.6 Limits and validation

- Before setting caps, measure the largest live `state_json` and box score payload with SQL. Check whether legacy rows still contain `state_json.sharedBoxScores`; those are old and larger. If any exist, migrate/prune the inline payload before applying a cap (or exclude `sharedBoxScores` from the cap expression until cleared).
- Proposed caps: `state_json` (excluding legacy `sharedBoxScores`) `<= 2 MB`, each box score payload `<= 250 KB`. Edge Function body cap 3 MB. Enforce the DB caps with BEFORE INSERT/UPDATE triggers that raise a clear error; the client maps these errors to a readable message.
- Cap invite-code length (5–40 chars) and league name length (`<= 60`).
- Keep the client-side 1.5 MB warning in `localStore.ts` unchanged for local saves; it is a warning, not a cloud cap.
- Validate that `state_json` is a JSON object and has a supported `schemaVersion` on create; normal member updates are trusted but size-capped.
- Keep the existing `rev` compare-and-swap logic, now inside member-only UPDATE rules.

## 4. Client Changes

### 4.1 One async session boundary

- Add `ensureCloudSession()` in `src/storage/supabaseClient.ts`:
  - Read the stored session with `supabase.auth.getSession()`.
  - If none, call `signInAnonymously()` once; cache the in-flight promise so parallel callers do not create multiple users.
  - Return `{ client, userId }` or a typed error; do not throw for offline.
- Do **not** call `ensureCloudSession()` from `getSupabaseClient()`, app startup, `fetchServerTime()`, or any single-player path. `fetchServerTime()` stays public via `get_server_time` so single-player OffseasonTab never creates an anonymous user.
- Call it at the start of every cloud operation that requires membership/data: push/force-push, pull, create/join (Edge Function user token), box score fetch/push, Realtime subscription, and foreground/clock catch-up for cloud leagues. Once a cloud league is active on this device, the session is normally already present; ensure it again before operations that run after a long background and re-check on foreground.
- For the synchronous Realtime helper (`subscribeLeagueUpdates`), either make it async (`await ensureCloudSession()` before subscribing) or call it only after the caller has awaited `ensureCloudSession()`. Update `App.tsx` call sites and the subscribe/unsubscribe return contract accordingly.
- Outbound Supabase requests automatically include the session JWT once signed in. If refresh fails or the session is gone, show a clear message: rejoin with the league code and password (the old membership belongs to the old anonymous user).
- Offline: keep local play and the existing offline badge; retry session creation and sync on the next cloud action or foreground event.

### 4.2 League creation lifecycle

Current flow (`App.tsx:1510-1545`, `leagueFactory.ts:37`, first push at `1820-1871`) creates a local shell with a timestamp id, saves it, opens onboarding, then deals and pushes. New flow:

1. Multiplayer create still builds the local shell in the `mp` slot and opens onboarding, using a temporary local id. **No server row is created yet**, so cancelling onboarding leaves no orphan cloud league.
2. When the franchise pick deals the first snapshot (or another persist path sees a multiplayer snapshot with no cloud row and no `cloudCreatedLeagueId`), call `league-admin` `create-league` before the first UPDATE, passing the dealt snapshot's `stateJson`, name, local GM id, and optional password chosen in the create dialog.
3. On success, replace `snapshot.league.id` with the server-returned invite code, update `leagueSlots` metadata and local storage, then continue the normal cloud UPDATE. Do this replacement in one place before any box score keys/metadata are written so the old temporary id never reaches cloud tables.
4. If the Edge Function fails offline, keep the snapshot local in the `mp` slot with a durable per-namespace pending-creation marker (`cloud:create-pending` stored with the local save, not only in memory) and a "Not synced yet" label. On app start, foreground, sync, and every persist, check the marker **before** `ensureLeagueMembership`/pull/push and retry `create-league`; never treat the temporary local id as a legacy invite code. Clear the marker only after the returned invite code replaces the temporary id in the snapshot, storage, and slot metadata. Do not insert directly.
5. If the row was deleted by an operator after creation, pushes get a terminal 403/not-found; show "This league is no longer available" instead of endless retries.
6. Single-player creation never calls Supabase.

### 4.3 Join, legacy rejoin, and sync

- **Manual join** (`App.tsx:1135-1225`, `MainMenuScreen.tsx`, `cloudSync.ts`): Main menu Join gains an optional password field. Call `join-league` first; on success call `pullLeagueFromCloud` (normal member RLS). Remove the direct "pull by ID without membership" path. On failure show generic "Code or password is incorrect" for `invalid_code_or_password`, a separate message for `rate_limited`, and "Update the app or ask for a new invite" for auth/access errors. The existing franchise picker still opens after joining.
- **Existing active cloud leagues** (including old saves where `league.multiplayer` is absent/true): add `ensureLeagueMembership(snapshot)` called on activation and foreground before pull/push/catch-up (and after the pending-creation check). If the user already has a session and membership, no join call is needed. If membership is missing (for example after the lock or after upgrading an existing install), call `join-league` with the locally stored league id as the code and the stored local GM id. Do **not** wipe the slot or delete unsynced changes during this path; preserve the existing unsynced marker behavior and retry the pending push after membership succeeds. If legacy joins are closed or the code is invalid, show an in-app rejoin prompt for this saved league (league code prefilled, password field) that calls `join-league`, not only the main-menu Join form; never silently go offline.
- **Legacy migration (`security_version = 0`)**:
  - New leagues get `security_version = 1` and a random invite code.
  - Existing league rows stay joinable by code through `league-admin` during a bounded migration window (for example 30 days from cutover; store `legacy_join_until` in server config or a table). Legacy joins are rate-limited and use the stored `commissionerUserId` rule in §3.4.
  - After the window, legacy leagues require a password (commissioner sets it with `set-password`; operator can set it via SQL if the commissioner is gone). Saved-league rejoin prompts for the password in the app.
  - Existing members add themselves via the join function; their existing local GM id and team claims remain valid (the player id format does not change).
- **Remove both direct INSERT branches** in `cloudSync.ts` (`pushSnapshotToCloud` lines 110-118 and `forcePushSnapshotToCloud` lines 167-175). Push/force-push only UPDATE an existing member row. If the row is missing or access is denied, return a terminal access error.
- **`PersistController`**: treat 401/403/not-found/`invalid_code_or_password` as terminal access errors, not offline. Clear queued pending pushes for that league, stop retrying, and show one clear alert. Keep offline/5xx retry behavior unchanged. (Current code requeues any failed push at `persistController.ts:584-593`, which would loop forever.)
- **`fetchServerTime`** stays auth-free and unchanged for local play. Cloud calls that need membership use the ensured session.
- **Box score helpers** (`cloudBoxScores.ts`) keep their interface; add session assurance at their async call boundary or ensure callers have called `ensureCloudSession()` first. All reads/writes become member-only via RLS.
- **Settings / help copy**: update `SettingsModal.tsx` share message, `src/app/helpCopy.ts` join/share hints, and `MainMenuScreen.tsx` join form for the optional password and new invite-code copy.
- **GM identity**: keep the local GM id (`mp-...` / player id) for `ownerUserId`, `commissionerUserId`, checklists, and team claims to avoid breaking existing saves. Access control uses `auth.uid()` and membership, not the local GM id. Moving claims to `auth.uid()` is a separate future change.

## 5. Legacy Cutover and Rollout

Existing leagues were created with predictable IDs and open access. They need a safe path forward.

1. **Back up first:** take a Supabase database backup (or `pg_dump` export) and save the current `schema.sql`/grants. Record max `state_json` and box score sizes and whether legacy `state_json.sharedBoxScores` rows exist.
2. **Rehearse on a second Supabase project (recommended):** apply the full locked schema there, enable anonymous sign-ins, deploy both Edge Functions, and run the security checks plus the two-device flow. "Verify the new build before the lock" cannot test member-only rejection while live open policies are active, so the full locked test must happen on staging.
3. **Deploy additive pieces to live:** new tables/columns/triggers, password RPCs, and `league-admin`; enable anonymous sign-ins; confirm `CLOCK_CRON_SECRET` matches `clock_config`; deploy the hardened `league-clock`. No lock yet.
4. **Ship the new app build:** preview build with silent session, create/join via Edge Function, password field, terminal access errors, and legacy auto-membership. Verify on web and at least two real devices against staging; then test against live while old policies still allow access.
5. **Apply the live lock as one step:** run the policy/grant migration (revokes, `is_league_member` policies, security-definer rev-ping trigger, limits), then verify with `scripts/verifySupabaseSecurity.ts` and Supabase database lints.
6. **Announce the update.** After the lock, old app builds—including preview build 1.0.0 (1)—cannot sync cloud leagues. They still open local single-player saves. Players on old builds see sync/join failures; they must install the new build and rejoin legacy leagues with their code.
7. **Close the legacy window later:** set the legacy join deadline (30 days suggested); remind commissioners to set a password via Settings; after the deadline require passwords for legacy leagues.

**Rollback:** keep the prior schema SQL in git and as a saved snippet. Emergency rollback reopens the old policies/grants (a security regression) or restores data from backup. Never roll back by disabling authentication for all tables without a plan to re-lock.

## 6. Files Likely to Change

| File | Change |
|---|---|
| `supabase/schema.sql` | New tables/columns/triggers, membership helper, RLS policies, grants/revokes, limits, role column, nullable `team_id`, `security_version` |
| `scripts/leagueAdminEdge.ts` (new) | `create-league` (transactional RPC), `join-league`, `set-password`, `remove-member`, `unban-member`, `release-team`, `list-members`, `transfer-commissioner`, session user check, limiter |
| `supabase/functions/league-admin/index.ts` | Built bundle (add to `.gitignore`, like `league-clock/index.ts`) |
| `package.json` | Add `build:league-admin-function` script |
| `scripts/clockEdge.ts` | Timing-safe secret compare, remove key prefix from diagnostics |
| `scripts/verifySupabaseSecurity.ts` (new) | Live negative/positive security checks (local keys only, not committed) |
| `src/storage/supabaseClient.ts` | `ensureCloudSession()` + typed session result |
| `src/storage/cloudSync.ts` | Session boundary, remove both direct inserts, join/create via Edge Function, membership check, Realtime async setup, terminal access errors |
| `src/storage/localStore.ts` | Persist/clear per-namespace `cloud:create-pending` marker (plus saved league rejoin state) |
| `src/storage/cloudBoxScores.ts` | Session assurance; behavior otherwise unchanged under member RLS |
| `src/storage/leagueFactory.ts` | Random invite helper / temporary local id handling as needed |
| `App.tsx` | Create lifecycle + pending-creation retry, join password flow, legacy membership and saved-league rejoin prompt on activation/foreground, share code, error alerts |
| `src/screens/MainMenuScreen.tsx` | Join password field and error copy |
| `src/components/SettingsModal.tsx` | Share code message, password setup, commissioner member list with remove/unban/promote actions |
| `src/app/helpCopy.ts` | Join/share help text |
| `src/app/persistController.ts` | Terminal access-error handling and clearing queued pushes |
| `tests/` and `tests/ui/` | Session helper, error mapping, join/create/legacy rejoin UI tests; update cloud mocks |
| `supabase/README.md`, `MULTIPLAYER.md`, `HANDOFF.md` | Setup, auth model, cutover, limitations |

## 7. Verification Plan

### 7.1 Automated security checks

Add `scripts/verifySupabaseSecurity.ts` (run with `tsx`; uses `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` from the local environment only) and check:

1. **Anon denial:** unauthenticated requests with the publishable key cannot SELECT, INSERT, UPDATE, or DELETE any of `leagues`, `league_shared_box_scores`, `league_box_scores`, `league_rev_pings`, `league_members`, `league_secrets`, `league_join_attempts`; cannot execute password RPCs or `is_league_member` as `anon`.
2. **Anonymous user A creates** a test league via `league-admin`. Verify the returned id matches the random format, A can read/update, and a direct INSERT into `leagues` from A fails.
3. **User B (non-member):** cannot read/update/delete the league, box scores, or pings; cannot subscribe to Realtime pings for it (negative Realtime test: no event fires); cannot join with a wrong code or wrong password; gets generic `invalid_code_or_password`.
4. **Commissioner checks:** B joins with the right code/password; `list-members` returns active members to both A and B (removed rows only to the commissioner); B cannot call `set-password`, `remove-member`, `unban-member`, `release-team`, or `transfer-commissioner`; after A promotes B, B can; removing a member blocks their next read/update and blocks them from rejoining with the same user; `unban-member` restores access; `release-team` frees a claimed legacy team and clears its alerts; the last active commissioner cannot be removed.
5. **Rate limits:** repeated wrong passwords lock out; creation over limit is rejected; legacy success joins are not counted as failures.
6. **Limits:** oversized `state_json` and box score payloads are rejected; malformed/oversized function bodies are rejected.
7. **Clock:** `league-clock` without/with wrong `x-clock-secret` returns 401; with the right secret it runs. Verify `x-clock-diag` does not return any key prefix.
8. **Realtime positive:** a member receives a ping event when `leagues.rev` changes.
9. **Legacy path:** seed a test legacy league (service role), rejoin via `league-admin` with its old id and matching `commissionerUserId`, verify role assignment and that the migration window/expiry behaves as configured.
10. Cleanup test leagues/users through the service role at the end.

### 7.2 Regression checks

- `npx tsc --noEmit`, `npx expo lint`, `npm test`, `npm run test:ui`.
- Update Node unit tests and UI tests for changed cloud helpers and join/create screens.
- Rebuild both Edge Function bundles (`npm run build:clock-function` and `build:league-admin-function`) and deploy.
- Run Supabase database lints/advisor after the schema migration (RLS enabled, no always-true policies, fixed `search_path` on functions, no extension-in-public issues).
- Manual on staging, then live on the new build:
  - Fresh install: main menu, Single Player (verify no auth/user row is created), Create Multiplayer, invite code, friend joins on a second device, claim teams, trade, sim day, clock tick, box score lazy load, Realtime ping, draft push.
  - Legacy league: old save reopens, auto-join via code succeeds without wiping unsynced changes, sync resumes.
  - Offline: play offline, then reconnect and sync; failed creation retries without duplicate leagues.
  - Old build: verify it can no longer read or write after the lock. Expect old builds to show Offline and keep retrying failed pushes until the user updates; the new code cannot change that. Tell players to update before the lock.
  - Reinstall/session loss: a device that loses its anonymous session must rejoin with code/password; commissioner can remove the stale member and unban a legitimate member.
  - Pending creation: start a Multiplayer league offline, restart the app, go online; verify exactly one league is created and the temp id never reaches cloud tables.
  - Push notifications: confirm `Team.draftPushToken` delivery still works from the service-role clock.

## 8. Out of Scope / Accepted Limitations (v1)

- Per-team server validation or anti-cheat inside a shared league (members are trusted).
- Permanent accounts, email recovery, OAuth, or linking anonymous users to permanent identities. This can be added later by linking the anonymous user without changing membership.
- CAPTCHA on anonymous sign-in. Recommended if signup abuse appears; requires a native-compatible CAPTCHA integration.
- Rotating the invite code (the code is the primary key; rotation needs FK/cascade work) and deleting leagues from the app (keep delete as dashboard/service-role operator action).
- Push token privacy: `Team.draftPushToken` remains in shared `state_json`, readable by all members. Follow-up option: move tokens to a server-only table written via `league-admin` and read by the service-role clock.
- Removing a member does not reassign their team or clear `ownerUserId`; the commissioner handles that in-game (or the operator fixes it in the dashboard).

## 9. Definition of Done

- [ ] Anonymous sign-in works silently on native and web; single-player never signs in.
- [ ] `anon` role has no league/table access; non-members cannot read, change, delete, or subscribe to any league row or box score.
- [ ] Only members can access a league; only the Edge Function creates leagues, memberships, and roles.
- [ ] Commissioner-only actions are enforced server-side; a bad member can be removed and cannot rejoin with the same user; members can be listed, promoted, and unbanned.
- [ ] Invite codes are high entropy; optional password is hashed and never exposed.
- [ ] Join/create/attempt limits and payload caps are live and tested.
- [ ] Clock secret verified, timing-safe, diagnostics do not leak key details.
- [ ] Legacy league migration, rejoin window, saved-league password prompt, and old-build cutover (old builds show Offline until updated) are documented and tested.
- [ ] Two-device native multiplayer flow passes on the new build.
- [ ] `HANDOFF.md`, `MULTIPLAYER.md`, and `supabase/README.md` describe the new model and remaining limits.
