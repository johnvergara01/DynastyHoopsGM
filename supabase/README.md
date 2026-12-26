# Dynasty Hoops GM Multiplayer Setup (Supabase)

The app runs fully in local mode without Supabase. To enable cloud sync and
multiplayer leagues:

## 1. Create a Supabase project

1. Go to https://supabase.com and create a free project.
2. In the dashboard, open **SQL Editor** and paste the entire contents of
   `schema.sql` in this folder, then run it. This creates:
   - `leagues` — shared league state (JSONB blob + `rev` concurrency counter)
   - `league_members` — reserved for future auth-based membership
   - `get_server_time()` — authoritative server clock RPC

## 2. Configure the app

Create a `.env` file in the **repo root** (not committed — add it to
`.gitignore` if you like; `EXPO_PUBLIC_*` vars are public-by-design anyway):

```
EXPO_PUBLIC_SUPABASE_URL=https://YOUR-PROJECT.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=eyJhbGciOi...your-anon-key...
```

Find both values in Supabase: **Project Settings → API**.

Restart the dev server (`npx expo start`) — `EXPO_PUBLIC_*` vars are inlined
at bundle time. The Dashboard sync badge should change from `LOCAL MODE` to
`CLOUD + LOCAL`.

For EAS builds, add the same vars under `env` in `eas.json` or as EAS
secrets/environment variables.

## 3. Play multiplayer

1. Player A finishes a league locally — it pushes to the cloud automatically.
2. Player A opens **GM Setup** (Dashboard) and shares their **league ID**
   (the value in the Multiplayer League ID field).
3. Player B installs the app, opens GM Setup, pastes the league ID, taps
   **Pull**, then selects an unclaimed team — selecting claims it
   (`ownerUserId` = their per-device GM id).
4. Each device manages only its own franchise. CPU teams ignore claimed
   teams. Trade offers are scoped to the addressed team.

## Scheduled league clock

The optional Node clock runner advances leagues when no device is connected.
See [MULTIPLAYER.md](../MULTIPLAYER.md) for the command, scheduling interval
and box-score retention. Run it on a scheduled host with the existing project
environment variables. The runner has not been deployed automatically.

## How sync works

- Every state change pushes the full snapshot with a compare-and-swap on the
  `rev` column — two devices can't silently overwrite each other.
- On conflict, the client pulls the latest cloud state and discards its own
  pending change ("Sync Conflict" alert).
- `next_sim_timestamp` + the server clock drive day progression; each device
  sims due days locally and pushes. Offline play uses the local clock and
  syncs when back online.

## Known limitations

- No auth yet: the league ID is the secret — anyone with it can join and
  claim a team. Fine for friends; don't post IDs publicly.
- Each device sims the entire league locally; concurrent sims waste some
  work before CAS resolves. A server-side sim (Edge Function) is the
  proper long-term fix.
- Box scores are stored locally per device and are not synced.
