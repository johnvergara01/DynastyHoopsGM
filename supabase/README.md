# Dynasty Hoops GM Multiplayer Setup (Supabase)

The app runs fully in local mode without Supabase. Single-player leagues
(`league.multiplayer === false`) never touch the network at all. To enable
cloud sync and multiplayer leagues:

## 1. Create a Supabase project

1. Go to https://supabase.com and create a free project.
2. In the dashboard, open **SQL Editor** and paste the entire contents of
   `schema.sql` in this folder, then run it. This creates:
   - `leagues` — shared league state (JSONB blob + `rev` concurrency counter)
   - `league_members` — reserved for future auth-based membership
   - `clock_kv` / `clock_config` — league-clock edge function state (service-role only)
   - `get_server_time()` — authoritative server clock RPC
   - the `league-clock-tick` pg_cron job (requires the `clock_config` row below)

## 2. Configure the app

Create a `.env` file in the **repo root** (not committed; `EXPO_PUBLIC_*` vars
are public-by-design anyway):

```
EXPO_PUBLIC_SUPABASE_URL=https://YOUR-PROJECT.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=eyJhbGciOi...your-anon-key...
```

Find both values in Supabase: **Project Settings → API**.

For draft push notifications in native builds, also set
`EXPO_PUBLIC_EAS_PROJECT_ID` (your Expo project ID from `eas init`).

Restart the dev server (`npx expo start`) — `EXPO_PUBLIC_*` vars are inlined
at bundle time. The Dashboard sync badge should change from `LOCAL MODE` to
`CLOUD + LOCAL`.

For EAS builds, add the same vars under `env` in `eas.json` or as EAS
secrets/environment variables.

## 3. Play multiplayer

1. On the main menu choose **Multiplayer → Create League** (or **Single
   Player** for a local-only league).
2. The host finishes onboarding and picks a franchise — the league pushes to
   the cloud on the first save.
3. Friends choose **Multiplayer → Join League** and paste the league ID (or
   the whole invite message from **Settings → League & Cloud → Share league
   code**). The `league-...` id is extracted from pasted text.
4. After joining, the franchise picker opens; selecting a team claims it
   (`ownerUserId` = that device's GM id). Teams claimed by other GMs are
   tagged **OTHER GM**.
5. Each device manages only its own franchise. CPU teams ignore claimed
   teams. Trade offers are scoped to the addressed team.

## Scheduled league clock (Edge Function)

The shared clock runs as a Supabase Edge Function invoked every minute by
pg_cron — no external host needed. Deploy steps are in
[MULTIPLAYER.md](../MULTIPLAYER.md#edge-function-clock-recommended). Source:
`scripts/clockEdge.ts`; rebuild the bundle with
`npm run build:clock-function` after engine changes. The Node runner
(`npm run clock:league -- --all`, `compose.clock.yml`) remains a fallback;
only one clock should run per league.

## How sync works

- Every state change pushes the full snapshot with a compare-and-swap on the
  `rev` column — two devices can't silently overwrite each other.
- On conflict, the client pulls the latest cloud state and offers **Keep
  Mine** / **Load Latest**.
- With the edge clock deployed, `serverManagedClock` flips on and the server
  owns day progression, live draft deadlines, CPU trade resolution and draft
  push delivery. Devices refresh every minute (15 s during the draft).
- Without it, leagues stay on client-driven catch-up: each device sims due
  days locally and pushes.

## Known limitations

- No auth yet: the league ID is the secret — anyone with it can join and
  claim a team. Fine for friends; don't post IDs publicly.
- Box scores are stored locally per device (the latest 120 also travel in
  `state_json` for shared-league devices).
- Draft push needs a native build (`eas build`) — Expo Go cannot receive
  remote notifications.
