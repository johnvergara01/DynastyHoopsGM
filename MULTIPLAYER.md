# Multiplayer

Single-player remains the default. Cloud leagues share the league snapshot,
with one claimed franchise per GM and CPU management for unclaimed teams.

## Gameplay

- Two-team CPU offers resolve at the next league tick. GM offers require the
  receiving GM's response. Three-team proposals require every participating
  GM's approval and resolve on a tick after revalidation. A proposer can withdraw.
- Free-agency offers belong to each GM's team. Players compare competing offers
  using salary and team preference.
- Live drafts use a shared deadline, immediate CPU picks, and ordered team
  watchlists for expired picks. GMs can pick immediately or select Auto-Pick Me.
- New leagues offer a 1, 3, 5, 10 or 15 minute draft timer. Five is the default.
- Inactive teams retain their GM claim while CPU auto-pilot manages them.
  The default window is one season, with two- and three-season choices at setup.
  Resume GM Control returns management to the GM.
- The league commissioner can pause, resume or advance the shared clock from
  Settings → League & Cloud. The first GM to issue a command becomes the
  commissioner; commands apply on the next clock tick (about a minute) and
  expire after 30 minutes.
- The shared simulation uses a repeatable random stream per league tick.
  Devices refresh every minute, or every 15 seconds during the draft.

## Scheduled clock

Run the clock from a persistent Node host with the project's existing Supabase
environment variables. Schedule one invocation per minute.

```sh
npm run clock:league -- --all
npm run clock:league -- <league-id>
```

The runner activates the server-managed clock for each dealt league it processes.
The app then reads shared progression and disables manual simulation. Each run
handles up to five due days per league and advances draft slots as needed.
A concurrent revision change is retried on the next invocation. The latest
120 box scores are shared in the league snapshot and cached on devices that
refresh. Older scores remain available on devices that already saved them.

Without a scheduled host, leagues remain on client-driven catch-up. No hosted
scheduler has been deployed from this workspace.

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

## Draft push delivery

Native development or production builds are required for remote push.
In league settings, a GM can select Enable Draft Push; the device registers
its Expo token on the team in the shared snapshot and the clock delivers
alerts automatically. The token refreshes silently when the device's Expo
token rotates. Set `EXPO_PUBLIC_EAS_PROJECT_ID` in the app build
environment if the project ID is not already present in Expo configuration.
`DRAFT_PUSH_ROUTES` remains as an operator override (a JSON object mapping
`leagueId:teamId` routes to tokens) and wins over snapshot registrations.
The container sets `DRAFT_PUSH_STATE_PATH` to its persistent volume.
For a non-container host, set that path to a writable persistent file.
Accepted Expo tickets are recorded to avoid repeat sends for the same pick,
and the clock polls Expo receipts (after the recommended 15-minute delay)
so failed deliveries like `DeviceNotRegistered` are logged.

## Remaining work

- Deploy the container on a host and verify push delivery on native devices.
- Verify simultaneous GM actions against a live Supabase project.
