# Multiplayer

Single-player remains the default. The main menu splits the choice: **Single
Player** creates a local-only league (`league.multiplayer === false`) that
never touches Supabase — no pushes, pulls, server clock or draft deadlines.
**Multiplayer → Create League** starts a shared league; **Join League** pulls
one by ID (or a pasted invite message). Older saves without the flag keep the
legacy cloud behavior. `leagueSyncsToCloud()` in `src/storage/supabaseClient.ts`
is the single gate every cloud code path checks.

Cloud leagues share the league snapshot,
with one claimed franchise per GM and CPU management for unclaimed teams.

## Gameplay

- Two-team CPU offers resolve at the next league tick. GM offers require the
  receiving GM's response. Three-team proposals require every participating
  GM's approval and resolve on a tick after revalidation. A proposer can withdraw.
- Free-agency offers belong to each GM's team. Players compare competing offers
  using salary and team preference. Shared-league news names the team
  ("BOS signs ...") instead of writing "you" for another GM's offer. Trade
  proposals from an old league year expire at season rollover, and accepted or
  declined GM trade proposals push an alert to the proposer.
- Live drafts use a shared deadline, immediate CPU picks, and ordered team
  watchlists for expired picks. GMs can pick immediately or select Auto-Pick Me.
- New leagues offer a 1, 3, 5, 10 or 15 minute draft timer. Five is the default.
  The commissioner can change it later in Settings → League & Cloud.
- Inactive teams retain their GM claim while CPU auto-pilot manages them.
  The default window is one season, with two- and three-season choices at setup.
  The commissioner can change the window in Settings → League & Cloud.
  Resume GM Control returns management to the GM.
- The league creator automatically becomes the commissioner. Only the
  commissioner sees league-wide controls in Settings → League & Cloud (clock
  commands, draft timer, auto-pilot window, share league code); league rule
  changes are also rejected in the engine for non-commissioner GMs. On leagues
  created before this rule, the first GM to claim a team can still manage
  rules until a commissioner is set, and the first clock-command issuer
  becomes commissioner.
- The commissioner shares the league from Settings → League & Cloud → Share
  league code, or from the main menu's Multiplayer → Join League flow on the
  other device. Friends paste the invite message (or just the `league-...`
  id) into Join league on the main menu; the id is extracted from the pasted
  text. After joining, the franchise picker opens so the new GM chooses their
  team — the join flow pre-claims the first free franchise as a fallback.
- The league commissioner can pause, resume, advance or fast-forward the
  shared clock from Settings → League & Cloud. Commands apply on the next
  clock tick (about a minute) and expire after 30 minutes. Fast-forward runs
  offseason steps back-to-back until the live draft or the new season starts —
  use it to skip waiting through free agency. In the regular season and
  playoffs it simulates 5 game days in one tick; every simulated game's box
  score is stored (a multi-day tick no longer keeps only the last day).
- Offseason clock steps (phase transitions and each free-agency day) tick once
  per hour; the regular season keeps the league's sim interval. The live draft
  pauses the clock while GMs pick.
- The shared simulation uses a repeatable random stream per league tick.
  Devices refresh every minute, or every 15 seconds during the draft. The
  live draft countdown uses the server clock offset rather than raw device time.

## Sync and offline behavior

- Compare-and-swap conflicts first try a silent three-way rebase
  (`snapshotMerge.ts`): disjoint changes merge and re-push. Concurrent prepends
  to `news` and `tradeHistory` (for example a local trade plus a clock recap)
  keep both new items instead of conflicting on index 0.
- If a cloud push fails (offline), the latest local change stays queued in
  `PersistController` and is retried on the next poll, on app foreground, or
  when Sync is pressed. A per-namespace `snapshot:unsynced` marker keeps the
  change queued across app restarts, so startup catch-up retries it before a
  remote pull can replace it; local-clock catch-up simulations whose push
  failed are queued the same way. Polling and pulls pause while a change is
  pending or the Sync Conflict prompt is open, so a remote pull cannot
  overwrite an unsynced local change or the user's conflict choice.
- Joining a league fetches without caching first, then clears the old
  multiplayer slot and saves the claimed snapshot once.

## Scheduled clock

Run the clock from a persistent Node host with the project's existing Supabase
environment variables. Schedule one invocation per minute.

```sh
npm run clock:league -- --all
npm run clock:league -- <league-id>
```

The runner activates the server-managed clock for each dealt league it processes.
The app then reads shared progression and disables manual simulation. Each run
handles up to 30 due clock steps per league (with a 15 s per-league soft budget
and a 20 s tick budget shared by all leagues) and advances draft slots as
needed. Leftover due steps stay due and resume on the next invocation, so a
league idle for weeks catches up in a few minutes instead of one game day per
minute. A concurrent revision change is retried on the next invocation. The latest
120 box scores are shared per league and cached on devices that refresh. Older
scores remain available on devices that already saved them.

### Cloud data layout (2026-12-28)

- `leagues.state_json` no longer carries `sharedBoxScores` — it holds only
  league state (~hundreds of KB), so every clock tick, CAS push and pull is
  cheap. Legacy rows with inline `sharedBoxScores` still read correctly and
  migrate to the side table on the next clock write.
- `league_shared_box_scores` (one row per league: `box_ids` + a legacy
  `payload` fallback column) stores the id list of the last ~120 game sims.
  The actual sims live in `league_box_scores` — one row per game
  (`league_id`, `game_id`, `payload`, ~20 KB each) — so clients fetch a
  single game on demand instead of a ~2.4 MB blob, and the clock only
  writes the games it just simulated. A multi-day tick injects the stored
  payload once and merges each day's results onto it, so all days in the batch
  are upserted. The clock runners are the only
  writers in normal operation; they load the payload lazily (only when a
  game day may sim, or before a write that must preserve/migrate it),
  upsert just the new game rows, and prune rows that fell out of the
  last-120 window. Legacy `league_shared_box_scores.payload` rows still
  read correctly and migrate on the next write.
- Poll loops first `select rev` (~200 B) and skip the full pull when the
  cloud revision hasn't moved.
- The per-minute clock scan only fetches leagues that can need work:
  `clock_command_pending` (commissioner commands, including resume on a
  paused league), or unpaused leagues that are due (`next_sim_timestamp`)
  or in the live draft (`draft_active`). Flag columns are maintained by
  app pushes and runner writes; a league `updated_at` within the last
  10 minutes is always scanned so stale clients that don't write the
  flags still get their clock commands processed.
- Clients subscribe to Supabase Realtime `postgres_changes` on their
  league's `league_rev_pings` row — a trigger mirrors `leagues.rev` into a
  tiny table so change notifications don't broadcast ~400 KB of
  `state_json` per tick. The 15 s/60 s poll remains as a fallback. Requires
  `league_rev_pings` in the `supabase_realtime` publication (added by
  `supabase/schema.sql`; `leagues` itself is removed from the publication).

Without a scheduled host, leagues remain on client-driven catch-up. The
recommended deployment is the Supabase Edge Function below; the Node runner
remains as a fallback.

## Edge function clock (recommended)

The shared clock runs as a Supabase Edge Function invoked every minute by
`pg_cron`. Source: `scripts/clockEdge.ts`; bundled output:
`supabase/functions/league-clock/index.ts`. Rebuild after engine changes with
`npm run build:clock-function`.

Deploy:

1. Apply `supabase/schema.sql` (idempotent — re-running is safe). The
   2026-12-28 additions are `league_shared_box_scores`, `league_box_scores`,
   `league_rev_pings` (+ its trigger and the publication swap), the
   `draft_active`/`clock_command_pending`/`clock_paused` tick-filter
   columns, and the `next_sim_timestamp` index; all are required for the
   current cloud layout, realtime pings and the filtered clock scan.
2. Bundle and deploy the function. With the Supabase CLI:
   `supabase functions deploy league-clock`. Or paste
   `supabase/functions/league-clock/index.ts` into the dashboard function
   editor.
3. Set function secrets: `supabase secrets set CLOCK_CRON_SECRET=<random>`
   (and `DRAFT_PUSH_ROUTES` if used). `SUPABASE_URL` and
   `SUPABASE_SERVICE_ROLE_KEY` are provided automatically.
4. Insert the cron config row so pg_cron can call the function:

   ```sql
   insert into public.clock_config (key, value) values ('league-clock', '{
     "url": "https://<project-ref>.supabase.co/functions/v1/league-clock",
     "anon_key": "<project anon key>",
     "secret": "<CLOCK_CRON_SECRET value>"
   }'::jsonb);
   ```

The function requires the `x-clock-secret` header in addition to the gateway
JWT check, so the public endpoint cannot be spammed. Draft-push delivery state
lives in `clock_kv` (service-role only) instead of a file. The Node runner and
Docker container below remain a working alternative; only one clock should run
at a time per league.

Status (verified 2026-12-27): this deployment is live. The schema objects,
`get_server_time()`, RLS policies, the active `league-clock-tick` cron job and
the `clock_config` row are present in the live project. The function has run
with no errors (1,112 invocations in 19 hours, ~0.5 s average) and the app's
cloud connection works. The Node runner is not running there.

## Clock container

On a Docker host, supply the existing Supabase environment variables to Compose
and run `docker compose -f compose.clock.yml up -d --build`. The container runs
one clock pass at a time and waits approximately one minute between starts.
The named volume retains draft notification delivery records. Check progress
with `docker compose -f compose.clock.yml logs -f`.

The clock operator can pause or resume a league using
`npm run clock:league -- <league-id> --pause` or `--resume`. Resuming shifts
the simulation and draft deadlines by the time spent paused.

An operator can advance one league once with
`npm run clock:league -- <league-id> --advance`. This resets its next simulation
time to one interval after the advance. Active draft timers are respected.
This command requires the same host environment as the clock.

Commissioner in-app commands (pause/resume/advance) travel inside the league
snapshot and are applied by the runner on its next tick, so they work without
operator access. See `src/engine/clockControl.ts`.

## League alerts (push delivery)

Native development or production builds are required for remote push.
In league settings, a GM can select Enable League Alerts; the device registers
its Expo token on the team in the shared snapshot and the clock delivers
alerts automatically. One opt-in covers every actionable event:

- **Draft pick** — your selection is on the clock (channel `draft`).
- **Trade offer** — a CPU team offered your franchise a trade.
- **Trade result** — the other GM accepted or declined your trade proposal.
- **Three-team trade** — a proposal needs your approval.
- **Trade deadline** — reminders at ~7 days, 3 days and the final day out.

Event detection lives in `leaguePushEvents` (`src/engine/draftPush.ts`); all
pending events are sent in a single batched Expo request per tick. The token
refreshes silently when the device's Expo token rotates (next time Settings is
opened). Set `EXPO_PUBLIC_EAS_PROJECT_ID` in the app build environment if the
project ID is not already present in Expo configuration (`eas init` covers
this). A **Send test notification** button in the same section exercises the
full Expo pipeline on demand. Tapping a draft alert opens the League tab's
Draft board; trade/deadline alerts open the Trade tab.
`DRAFT_PUSH_ROUTES` remains as an operator override (a JSON object mapping
`leagueId:teamId` routes to tokens) and wins over snapshot registrations.
The container sets `DRAFT_PUSH_STATE_PATH` to its persistent volume.
For a non-container host, set that path to a writable persistent file.
Accepted Expo tickets are recorded to avoid repeat sends, and the clock polls
Expo receipts (after the recommended 15-minute delay) so failed deliveries
like `DeviceNotRegistered` are logged.

## Remaining work

- Server-clock flow verified on live Supabase with two browser profiles on the
  web preview (2026-12-27, test league deleted afterwards): GM A created a
  league and claimed Boston; GM B joined by ID and claimed Atlanta (Boston shown
  as OTHER GM); the edge clock flipped `serverManagedClock` within a minute;
  commissioner "Advance one day" advanced Game Day 1 → 2 (8 games, shared box
  scores, news) and both tabs refreshed; "Pause clock" set `clockPausedAt` and
  "Resume clock" cleared it and shifted `nextSimTimestamp` by the paused time;
  GM A proposed Shepard ↔ Gill, GM B saw it in the Hub GM ACTIONS inbox and
  accepted on the Trade tab; both rosters, payrolls, trade history and news
  matched on both tabs. Every push was a clean CAS revision (rev 0 → 11, no
  conflicts). Still open: repeat on two real native devices.
- Foreground refresh for shared leagues: when the app returns to the
  foreground, `App.tsx` calls `catchUpServerDays`, which for a server-managed
  league pulls the latest cloud row at once (no local sim) and updates the
  screen. This runs on AppState → active (native and web) and, on web, also on
  `window` focus and `document` visibility → visible, so a tab that was hidden
  does not wait for the 60 s poll. Hidden browser tabs still do not poll.
- Verify push delivery on native devices (draft pick, trade offer, three-team
  approval, trade deadline, and the Send test notification button). Not tested
  yet as of 2026-12-27. Web preview cannot test Expo push, the native Share
  sheet or `Alert` action buttons.
- Simultaneous GM actions were verified once on live Supabase (join + trade);
  keep an eye on CAS conflict dialogs during heavier multi-GM testing.
