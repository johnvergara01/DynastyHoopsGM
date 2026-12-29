# Dynasty Hoops GM

A basketball general manager simulation for Android, iOS and the web, built with Expo, React Native and TypeScript. Manage a franchise through the regular season, playoffs, draft, free agency and trades. Cloud sync and multiplayer leagues are optional and use Supabase.

## Features

- Possession-based game simulation with a real game clock (4 × 12:00 plus 5:00 overtimes), two-for-one and clock management, intentional fouls, box scores, play-by-play, fatigue, injuries and fouls
- 30-team league with an 82-game schedule, Play-In and 16-team playoffs, awards, Hall of Fame and record book
- GM tools: lineups, team styles and training, contracts, extensions, free agency, waivers, two-way deals and buyouts
- Roster Future finances outlook (contracts, dead money and cap space for this season plus 5 years ahead), Trade Finder with player positions, and trade offers reviewed on the Trade tab
- Two-team and three-team trades with players and 7 years of draft picks, protections, swaps, accept/decline verdicts, CPU offers, Trade Finder and trade history
- Draft scouting, mock draft board (shortlist, targets, sort, filters, comparison) and lottery reveal
- Offseason loop: re-sign, draft lottery, draft, free agency and next season
- Single-player advances at your own pace; an optional "Sim while away" clock in Settings can tick every 4, 8, 12 or 24 hours (off by default)
- Multiplayer leagues run on a server clock: regular-season game days tick every 8 hours, offseason steps tick hourly, the live draft pauses the clock, and idle leagues catch up to 30 due days per clock tick
- Commissioner controls (pause, resume, advance one day, fast-forward, draft pick timer, CPU auto-pilot window), League Alerts push notices, and up to 3 saved single-player leagues plus one shared league slot per device
- League history, Hall of Fame, record book, GM achievements and All-Star results
- Light, dark and System themes (System is the default), large text, high contrast, color-blind labels, undo, Hub tour, mode-aware How to Play guide (also on the main menu before the first league is created), dismissible Hub checklists for new players and Multiplayer leagues, and backup/restore
- Optional Supabase cloud sync and multiplayer leagues (random invite codes, optional league password, member-gated access, silent anonymous sign-in, per-device GM claims, offline retry)
- Web preview support

## Requirements

- Node.js 18 or newer
- The Expo Go app on a phone, or an Android/iOS development build
- Android Studio (Android builds) or Xcode (iOS builds), only for local development builds

## Run the app

```bash
npm install
npm start          # Expo dev server
npm run web        # web preview
npm run android    # local Android development build
npm run ios        # local iOS development build
```

## Checks and scripts

```bash
npx tsc --noEmit              # typecheck
npx expo lint                 # lint
npm test                      # unit tests (536 tests in 57 files: engine + storage)
npm run test:ui               # screen component tests (90 tests in 9 files, Jest + jest-expo)
npm run verify:engine         # 5-season headless simulation check
npm run analyze:engine        # scheme diagnostics
npm run analyze:styles        # multi-roster style sweep
npm run analyze:training      # training balance diagnostics
npm run analyze:balance       # seeded balance analysis
npm run analyze:rotations     # rotation comparison
npm run analyze:long          # long league audit (npm run analyze:long -- 20 <seed>)
```

## Android test APK

Test APKs are `arm64-v8a` only, so they install on current phones (about 2020 and newer) but not on old 32-bit phones or x86 emulators.

- **GitHub Actions:** run the **Build Android APK** workflow on `main` (it also runs on pushes to `main`). Add `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` as repository secrets for cloud sync. The APK is in the workflow run artifacts for 30 days. It uses a debug signature, so uninstall an EAS build before installing it.
- **EAS:** `npx eas-cli@latest build --profile preview --platform android` (the Free plan has a monthly Android build limit).

## Cloud sync and multiplayer (optional)

The app runs fully offline in local mode. To turn on cloud sync, create a Supabase project, run `supabase/schema.sql`, and add these values to a `.env` file in the project root:

```
EXPO_PUBLIC_SUPABASE_URL=https://YOUR-PROJECT.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
```

See `supabase/README.md` for the full setup steps.

The main menu offers two modes. **Single Player** leagues stay entirely on the device — they never connect to Supabase, and you advance at your own pace. **Multiplayer** creates a shared league or joins one with a League ID or invite text (from the main menu: MULTIPLAYER → CREATE LEAGUE or JOIN LEAGUE; the creator shares the code from Settings → League & Cloud → Share league code). Shared leagues sync through Supabase and run on the server clock: regular-season game days tick every 8 hours, offseason phases tick hourly, and the live draft pauses the clock until picks are made or the pick timer runs out. Multiple GMs can claim franchises, the creator is commissioner (clock controls, draft timer, CPU auto-pilot window), and League Alerts send push notices for draft picks, trade offers and proposals, three-team approvals and the trade deadline — see `MULTIPLAYER.md`.

## Project structure

| Path | Contents |
|---|---|
| `App.tsx` | App shell, state, persistence and tabs |
| `src/engine/` | Pure simulation and league logic |
| `src/screens/` | App screens |
| `src/components/` | Shared UI components |
| `src/app/` | App helpers (persist controller, overlays, settings, haptics) |
| `src/storage/` | Local storage and Supabase sync |
| `src/utils/`, `src/theme.ts` | Helpers and theme |
| `scripts/` | Verification and analysis scripts |
| `tests/` | Node engine/storage tests (and `tests/ui/` screen tests) |
| `supabase/` | Database schema and setup guide |
| `assets/` | App icons, splash and menu images |

`android/` and `ios/` are generated by Expo and are not tracked in git. `AGENTS.md` has commands and conventions for coding agents; `HANDOFF.md` has the architecture, known issues and next steps.

## License

MIT — see `LICENSE`.
