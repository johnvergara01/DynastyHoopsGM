This is an Expo/React Native mobile application (Dynasty Hoops GM — a basketball GM simulation). Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json` (currently 58).
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

This project uses npm (no `bun.lock`). Use `bunx` only if the project gains a bun lockfile.

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm add — resolves SDK-compatible versions
npm start / npx expo start  # start the dev server
npm run web                 # web preview (react-native-web)
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions

npm run verify:engine       # 5-season headless sim + assertions (scripts/verifyEngine.ts)
npm run analyze:engine      # same-roster scheme diagnostics (scripts/analyzeEngine.ts)
npm run analyze:styles      # style sweep: counters, reviews, paired fit test (--paired-only supported)
npm run analyze:style-realism  # style vs real 2024-25 NBA deltas (--games=8 --check; targets in scripts/nbaStyleTargets2025.ts)
npm run analyze:training    # training balance diagnostics (scripts/analyzeTraining.ts)
npm run analyze:balance     # seeded balance diagnostics (scripts/analyzeBalance.ts)
npm run analyze:rotations   # rotation mode comparison
npm run analyze:long        # long league audit: npm run analyze:long -- <seasons> <seed>
npm run analyze:trades      # trade model checks + seeded CPU trade sweeps
npm test                    # unit tests: 659 tests in 67 files (tests/*.test.ts, Node test runner via tsx)
npm run test:ui             # screen component tests: 106 tests in 10 files (Jest + jest-expo, tests/ui/*.test.tsx)
npx tsx scripts/analyzeBlowouts.ts   # blowout-rate diagnostics (all sections; --section=overview|coeff|paired|season|levers|isolate)
npx tsx scripts/sim10Seasons.ts      # 10-season analytics harness
```

Run `npx expo lint` and `npx tsc --noEmit` before declaring any task done. Run `npm test` for changes to trade, offseason, playoff, day-advance, waiver, draft, CPU AI, scouting, or storage/migration logic. Run `npm run test:ui` for screen/component changes. For engine changes also run `npm run verify:engine`. For style/sim tuning, run `npm run analyze:engine` and `npm run analyze:styles --paired-only` in the loop; after the change settles, re-run the full `npm run analyze:styles` and `scripts/analyzeBlowouts.ts`.

## Navigation & structure

This app does **not** use Expo Router or any navigation library. Do not migrate to it unless asked.

- Entry: `index.ts` → `App.tsx`. `App.tsx` owns the single `LeagueSnapshot` state, persistence, the busy overlay, onboarding, and a custom 4-tab bar (`hub` | `roster` | `trade` | `league`). A title screen (`MainMenuScreen`: Continue Season / New League / Settings / How to Play) opens first. The Hub tab shows `DashboardScreen` ("Today" hub), or `OffseasonScreen` while the season phase is `offseason`.
- Screens live in `src/screens/`: `MainMenuScreen`, `DashboardScreen`, `OffseasonScreen`, `RosterScreen`, `TradeScreen`, `LeagueScreen` and its sub-screens (`NewsScreen`, `HistoryScreen`, `DraftScreen`, `StandingsScreen`, `PlayoffsScreen`, `ScheduleScreen`). `LeagueScreen` is a segmented host for News (with News / History sub-tabs) / Draft / Standings / Playoffs / Schedule / Achievements.
- Shared UI lives in `src/components/`: `ui.tsx` (shared `Icon`, `Card`, `SectionLabel`, `Chip`, `Button`, `IconButton`, `ModalShell`, `EmptyState`, `Skeleton`, `Reveal`), `AppText.tsx` (`Text`, `DisplayText`), `charts.tsx`, modals (`PlayerQuickView`, `PlayerFilterModal`, `BoxScoreModal`, `SeasonRecapModal`, `BackupRestoreModal`, `SettingsModal`, `HowToPlayModal`, `HubChecklists`) and `PlayerPortrait` / `TeamLogo`. Helpers live in `src/utils/`, theme in `src/theme.ts` (`useTheme()`, `buildTheme`, `SPACE`/`RADIUS`/`TYPE`, light/dark).
- Engine code lives in `src/engine/` as pure functions: snapshot in → snapshot out. Validated user actions return `ActionResult<T>` and check `{ ok, error?, data? }`. `src/engine/finances.ts` projects contracts, dead money and cap space for this season plus 5 future seasons for the Roster Future finances modal.
- Storage lives in `src/storage/` (`hybridStore.ts` is the facade re-exporting `localStore.ts` for AsyncStorage snapshot/prefs, `boxScoreStore.ts` for per-game box scores, `leagueFactory.ts`, `snapshotDiff.ts`, and `cloudSync.ts` for push/pull/catch-up/server time; `migrations.ts` for pure schema migrations, `CURRENT_SCHEMA_VERSION = 27`; `cloudState.ts` for the pure cloud `state_json` mapping; `supabaseClient.ts` is optional cloud sync and is inert when env vars are unset).
- App orchestration helpers live in `src/app/` (React Native-free persist/cloud/conflict controller `persistController.ts`, hooks, tab bar, onboarding, busy overlay, `GameDaySplash`, `MilestoneBanner`, `UndoToast`, `HubTourModal`, `helpCopy.ts` (shared guide/tour/tips copy and navigation paths), `checklistState.ts` (Hub Getting started rules), `appSettings.ts` (including per-league Hub checklist state), `haptics.ts`); `App.tsx` owns state and wires screens.
- Diagnostics live in `scripts/` (run with `tsx`). `scripts/seededRandom.ts` gives reproducible seeds.
- Unit tests live in `tests/` (Node built-in test runner via `tsx`, run with `npm test`; 67 files, 659 tests). Screen component tests live in `tests/ui/` (Jest + jest-expo, `npm run test:ui`; 10 files, 106 tests; Jest only picks up `tests/ui/**/*.test.tsx`; covers the main screens, League sub-screens, Playoffs, PlayerQuickView, BoxScoreModal and the shell pieces). Each Node test file has `/// <reference types="node" />` at the top for Node type definitions. Use the builders and `withSeededRandom` from `tests/helpers.ts`; keep tests deterministic and prefer `assert.match` on stable text fragments over exact error copy.
- `HANDOFF.md` is the concise reference for architecture, conventions, known issues and next steps; update the relevant section when you finish a meaningful change. Do not grow it into a long session log — detailed history lives in git (`git log`; old log §3–§240 at `git show f7c6f75:HANDOFF.md`). `README.md` covers user-facing setup and features.

## Expo / build rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins. (`android/` may exist locally from `expo run:android`; it is gitignored.)
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md
- Building with EAS: use EAS (`eas build`, `eas submit`, `eas update`) — no local Xcode or Android Studio required. Run the CLI as `npx eas-cli@latest <command>` in this npm project. `eas.json` has development / preview / production profiles. Docs: https://docs.expo.dev/eas/index.md. The `preview` profile builds an `arm64-v8a`-only APK with serialized, memory-capped Gradle (two earlier builds hit a Gradle out-of-memory error on the Free-plan worker). The EAS Free plan has a monthly Android build limit; when it is used up, `eas build` fails before creating a build. In this container `eas build` needs `EAS_NO_VCS=1` (its git shallow clone fails).
- GitHub Actions fallback: `.github/workflows/build-android-apk.yml` builds an arm64-only release APK on push to `main` (path-filtered) or manual `workflow_dispatch` (choose the branch). It uses serialized, memory-capped Gradle with a 90-minute timeout, reads repo secrets `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY`, and signs with the debug key (no keystore secret; uninstall an EAS build before installing). It does not use the EAS quota.
- Web preview works (`npm run web`, `npx expo export --platform web`). `src/app/webAlert.ts` installs a web fallback for React Native Web's no-op `Alert.alert`: message alerts use `window.alert`, and button alerts use `window.confirm` (OK runs the primary non-destructive action, Cancel runs the cancel path). Native builds keep the system Alert; confirm dialogs still need a device check there. Desktop web has no reliable share sheet, so Share league code opens a copy prompt with the invite text.

## Rules of thumb

- Read `HANDOFF.md` sections 1–6 before engine work. Section 5 lists known issues, balance watch items and false leads already checked — do not re-investigate them. Old approaches marked reverted should not be retried without new evidence.
- Keep long loops of work behind the busy overlay in `App.tsx`, and yield to the UI thread between steps (the existing step/generator helpers are the pattern to follow).
- When you add a `LeagueSnapshot` field, make it optional, bump `CURRENT_SCHEMA_VERSION`, and add the next migration step in `src/storage/migrations.ts` so old saves keep loading. Add root-level fields to the cloud `state_json` push/pull mapping in `src/storage/cloudState.ts` (update the key-list test in `tests/storageMigrations.test.ts`). Nested player/team fields travel in cloud `state_json` automatically.
- Snapshots are immutable in the engine (spread returns new objects); never mutate engine state in place.
- For screens, use the shared `ui.tsx` components, `useTheme()` styles and `SPACE`/`RADIUS`/`TYPE` tokens. Say clearly when a UI change was not viewed on a device.

## Multiplayer continuation

- Read `MULTIPLAYER.md` and the multiplayer status in `HANDOFF.md` before changing shared leagues.
- The scheduled runner is `scripts/runLeagueClock.ts`. The container loop and deployment files are `scripts/clockLoop.ts`, `Dockerfile.clock` and `compose.clock.yml`. Run only one clock host per deployment.
- Operator controls support `--pause`, `--resume` and `--advance` for a single league. In-app commissioner controls ship in Settings → League & Cloud (`src/engine/clockControl.ts`).
- League alerts auto-register the device token on `Team.draftPushToken` (Settings → League Alerts) and the clock delivers all league alerts (draft, trades, deadline) with Expo receipt polling. `DRAFT_PUSH_ROUTES` remains an operator override.
- `league.multiplayer === false` marks a single-player league: it must never touch Supabase. Gate every cloud code path through `leagueSyncsToCloud()` (`src/storage/supabaseClient.ts`) — do not add new bare `isSupabaseConfigured` checks for league behavior.
- Verify real multi-device cloud behavior and native push delivery before calling multiplayer release-ready. Local checks alone do not verify deployment.

## Release shortcut

When the user says **"save project"** (or similar: "ship it", "build and push"), run all three steps in order:

1. **Verify** — `npx tsc --noEmit`, `npx expo lint`, `npm test`, `npm run test:ui`. Fix failures before proceeding.
2. **Commit + push** — stage everything, commit with the standard Devin trailer, `git push` to the current branch.
3. **EAS build** — `npx eas-cli@latest build --profile preview --platform android` for test builds (use `--profile production` only when the user says production/store). Report the build page link when it finishes.

Notes: no commit is required before `eas build` (it packages the working tree), but the commit first keeps the build reproducible. Supabase env vars for builds live in `eas.json` `env` blocks — keep them in sync with `.env` if the project URL or key changes. Test APKs (`preview` profile and the GitHub Actions workflow) are `arm64-v8a` only, so they do not install on old 32-bit phones or x86 emulators. If EAS refuses the build (monthly Free-plan limit), tell the user and point to the GitHub Actions workflow (push to `main` or manual `workflow_dispatch`) instead.
