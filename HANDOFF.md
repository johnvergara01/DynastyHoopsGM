# Dynasty Hoops GM — Agent Handoff

**Last updated:** 2026-12-20 (§93: §92 confirmed items fixed — standings tiebreakers (H2H / conference / point diff), strength-scaled forfeit scores, HOF career peak + stricter thresholds, games-played-gated development, minimum contracts no longer escalate, UI fixes + rival-offer memoization, schemaVersion 2; §92: §90 medium-confidence items re-verified — Stepien rule, forfeit path, 10-OVR jump, news key "collisions" and RosterScreen deps were false alarms; confirmed issues listed in §92; §91: §90 audit bugs 1–6 fixed — CPU FA true-cap rule, scouting secondary positions, schedule assertion + waiver 0-0, history split + visible save errors, sync-conflict Keep Mine/Load Latest, schemaVersion migrations + cloud mapping; §90: whole-codebase deep audit — verified bug list + feature backlog; this file condensed — Appendix A §3–§85 are now one-line summaries, §86–§93 kept in full; §89: Play-In waiters no longer show "Missed the playoffs"; §88: 110% trade payroll ceiling replaced by cap room + TPE absorption; §87: over-cap salary-matched trades allowed again; §86: AGENTS.md sync, mobile responsiveness, Pace & Space tuning, GM loop depth — FA rival offers, CPU exceptions, season goals, Play-In; the pre-restructure version is kept as `HANDOFF.previous.md`)**
**Project:** Dynasty Hoops GM — a basketball GM simulation (Expo / React Native + TypeScript), single-player first, with optional Supabase cloud sync and multiplayer.
**Stack (from `package.json`):** Expo SDK ~58.1.2 · React Native 0.88.2 · React 19.3.0 · TypeScript ~6.0.3 · `@supabase/supabase-js` ^2.120.0 · AsyncStorage 2.2.0 · `tsx` for scripts · ESLint 9 + `eslint-config-expo`.
**Last recorded verification (§86):** `tsc --noEmit` clean, `expo lint` clean; `npm run verify:engine` 5-season pass after all §86 changes (PPG 114.2–114.9, FG% 46.2–47.4%, StarterMPG 28.9–29.3, ZeroRotMPG 4.13–4.41, MeanOVR 73.87–75.28, FarBelowFloor 0–4/30); full `npm run analyze:styles` completed, `npm run analyze:engine` (seeds 20261218 + 20270101) completed, `analyzeStyleSweep.ts --paired-only` completed, `scripts/analyzeBlowouts.ts --section=overview` completed, `scripts/sim10Seasons.ts` completed; an ad hoc Play-In / goals / FA-exception check script passed 21 assertions. UI screens were not viewed on a device (§86). §87: `tsc --noEmit` clean, `expo lint` clean, `npm run verify:engine` 5-season pass, ad hoc `.tmp-test/checkTradeCap.ts` passed 5 checks (over-cap matched trade allowed, over-cap mismatched trade blocked, pick-only absorption blocked). §88: `tsc --noEmit` clean, `expo lint` clean, `npm run verify:engine` 5-season pass, ad hoc trade checks passed (over-cap match, 125% block, no-room/no-TPE block, TPE-covered absorption + TPE consumed $8.0M → $1.0M, TPE too small blocked, cap-room absorption with TPE untouched). §89: `tsc --noEmit` clean, `expo lint` clean, `npm run verify:engine` 5-season pass, ad hoc `.tmp-test/checkStatus.ts` checks passed (seed 1 and seed 6 "waiting on the Play-In", seed 7 play-in series, unseeded team missed, seed 1 "First Round vs …" after the play-in, 4 play-in sim days reach round 1).**How this file is organized**

| Section | What it is |
|---|---|
| 1. Quick start | Commands, read order, rules of the road |
| 2. Architecture | App shell, season lifecycle, source map, persistence, key constants |
| 3. Conventions & gotchas | Hard-won rules (most came from real bugs) |
| 4. Feature inventory | What exists today, with pointers into the log |
| 5. Known issues & limitations | Open problems and caveats |
| 6. Suggested next steps | Prioritized |
| Appendix A | Condensed session log (§3–§85 one-liners, §86–§93 full). Entry IDs are the **original section numbers**, so cross-references like "see §14" still work. Full history is in git; `HANDOFF.previous.md` covers the pre-§86 restructure. |

---

## 1. Quick start

### Commands

```bash
npm start                    # expo start (dev server)
npm run android              # expo run:android — builds a dev client (needs Android SDK)
npx tsc --noEmit             # typecheck
npx expo lint                # lint
npm run verify:engine        # 5-season headless sim + assertions (scripts/verifyEngine.ts)
npm run analyze:strategy     # team-style matchup analysis (scripts/analyzeStrategy.ts)
npm run analyze:styles       # multi-roster style sweep: counters, reviews, paired fit test (scripts/analyzeStyleSweep.ts)
npm run analyze:engine       # same-roster scheme box-score diagnostics (scripts/analyzeEngine.ts)
npx tsx scripts/sim10Seasons.ts   # 10-season analytics harness (§20)
npx tsx scripts/debugPayroll.ts   # 5-season payroll vs. salary-floor report (§51)
npx tsx scripts/testHof.ts        # Hall of Fame end-to-end check (§8)
```

Run lint and typecheck before declaring any task done (this is also required by `AGENTS.md`).

### Read order for a new agent

1. This file, sections 1–5.
2. `src/engine/types.ts` — the whole data model (`LeagueSnapshot` is the root object).
3. `App.tsx` — state orchestration; every engine action is wired here.
4. `src/engine/leagueDay.ts`, `playoffs.ts`, `offseason.ts` — the season loop.
5. `AGENTS.md` — but read the caveat below first.

### Rules of the road

- **`AGENTS.md` does not match this codebase in one important way.** It says to use Expo Router with routes in `src/app/`. This app does **not** use Expo Router (or any navigation library): `index.ts` → `App.tsx`, which implements its own 4-tab bar. Do not migrate to Expo Router unless asked. The rest of `AGENTS.md` still applies — notably: Expo ships breaking changes each SDK, so for any Expo/EAS/React Native API, read the major version in `package.json` (58) and check `https://docs.expo.dev/versions/v58.0.0/` instead of answering from memory.
- `android/` exists locally (generated by `expo run:android`) and is gitignored along with `/ios`. Never hand-edit native folders; configure native behavior in `app.json` / config plugins.
- Use `npx expo install <pkg>` (not `npm add`) for dependencies, so SDK-compatible versions are resolved.
- Cloud sync is optional. To enable it: create `.env` with `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` and apply `supabase/schema.sql` — see `supabase/README.md`.

---

## 2. Architecture

### 2.1 App shell (`App.tsx`)

- Entry: `index.ts` → `App.tsx`. One component owns the single `LeagueSnapshot` state, persistence (`persist`), the busy overlay (`runWithBusy`), theme provider, first-run onboarding (team-quality + franchise picker), and catch-up simulation on launch and on app foreground (§55).
- **Tabs:** `TabKey = 'hub' | 'roster' | 'trade' | 'league'`.
  - **Hub** → `DashboardScreen`. While `getSeasonPhase(snapshot) === 'offseason'` the tab label changes to **Offseason** and it renders `OffseasonScreen` instead (the Dashboard's `onOpenOffseason` simply selects the Hub tab).
  - **Roster** → `RosterScreen` (teams, free agents, all-players and watchlist scopes; Edit Lineup; Team Style).
  - **Trade** → `TradeScreen` (players + future picks, scouting, CPU offers).
  - **League** → `LeagueScreen`, a segmented host for News / History / Standings / Playoffs / Schedule, with an unread-news badge on the tab (§22, §52).

### 2.2 Season lifecycle

```
regular season ─(last game played)─► playoffs ─(Finals decided)─► finished
      ▲                                                               │ "Begin Offseason"
      │                                                               ▼
 startNextSeason ◄─ freeAgency ◄─ draft ◄─ resign     (these four = phase 'offseason')
```

- The phase is **derived**, never stored: `getSeasonPhase(snapshot)` in `playoffs.ts` returns `'offseason'` if `snapshot.offseason` exists, else `'regular'` if there is no `snapshot.playoffs`, else `'finished'` if a champion exists, else `'playoffs'`.
- `simulateLeagueDay(snapshot, advanceTimestamp)` in `leagueDay.ts` is the **single "advance one day" entry point**: it plays a regular-season slate or one game in every live playoff series, and is a no-op in `finished` / `offseason`. The Dashboard buttons, server-clock catch-up and `hybridStore.checkAndAdvanceServerDays` all go through it.
- With 10+ teams per conference the postseason starts with the **Play-In** (§86): round 0 is single-game series (7v8, 9v10, then 7/8 loser vs 9/10 winner for the 8 seed); Round 1 is built from the resolved seeds 1–8. Smaller leagues use the top-8 bracket directly. The bracket opens automatically when the last regular-season game is played (`maybeStartPlayoffs`). That function does nothing while `snapshot.offseason` exists — **do not clear `offseason` unless the new schedule is created in the same step** (`startNextSeason` does both), otherwise a fully-played schedule would restart the playoffs.
- Offseason steps (all in `offseason.ts`, with `draft.ts` / `freeAgency.ts`): `beginOffseason` (awards, aging/progression, retirements, expiring contracts, player options) → **resign** (`resignPlayer`, `releaseExpiringPlayer`, `exercisePlayerOption`, `declinePlayerOption`) → `advanceToDraft` (CPU re-sign decisions, lottery, order resolved from future-pick ownership) → **draft** (`draftProspect`, `simulateDraft`) → `advanceToFreeAgency` (undrafted prospects become free agents) → **free agency** (`simulateFreeAgencyDays`, user signs via `signFreeAgent`) → `startNextSeason` (trims/fills CPU rosters, cap escalation, future-pick roll-forward, new schedule). `autoCompleteOffseason` runs the whole thing on auto-pilot.

### 2.3 Source map

**Engine (`src/engine/`)** — pure functions: snapshot in → snapshot out; validated user actions return `ActionResult<T>` (`{ ok, error?, data? }`).

| File | Responsibility |
|---|---|
| `types.ts` | All types; `LeagueSnapshot` is the root. News items are typed `LeagueNewsItem` (older log entries call it `NewsEntry`). |
| `generateLeague.ts` | 30-team / ~470-player generator (two-phase: `generateLeagueTeams` shell + `dealLeaguePlayers`), name pools, ratings, contracts, team-quality targeting, `createRookiePlayer`. |
| `simulateGame.ts` | Possession-based game sim: box scores, play-by-play, fatigue, fouls, OT, injuries, team-style plans. |
| `schedule.ts` | 82-game schedule (`generateSeasonSchedule`, ids `g-<year>-<day>-<n>`), `simulateCurrentGameDay`, trade-deadline helpers, `isRegularSeasonComplete`. |
| `leagueDay.ts` | `simulateLeagueDay`, `autoCompletePlayoffs`, injury/fatigue/news handling per day, CPU cadence (every 10th day), trade-offer generation. |
| `playoffs.ts` | 16-team bracket, day-by-day series, `getSeasonPhase`, status/leader helpers. |
| `offseason.ts` | Offseason phases, progression/retirement, awards, Hall of Fame, player options, `startNextSeason`. |
| `draft.ts` | Future picks (7 drafts × 2 rounds), lottery/order, draft class, rookie scale, pick execution. |
| `freeAgency.ts` | Multi-day CPU free agency with salary-floor awareness. |
| `gmActions.ts` | Payroll/cap math (`capScaleFor`, salary floor, MLE, TPE), contracts/extensions, sign/waive, lineup actions, trade validation, valuation (`playerTradeValue`, `playerTradeValueForTeam`, `evaluateDraftPickTradeValue`), `validateTrade`/`executeTrade`. |
| `cpuAI.ts` | Lineup/rotation optimizer, CPU roster management, CPU↔CPU trades, CPU→user offers. |
| `waivers.ts` | 2-day waiver wire; user and CPU claims with priority. |
| `scouting.ts` | Team intentions (contender/bubble/rebuilding), trade block, likely targets. |
| `teamStyle.ts` | Roster-fit profile, offense/defense style presets, suggested strategy, coach nudges, style pros/cons text. |
| `seasonGoals.ts` | User season goals (from roster strength), grading at `beginOffseason`, `ensureSeasonGoals` for old saves. |
| `archetype.ts` | Position-aware player archetype labels (§74). |
| `milestones.ts` | Franchise milestones derived purely from data. |

**Screens (`src/screens/`):** `DashboardScreen`, `OffseasonScreen`, `RosterScreen`, `TradeScreen`, `LeagueScreen` (hosts `NewsScreen`, `HistoryScreen`, `StandingsScreen`, `PlayoffsScreen`, `ScheduleScreen`).

**Components / utils / theme:** `components/BoxScoreModal.tsx` (box score + play-by-play, lazy-loaded), `components/PlayerQuickView.tsx`, `components/TeamLogo.tsx`; `utils/grades.ts` (letter grades), `utils/news.ts` (unread watermark); `theme.ts` (`useTheme()`, `buildTheme`, light/dark, franchise-colored accents).

**Storage (`src/storage/`):** `supabaseClient.ts` (client, disabled when env vars are unset), `hybridStore.ts` (AsyncStorage snapshot + per-game box scores, `migrateSnapshot`, cloud push/pull with compare-and-swap, server time, catch-up).

**Scripts (`scripts/`):** `verifyEngine.ts`, `analyzeStrategy.ts`, `analyzeBalance.ts`, `analyzeStyleSweep.ts` (supports `--paired-offense` / `--paired-defense` / `--paired-only`), `analyzeEngine.ts`, `sim10Seasons.ts`, `debugPayroll.ts`, `testHof.ts`, `seededRandom.ts`. **Supabase (`supabase/`):** `schema.sql`, `README.md`. **Config:** `app.json`, `eas.json` (development / preview / production profiles).

### 2.4 Persistence & sync

- **Local:** the snapshot is stored in AsyncStorage (`dynastyhoopsgm:` key prefix); season history is split into one key per season (`dynastyhoopsgm:history:<year>` + index) so the main entry stays small (§91). Box scores are stored one row per game (`dynastyhoopsgm:box:<gameId>`) plus an ordered index, capped at `MAX_STORED_BOX_SCORES = 1600`. Only the index is loaded at startup; individual games load on demand (§56). A corrupt snapshot is stashed under `dynastyhoopsgm:snapshot:corrupt-backup` before a fresh start (§55). `saveLocalSnapshot` returns `{ ok, error, bytes, warning }`, logs failures, and warns above 1.5MB (§91).
- **Old saves:** `LeagueSnapshot.schemaVersion` + ordered `MIGRATION_STEPS` (`CURRENT_SCHEMA_VERSION = 1`; v0→v1 holds all legacy backfills: future picks, strategy field rename, secondary positions, news watermark, bracket) (§91). When you add a snapshot field: bump `CURRENT_SCHEMA_VERSION`, add the next migration step, and add the field to the cloud `state_json` push/pull mapping — otherwise it silently disappears for cloud leagues (§57, §91).
- **Cloud (optional):** every push is a compare-and-swap on `leagues.rev`; on conflict the GM chooses **Keep Mine** (`forcePushSnapshotToCloud` overwrites the cloud copy at the remote rev + 1) or **Load Latest** (§91). `next_sim_timestamp` plus the server clock (`get_server_time()` RPC) drive day progression; each device sims due days locally. Team claims live in `teams[].ownerUserId` using a per-install GM id; claimed teams are skipped by all CPU logic.
- **Offline:** if Supabase is configured but pushes fail, the Dashboard badge shows "OFFLINE — SAVED LOCALLY" and recovers automatically (§54).

### 2.5 Key rules and constants

Values as recorded in the session log — confirm in code before relying on them for a change.

| Rule | Value | Where recorded |
|---|---|---|
| Salary cap | $140M base, grows ~3%/yr; market salaries scale via `capScaleFor` (vet minimum stays flat) | §11, §67 |
| Salary floor | 90% of cap (`SALARY_FLOOR_RATIO`) | §3 |
| Roster size | 8–15 for the user; each team starts with 14 | §50 (and earlier phases) |
| Forfeit | a team with fewer than 5 players forfeits a game; winning score scales 10–45 by roster strength (regular-season double-short is a 0–0 no-decision; playoff double-short is 20–0 for the higher seed) | built with the schedule/playoff work, §93 |
| Standings tiebreakers | win% → wins → head-to-head → conference record → point differential → team id, derived from the played schedule (`sortStandings(teams, schedule)`) | §93 |
| Trade salary matching | 125% + $100K, only for a team whose post-trade payroll is over the cap; absorbing salary without sending a player (pick-only return) needs cap room and/or a traded player exception; no other payroll ceiling | §54, §61, §69, §87, §88 |
| Trade deadline | ~75% through the schedule | §52 |
| Future picks | 7 draft years × 2 rounds per team; Stepien rule enforced | §4, §31 |
| Mid-level exception | 9% of cap (`MID_LEVEL_EXCEPTION_RATIO`); TPE capped at that amount | §14, §19 |
| Waivers | 2-game-day window | §12 |
| Free agency | 10 days (`FREE_AGENCY_DAYS`) | offseason build |
| CPU cadence | roster management and trades every 10th game day | §11, §12 |

---

## 3. Conventions & gotchas

1. **Engine purity.** Engine functions never mutate their input and return new snapshots; the UI calls them and passes the result to `persist`. Keep side effects (storage, alerts) in `App.tsx` / `hybridStore.ts`.
2. **One day-advance path.** Anything that advances time must go through `simulateLeagueDay`, or injuries, fatigue, news, waivers and playoff phases will drift out of sync.
3. **React Native style traps** (both caused real crashes):
   - Never emit `transform: undefined`. RN converts explicit `undefined` style values to `null`, and `processTransform` has no null guard. Build the key with a conditional spread so it is absent (§24, `TeamLogo.tsx`).
   - Don't nest a `FlatList` inside a horizontal `ScrollView`; use `.map()` inside a vertical `ScrollView` for small lists (§22–§23).
   - Avoid nested RN `<Modal>`s. Use in-modal views (the Roster filter modal, §45) or hide the first modal while the second shows (the playoff series ↔ box score flow).
4. **Theming.** Screens use `useTheme()` + `makeStyles(t: Theme)`; don't hard-code hex colors except on saturated team-color/semantic fills (§59).
5. **Box scores.** Keep them lazy (§56) — never reintroduce a bulk load. Regular-season ids are `g-<year>-<day>-<n>`; playoff ids are `po-<year>-<seriesId>-g<n>`. Ids are not league-scoped, so box scores are cleared when joining a different league or resetting (§57).
6. **Randomness is unseeded** (`Math.random`). Verification scripts tolerate variance; metrics like `FarBelowFloor` swing a lot run-to-run (§7, §21, §51).
7. **Trade code.** Hard rules live in `validateTrade` (used live by `TradeScreen` for pre-flight warnings and by `executeTrade`); the CPU acceptance check is a separate, value-based comparison. Adding a rule means touching both the validator and the UI warning path.
8. **Signature churn.** `signFreeAgent`, `executeTrade` and `validateTrade` have grown parameters (teams, picks, season year, cap). When changing them, grep every caller: `App.tsx`, `offseason.ts` auto-pilot, `cpuAI.ts`, `TradeScreen.tsx`.
9. **Verify before claiming done:** `npx tsc --noEmit`, `npx expo lint`, `npm run verify:engine`. If engine behavior changes, also check `scripts/debugPayroll.ts` (economy) and the PPG / FG% ranges in §73.
10. **Native/Expo changes** need a development build, not Expo Go (see `AGENTS.md`).

---

## 4. Feature inventory

Condensed from the session log; the § numbers point to the details.

**Simulation**
- Possession-based sim with box scores, play-by-play, overtime, personal fouls / foul-outs / and-1s, quarter markers, garbage time (§16, §20).
- Fatigue persists between games, so back-to-backs matter (§17). Positional fit in lineup selection (§13, §15).
- Injuries including season-ending, games-missed tracking and post-injury decline (§7, §8). Playoff injuries are applied too.
- Roster-dependent team styles: four offensive and four defensive presets with matchup counters, pros/cons text, auto-suggest and CPU coach nudges (§47, §70–§73).
- 21 ratings shown as letter grades (§43, §45c), player archetypes (§74), secondary positions (§50).

**Season flow**
- 82-game schedule; playoffs are a 16-team, day-by-day best-of-7 bracket with series detail, box scores, leaders and Finals MVP.
- Awards: MVP, Finals MVP, ROY, DPOY, All-NBA, All-Star; Hall of Fame and retired numbers (§8, §10, §52–§54).
- Trade deadline with CPU activity spike (§52).

**GM tools**
- Edit Lineup (starters, minutes, auto-set), team style editor, player compare, watchlist, player finder and filters, league-wide player browser (§26, §44–§46, §53).
- Free agency signing, extensions, waivers (user can claim), mid-level exception, traded player exception, player options (§3, §12, §14, §18–§20).

**Trading**
- Players + 7 years of draft picks, Stepien rule, pre-flight rule warnings, fairness meter, scouting reports, "Trade for him" from the roster (§4, §28, §31, §34, §39).
- CPU↔CPU trades with buyer/seller logic and CPU→user offers (§11, §12, §20).
- Valuation: team-relative need, contract drag, draft-equity pick values, payroll-ceiling checks (§36, §38, §61, §62, §69).

**Offseason** — re-sign / draft (lottery, future-pick ownership) / free agency / start season, with a season recap, news feed, and an auto-pilot option (§52 and the offseason build).

**League info** — News feed with unread badges, History (champions, awards, Hall of Fame), franchise milestones, standings with stat and injury leaders (§9, §20, §52, §53).

**Platform & multiplayer** — light/dark theming with franchise accent colors (§59), global busy overlay (§49), lazy box scores (§56), offline catch-up on launch and foreground (§55), compare-and-swap cloud sync with team claiming (§57), EAS build profiles (§9), first-run onboarding with team-quality selection (§64, §65).

---
## 5. Known issues, limitations & open questions

**Balance & style audit (resolved; diagnostics kept)**
- Blowout rate (20+ margin) started ~43% in early sims; balanced integer possession allocation (§75), talent-adjusted style fit (§85) and roster/opponent-scaled style effects (§78) brought it to ~26.5–30% vs NBA ~22.8%; the remainder is mostly single-game variance plus real roster-strength spread. Narrowing generated team-strength spread was tested (§85) and rejected.
- Style sweep (§76–§82): all four offenses land within ~0.3 margin on equal rosters; counters hold (Heliocentric weak vs Blitz/Trap, Motion relatively better vs Switch); no flat style bonuses remain — every effect scales by roster/opponent stats.
- Keep `analyze:engine` + `analyze:styles --paired-*` in the loop before any style change; re-run `scripts/analyzeBlowouts.ts` after sim changes.

**Open bugs:** §90's verified bugs 1–6 are fixed in §91 (CPU FA cap bypass, scouting `secondaryPosition`, schedule-completion assertion + waiver 0-0, storage hardening/`schemaVersion`, sync-conflict choice). Confirmed §90 medium items are fixed in §93 (tiebreakers, forfeit scores, offseason edge cases, UI issues); §90 also records false positives already checked — don't re-investigate them. Still open from §90: **#7 missing `ios.bundleIdentifier` in `app.json`** (EAS iOS builds) and the low-priority items listed there.

**Needs a human decision or an environment check**
1. **Live Supabase schema.** `supabase/schema.sql` adds the `rev` column (§57) but whether the live project has it applied can't be verified from the repo — if not, cloud pushes fail and the badge shows OFFLINE. Re-run `schema.sql` in the Supabase SQL editor.

**Multiplayer limitations** (documented in `supabase/README.md`, not bugs)
2. No auth: the league ID is the secret; anyone with it can join and claim a team.
3. Each device simulates the whole league locally; concurrent sims waste work before the CAS resolves (proper fix: server-side Edge Function sim).
4. `league_members` is unused (claims live in `state_json`); box scores are local-only.

**Economy and balance — watch items**
5. **Salary floor.** Payroll deflation is structural (flat-ish cap + OVR-priced salaries + cheap rookie deals); mitigated in §51/§54/§67, `FarBelowFloor` usually 0–7/30 by season 5 but high-variance. Watch with `scripts/debugPayroll.ts` after any contract/cap change. Two earlier fixes were tried and **reverted** (§4, §7) — don't retry without new evidence.
6. **Scoring** sits ~43% FG / ~114–116 PPG after §72–§73 calibration — within envelope, lower than early runs; re-check if shot diets change.
7. **Hall of Fame** inductions intentionally rare — §93 tightened thresholds (400 GP minimum; MVP/FMVP, 5 All-NBA, 3 DPOY, 2 titles + 8k points, 15k points, or peak 86+ with 10k) and stores career peak; `sim10Seasons` has 6 HOF members by season 10 (first induction season 6).
8. **Trade AI:** CPU accepts user overpayment by design (§35); no second-apron hard cap (§54); CPU waiver claims ignore the hard cap (§12).

**UI**
9. Roster table header scrolls with content rather than sticking (§23).
10. Extreme pace/style mismatches are intentionally swingy, though softened (§47, §51, §54).

**Unverified carry-over**
11. Some generated team names are real major-league franchises — check `generateLeague.ts` and rename before publishing.
12. No unit-test runner (Jest etc.); `verify:engine` and the `scripts/` harnesses are the regression gate.

---

## 6. Suggested next steps

1. **§90 bug #7 (last verified audit bug):** add `ios.bundleIdentifier` to `app.json` (EAS iOS builds / App Store submission fail without it) and review `ios.buildNumber` / `android.versionCode` strategy. Low-priority §90 low items (duplicate surnames, fixed `DRAFT_CLASS_SIZE`, short FA/waiver windows, magic numbers) remain when convenient.
2. **Style balance:** validated after §86; keep the analyze scripts in the loop before style changes; watch PnR's suggested-group near-tie; re-run `analyzeBlowouts` after sim changes.
3. **Mobile responsiveness (§86, not device-tested):** draft/offseason/playoff steps yield with busy labels; `beginOffseason`, `advanceToDraft`, `startNextSeason` and 5-day catch-up batches are still single calls — split only if slow on device.
4. **GM loop depth (next candidates):** CPU roster moves during playoffs (injury replacements), multi-day FA bidding UI (replacing the Alert), CPU TPE use when over the apron, more season-goal variety.
5. **Deferred while single-player is the focus:** multiplayer/Supabase work on hold; unit tests for `validateTrade`/offseason phases/season goals/Play-In bracket; production EAS release-readiness.

---

# Appendix A — Session log (condensed)

IDs are the original section numbers (§3–§90), kept so cross-references in sections 1–6 stay valid. Entries §3–§85 are one-line summaries; §86–§93 are kept in full as the most recent sessions. The pre-condensation full log is in git history (`HANDOFF.previous.md` covers the pre-§86 restructure).

### §3 · Baseline work completed before the first session log
- Calibration pass: lineup minutes weights, scoring retune, rating-inflation fix, payroll floor + salary curve; tiered rookie scale; contract extensions (`getExtensionOffer`/`extendPlayerContract`).

### §4 · Future draft pick ownership & pick trading (pre-log)
- `FutureDraftPick` model, pick-resolved draft order, Stepien rule, pick trading in `TradeScreen`/`executeTrade`.

### §4b · Original "Suggested Next Steps" list (historical)
- Superseded by §6; records what was tried (multi-season verify DONE; salary-floor partial; injuries DONE; sync DONE in §57).

### §5 · 2026-12-12 — Future draft picks (session summary)
- Implementation summary of §4; next priorities were multi-season testing, injuries, sync hardening.

### §6 · 2026-12-14 — Engine verification fixes, App/screen reconciliation, salary floor
- `verifyEngine.ts` zero-rotation metric fixed (tracks rotationMinutes on game day); App.tsx reconciled with screen prop interfaces; under-floor CPU teams carry 15 players; `tsx` + `verify:engine` script added.

### §7 · 2026-12-14 — Injury system expansion, salary-floor investigation
- `seasonEnding` injuries (~5%, 400 days), `injuryHistory`, playoff injuries applied; salary-floor deflation investigated — CPU extensions and re-sign boost tried and REVERTED.

### §8 · 2026-12-14 — Games missed, injury decline, retired numbers
- `Player.gamesMissed` (season-scoped), major-injury rating decline (≥21 days out), HoF retired numbers.

### §9 · 2026-12-14 — UX feature batch
- BoxScoreModal rewrite (play-by-play + full stat columns), league news feed (`LeagueNewsItem`), trade fairness banner (shared valuation helpers), `eas.json` profiles, first-run onboarding.

### §10 · 2026-12-14 — Storage fix + expanded awards
- Per-game box-score storage (`dynastyhoopsgm:box:<gameId>` + index, cap 1600) replacing the 60-game blob; season-scoped schedule ids; ROY/DPOY/All-NBA/All-Star awards + history fields.

### §11 · 2026-12-14 — CPU trades, cap escalation, schedule UX
- CPU↔CPU trades, salary cap escalation, schedule screen UX.

### §12 · 2026-12-14 — CPU trade offers + waivers
- CPU→user trade offers, waiver system (`waivers.ts`, 2-day window).

### §13 · 2026-12-14 — Positional fit in lineups
- Position-aware lineup selection begins.

### §14 · 2026-12-14 — Mid-level exception
- MLE added (~9% of cap, one per season).

### §15 · 2026-12-14 — Positional constraints, MLE, team strategy
- `TeamStrategy { pace, threePointRate, defensivePressure }`, positional constraints.

### §16 · 2026-12-14 — Game structure depth + player compare
- Personal fouls/foul trouble/foul-outs, and-1s, quarter markers in PBP; side-by-side player compare modal.

### §17 · 2026-12-14 — Persistent fatigue / back-to-backs + game-day banner
- `Player.fatigue` persists between games (B2B penalty), rest-day recovery; Dashboard game-day banner.

### §18 · 2026-12-14 — Player options
- Player options exercised/declined in offseason; `playerOptionIds`; auto-resolve rules.

### §19 · 2026-12-14 — Traded Player Exception (TPE)
- `Team.tradeExceptionAmount`, granted on salary-asymmetric trades, consumed by `signFreeAgent`, resets each season.

### §20 · 2026-12-14 — 10-season analysis batch
- Garbage time (deep bench in blowouts), initial-salary fix (NaN bug too), user waiver claims + priority rank, realistic CPU trade typing (buyers/sellers/stars), News + History tabs.

### §21 · 2026-12-14 — UX polish: tabs, HoF, team pick, strategy hint
- News+History merged into League tab, HoF moved to History, franchise picker at onboarding, strategy footnote.

### §22 · 2026-12-15 — Tab consolidation + roster crash fix
- 4 tabs final (Hub/Roster/Trade/League); Roster FlatList-in-ScrollView crash fixed with `.map()`.

### §23 · 2026-12-15 — Roster table scroll fix
- Vertical ScrollView wraps the horizontal table; header scrolls with content.

### §24 · 2026-12-15 — TeamLogo `transform` crash (real root cause)
- RN converts explicit `undefined` style values to `null`; `transform: undefined` crashed `processTransform`. Fixed via conditional spread; audit note in §3.

### §25 · 2026-12-15 — Fair initial FA pool + Roster team picker
- `generateBellCurvePlayers` rewritten: one distribution dealt to teams, bottom 50 → FAs (clean OVR cut); team-picker modal.

### §26 · 2026-12-15 — League-wide player browser
- `ALL_PLAYERS` scope on RosterScreen (chip, picker entry, cycler).

### §27 · 2026-12-15 — All-players view performance
- Incremental render batches (60 rows) keyed to `filterKey`.

### §28 · 2026-12-15 — "Trade for him" from the player modal
- Player detail → pre-targeted trade flow.

### §29 · 2026-12-15 — Trade button gating
- Trade actions gated on eligibility/state.

### §30 · 2026-12-15 — Independent trade column scrolling
- Trade columns scroll independently.

### §31 · 2026-12-15 — 7 years of tradeable draft picks
- Future picks extended from 3 to 7 draft years.

### §32 · 2026-12-15 — Player-for-picks trades fixed
- Player+pick package trades corrected.

### §33 · 2026-12-15 — CPU trade acceptance: overpay protection
- CPU acceptance check hardened against user overpayment.

### §34 · 2026-12-15 — Trade UX: hidden math + pre-flight warnings
- TradeScreen pre-flight warnings using `validateTrade`.

### §35 · 2026-12-15 — CPU accepts user overpayment
- By design: CPU accepts deals where user overpays ~4 pts (§5 watch item).

### §36 · 2026-12-15 — Trade value reshape
- Valuation curve reshaped.

### §37 · 2026-12-15 — Trade math debug display
- Debug value display (later hidden per §34 direction).

### §38 · 2026-12-15 — Team-relative trade valuation
- `playerTradeValueForTeam` — value depends on receiving team's needs.

### §39 · 2026-12-15 — Team scouting reports
- `scouting.ts` — intentions, trade block, targets.

### §40 · 2026-12-15 — Trade partner picker
- Partner selection UX on Trade screen.

### §41 · 2026-12-15 — Scouting mode fix (early season)
- Scouting modes corrected early-season (<10 GP uses projections).

### §42 · 2026-12-15 — Player quick view on the Trade screen
- Quick view without leaving trade flow.

### §43 · 2026-12-15 — Letter grades for CPU attribute ratings
- `utils/grades.ts` letter grades.

### §44 · 2026-12-15 — Player finder on the Roster tab
- Search/find UX.

### §45 · 2026-12-15 — Consolidated filter button
- Filters consolidated into one modal.

### §45b · 2026-12-15 — Attribute filters + filter button relocation
- Attribute-based filters added.

### §45c · 2026-12-15 — Letter grades for everyone
- Grades extended to all players.

### §46 · 2026-12-15 — Edit Lineup modal
- Starter/minutes editor.

### §47 · 2026-12-15 — Roster-dependent team styles
- Team styles derived from roster composition.

### §48 · 2026-12-15 — Shared PlayerQuickView
- Quick view component shared across screens.

### §49 · 2026-12-15 — Global busy overlay + QoL
- `runWithBusy` overlay for long sims; misc QoL.

### §50 · 2026-12-15 — Secondary positions
- `secondaryPosition` field, roster 8–15, lineup/fit usage begins.

### §51 · 2026-12-15 — Tier-1 balance fixes
- Contract escalator bump and related balance fixes (FarBelowFloor improved).

### §52 · 2026-12-15 — Tier-2 features
- Season recap card, news unread badges (`newsSeenKey`), trade deadline (75% of schedule, CPU spike, post-deadline freeze), injury leaders.

### §53 · 2026-12-15 — Tier-3 features
- Watchlist/big board (`watchlistIds`), franchise milestones (`milestones.ts` + Dashboard card).

### §54 · 2026-12-15 — Offline polish pass
- Potential-priced contracts (`contractValueOvr`), All-Star names persisted, trade match → 125% + $100K, How-to-Play modal, OFFLINE badge, pace extremes softened.

### §55 · 2026-12-15 — Offline experience audit & fixes
- Launch/foreground catch-up sim, corrupt-snapshot backup + fresh start, server-clock day advancement.

### §56 · 2026-12-15 — Box score lazy loading (startup perf)
- Only box-score index loaded at startup; per-game fetch on demand.

### §57 · 2026-12-15 — Multiplayer sync hardening + team claiming
- CAS on `leagues.rev`, `next_sim_timestamp` + server clock, `ownerUserId` team claims, snapshot field-sync rule (see §2.4).

### §58 · Dec 15–17 — Initial roster deal randomization
- Deal randomness improved at generation.

### §59 · Dec 15–17 — App-wide light/dark theming
- `theme.ts`, `useTheme()`, `buildTheme`, `userInterfaceStyle: automatic`.

### §60 · Dec 15–17 — Player name variety
- Name pool expansion.

### §61 · Dec 15–17 — Trade valuation & salary-cap realism
- Payroll-ceiling checks added to trade validation.

### §62 · Dec 15–17 — Team-relative trade value refinement
- Further `playerTradeValueForTeam` refinement.

### §63 · Dec 15–17 — Deliberate roster-strength variance at league generation
- Team-quality spread targeting at generation.

### §64 · Dec 15–17 — Team-quality selection at onboarding
- First-run team-quality picker.

### §65 · Dec 15–17 — Deferred league dealing
- Two-phase league generation (shell + deal) for onboarding speed.

### §66 · Dec 15–17 — Initial contract curve rework (true $1M minimum)
- `buildContractForOverall` reworked; opening payrolls near cap.

### §67 · Dec 15–17 — Initial contracts now cap-indexed
- Salaries scale with `capScaleFor`; vet minimum stays flat.

### §68 · Dec 15–17 — Contract variance in league generation
- Per-player contract variance.

### §69 · Dec 15–17 — NBA-style cap-space salary matching in trades
- Salary-match rules moved toward cap-space model.

### §70 · Dec 15–17 — Named NBA-style playstyles
- Named offense/defense style presets.

### §71 · 2026-12-17 — Team style pros/cons, matchup counters & single-button picker UI
- Style descriptions, counters, picker UX.

### §72 · 2026-12-17 — Style calibration refinements
- First style tuning pass (FG% moved to ~45%).

### §73 · 2026-12-17 — Real-world style distribution calibration & unified descriptions
- Style distribution + unified text; FG% ~43%, PPG ~114–116 since.

### §74 · 2026-12-17 — Player archetypes
- `archetype.ts` position-aware labels.

### §75 · 2026-12-18 — Reproducible single-player balance analysis and possession allocation
- `seededRandom.ts`, `analyzeBalance.ts`, seeded `analyzeStrategy.ts`; balanced integer possession allocation became default (blowouts 43.6% → ~31%).

### §76 · 2026-12-19 — Multi-roster style sweep and Pace & Space review
- `analyzeStyleSweep.ts` (60 rosters, same-roster cells); found offenses unbalanced (Pace & Space dominant) and Switch net-negative.

### §77 · 2026-12-19 — Pace & Space tuning (real-world trade-offs)
- Pace & Space costs raised (TOV, transition defense, paceBonus); margin reined in.

### §78 · 2026-12-19 — Style effects scaled by roster and opponent stats
- All flat style modifiers replaced by `skillFit`/rating-fit scaling.

### §79 · 2026-12-19 — Offense balance pass (Motion / Heliocentric / PnR / Pace & Space)
- Offenses brought within ~0.3 margin on equal rosters; counters preserved.

### §80 · 2026-12-19 — Defense review, sim-loop yielding, dead-code cleanup
- Defense pass; sim-loop yielding between steps; `seedData.ts` deleted.

### §81 · 2026-12-19 — Higher-power paired style-fit test and fit-weight decision
- `--paired-only` high-power test; fit-weight decision recorded.

### §82 · 2026-12-19 — Engine scheme tuning and updated fit weights
- Final scheme tuning + fit weights (see §5 for current numbers).

### §83 · 2026-12-19 — Fix engine findings: foul accounting, garbage-time bench, OReb rate, scoring recalibration
- Correctness fixes from engine review.

### §84 · 2026-12-19 — Deep blowout-rate analysis (analysis only)
- `analyzeBlowouts.ts` all-sections run; findings fed §85.

### §85 · 2026-12-20 — Talent-adjusted style fit (blowout reduction), initial Heliocentric identity fix
- Style-fit scaled by talent gap; blowouts ~28.7% → ~26.5% fresh-league; Heliocentric identity fix; team-strength spread kept at 5.2.

### §86 · 2026-12-20 — AGENTS.md sync, mobile responsiveness, Pace & Space tuning, GM loop depth (FA competition, CPU exceptions, season goals, Play-In)

- **`AGENTS.md` updated** to match the app: no Expo Router (custom 4-tab bar in `App.tsx`, screens in `src/screens/`); documents engine/storage/scripts layout, npm commands, `verify:engine` and style-loop checks, the snapshot-migration rule, and the busy-overlay yield pattern.
- **Mobile responsiveness (`App.tsx`, `draft.ts`, `offseason.ts`, item 3):** new engine step helpers `simulateDraftStep` (`simulateDraft` now loops it) and the `autoCompleteOffseasonSteps` generator (`autoCompleteOffseason` runs it). `App.tsx` yields and updates the busy label between draft picks, free-agency days, auto-offseason steps, and unplayed playoff days before `beginOffseason`; `catchUpServerDays` takes `onProgress` and reports days simulated. Still single calls behind the overlay: `beginOffseason` (awards/progression), `advanceToDraft` (CPU re-sign + lottery), `startNextSeason` (CPU roster management + trades), each 5-day `checkAndAdvanceServerDays` batch. Not tested on a device.
- **Pace & Space turnover tuning (`simulateGame.ts` `buildTeamPlan`, item 4):** `paceRisk` extra for Pace & Space 0.075 → 0.035; `paceBonus` multiplier 0.032 → 0.018; transition-defense cost 0.017 → 0.043 (offsets the lost turnover cost). `analyze:engine` seed 20261218: Pace & Space TOV/g 16.6 → 15.5, margin −0.35 → −0.64 (motion −0.48, pnr −0.11, heliocentric −0.89; defense unchanged: switch +0.13, drop −0.28, blitz −0.21, zone −0.22). Seed 20270101: TOV 16.7 → 15.7, margin +0.37 → +0.44 (motion −0.05, pnr +0.22, helio −0.35). Full `analyze:styles`: counters hold (Blitz vs Heliocentric −4.71 margin / +4.85 TOV/g; Switch vs Motion −2.38, PnR control +0.14); 50-game review Pace & Space TOV 16.51 → 15.44, margin +0.13 (motion −0.18, pnr −0.44, helio −0.25). Paired (full run): ALL means pace-space +0.20, motion +0.56, pnr +0.52, heliocentric +0.39 (best-other +0.64 SE 0.27, 62%); every suggested offense has its own style as its best mean (pace-space 4.92; motion 0.60, best-other +2.09 SE 0.35, 94%; pnr 1.23; heliocentric 3.70, +1.03 SE 0.51, 73%). Defense as §85 (ALL switch +1.52, drop +1.24, blitz +1.28, zone +1.36). `--paired-only` (default seeds): ALL pace-space +0.36, motion +0.29, pnr +0.56, heliocentric +0.07; all four suggested groups own-best. Fresh-league `analyzeBlowouts --section=overview`: blowouts 26.5% (was 28.7%), close 23.4%, mean margin 14.2, avg team points 114.5, stronger-team wins 60.1%.
- **Free-agency competition (`freeAgency.ts`, `gmActions.ts`, `App.tsx`, `OffseasonScreen.tsx`, item 5):** added `bestRivalOffer(snapshot, playerId)` — deterministic per snapshot; FAs with OVR ≥ 73 can draw a bid (5–15% over the contract ask) from a CPU team with an open roster spot and cap room, TPE or MLE. `signFreeAgent` takes an optional `offerSalary` override. `handleSignFreeAgent` checks the rival offer: if the normal salary is lower, an Alert shows the rival team and offer and offers to sign at rival salary × 1.05 (counts against cap/MLE/TPE like any signing). Offseason FA rows show a "Rival: $XM" tag and the intro text explains the rule.
- **CPU cap exceptions (`freeAgency.ts`, `cpuAI.ts`):** CPU FA-day signings and `runCpuRosterManagement` roster fill / +5 OVR upgrades now fall back to the traded-player exception, then the mid-level exception (one per season, marked on the team), matching `signFreeAgent`'s rules; news shows `(MLE)` / `(TPE)`. `sim10Seasons.ts` reports 2 MLE team-seasons (was 0) and 146 TPE team-seasons held at year end.
- **Season goals (`seasonGoals.ts`, `types.ts`, `offseason.ts`, `DashboardScreen.tsx`, `App.tsx`):** new optional `LeagueSnapshot.seasonGoals` (`SeasonGoal[]`), generated from top-8 OVR rank (5 tiers: wins target plus playoffs / play-in / playoff-round / championship goals), added on team pick, old-save load (`ensureSeasonGoals`) and each `startNextSeason`. `beginOffseason` grades them, adds "Goal met/missed" news lines, and stores `goalResults` on the history entry. Dashboard shows a SEASON GOALS card (✓/✗ with result, or wins progress).
- **Play-In tournament (`playoffs.ts`, `types.ts`, `PlayoffsScreen.tsx`):** with 10+ teams per conference, playoffs start at round 0: A) 7 vs 8 (winner is the 7 seed), B) 9 vs 10 (loser out), next day C) the 7/8 loser hosts the 9/10 winner for the 8 seed — all single-game. Round 1 is then built from resolved seeds 1–8 (Round-1 bracket placeholders no longer read play-in feeders). Smaller leagues keep the old top-8 bracket. `roundName(0)` = 'Play-In'; status/season-result text handles it; the Playoffs screen shows a Play-In column and the picture uses a seed-10 cutline with updated text; season goals treat play-in games as separate from making the playoffs.
- **Verification:** `npx tsc --noEmit` clean, `npx expo lint` clean; `npm run verify:engine` 5-season pass after all changes (PPG 114.2–114.9, FG% 46.2–47.4%, StarterMPG 28.9–29.3, ZeroRotMPG 4.13–4.41, MeanOVR 73.87–75.28, FarBelowFloor 0–4/30; an earlier run right after the play-in/goals/FA changes: PPG 113.9–115.2, FarBelowFloor 1–7/30); ad hoc `.tmp-test/checkAll.ts` passed 21 checks (play-in: 4 openers → 6 single games → 8 Round-1 series with seeds 1–8 per conference, champion wins 4 rounds; goals graded and new-season goals generated; rival offer deterministic and override signing succeeds; CPU MLE usage); `scripts/sim10Seasons.ts` completed (blowouts 28.7%, close 21.9%, OT 2.2%, unique champions 7/30; run before the final Pace & Space offset); full `analyze:styles`, `analyze:engine` ×2 seeds, `--paired-only`, `analyzeBlowouts --section=overview` completed. UI changes (Dashboard goals card, Playoffs Play-In column, FA rival tag/Alert) were not viewed on a device.

### §87 · 2026-12-20 — Over-cap salary-matched trades allowed again

- **Bug:** the §61 post-trade payroll ceiling (`payrollAfter > salaryCap * 1.1 && payrollAfter > payrollBefore`) also blocked trades where BOTH sides sent players and the 125% + $100K match passed. Two teams already above 110% of the cap could not trade at all if either payroll rose, even slightly (e.g. ING $157.1M sends $14.3M for DET $169.2M's $14.0M → DET +$0.3M blocked).
- **Fix (`gmActions.ts` `validateTrade`):** the cap × 1.1 ceiling now applies only to a team that takes back salary without sending a player (pick-only return, the "star for picks" leak it was added for). When both sides send players, the 125% + $100K match is the only salary rule, so over-cap teams can make salary-matched trades. Pick-only absorption by a team over 110% is still blocked (unless it was already deeper and isn't getting deeper).
- **Verification:** `npx tsc --noEmit` clean, `npx expo lint` clean; `npm run verify:engine` 5-season pass (PPG 114.5–116.6, FarBelowFloor 0–4/30); ad hoc `.tmp-test/checkTradeCap.ts` passed 5 checks: mirrored scenario (rosters 14, payrolls $157.1M / $169.2M, 3-for-2 at $14.3M / $14.0M) now valid; over-cap 125% mismatch still blocked; pick-only absorption still blocked. Trade screen not viewed on a device.

### §88 · 2026-12-20 — Trade absorption rule: cap room + TPE replace the 110% ceiling

- **Change (`gmActions.ts` `validateTrade`, `executeTrade`):** removed the app-only cap × 1.1 post-trade payroll ceiling for salary absorption. A team that takes back salary without sending a player (pick-only return) can now cover it only with its cap room (`salaryCap − payroll`) and/or its traded player exception — the NBA-limited case. If incoming salary exceeds cap room, the excess is paid from the TPE; `executeTrade` reduces `tradeExceptionAmount` by that amount (a team that sends players back earns a TPE as before). Teams that send players are limited only by the 125% + $100K match when their post-trade payroll is over the cap, so over-cap teams can make salary-matched trades. Messages: "Team A/B cannot absorb the incoming salary — no cap room or trade exception covers it."
- **Note:** the cap × 1.1 line still exists for free-agent signings (`freeAgency.ts`, `cpuAI.ts`, `gmActions.ts` `signFreeAgent`), not for trades. Apron tiers remain unmodeled.
- **Verification:** `npx tsc --noEmit` clean, `npx expo lint` clean; `npm run verify:engine` 5-season pass (PPG 114.0–115.2, FarBelowFloor 1–7/30); ad hoc `.tmp-test/checkTradeCap.ts` checks passed (over-cap matched trade allowed; over-cap 125% mismatch blocked; absorption with no room and no TPE blocked; TPE-covered absorption allowed and TPE reduced $8.0M → $1.0M; TPE too small blocked; $10M room + $3M TPE cannot absorb $14.3M; $30.8M room absorbs $14.3M with TPE untouched). Trade screen not viewed on a device.

### §89 · 2026-12-20 — #1 seed wrongly showed "Missed the playoffs" during the Play-In

- **Bug (`playoffs.ts` `getTeamPlayoffStatus`):** with the §86 Play-In, seeds 1–6 have no series until Round 1 is built at the end of round 0. While the Play-In was live, `mine.length === 0` returned `{ state: 'missed', label: 'Missed the playoffs' }`, so the Dashboard/Playoffs screen told the #1 seed it had missed the playoffs (seen on a screenshot: ING West #1, "2026 PLAYOFFS • PLAY-IN", "ING: Missed the playoffs").
- **Fix:** when a team has no series, round is 0 and the team has a seed ≤ 6, return `{ state: 'alive', label: \"#N seed - waiting on the Play-In\" }`. Unseeded teams (seeds 11+) still get "Missed the playoffs". `describeSeasonResult` is unchanged (only called after a champion exists).
- **Verification:** `npx tsc --noEmit` clean, `npx expo lint` clean; `npm run verify:engine` 5-season pass (PPG 114.0–114.5, FarBelowFloor 0–2/30); ad hoc `.tmp-test/checkStatus.ts` checks passed: seed 1 → alive "#1 seed - waiting on the Play-In", seed 6 → alive, seed 7 → "Play-In vs CLE - series starts", unseeded team → missed, after the Play-In seed 1 → "First Round vs CLE - series starts". Screens not viewed on a device.

### §90 · 2026-12-20 — Whole-codebase deep audit (analysis only, no code changes)

- **Method:** five parallel read-only audits covering (a) sim engine (`simulateGame.ts`, `types.ts`, `gmActions.ts`, `teamStyle.ts`), (b) season flow (`generateLeague`, `schedule`, `leagueDay`, `playoffs`, `draft`, `freeAgency`, `waivers`, `offseason`, `milestones`, `seasonGoals`), (c) CPU AI (`cpuAI`, `scouting`, `archetype`), (d) all screens + `App.tsx` + components, (e) storage/sync/config (`hybridStore`, `supabaseClient`, `app.json`, `supabase/`). Every "critical" claim was re-verified against source before inclusion; several subagent findings were **false positives and were discarded** (see below).
- **Baseline:** `npx tsc --noEmit` clean at audit time.

**Verified bugs (fix candidates, roughly priority order):**

1. **CPU free agency bypasses the salary cap** — `freeAgency.ts:83,142`: `fitsCap = sal <= MIN_VETERAN_SALARY || teamPayroll + sal <= cap * 1.1` lets CPU teams sign FAs up to 110% of cap consuming no exception, while the user's `signFreeAgent` path is stricter. CPU teams accumulate talent illegally every offseason; also skews `analyze:balance`/`sim10Seasons` results. Fix: require true cap room (`payroll + sal <= cap`) or route over-cap signings through TPE/MLE only.
2. **Scouting ignores `secondaryPosition`** — `scouting.ts:122-124` (logjam), `151-153` (weakest position), `197` (trade targets) filter on `p.position` only, while `cpuAI.ts`'s lineup optimizer does consider `secondaryPosition`. AI misjudges positional needs and misses trade targets.
3. **Schedule generator can silently produce short/unbalanced schedules** — `schedule.ts:86-126`: the while-loop skips pairings where either team hit `gamesPerTeam`, so opponents lose games too; the `cycle > gamesPerTeam * 2` break can exit with teams below target and no error. Passes today for 30 teams/82 games (verify:engine) but fragile for any config change. Fix: assert all teams reached target; fail loudly or top up.
4. **Whole-snapshot JSON on every save + silent quota failure** — `hybridStore.ts`: every `persist()` serializes the entire league to one AsyncStorage entry (Android ~2MB/entry limit) and `catch { /* quota */ }` swallows failures — long saves can silently stop persisting. Fix: log storage errors, size-estimate warning, split history/box scores into per-season keys.
5. **Sync conflict discards local change with no recourse** — `App.tsx:160-177`: on CAS conflict the app pulls cloud state and drops the local change (one alert only). Offer keep-mine/keep-theirs or retry the rejected action.
6. **No `schemaVersion` on `LeagueSnapshot`** — `types.ts`: `migrateSnapshot` probes for missing fields; no ordering, no rollback, no per-save gating. Add `schemaVersion` + ordered migration steps before the next engine-shape change.
7. **Missing `ios.bundleIdentifier`** — `app.json` has `android.package` but `ios` only `supportsTablet`; EAS iOS builds/App Store submission will fail. Also review `ios.buildNumber`/`android.versionCode` strategy.

**Medium-confidence items worth a dedicated look:**

- Stepien rule (`gmActions.ts:296-323`) — flagged by two audits; may not correctly handle trading the current year's pick or pick-swaps. Needs a test against NBA rules.
- `selectActiveLineup` (`simulateGame.ts:125-188`) can return <5 players if a roster itself has <5 available; `MIN_ROSTER_SIZE` isn't enforced at sim time — add a forfeit path.
- Waiver priority treats 0-0 teams as .500 (`waivers.ts:24-25`) — wrong early-season order.
- Playoff tiebreakers minimal (win% → wins → team id; no H2H/conference/point-diff) and forfeit score hardcoded 20-0 (`playoffs.ts:296`) — fix together since point-diff would otherwise be distorted.
- Offseason edge cases: HOF `peakOverall` uses pre-progression rating (`offseason.ts:448`); progression ignores games played; young-player progression can jump ~10 OVR in one offseason; minimum contracts get the 3% escalator; HOF thresholds lenient (80 GP / 12k pts).
- UI: `NewsScreen` index-in-key collisions; `DashboardScreen:129` unguarded `Date.parse`; `RosterScreen` uncleared timeout + broad `filteredPlayers` deps; `OffseasonScreen` calls `bestRivalOffer` inside a per-player `.map()` every render.
- Low: `cpuAI` star-trade filler empty-roster guard; `drawName` duplicate names after 50 retries + duplicate surnames in `LAST_NAMES`; magic numbers in `simulateGame`; `DRAFT_CLASS_SIZE = 45` fixed; `FREE_AGENCY_DAYS = 10` / `WAIVER_WINDOW_DAYS = 2` short; silent catches throughout `hybridStore`.

**False positives checked and discarded** (so future agents don't re-chase them): retirement check already uses `nextRatings.overall` (`offseason.ts:435`); `persist` takes the snapshot as a parameter — no stale closure (`App.tsx:149-189`); Play-In Game C loser logic is correct (`playoffs.ts:384`); draft Round 2 `[...nonPlayoff, ...playoffTeams]` matches NBA order (lottery teams pick at standings position in R2) (`draft.ts:189`); `evaluateDraftPickTradeValue`'s `origTeam!` is safe because `gp > 0` implies non-null (`gmActions.ts:276`); `toggleCompare` uses functional setState correctly.

**Feature backlog captured (not yet scheduled):** new — playoff race/magic numbers, trade-deadline AI activity spike, morale/chemistry modifier, two-way contracts, contract-year "prove it" bonuses, injury-history badges in trade valuation, records book, pick-by-pick draft-night reveal, optional hard-cap ruleset, expanded achievements. Updates — real playoff tiebreakers + series scores, league-scaled draft class + pick-ownership UI, FA reasoning in news + longer FA period + user buyout decisions, live Stepien/apron warnings in TradeScreen + pick-value preview, roster-screen virtualization/filter presets, typed news cards, balance re-run after FA cap fix.

**Suggested fix order:** (1) FA cap bypass, (2) scouting `secondaryPosition`, (3) schedule assertion + waiver 0-0, (4) storage hardening + `schemaVersion`, (5) `ios.bundleIdentifier`, then re-run `analyze:balance`/`sim10Seasons` since fix #1 weakens CPU teams.

### §91 · 2026-12-20 — §90 audit bugs 1–6 fixed

- **CPU free agency cap bypass (`freeAgency.ts` `bestRivalOffer`/`simulateFreeAgencyDay`, `cpuAI.ts` `runCpuRosterManagement`):** `fitsCap`/`fitsCapRoom` now require true cap room (`payroll + sal <= salaryCap`) or the vet minimum, replacing the `salaryCap * 1.1` allowance that consumed no exception. Over-cap CPU signings must go through the TPE or MLE (same rule as the user's `signFreeAgent`), so rival offers, FA-day signings and roster-management signings only come from teams that can legally pay. The user's own `signFreeAgent` 115% apron rule is unchanged.
- **Scouting `secondaryPosition` (`scouting.ts`):** logjam detection now flags teammates sharing any primary/secondary position; weakest-position calculation and trade targets count players at both `position` and `secondaryPosition` (matches `cpuAI`'s lineup optimizer).
- **Schedule assertion + waiver 0-0 (`schedule.ts`, `waivers.ts`):** `generateSeasonSchedule` throws a clear "incomplete schedule" error if any team ends below `gamesPerTeam` instead of silently returning a short schedule (30-team/82-game output unchanged: 1230 games, 82 per team). `getWaiverPriorityOrder` ranks 0-0 teams as the worst record (before 0-2 and .500 teams) instead of .500.
- **Storage hardening (`hybridStore.ts`, `App.tsx`):** season history is stored one entry per season (`dynastyhoopsgm:history:<year>` + index); the main snapshot excludes history and old inline history still loads. `saveLocalSnapshot` returns `{ ok, error, bytes, warning }`, logs failures instead of swallowing them, and warns above `SNAPSHOT_SIZE_WARN_BYTES` (1.5MB); `persist` shows a one-time Alert on save failure or near-limit warning. Box-score save errors are logged too. Measured size (seed data): 0.52MB fresh → 0.83MB at season 10 (players 616KB, schedule 117KB, history 27KB).
- **Sync-conflict choice (`App.tsx`, `hybridStore.ts`):** on a cloud CAS conflict the app now shows **Keep Mine** / **Load Latest** instead of silently discarding the local change. New `forcePushSnapshotToCloud` reads the remote rev and overwrites it (CAS at remote rev + 1, or insert if missing); Load Latest pulls and replaces as before; a failed keep-mine sets the offline badge and alerts.
- **`schemaVersion` (`types.ts`, `hybridStore.ts`):** optional `LeagueSnapshot.schemaVersion`; `CURRENT_SCHEMA_VERSION = 1`; `migrateSnapshot` runs ordered `MIGRATION_STEPS` newer than the save's version (v0→v1 = all previous backfills) and stamps the version. New snapshots start at v1. Cloud `state_json` push/pull now carries `schemaVersion` and `seasonGoals` (the latter had been missing since §86).
- **Verification:** `npx tsc --noEmit` clean, `npx expo lint` clean; `npm run verify:engine` 5-season pass (PPG 114.4–115.8, FG% 45.7–47.2%, StarterMPG 28.7–29.3, ZeroRotMPG 4.11–4.43, MeanOVR 73.76–74.97, FarBelowFloor 2–5/30); ad hoc `.tmp-test/checkBugs.ts` passed 20 checks (over-cap CPU cannot bid/sign without exception; TPE signing consumes TPE; MLE signing marks MLE used; cpuAI respects true cap room; scouting logjam/weakest/targets use secondaryPosition; 30/82 schedule complete and impossible 3-team/5-game config throws; waiver order 0-0 → 0-2 → 1-1 → 2-0). `scripts/sim10Seasons.ts` seed 20261218 completed (blowouts 30.5%, close 21.0%, OT 2.3%, unique champions 5/30, MLE 16 team-seasons, TPE held 160, belowFloor 0/30 each season, avg payroll $125M→$149M). `npm run analyze:balance` completed (balanced-possessions baseline unchanged: blowouts 26.5%, close 23.4%, mean margin 14.2, avg team points 114.5). Storage, cloud sync and the conflict/save Alerts were not exercised on a device.

### §92 · 2026-12-20 — §90 medium-confidence items re-verified (no code changes)

- **False alarms / already handled:**
  1. **Stepien rule (`gmActions.ts`):** matches the NBA coverage rule within this app's model. Verified with an ad hoc `.tmp-test/checkMedium.ts` script: sending 2027 + 2028 firsts is blocked; 2027 + 2029 is allowed; sending 2028 after the 2027 first was already traded is blocked; owning another team's 2028 first lets the team send its own 2027 + 2028 firsts (NBA allows acquired picks to satisfy coverage — CBA Guide / CBS Sports); the upcoming draft pick is in `futurePicks` (`seasonYear + 1 … + 7`, i.e. 2027–2033 in 2026) and is checked, and a 2033 first is tradable. Picks are unconditional in this model and pick swaps/protections do not exist, so there is nothing further to enforce today.
  2. **`selectActiveLineup` / forfeit path (`simulateGame.ts`, `schedule.ts`, `playoffs.ts`):** a forfeit path already exists. Both `simulateCurrentGameDay` and `playoffSim` check `roster.length < MIN_PLAYABLE_ROSTER` (5) before simulating: 20–0 forfeit (regular season 0–0 no-decision if both teams are short; playoffs advance the higher seed). `selectActiveLineup` always fields 5 when the roster has ≥ 5 players because it falls back to the full roster when fewer than 5 are healthy/foul-free (injured or fouled-out players keep playing rather than the team forfeiting). Only direct `simulateGame` calls from analysis scripts with a <5-man roster would produce a short lineup.
  3. **"Young-player progression can jump ~10 OVR in one offseason" (`offseason.ts`):** false. Each of the 21 skills rises by at most `min(3, ceil(gap * 0.28))` ≤ 3, and `overall` is recomputed as the rounded mean of the 21 skills (`recalculateOverall`), so the maximum overall gain per offseason is ~3 (also capped at `potential` for age ≤ 24).
  4. **`NewsScreen` "index-in-key collisions":** keys are `${seasonYear}-${gameDay}-${i}`; the index makes them unique within a render, so there are no collisions. The real (minor) issue is unstable keys: news is prepended, so index-based keys shift and remount rows on change (rows are stateless Views/Text, so impact is small). A stable `newsItemKey()` helper already exists in `utils/news.ts`.
  5. **`RosterScreen` "broad `filteredPlayers` deps":** `filteredPlayers` lists every filter input; `shownPlayers` depends only on `[filteredPlayers, visibleCount]`; RosterScreen has no `useEffect`. The only real item is the `syncTimeout` ref: it is never cleared on unmount, but the timeout only sets a ref (no setState), so it is harmless.
  6. **Waiver 0-0:** already fixed in §91.
- **Confirmed real (not fixed in this pass):**
  - Playoff tiebreakers: `sortStandings` is win% → wins → team id only (no head-to-head, conference record, or point differential; points-for/against are not tracked anywhere). Forfeit scores are hard-coded 20–0 in both `playoffs.ts` and `schedule.ts`.
  - Offseason edge cases: Hall of Fame `peakOverall` stores `p.ratings.overall` at retirement (the final-season rating, shown as "Peak" in History — not the career high); `progressPlayerRatings` ignores games played/minutes (only age, potential gap and major-injury flag matter); `startNextSeason` applies the 3% escalator to every contract with `annualSalary > 0`, including $2.1M minimums while `MIN_VETERAN_SALARY` stays flat; HOF thresholds are lenient (`isHallOfFameWorthy`: 80 GP minimum, any MVP/Finals MVP, 5 All-NBA, 2 titles + 6k points, 12k career points, or 82+ overall with 8k points — 14 HOF members by season 10 in `sim10Seasons`).
  - UI: `DashboardScreen` `Date.parse(league.nextSimTimestamp)` is unguarded — a malformed timestamp makes `formatCountdown` render `NaNh NaNm NaNs` (valid saves always hold ISO timestamps); `RosterScreen` scroll-sync timeout has no unmount cleanup (harmless); `OffseasonScreen` calls `bestRivalOffer(snapshot, p.id)` inside `freeAgents.map` on every render (up to 50 FAs × 30 CPU teams × full `players.filter`, though FAs below 73 OVR return early) — worth memoizing per snapshot/day.
- **Verification:** source read-through plus ad hoc `.tmp-test/checkMedium.ts` (Stepien scenarios matched NBA rules). No source changes; typecheck/lint status unchanged from §91.

### §93 · 2026-12-20 — §92 confirmed items fixed (tiebreakers, forfeit scores, offseason, UI)

- **Standings tiebreakers (`playoffs.ts` `sortStandings`, `createPlayoffState`):** `sortStandings(teams, schedule?)` now orders by win% → wins → head-to-head → conference record → point differential → team id. Tiebreak detail is derived from played regular-season schedule games (no new snapshot fields): 0-0 no-decision games are skipped; forfeits count with their awarded scores. All call sites pass the schedule (`maybeStartPlayoffs`, `beginOffseason` champion fallback, `StandingsScreen` via `LeagueScreen`, `PlayoffsScreen` picture, `DashboardScreen` conf rank); without a schedule it falls back to record + id.
- **Strength-scaled forfeit scores (`schedule.ts` `forfeitWinScore`, used by `schedule.ts` + `playoffs.ts`):** the winning team's awarded score is `clamp(20 + (winner top-8 OVR − loser top-8 OVR) × 1.5, 10, 45)` (even rosters stay 20); the short team still scores 0. Regular-season double-short stays a 0–0 no-decision; playoff double-short keeps 20–0 for the higher seed.
- **HOF career peak (`types.ts` `Player.peakOverall`, `offseason.ts`, `hybridStore.ts`):** players carry a career-high overall updated each offseason; HOF entries use it for `peakOverall` (shown as "Peak" in History) and for the qualifying check instead of the final-season rating. `CURRENT_SCHEMA_VERSION` bumped to 2 with migration v1→v2 backfilling `peakOverall` from the current rating for old saves.
- **Games-played-gated development (`offseason.ts` `progressPlayerRatings`):** young-player growth probability scales with `participation = clamp(0.4 + 0.6 × min(1, gamesPlayed / 60), 0.4, 1)` — players who barely played grow slower (minimum 40% rate); veteran aging/decline is unchanged.
- **Stricter Hall of Fame (`offseason.ts` `isHallOfFameWorthy`):** 400-game minimum (~5 seasons); then MVP/Finals MVP, 5 All-NBA, 3 DPOY, 2 titles + 8k points, 15k career points, or peak 86+ with 10k points. `sim10Seasons` HOF members by season 10: 14 → 6 (first induction in season 6).
- **Minimum contracts stay flat (`offseason.ts` `startNextSeason`):** the 3% escalator now applies only to contracts above `MIN_VETERAN_SALARY`; minimum deals stay at $2.1M like the fixed vet minimum.
- **UI fixes:** `DashboardScreen` guards `Date.parse(nextSimTimestamp)` and `formatCountdown` renders `—` instead of `NaNh NaNm NaNs`; `RosterScreen` clears the horizontal-scroll sync timeout on unmount; `OffseasonScreen` memoizes rival offers per snapshot/FA list (and payroll), and `bestRivalOffer` precomputes per-team roster counts/payroll once instead of filtering all players per team per call.
- **Verification:** `npx tsc --noEmit` clean, `npx expo lint` clean; `npm run verify:engine` 5-season pass (PPG 113.8–114.6, FG% 46.2–46.5%, StarterMPG 28.8–29.3, ZeroRotMPG 4.16–4.48, MeanOVR 73.82–74.86, FarBelowFloor 2–6/30); ad hoc `.tmp-test/checkFixMedium.ts` passed 14 checks (forfeit score scaling, H2H/conference/point-diff tiebreakers + no-schedule fallback, HOF peak + threshold rejection/acceptance, minimum-contract flat vs 3% escalation); `scripts/testHof.ts` passed (legend inducted, entry peak 94). `scripts/sim10Seasons.ts` seed 20261218 completed (blowouts 30.3%, close 21.6%, OT 2.3%, unique champions 9/30, MLE 26 team-seasons, TPE held 158, HOF 6, belowFloor 0/30 each season). Screen/UI changes and the v1→v2 migration were not run on a device.
