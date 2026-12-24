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
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions

npm run verify:engine       # 5-season headless sim + assertions (scripts/verifyEngine.ts)
npm run analyze:engine      # same-roster scheme diagnostics (scripts/analyzeEngine.ts)
npm run analyze:styles      # style sweep: counters, reviews, paired fit test
npm run analyze:training    # training balance diagnostics (scripts/analyzeTraining.ts)
npm run analyze:balance     # seeded balance diagnostics (scripts/analyzeBalance.ts)
npm test                    # unit tests: 306 tests (tests/*.test.ts, Node test runner via tsx)
npm run test:ui             # screen component tests (Jest + jest-expo, tests/ui/*.test.tsx)
npx tsx scripts/analyzeBlowouts.ts   # blowout-rate diagnostics (all sections; --section=overview|coeff|paired|season|levers)
npx tsx scripts/sim10Seasons.ts      # 10-season analytics harness
```

Run `npx expo lint` and `npx tsc --noEmit` before declaring any task done. Run `npm test` for changes to trade, offseason, playoff, day-advance, waiver, draft, CPU AI, scouting, or storage/migration logic. For engine changes also run `npm run verify:engine`. For style/sim tuning, run `npm run analyze:engine` and `npm run analyze:styles --paired-only` in the loop; after the change settles, re-run the full `npm run analyze:styles` and `scripts/analyzeBlowouts.ts`.

## Navigation & structure

This app does **not** use Expo Router or any navigation library. Do not migrate to it unless asked.

- Entry: `index.ts` → `App.tsx`. `App.tsx` owns the single `LeagueSnapshot` state, persistence, the busy overlay, onboarding, and a custom 4-tab bar (`hub` | `roster` | `trade` | `league`). The Hub tab shows `DashboardScreen`, or `OffseasonScreen` while the season phase is `offseason`.
- Screens live in `src/screens/` (`DashboardScreen`, `OffseasonScreen`, `RosterScreen`, `TradeScreen`, `LeagueScreen` and its sub-screens). `LeagueScreen` is a segmented host for News / History / Standings / Playoffs / Schedule.
- Shared UI lives in `src/components/`, helpers in `src/utils/`, theme in `src/theme.ts` (`useTheme()`, `buildTheme`, light/dark).
- Engine code lives in `src/engine/` as pure functions: snapshot in → snapshot out. Validated user actions return `ActionResult<T>` and check `{ ok, error?, data? }`.
- Storage lives in `src/storage/` (`hybridStore.ts` is the facade re-exporting `localStore.ts` for AsyncStorage snapshot/prefs, `boxScoreStore.ts` for per-game box scores, `leagueFactory.ts`, `snapshotDiff.ts`, and `cloudSync.ts` for push/pull/catch-up/server time; `migrations.ts` for pure schema migrations; `cloudState.ts` for the pure cloud `state_json` mapping; `supabaseClient.ts` is optional cloud sync and is inert when env vars are unset).
- App orchestration helpers live in `src/app/` (React Native-free persist/cloud/conflict controller `persistController.ts`, hooks, tab bar, onboarding and busy overlay); `App.tsx` owns state and wires screens.
- Diagnostics live in `scripts/` (run with `tsx`). `scripts/seededRandom.ts` gives reproducible seeds.
- Unit tests live in `tests/` (Node built-in test runner via `tsx`, run with `npm test`; 26 files, 306 tests). Screen component tests live in `tests/ui/` (Jest + jest-expo, `npm run test:ui`; 4 files, 32 tests; Jest only picks up `tests/ui/**/*.test.tsx`; covers the main screens, League sub-screens, Playoffs, PlayerQuickView, BoxScoreModal and the shell pieces). Each Node test file has `/// <reference types="node" />` at the top for Node type definitions. Use the builders and `withSeededRandom` from `tests/helpers.ts`; keep tests deterministic and prefer `assert.match` on stable text fragments over exact error copy.
- `HANDOFF.md` is the project log and source of truth for known issues and next steps; update it when you finish a meaningful change. Its Appendix A session log is condensed (§3–§85 are one-line summaries; §86–§124 are full). Full history lives in git; `HANDOFF.previous.md` covers the pre-§86 restructure.

## Expo / build rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins. (`android/` may exist locally from `expo run:android`; it is gitignored.)
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md
- Building with EAS: use EAS (`eas build`, `eas submit`, `eas update`) — no local Xcode or Android Studio required. Run the CLI as `npx eas-cli@latest <command>` in this npm project. `eas.json` has development / preview / production profiles. Docs: https://docs.expo.dev/eas/index.md

## Rules of thumb

- Read `HANDOFF.md` sections 1–6 before engine work. Section 5 points to the §90 audit, which lists verified open bugs (fix these before building on the affected systems) and false positives already checked — do not re-investigate them. The session log in Appendix A records why things are the way they are; do not re-try approaches marked reverted without new evidence.
- Keep long loops of work behind the busy overlay in `App.tsx`, and yield to the UI thread between steps (the existing step/generator helpers are the pattern to follow).
- When you add a `LeagueSnapshot` field, make it optional, bump `CURRENT_SCHEMA_VERSION`, and add the next migration step in `src/storage/migrations.ts` so old saves keep loading (see HANDOFF §2.4). Also add the field to the cloud `state_json` push/pull mapping in `src/storage/cloudState.ts` (update the key-list test in `tests/storageMigrations.test.ts`).
- Also update the cloud `state_json` push/pull mapping in `src/storage/cloudState.ts` for new snapshot fields, or they silently disappear for cloud leagues (HANDOFF §57, §107).
- Snapshots are immutable in the engine (spread returns new objects); never mutate engine state in place.
