# Dynasty Hoops GM — Agent Handoff

**Last updated:** 2026-12-17
**Project:** Dynasty Hoops GM (Expo / React Native + TypeScript, iOS & Android)
**Typecheck status:** `npx tsc --noEmit` passes with 0 errors. `npx expo lint` clean.
**Engine verification:** `npm run verify:engine` (tsx `scripts/verifyEngine.ts`) — 5-season headless sim passes all checks.

---

## 1. Executive Summary

The simulation and franchise management engine is operational across single-season and multi-season cycles. Today's session completed end-to-end **Future Draft Pick Ownership & Pick Trading** across engine data models, draft lottery/order resolution, AI trade valuation, Stepien-rule safeguards, offseason roll-forward, persistence migrations, and the `TradeScreen` UI.

---

## 2. Current File Architecture

### Engine (`src/engine/`)

- `types.ts`: Core types (`LeagueState`, `Team`, `Player`, `PlayerRatings`, `PlayerContract`, `SeasonStats`, `ScheduledGame`, `FutureDraftPick`, `DraftPick`, `PlayoffState`, `OffseasonState`, `SeasonHistoryEntry`, `LeagueSnapshot`).
- `generateLeague.ts`: Bell-curve 30-team / 500-player generator, fictitious cities/logos, `emptyStats()`, `recalculateOverall()`, and `createRookiePlayer()`.
- `seedData.ts`: Initial league/team/player seed constants.
- `simulateGame.ts`: Possession-based game simulator with box scores, play-by-play, fatigue, overtime, offensive-rebound putbacks, and rotation-minutes lineup selection.
- `schedule.ts`: 82-game round-robin schedule generator (`generateSeasonSchedule`), `simulateCurrentGameDay`, `isRegularSeasonComplete`.
- `leagueDay.ts`: Advances a league day across regular season and playoffs, including `autoCompletePlayoffs`.
- `playoffs.ts`: 16-team playoff bracket simulation, series tracking, and `getSeasonPhase` / `describeSeasonResult`.
- `draft.ts`: Future pick generators (`generateFutureDraftPicks`, `ensureFutureDraftPicks`), lottery (`computeDraftOrder` resolving Round 1 & Round 2 `ownerTeamId` while preserving original team lottery odds), draft class generation (`generateDraftClass`), tiered rookie scale (`rookieSalary`, `rookieContractYears`), and AI/user pick execution.
- `freeAgency.ts`: Multi-day offseason free agency simulation (`FREE_AGENCY_DAYS`, `simulateFreeAgencyDay`, `simulateFreeAgencyDays`) with salary-floor awareness.
- `offseason.ts`: Phased offseason flow (`beginOffseason`, `resignPlayer`, `releaseExpiringPlayer`, `advanceToDraft`, `advanceToFreeAgency`, `autoCompleteOffseason`, `startNextSeason` with future pick roll-forward), aging/development/decline (`progressPlayerRatings`), retirements, and `SeasonHistoryEntry` recording.
- `cpuAI.ts`: `optimizeTeamLineupAndRotation` (best 5 by position fit + OVR, 240-minute rotation split) and `runCpuRosterManagement` (roster filling, salary-floor awareness, bench upgrades).
- `gmActions.ts`: `getTeamPayroll`, `getSalaryFloor` (90% of cap), `estimateFreeAgentSalary`, `getContractAsk`, `signFreeAgent`, `waivePlayer`, `updatePlayerMinutes`, `toggleStarter`, `evaluateDraftPickTradeValue`, `executeTrade` (supporting player+pick, player-only, and pick-only trades with Stepien-rule validation), `getExtensionOffer`, `extendPlayerContract`.

### Storage (`src/storage/`)

- `supabaseClient.ts`: `@supabase/supabase-js` client configured with `AsyncStorage` session persistence; gracefully disabled when `EXPO_PUBLIC_SUPABASE_URL` / `EXPO_PUBLIC_SUPABASE_ANON_KEY` are unset.
- `hybridStore.ts`: Local `AsyncStorage` cache (`loadLocalSnapshot`, `saveLocalSnapshot`, `loadLocalBoxScores`, `saveLocalBoxScores`), schema migration (`migrateSnapshot` backfilling `futurePicks` for 3 years out), Supabase sync (`pushSnapshotToCloud`, `pullLeagueFromCloud`), and authoritative server-time day progression (`fetchServerTime`, `checkAndAdvanceServerDays`).
- `supabase/schema.sql`: SQL schema for `leagues`, `league_members`, and `get_server_time()` RPC.

### UI (`src/components/` & `src/screens/` & `App.tsx`)

- `src/components/TeamLogo.tsx`: Renders `shield`, `circle`, and `diamond` team monograms.
- `src/components/BoxScoreModal.tsx`: Box score modal component.
- `src/screens/DashboardScreen.tsx`: Franchise hub, server-time countdown, cloud/local badge, multi-day offline sim controls, playoff/offseason triggers, and GM/multiplayer setup modal.
- `src/screens/RosterScreen.tsx`: Sortable spreadsheet ratings table, team/FA filters, salary-floor indicator, **Auto-Set Lineup** button, and Player Detail modal (stats, rotation minutes, starter toggle, contract extension, sign/waive).
- `src/screens/StandingsScreen.tsx`: East/West standings + league stat leaders.
- `src/screens/PlayoffsScreen.tsx`: Playoff bracket & series view.
- `src/screens/OffseasonScreen.tsx`: Phased offseason UI (re-signing, lottery/draft, free agency, start next season).
- `src/screens/ScheduleScreen.tsx`: League calendar, team schedule filter, and box score inspection.
- `src/screens/TradeScreen.tsx`: Multi-player & future draft pick trade machine with 125% + $250K salary matching and Stepien-rule validation.
- `App.tsx`: Bottom-tab navigation and state orchestration.

---

## 3. Recently Completed Work

1. **Calibration Pass**
   - **Minutes & Lineups (`simulateGame.ts`):** Fixed `selectActiveLineup` so `0`-minute bench players are only used as an emergency fallback (<5 rotation players) and lineup weights track `rotationMinutes - minutesPlayed`.
   - **Scoring (`simulateGame.ts`):** Tuned `baseMakeProbability` (`0.63 / 0.51 / 0.44 / 0.37`), lowered baseline turnover probability (`0.125`), and added second-chance putbacks on offensive rebounds.
   - **Rating Inflation (`offseason.ts`):** Updated `progressPlayerRatings` so `age <= 24` only grows when `overall < potential`, `25–29` stays net-neutral, and `30+` declines realistically without `potential` creep.
   - **Payroll Floor & Salary Curve (`gmActions.ts`, `freeAgency.ts`, `cpuAI.ts`, `RosterScreen.tsx`):** Added `SALARY_FLOOR_RATIO = 0.9` (`getSalaryFloor`), smoothed `estimateFreeAgentSalary` (`$2.1M`–`$46.1M`), surfaced the floor in `RosterScreen`, and made CPU teams sign more actively when under the floor.
2. **Rookie Scale Refinement (`draft.ts`)**
   - Tiered rookie scale (`$12.5M` for `#1` down to `$4.6M` at `#14`, `$4.3M`–`$2.5M` for `#15`–`#30`, `$2.1M` for 2nd round) with `rookieContractYears` (4y 1st round, 2y 2nd round) and calibrated `generateDraftClass` talent means (`69 / 65 / 61`).
3. **Player Contract Extensions (`gmActions.ts`, `RosterScreen.tsx`, `App.tsx`)**
   - Added `getExtensionOffer` and `extendPlayerContract` (eligible when `yearsRemaining <= 2`, up to `130%` cap apron) and wired an **Extend Contract** button into the Player Detail modal.
4. **Future Draft Pick Ownership & Pick Trading (`types.ts`, `draft.ts`, `gmActions.ts`, `offseason.ts`, `hybridStore.ts`, `TradeScreen.tsx`, `App.tsx`)**
   - Added `FutureDraftPick` model (`id`, `seasonYear`, `round`, `originalTeamId`, `ownerTeamId`) initialized on fresh snapshots (`generateFutureDraftPicks`) and backfilled on existing saves (`ensureFutureDraftPicks` in `migrateSnapshot`, 3 years out, Rounds 1 & 2).
   - Updated `computeDraftOrder` in `draft.ts` so Round 1 and Round 2 picks resolve to the current `ownerTeamId` while preserving lottery odds based on `originalTeamId`'s record, and `startNextSeason` in `offseason.ts` rolls forward a new future draft year.
   - Extended `executeTrade` in `gmActions.ts` to allow player+pick, player-only, and pick-only trades with AI pick valuation (`evaluateDraftPickTradeValue`) and Stepien-rule consecutive future 1st-round safeguards.
   - Updated `TradeScreen.tsx` and `App.tsx` so users can toggle future draft picks alongside players and execute multi-asset trades.

---

## 4. Suggested Next Steps

1. ~~**Multi-Season Engine Verification Script**~~ — DONE. Run anytime via `npm run verify:engine`.
2. **Salary-Floor Compliance (investigated, partially addressed)**: Under-floor CPU teams now carry up to 15 players (`freeAgency.ts`, `cpuAI.ts`). Experiments showed league-wide payroll deflates over ~4 seasons (median ~$105–120M vs $126M floor; ~5–10/30 teams below 85% of floor by season 5) because salaries are OVR-priced while young players develop on cheap rookie deals. Two fixes were tried and REVERTED: CPU contract extensions (locks stars at below-future-market salaries → worse deflation) and a floor-aware CPU re-sign boost (suppressed FA churn → worse). Remaining lever if pursued: make CPU extensions price off `potential`/projected OVR, or add a soft cap-escalation for incumbents.
3. ~~**Injury & Legacy Polish**~~ — DONE (see Session Logs). Remaining nice-to-haves: All-Star/All-NBA awards, games-missed leaders.
4. **Multiplayer Sync Hardening**: Optimistic concurrency or normalized RPCs in `hybridStore.ts` and server-side day advancement.

---

## 5. Session Log (2026-12-12)

- Implemented future draft pick ownership, lottery/order resolution, AI pick valuation, Stepien-rule validation, offseason roll-forward, and `TradeScreen` pick selection across `types.ts`, `draft.ts`, `gmActions.ts`, `offseason.ts`, `hybridStore.ts`, `TradeScreen.tsx`, and `App.tsx`.
- Next priorities: multi-season automated testing, injury systems with legacy tracking, and multiplayer sync hardening.

## 6. Session Log (2026-12-14)

- **Fixed `scripts/verifyEngine.ts` zero-rotation metric**: it previously compared end-of-season `rotationMinutes === 0` against full-season minutes, which false-positives on players promoted then buried by the every-10-day CPU re-optimization. Now tracks each player's `rotationMinutes` on the day they played (via pre-day snapshot + `dayRes.results` box scores). Result: `ZeroRotMPG=0.00` every season — the engine never plays out-of-rotation players outside the <5-healthy emergency fallback.
- **Reconciled `App.tsx` with screen prop interfaces** (typecheck was failing with 12 errors): screens are the newer API. `DashboardScreen` now gets `serverTimeSource`/`serverOffsetMs`/`isSyncing`/`onSimulatePlayoffs(mode)`/`onOpenOffseason`/`onJoinCloudLeague`/`onResetLeague`; added `handleSimPlayoffs` ('day' | 'round' | 'end') in App.tsx. `OffseasonScreen` props renamed to match (`onLetGo`, `onDraftPlayer`, `onSimDraft('to-user'|'all')`, `onSimFreeAgency`, `onStartSeason`, `onAutoOffseason`, `isBusy`). `RosterScreen` uses `onAutoOptimizeTeam`; fixed `handleAutoLineup` to call `optimizeTeamLineupAndRotation(team, players)` correctly. `PlayoffsScreen` is view-only (`snapshot`, `boxScores`) — playoff sim controls live on the Dashboard. Removed dead `handleCreateLeague`/`handleJoinLeague`.
- **Salary-floor improvement**: `freeAgency.ts` lets under-floor CPU teams carry 15 players at 0.9 daily sign chance (was hard-capped at 14 / 0.75); `cpuAI.ts` targets `MAX_ROSTER_SIZE` while under floor. `FarBelowFloor` dropped from 10–11/30 to 5–7/30 by season 5.
- Added `tsx` devDependency + `npm run verify:engine` script; fixed 2 `react/no-unescaped-entities` lint errors in `OffseasonScreen.tsx`. `npx tsc --noEmit` and `npx expo lint` both clean.
- **5-season verification results**: PPG 109.6–110.3, FG% 45.2–45.5%, StarterMPG 32.5, ZeroRotMPG 0.00, MeanOVR stable 73.6→75.5, all assertions pass.

## 7. Session Log (2026-12-14, cont.)

- **Injury system expansion**: `PlayerInjury.seasonEnding` + `InjuryHistoryEntry` types; ~5% of injury events are now season-ending ("Season-Ending Injury (Torn ACL)", 400 days — out for the rest of the season, heals the following offseason since `beginOffseason` clears injuries). `schedule.ts` records up to 15 `injuryHistory` entries per player; `RosterScreen` shows "OUT FOR SEASON" in the list, an "out for the season" detail line, and an injury-history count.
- **Playoff injuries**: `simulatePlayoffDay` now returns aggregated `GameInjuryEvent[]`; `leagueDay.ts` `applyInjuryEvents` applies them (with history) before daily recovery — playoff injuries were previously silently dropped.
- **Salary-floor investigation**: measured end-of-season payroll over 5 seasons. League-wide deflation is intrinsic (flat $140M cap + OVR-priced salaries + cheap rookie deals). Tried and reverted: CPU contract extensions in `runCpuRosterManagement` (froze stars below future market value, `FarBelowFloor` rose to ~18/30) and a floor-aware re-sign boost in `advanceToDraft` (payroll median fell to ~$103M — suppressed FA churn). Kept: 15-man rosters for under-floor CPU teams in `freeAgency.ts`/`cpuAI.ts`. Final verify run: all assertions pass, `FarBelowFloor` 8–10/30 by season 5 (run-to-run variance is high).
- Verified: `npx tsc --noEmit` clean, `npx expo lint` clean, `npm run verify:engine` → ALL CHECKS PASSED.

## 8. Session Log (2026-12-14, cont. 2)

- **Games missed**: `Player.gamesMissed` (season-scoped, reset in `beginOffseason`). Counted in `schedule.ts` for injured players on played regular-season games and in `leagueDay.ts` for playoff games (one per team per day, excluding same-day new injuries). Shown as a `MIS` stat in the RosterScreen player-detail grid. `verifyEngine.ts` asserts >0 missed games per season.
- **Injury decline**: `progressPlayerRatings` takes a `majorInjury` flag — any `injuryHistory` entry in the just-ended season with `daysOut >= 21` costs 1–2 speed and durability (30% chance of -1 vertical) the following offseason.
- **Retired numbers**: HoF-worthy retirees now get `jerseyNumber` on their `HallOfFameEntry` and their number added to `Team.retiredNumbers` (deduped, sorted). Displayed on the Dashboard franchise card (`Retired: #23, #34`) and as `#N` prefix in the StandingsScreen HoF tab.
- **HoF timing note**: thresholds (`isHallOfFameWorthy`) are intentionally strict — 0 inductees in a 5-season sim is expected; induction realistically begins ~season 8+. Verified end-to-end with `scripts/testHof.ts` (crafted legend → inducted, number retired, full offseason completes).
- Verified: `npx tsc --noEmit` clean, `npx expo lint` clean, `npm run verify:engine` → ALL CHECKS PASSED (incl. new games-missed assertion).

## 9. Session Log (2026-12-14, cont. 3) — UX Feature Batch

- **BoxScoreModal rewrite** (`src/components/BoxScoreModal.tsx`, ~238 lines): added a play-by-play viewer (previously generated and stored but never displayed) plus full box-score stat columns (FG/3P/FT, STL/BLK/TO/PF, +/-) for both teams.
- **League news feed**: new `NewsEntry` type in `types.ts`. `leagueDay.ts` generates injury + milestone news entries during regular-season and playoff days; `offseason.ts` merges offseason transaction news and HoF inductee announcements into the same ticker; `App.tsx` wires user actions (signings, waivers, trades) into `league.news`. `DashboardScreen` gained a news card. News entries accumulate on `league.news` and are capped.
- **Trade fairness indicator**: extracted the CPU acceptance value formula from `gmActions.ts` into exported helpers (`playerTradeValue`, `evaluateDraftPickTradeValue`, `tradeAssetValue`-style). `TradeScreen` computes both sides' package values live (players + picks via `seasonYear`) and shows a banner — "likely accepts" vs "likely declines — their side is worth ~N more" — using the same ~4-point tolerance as the AI check. `App.tsx` passes `seasonYear` to TradeScreen.
- **EAS config**: new `eas.json` with development / preview / production build profiles (remote app version, auto-increment on prod).
- **First-run onboarding**: `App.tsx` shows a welcome modal on fresh league creation and league reset, explaining Hub sim controls, Roster minutes/FA, Trade fairness banner, and the offseason loop.
- **`app.json`**: `userInterfaceStyle` corrected `light` → `dark` to match the app theme.
- Verified: `npx tsc --noEmit` clean, `npx expo lint` clean, `npm run verify:engine` → ALL 5-SEASON CHECKS PASSED (PPG ~109.5, FG% ~45%, ZeroRotMPG 0.00).

## 10. Session Log (2026-12-14, cont. 4) — Storage Fix + Expanded Awards

- **Box-score storage rewrite** (`hybridStore.ts`): the old single AsyncStorage blob was capped at 60 games (~4 days of action) and approached Android's ~2MB row limit. Now one row per game (`hoopsgm:box:<gameId>`) plus an ordered index (`hoopsgm:box:index`), capped at `MAX_STORED_BOX_SCORES = 1600` (a full season + playoffs). Only new ids are written per save; dropped ids are removed. Legacy blob is migrated automatically on first load. `clearLocalData` removes all box keys. `App.tsx` prunes the in-memory record to the same window so memory stays bounded across seasons.
- **Cross-season box-score ID collision fixed**: `generateSeasonSchedule` now takes `seasonYear` and emits `g-<year>-<day>-<n>` ids (was `g-<day>-<n>`, restarting every season and overwriting prior seasons' box scores). Updated callers in `hybridStore.ts` and `offseason.ts`; in-progress old saves keep their existing ids until the next schedule is generated.
- **Expanded awards** (`offseason.ts`, `types.ts`): season wrap-up now also names a **Rookie of the Year** (first-year players, gp>=30, counting stats minus team-wins bonus plus potential tiebreak), **Defensive Player of the Year** (stocks + rebounds + team success, gp>=50), **All-NBA** (top 15, gp>=40), and **All-Star** (top 12 per conference, gp>=20). `PlayerAwards` gained optional `roy`/`dpoy`/`allStar`/`allNba` counts; `SeasonHistoryEntry` gained `royName`/`royStatsLine`/`dpoyName`/`dpoyStatsLine`/`allNbaNames`. Award announcements feed `offseason.news` and the league ticker. `isHallOfFameWorthy` now also inducts players with 5+ All-NBA selections (first HoF inductee appeared in the 5-season verify run). UI: Dashboard history card shows ROY/DPOY lines; RosterScreen career line shows ROY/DPOY/All-NBA/All-Star counts.
- **`.tmp-test/` removed** and added to `.gitignore`.
- Verified: `npx tsc --noEmit` clean, `npx expo lint` clean, `npm run verify:engine` → ALL CHECKS PASSED (PPG ~110, FG% ~45%, ZeroRotMPG 0.00, HoF inductees=1). Spot-checked award output: MVP/ROY/DPOY/15 All-NBA/24 All-Star all populated correctly.

## 11. Session Log (2026-12-14, cont. 5) — CPU Trades, Cap Escalation, Schedule UX

- **CPU-vs-CPU trades** (`cpuAI.ts` `runCpuTrades`): every 10th game day (same cadence as roster management) and once at the start of each season, CPU teams execute up to 2–3 value-neutral trades. Packages are 1-for-1 players (top-12 OVR pool) with a future 2nd-round pick covering imbalances up to ~9 pts; both sides are checked against the same ~4-point tolerance the AI uses on user offers, and every deal still goes through `executeTrade` (roster limits, 125% salary match, Stepien). The user's team is never a participant. Trade descriptions land in the league news ticker ("TRADE: TeamA sends X to TeamB for Y").
- **Cap escalation + indexed salaries**: `league.salaryCap` now grows ~3%/yr in `startNextSeason` ($140M → ~$157M by year 5). Market salaries scale with the cap via `capScaleFor(salaryCap)` threaded through `estimateFreeAgentSalary`, `getContractAsk`, `getExtensionOffer`, `signFreeAgent`, `cpuAI`, `freeAgency`, `offseason`, `RosterScreen`, `OffseasonScreen` (`BASE_SALARY_CAP = 140M`; vet minimum stays flat). Existing contracts get a ~3%/yr escalator at season start so payroll keeps pace with the rising floor — without it, FarBelowFloor jumped to 16/30 by season 5 (measured and fixed).
- **ScheduleScreen UX**: "My Next Game" and "Latest Results" jump buttons under the day navigator.
- Verified: `tsc`/`expo lint` clean; `verify:engine` all checks pass (FarBelowFloor back to 6/30 by season 5, HoF inductee=1 in one run); 8 CPU trades generated in a 45-day sim smoke test.

## 12. Session Log (2026-12-14, cont. 6) — CPU Trade Offers + Waivers

- **CPU→user trade offers**: new `PendingTradeOffer` on `LeagueSnapshot`. `generateCpuTradeOffer` (cpuAI.ts) builds a balanced 1-for-1 package (top-10 pools, optional 2nd-round pick covering ≤9 pts imbalance, same ~4-pt tolerance both directions). `leagueDay.ts` rolls one on each 10-day CPU cycle at ~40% when no offer is pending or the current one is >20 days old; news ticker announces it ("TRADE OFFER: X wants to trade with you — check the Trade tab"). Offers persist until answered (no expiry, so they survive multi-day sims) and reset each season (`pendingTradeOffer: null` in `startNextSeason`). `App.tsx` `handleRespondToTradeOffer` executes via `executeTrade` or declines; `TradeScreen` shows an ⚡ TRADE OFFER card with both sides' players/picks and Accept/Decline buttons.
- **Waivers system** (`src/engine/waivers.ts`): user waivers now go on the wire for `WAIVER_WINDOW_DAYS = 2` game days instead of instant-release. `Player.onWaivers` blocks signing (`signFreeAgent`, CPU FA pools in `cpuAI`/`freeAgency` all skip flagged players; RosterScreen shows an ON WAIVERS badge and hides the sign button). `processWaiversDay` runs each regular-season day before games: expired entries clear to free agency; otherwise CPU teams claim worst-record-first (one claim/team/day, roster <15) at market salary — claims ignore the hard cap because CPU rosters routinely operate ~$40M over it (verified: claim works, e.g. "Vipers claim C 78 OVR"). Waivers are voided at `beginOffseason` (everyone unsigned hits the open market) and cleared in `startNextSeason`.
- **Roster generation 15→14** (`hybridStore.ts`, `seedData.ts`): every team started at exactly 15 players, so nobody could ever claim a waiver. 14-man rosters leave one open spot per team; non-floor CPU teams hold at 14, under-floor teams still sign to 15.
- Verified: `tsc`/`expo lint` clean; `verify:engine` all checks pass (FarBelowFloor 10/30 by S5 — within run variance); smoke tests confirmed claim, expiry, and trade-offer generation.

## 13. Session Log (2026-12-14, cont. 7) — Positional Fit in Lineups

- `selectActiveLineup` (`simulateGame.ts`) now applies a positional-fit discount during the weighted lineup pick: a candidate duplicating an already-chosen primary position gets 0.35x weight. Soft constraint only — never blocks play, so injury emergencies and thin positional pools still field five. Encourages real position coverage (CPU `optimizeTeamLineupAndRotation` already picks starters by position, so this mainly disciplines the 6th–10th man rotation).
- Verified: `verify:engine` all checks pass, scoring unchanged (PPG ~109–110, FG% ~45%).

## 14. Session Log (2026-12-14, cont. 8) — Mid-Level Exception

- `Team.usedMidLevelException` (reset each `startNextSeason`) + `MID_LEVEL_EXCEPTION_RATIO = 0.09` (~$12.6M at the current cap) in `gmActions.ts`.
- `signFreeAgent` signature changed: now takes `teams` and returns `{players, teams}`; optional `useMidLevelException` param lets an over-apron team sign one FA up to the MLE amount per season (doesn't consume the exception when the deal fits under the apron anyway). Callers updated: `App.tsx` (auto-retries failed signings once through the MLE and notes "(mid-level exception)" in the news ticker), `offseason.ts` auto-pilot fill.
- RosterScreen team banner shows "MLE used" for the user's team.
- Verified: over-cap signing fails normally, succeeds via MLE once, flag persists on the team object. `tsc` clean.

## 15. Session Log (2026-12-14, cont. 9) — Positional Constraints, MLE, Team Strategy

- **Positional constraints** (`simulateGame.ts`): `selectActiveLineup` now applies a soft penalty when a starter's position doesn't match their lineup slot's expected position — favors covering PG/SG/SF/PF/C without hard-blocking injury emergencies.
- **Mid-Level Exception** (see section 14 above for details).
- **Team strategy settings** (`types.ts`, `simulateGame.ts`, `generateLeague.ts`, `RosterScreen.tsx`, `App.tsx`): `TeamStrategy { pace, threePointRate, defensivePressure }` (0-100, 50 neutral) on `Team.strategy`. Pace scales total possessions ±10%; threePointRate tilts the shot-zone weights toward the arc; defensivePressure nudges turnover probability. CPU teams get randomized strategies at generation for league variety. RosterScreen shows a "TEAM STRATEGY" card (PACE / OFFENSE / DEFENSE chip rows) when viewing your team; changes persist via `handleUpdateTeamStrategy`.
- Verification: tsc + lint clean; `verify:engine` all checks pass (PPG ~110.4, FG% ~45.3%, ZeroRotMPG 0.00).

## 16. Session Log (2026-12-14, cont. 10) — Game Structure Depth + Player Compare

- **Personal fouls / foul trouble / foul-outs** (`simulateGame.ts`): `PlayerBoxScore.fouls` (optional — legacy stored box scores unaffected). Shooting fouls now credit the matchup defender; 5+ fouls degrades that defender's effectiveness (+22 effective fatigue in `baseMakeProbability`); 6 fouls = foul-out, excluded from `selectActiveLineup` for the rest of the game (bench covers; emergency fallback preserved). PBP announces "X fouls out!". BoxScoreModal gains a PF column.
- **And-1s**: making the first FT on a shooting foul earns a ~35% bonus FT attempt.
- **Quarter markers**: PBP now emits "--- 2nd/3rd/4th Quarter ---" at regulation quarter boundaries (OT markers unchanged).
- Measured over 30 sims: ~18 PF/game, quarter markers every game, foul-outs rare (~NBA-realistic frequency at current foul rates).
- **Player comparison** (`RosterScreen.tsx`): "VS" toggle in the player detail modal selects up to 2 players; "Compare →" opens a side-by-side modal — all 21 ratings plus PPG/RPG/APG, higher value highlighted green.
- Verification: tsc + lint clean; `verify:engine` all checks pass (PPG ~112.5, FG% ~45%, ZeroRotMPG 0.00).

## 17. Session Log (2026-12-14, cont. 11) — Persistent Fatigue / Back-to-Backs + Game-Day Banner

- **Fatigue now persists between games** (`schedule.ts`, `leagueDay.ts`): `boxScores[].fatigueEnd` is written back to `Player.fatigue` after every game (regular season AND playoffs). Players whose team didn't play recover `FATIGUE_RECOVERY_PER_REST_DAY = 22` per game day. Previously `fatigueEnd` was discarded and every game started fresh.
- **Back-to-backs emerge naturally**: the circle-method schedule already produces consecutive-day games for ~half the teams at cycle boundaries; those teams now carry fatigue into game 2 (effectiveRating penalty up to ~-12 at high fatigue). StarterMPG dipped ~1 min as tired players lose rotational edge — intended.
- **Game-day banner** (`DashboardScreen.tsx`): blue banner under the franchise card when your team has an unplayed game today — "GAME DAY — vs/@ Opponent" (regular season) or "PLAYOFF GAME DAY". Checks both `schedule` and `playoffs.series[].games` (unplayed playoff games have `winnerId: null`, not `played: false`).
- Verification: tsc + lint clean; `verify:engine` all checks pass (PPG ~112.2, FG% ~45.1%, ZeroRotMPG 0.00).

## 18. Session Log (2026-12-14, cont. 12) — Player Options

- `playerOption` (previously generated for stars but never exercised) is now live. When a contract's `yearsRemaining` hits 1 with the option flag, the player chooses to play out the final year at current salary or hit free agency.
- `beginOffseason`: CPU players auto-resolve (opt out only if market ask > 115% of current salary); user players go into `OffseasonState.playerOptionIds` for a decision during the re-sign phase. Option news lands in the offseason ticker.
- New engine actions `exercisePlayerOption` / `declinePlayerOption` + `getUserPlayerOptionPlayers`; undecided options auto-resolve in `advanceToDraft` (same 115% rule). Exercising consumes the option (`playerOption: false`); declining releases to FA immediately.
- OffseasonScreen "PLAYER OPTIONS" card (Exercise/Decline buttons, market-ask hint) shown in the resign phase; wired through App.tsx.
- Verified end-to-end with a crafted snapshot: user option pending → exercise works; CPU option auto-declined to FA; decline correctly rejects non-user players.
- Verification: tsc + lint clean; `verify:engine` all checks pass.

## 19. Session Log (2026-12-14, cont. 13) — Traded Player Exception (TPE)

- `Team.tradeExceptionAmount` added. `executeTrade` now grants a TPE to any team that sends out more salary than it takes back *and* receives a player — capped at the mid-level amount (~$12.6M). Because the 125%+250K matching rule already limits salary asymmetry, real TPEs are modest (single-digit $M). `salaryCap` added as an optional trailing param (defaults to base cap) so the MLE-sized cap tracks the escalating cap; App.tsx and `runCpuTrades` pass the live cap.
- `signFreeAgent` checks the TPE automatically before the MLE path: an over-apron signing succeeds if `salary <= tradeExceptionAmount` and consumes the exception (set to 0). No UI flag needed.
- TPEs reset to 0 each `startNextSeason` alongside `usedMidLevelException`; RosterScreen banner shows "TPE $XM" when available.
- Verified: crafted trade ($20M for $16M at equal value) granted exactly $4M TPE; an over-apron $3.3M FA signing consumed it.
- Verification: tsc + lint clean; `verify:engine` all checks pass.

## 20. Session Log (2026-12-14, cont. 14) — 10-Season Analysis Batch

Driven by `scripts/sim10Seasons.ts` (kept as an analytics harness) + UX audit:

- **Garbage time** (`simulateGame.ts`): when margin >14 late in regulation (>82% of possessions), `selectActiveLineup` inverts rotation targets so deep bench plays. Blowout bench share ~50% vs ~33% normal.
- **Initial salaries fixed** (`generateLeague.ts`): `buildContractForOverall` rescaled (~30% cut, max $42M) — opening payrolls went from ~$192M avg (37% over cap) to ~$146M. Also fixed a latent bug: OVR<55 players got `Math.pow(negative, 2.2)` = NaN salary (56 players affected).
- **Waivers: user can now claim** (`waivers.ts`, `RosterScreen`, `App.tsx`): previously only CPU teams could claim — the user could never acquire a waived player. New `claimWaiverPlayer` action + "Claim off Waivers" button. CPU claims now respect true league priority: teams ranked *behind* the user can't claim an entry while the user holds priority on it (verified: worst-record user blocked all CPU claims until acting). `getWaiverClaimRank`/`getWaiverPriorityOrder` exported; RosterScreen banner shows "Waiver priority #N".
- **CPU strategy scouting** (`RosterScreen.tsx`): TEAM STYLE card now shows for every team — read-only for CPU squads.
- **Realistic CPU trades** (`cpuAI.ts` `runCpuTrades` rewritten): teams are typed by record — buyers (>=.580) pair with sellers (<=.400) ~70% of the time; sellers move vets/stars, buyers pay in youth or picks; stars (OVR>=85) can be bought with a 1st-rounder + filler (~40% of the time); acceptance is mode-aware (buyers won't overpay, sellers want youth/potential/1sts). Neutral teams still do near-even swaps. Trades now read as "X acquires Star from Rebuilding Y for pick+prospect".
- **News screen** (`NewsScreen.tsx`): new tab — full ticker with per-season filter chips (cap 300 shown).
- **History screen** (`HistoryScreen.tsx`): new tab — season-by-season champions/MVP/awards/your record + full Hall of Fame.
- Tab bar is now 8 entries (Hub/Roster/Standings/Playoffs/Schedule/Trade/News/History).
- Verification: tsc + lint clean; `verify:engine` all checks pass (StarterMPG ~29.4 reflects garbage time, PPG ~111.8, ZeroRotMPG 0.00).

## 21. Session Log (2026-12-14, cont. 15) — UX Polish: Tabs, HoF, Team Pick, Strategy Hint

- **Tab consolidation**: News + History merged into a single "League" tab via new `LeagueScreen.tsx` (segmented News/History switcher). Tab bar is now 7 entries: Hub/Roster/Standings/Playoffs/Schedule/Trade/League.
- **Hall of Fame removed from Standings** (`StandingsScreen.tsx`): the "HoF" TabMode and its table were deleted — HoF now lives exclusively in League > History. `hallOfFame` prop kept optional on the interface (App.tsx still passes it harmlessly).
- **Initial team selection** (`App.tsx` onboarding modal): new "CHOOSE YOUR FRANCHISE" picker — scrollable grid of all 30 teams as chips; tapping one calls `handleSelectUserTeam` immediately (persists via snapshot update). Shows on first launch and after "Reset League". Default is still `teams[0]` until the user picks.
- **Strategy label clarification** (`RosterScreen.tsx`): footnote under the TEAM STYLE card explains Pace/Offense/Defense — "Pack protects the paint with fewer forced turnovers; Pressure extends and forces more turnovers."
- Verification: tsc + lint clean; `verify:engine` all checks pass. Note: FarBelowFloor crept to 12/30 by season 5 (was 6/30) — the ~3% contract escalator may need a bump; still within tolerance.

## 22. Session Log (2026-12-15) — Tab Consolidation + Roster Crash Fix

- **Tabs consolidated to 4**: Standings, Playoffs, and Schedule moved into the League tab as segments. `LeagueScreen.tsx` now hosts News / History / Standings / Playoffs / Schedule via a horizontally-scrollable segment row (receives `boxScores` for the Playoffs/Schedule sub-screens). Tab bar: Hub / Roster / Trade / League.
- **Roster crash fix** (`RosterScreen.tsx`): the player table was a `FlatList` nested inside a horizontal `ScrollView` — a documented RN anti-pattern that produces cryptic native errors ("Cannot read property 'forEach' of null") when data changes during scroll/layout. Rosters are <=15 players so virtualization was pointless; replaced with a plain `.map()`. Also added `?.` guards on `startingLineupIds` (2 sites) for old saves that may lack the field.
- Verification: tsc + lint clean; `verify:engine` all checks pass.

## 23. Session Log (2026-12-15, cont.) — Roster Table Scroll Fix

- Follow-up to the FlatList removal: the `.map()` rows had no vertical scrolling (FlatList had provided it implicitly). Wrapped the table in an outer vertical `ScrollView` (`tableScroll`, flex:1) around the existing horizontal `ScrollView` — different-axis nesting is the supported pattern. Header row now scrolls vertically with content (acceptable; sticky header would need synchronized dual ScrollViews).
- Verification: tsc + lint clean.

## 24. Session Log (2026-12-15, cont.) — TeamLogo transform Crash (Real Root Cause)

- User provided the full stack: `processTransform.js:142 _validateTransforms` → `transform.forEach` on null. Root cause found in RN internals (`ReactNativeAttributePayload.js:272`): **explicit `undefined` style values are converted to `null`** before attribute processing, and `processTransform` has no null guard (unlike `processColor`). `TeamLogo` emitted `transform: isDiamond ? [...] : undefined` — so switching between diamond and non-diamond logo shapes crashed the app. This is why it only happened when cycling teams (the TeamLogo instance is reused and its style diffed).
- Fix (`TeamLogo.tsx`): build `transform` via conditional spread `...(isDiamond ? { transform: [...] } : {})` so the key is absent entirely — absent keys take the safe removal path that skips `process`. Applied to both the logo container and the counter-rotated monogram. Added a code comment warning against `transform: undefined`.
- Audited all other `process`-handled style attrs (color, filter, boxShadow, background*, transformOrigin, fontVariant, aspectRatio): none used in the app; `processColor` is null-safe anyway.
- Verification: tsc + lint clean.

## 25. Session Log (2026-12-15, cont.) — Fair Initial FA Pool + Roster Team Picker

- **Initial free agency fixed** (`generateLeague.ts` `generateBellCurvePlayers` rewritten): the whole 470-player pool is now generated from ONE distribution (mean 72), sorted by OVR, and dealt to teams — top 420 rostered, bottom 50 become FAs. Previously rostered/FA pools used different means (73 vs 69.5) with gaussian overlap, so good players leaked into FA. Dealing prefers teams thin at the player's position, with smaller rosters, and lower average OVR — keeps rosters position-balanced and spreads stars evenly (team avg OVR now 71.7-76.6). Starting five = best OVR per position (fill to 5 if a position is missing); rotation minutes assigned by quality tier after sorting. Verified: FA pool avg OVR 58.8 / max 62, rostered min 62 — clean cut.
- **Roster team picker** (`RosterScreen.tsx`): tapping the team banner now opens a "Choose Team" modal — scrollable grid of all 30 teams (with logos, ★ on yours) plus a Free Agents entry. Direct jump instead of ◀ ▶ cycling; arrows still work.
- Verification: tsc + lint clean; `verify:engine` all checks pass. Note: FarBelowFloor drifted to 17/30 by season 4 — the ~3% contract escalator likely needs another bump (still passing tolerance).

## 26. Session Log (2026-12-15, cont.) — League-Wide Player Browser

- RosterScreen gains an `ALL_PLAYERS` scope: new "All Players (N)" chip in the quick row, an entry in the Choose Team picker modal, and inclusion in the ◀ ▶ cycle (teams → Free Agents → All Players → wrap). The existing table/sort/filter machinery handles it unchanged.
- Banner shows "All League Players / N Players League-Wide"; player rows show team abbreviation (or FA) in the meta line. Player detail modal works for scouting — GM actions only appear for your team / free agents as before.
- Verification: tsc + lint clean.

## 27. Session Log (2026-12-15, cont.) — All-Players View Performance

- 470 rows x ~20 stat columns (~9k native nodes) made the ALL_PLAYERS scope sluggish. Added incremental rendering: first `ROW_BATCH` (60) rows render, and scrolling within 500px of the bottom appends the next batch. A "Showing X of N" footer appears while truncated.
- The render window is keyed to the filter/sort signature (`filterKey`) so it auto-resets on scope/position/sort changes without a setState-in-effect (lint rule). Team rosters (<=15) and typical FA lists render fully in one batch.
- Verification: tsc + lint clean.

## 28. Session Log (2026-12-15, cont.) — "Trade for him" from Player Modal

- RosterScreen player detail modal now shows a "Trade for <name>" button for CPU-team players (teamId set and != userTeamId). Tapping it calls `onTradeForPlayer` and closes the modal.
- App.tsx holds a `tradeTarget { teamId, playerId }` — `handleTradeForPlayer` sets it and switches to the Trade tab. `TradeScreen` accepts `initialPartnerId`/`initialPartnerPlayerIds`, applied via useState initializers (the screen remounts on each tab activation, so mount-time init is correct). The target is cleared whenever the user navigates to any tab other than Trade via the tab bar.
- Result: the partner chip is pre-selected to the player's team and the player appears pre-checked in their assets column; the fairness banner immediately shows what you'd need to give up.
- Verification: tsc + lint clean.

## 29. Session Log (2026-12-15, cont.) — Trade Button Gating

- "Propose & Execute Trade" is now disabled (grey) until BOTH sides have offered at least one asset — your players/picks AND the partner's players/picks. Uses selection counts, not estimated value.
- Verification: tsc + lint clean.

## 30. Session Log (2026-12-15, cont.) — Independent Trade Column Scrolling

- Each asset column (yours / partner's) now has its own `ScrollView` capped at `maxHeight: 420` with `nestedScrollEnabled` (Android nested-scroll support). Columns scroll independently; the outer page ScrollView still handles the header/summary area. Scroll indicators hidden inside columns for a cleaner look.
- Verification: tsc + lint clean.

## 31. Session Log (2026-12-15, cont.) — 7 Years of Tradeable Draft Picks

- `FUTURE_DRAFT_YEARS` 3 -> 7. Each team now has 14 tradeable picks (7 drafts x R1+R2). Rolling window maintained by `ensureFutureDraftPicks` — existing saves auto-backfill on load via `migrateSnapshot`; picks for past draft years drop off each `startNextSeason`.
- `evaluateDraftPickTradeValue` discount steepened for distant picks: R1 `1-(yrs-1)*0.08` floor 0.5 (was 0.06/0.82), R2 `1-(yrs-1)*0.07` floor 0.55 (was 0.05/0.85) — a 7-years-out 1st is now worth ~half a next-year 1st instead of ~82%. Applies to user fairness meter, CPU acceptance, and CPU trade generation.
- Stepien rule now spans the full 7-year window; draft pick ownership resolution is per-year so unaffected. TradeScreen pick lists show up to 14 picks/team inside the independently-scrolling columns.
- Verification: tsc + lint clean; `verify:engine` all checks pass.

## 32. Session Log (2026-12-15, cont.) — Player-for-Picks Trades Fixed

- **Hard block removed** (`gmActions.ts` `executeTrade`): the 125%+250K salary match ran whenever ANY salary moved, so a player-for-picks deal (one side sends $0 in players) always failed — the pick side "received" salary while sending $0. The rule now only applies when BOTH sides send at least one player; pick-only returns are treated as salary absorption (real NBA dump-for-picks archetype).
- **Pick values rebalanced** (`evaluateDraftPickTradeValue`): R1 base 14-26 -> 30-50 pts, R2 3.5-6.5 -> 10-16 pts. Previously a 1st was worth ~20 vs ~90 for a role player — picks were nearly worthless. Now ~2 firsts ≈ a good player, matching real trade math. Affects user fairness meter, CPU acceptance, and CPU trade generation uniformly.
- Verified: 71-OVR player for partner's R1+R2 now ACCEPTED (was hard-declined on salary rule).
- Note: CPU acceptance remains one-directional (declines only when user underpays) — overpaying with picks is allowed, the fairness banner shows the imbalance.
- Verification: tsc + lint clean; `verify:engine` all checks pass.

## 33. Session Log (2026-12-15, cont.) — CPU Trade Acceptance: Overpay Protection

- User reported trading a 65-OVR player for 2 first-round picks felt insane. Root cause: CPU acceptance was one-directional — declined only when the user UNDERPAID (~4 pts slack), never when the user overpaid, so CPU teams gave away premium assets for scraps.
- `executeTrade` now has a symmetric-ish window: CPU declines if userValue < partnerValue - 4 (existing lowball check) OR userValue > partnerValue + 10 (new "they want more in return" overpay check). Applies to user trades and CPU-vs-CPU trades (both go through executeTrade).
- Verified: 72-OVR player (~89 value) for R1+R2 (~53) now DECLINED as overpay; even-value player-for-player still ACCEPTED.
- Note: FarBelowFloor drift continues (24/30 by season 5) — contract escalator still lagging cap growth; still within verify tolerance but worth a rebalance soon.
- Verification: tsc + lint clean; `verify:engine` all checks pass.

## 34. Session Log (2026-12-15, cont.) — Trade UX: Hidden Math + Pre-flight Warnings

- Trade verdict banner no longer shows point values — text only: "X likely accepts this deal" / "likely declines — they're asking for more than you're offering" / "likely declines — the deal looks too lopsided" (overpay direction).
- `likelyAccepted` now mirrors the full CPU acceptance window (underpay ~4 / overpay ~10 slack) instead of only checking underpayment.
- Extracted all hard-rule checks from `executeTrade` into exported `validateTrade()` (ownership, duplicates, roster min/max, 125%+250K salary match when both sides send players, Stepien). `executeTrade` calls it; TradeScreen calls it live on every selection change.
- New warning banner: "⚠ <reason>" appears as soon as a selection violates a rule (e.g. salaries don't match, Stepien, roster limits, unowned picks). The Propose button is now disabled while `tradeError` is non-null — hard-failing trades can't be submitted. Value verdict hidden while a rule error exists.
- Verification: tsc + lint clean; `verify:engine` all checks pass.

## 35. Session Log (2026-12-15, cont.) — CPU Accepts User Overpayment

- Removed the overpay decline check added in §33 — CPU teams now accept any trade where the user's side is within ~4 pts of (or exceeds) the partner's value. Only lowballs are rejected. Overpayment is the user's choice (they can fleece themselves).
- TradeScreen verdict simplified back to two states: "likely accepts this deal" / "likely declines — they're asking for more than you're offering".
- Verification: tsc + lint clean; `verify:engine` all checks pass.

## 36. Session Log (2026-12-15, cont.) — Trade Value Reshape

- `playerTradeValue` rewritten: old formula (`OVR*1.2 + upside*0.6`) made every player positive and barely rewarded upside. New formula anchors ~50 OVR at ~0 value, goes negative for scrubs, and steepens above 70 OVR so stars stay worth ~2 firsts.
  - Base: `(OVR-50)*1.8` up to 70 OVR, then `36 + (OVR-70)*2.6` (star premium).
  - Upside: `max(0, POT-OVR)` scaled by youth factor (full at ≤18, fades to 0 by ~30) × 1.4.
- Verified value table: 45/45 vet → -9, 50/50 → 0, 60/72 age-21 prospect → ~31 (≈ a 1st), 65/80 age-19 → ~46 (≈ a good 1st), 72/76 starter → ~44, 80/84 star → ~64, 90/92 superstar → ~89 (≈ 2 firsts).
- Pick values unchanged (next-yr R1 ≈ 30–50, R2 ≈ 10–16) — still consistent with the new player scale.
- Affects CPU trade generation too (same function) — CPU packages stay self-consistent.
- Verification: tsc + lint clean; `verify:engine` all checks pass.

## 37. Session Log (2026-12-15, cont.) — Trade Math Debug Display

- Verdict banner shows point totals again: "likely accepts/declines ... (you give ~X, get ~Y)".
- Per-asset values added to both columns for debugging: player cards show `· ~N` trade value in the meta line; pick cards show `· ~N` next to 1st/2nd Round.
- Verification: tsc + lint clean.

## 38. Session Log (2026-12-15, cont.) — Team-Relative Trade Valuation

- New `playerTradeValueForTeam(p, teamId, players, teams)`: base `playerTradeValue` adjusted by team context.
  - Incoming player (positional need): multiplier 0.6–1.3 scaled by OVR diff vs team's best player at that position; no one at position → ×1.35; clearly worse than existing option (≤ best−5) → capped ×0.8; deep position room (3+ players ≥62 OVR) → extra ×0.9.
  - Own player (give side, team direction): contender (≥.580) pays ×1.3 for core pieces (starter/top-5 OVR); rebuilder (≤.420) discounts movable vets/stars (age ≥29 or OVR ≥78) ×0.8.
- `executeTrade` CPU acceptance now compares partnerReceives (their needs) vs partnerGives (their retention) instead of absolute values.
- `cpuAI` updated throughout: directional deals value chip/package per-side; neutral swaps value each player by the receiver; `generateCpuTradeOffer` balances the CPU-perspective gap with 2nd-rounder cover and requires user-side gap ≤10.
- TradeScreen banner mirrors the engine: "(they'd get ~X, give ~Y)" using partner-relative values.
- Verified: star PG worth 66.7 to a team with a 90-OVR PG vs 100.9 to a team with a 70-OVR PG vs 104.8 to a team with no PG; contender's own star on give side ×1.3; rebuilder's vet ×0.8.
- Verification: tsc + lint clean; `verify:engine` all checks pass.

## 39. Session Log (2026-12-15, cont.) — Team Scouting Reports

- New `src/engine/scouting.ts` → `scoutTeam(teamId, teams, players)` derives a report per team (no persisted state; always reflects current record/rosters):
  - **Intentions**: CONTENDER (≥.580), PLAYOFF BUBBLE, or REBUILDING (≤.420) from win%, with a plain-English summary of how they operate.
  - **Trade block**: scored movability — aging vets, expiring contracts, position logjams, depth pieces; rebuilders also flag 27+ vets and 76+ players. Contenders never list core (starters/top-5 OVR). Top 6 shown with reasons.
  - **Likely targets**: contenders/bubble chase OVR upgrades at their 2 weakest positions; rebuilders instead hunt 25-and-under players with 74+ potential league-wide.
- Trade screen shows a "SCOUT REPORT" card under the partner chips for the selected team — mode badge (green/amber/red), summary, trade block, and targets with origin team.
- Verification: tsc + lint clean; `verify:engine` all checks pass.

## 40. Session Log (2026-12-15, cont.) — Trade Partner Picker

- Replaced the horizontal partner-chip scroller on the Trade screen with a selector button (logo, team name, record, mode label) that opens a bottom-sheet modal grid of all 29 teams — same pattern as the Roster tab's team picker.
- Picker rows show record + colored mode dot (green contender / amber bubble / red rebuilding) via exported `teamModeOf`/`TEAM_MODE_INFO` from scouting.ts.
- Selecting a team runs the existing `handleSelectPartner` (resets their-side selections) and closes the modal; the scout report card below updates automatically.
- Verification: tsc + lint clean.

## 41. Session Log (2026-12-15, cont.) — Scouting Mode Fix (Early Season)

- Bug: every team showed PLAYOFF BUBBLE at 0-0 (pct defaults to .5), and worse, modes flipped to extreme after a single game (no small-sample guard like cpuAI's gp<10→neutral).
- `teamModeOf(team, players?)` now requires ≥10 games for record-based modes; under 10 games it projects from roster strength (top-8 avg OVR: ≥80 contender, ≤77 rebuilding, else bubble). Scout report summary prefixes "Early read — projected from roster strength." when gp<10.
- TradeScreen picker/selector pass `players` through. Verified: 0-0 league now projects 5 contenders / 11 bubble / 14 rebuilding; once records accumulate modes track win% as before.
- Verification: tsc + lint clean; `verify:engine` all checks pass.

## 42. Session Log (2026-12-15, cont.) — Player Quick View on Trade Screen

- Long-press any player card in either asset column opens a quick-view modal: team, position(s), age, height, jersey; OVR/POT/trade-value stat boxes; contract (salary, years, player option, injury); season per-game line; and all 21 ratings grouped OFFENSE/DEFENSE/ATHLETICISM in a compact grid.
- Verification: tsc + lint clean.

## 43. Session Log (2026-12-15, cont.) — Letter Grades for CPU Attribute Ratings

- New `src/utils/grades.ts`: `ratingGrade()` (10 tiers — S≥97, A+≥93, A≥89, B+≥85, B≥80, C+≥75, C≥70, D+≥65, D≥60, D-≥55, F<55) + `ratingGradeColor()`.
- Attribute ratings now display as letter grades for any player NOT on the user's team; own-team players keep raw numbers. OVR/POT/stats/salary unaffected.
- Applied in: roster table rating cells (sorted by raw value still), player-compare modal rows, and Trade screen long-press quick view.
- Verification: tsc + lint clean.

## 44. Session Log (2026-12-15, cont.) — Player Finder on Roster Tab

- Search box under the team banner filters by player name (first+last, case-insensitive).
- Filter chip row: OVR minimum (Any/70+/75+/80+/85+), age bracket (Any/≤24/25-30/31+), and a TEAM picker (All Players scope only) opening a grid modal.
- Filters compose with existing scope/position/sort; "Clear" button resets all finder filters; render window auto-resets via filterKey.
- Verification: tsc + lint clean.

## 45. Session Log (2026-12-15, cont.) — Consolidated Filter Button

- All roster filter controls moved behind a single "FILTERS" button (shows active count, highlights when filters are set): name search, position, min OVR, age bracket, and team (All Players scope).
- Filter modal has a main view + in-modal team grid view (back chevron) — avoids nested RN modals. "Clear All Filters" resets everything; Done closes.
- Removed the standalone search bar, position chips, and OVR/age/team chip rows from the main screen.
- Verification: tsc + lint clean.

## 45b. Session Log (2026-12-15, cont.) — Attribute Filters + Filter Button Relocation

- FILTERS button moved to sit directly above the roster table (below category tabs).
- New ATTRIBUTE filter: main view has an "ATTRIBUTE" row opening a sub-view with all 21 attribute chips (FIN…DUR) + MIN RATING thresholds (60–90+). Counts as one active filter; included in filterKey, activeFilterCount, and Clear All.
- Verification: tsc + lint clean.

## 45c. Session Log (2026-12-15, cont.) — Letter Grades for Everyone

- Attribute ratings now display as letter grades for ALL players including the user's own team — roster table cells, compare modal, and trade quick-view. OVR/POT/stats/salary remain numeric. Display only; engine unaffected.
- Verification: tsc + lint clean.

## 46. Session Log (2026-12-15, cont.) — Edit Lineup Modal

- New "Edit Lineup" chip on My Team scope opens a dedicated modal: all 15 rostered players sorted by rotation minutes, each row has a starter star toggle (★/☆, locked at 5 starters) and −5/−1/+1/+5 minute steppers (engine clamps 0–42). Header shows starters count and rotation size; injured players flagged OUT.
- Verification: tsc + lint clean.
- "Auto-Set Lineup" chip moved from the scope row into the Edit Lineup modal (top of the list, green button); modal stays open and the list refreshes live.
- Edit Lineup modal now shows a minutes-by-position summary row (PG/SG/SF/PF/C totals) under the header, updating live as minutes change.
- Minutes-remaining indicator added under the position strip: "X′ allocated, Y′ remaining of a 240′ game" (turns green at exactly 240).

## 47. Session Log (2026-12-15, cont.) — Roster-Dependent Team Styles

- New `src/engine/teamStyle.ts`: `profileForRoster` (speed/stamina/age + perimeter/interior offense + perimeter/interior defense averages), `paceFit`, `skillFit`, `suggestedStrategy`, `coachNudge`.
- `TeamStrategy.defensivePressure` renamed to `defensiveScheme` (25=protect paint, 50=balanced, 75=protect perimeter); old saves migrated in `migrateSnapshot`, engine/UI read legacy field as fallback.
- `simulateGame`: pace is now team-relative — effective pace = dial amplified by roster fit, sets BOTH game tempo and each team's possession share (weighted ball possession, was strict alternation). Over-pacing a low-fit roster adds turnovers; high-fit teams get a small scoring bonus.
- Offense: threePointRate scales shot-diet weights AND make probability by roster shooting fit — perimeter style on a non-shooting team (or inside style on a shooting team) loses efficiency.
- Defense: scheme funnels opponent shot selection (paint protection -> more opponent threes, weaker inside D; perimeter protection -> reverse) and applies zone-specific make-prob modifiers scaled by relevant defensive ratings.
- `generateLeague`: CPU strategies now derived from roster construction + jitter (was random 25-75). `cpuAI.runCpuRosterManagement` nudges CPU strategy 20% toward roster-fit suggestion each cycle (coaches adapt).
- RosterScreen strategy card: DEFENSE options now Paint/Balanced/Perimeter; hint text explains roster dependence.
- `scripts/analyzeStrategy.ts` updated for new field; `npm run analyze:strategy` added.
- Verification: tsc + lint clean; verify:engine 5 seasons pass (PPG ~106-110).
- NOTE: extreme style mismatches are swingy by design (pace 75 vs 25 -> ~65/35 possession split). CPU teams stay near-optimal via generation + coach nudges.

## 48. Session Log (2026-12-15, cont.) — Shared PlayerQuickView

- Extracted the trade screen's long-press quick-view into `src/components/PlayerQuickView.tsx` (OVR/POT/value, contract, season line, all 21 attributes as letter grades).
- TradeScreen now uses the shared component (removed ~170 lines of duplicated modal/styles).
- OffseasonScreen: long-press a draft prospect ("Draft Prospect") or free agent ("Free Agent") row opens the same quick view; uncontracted players show "Unsigned" contract line.
- Verification: tsc + lint clean.

## 49. Session Log (2026-12-15, cont.) — Global Busy Overlay + QoL

- New `busyLabel` state + `runWithBusy(label, work)` helper in App.tsx: shows a full-screen modal (ActivityIndicator + label) that also blocks touches/tab bar, yields ~80ms first so the modal paints before synchronous engine work blocks the JS thread (native spinner keeps animating).
- Wired into: Sim Days/Week/Month, Sim Playoff Day/Round/Champion, server sync, join cloud league, reset league, Begin Offseason, Run Draft, Sim Free Agency, Start Season, Auto Offseason.
- QoL: filter modal ScrollView gets keyboardShouldPersistTaps="handled" (name-search keyboard dismisses on chip taps); Dashboard "Sim Day" button shows "Simulating..." while busy.
- Verification: tsc + lint clean.

## 50. Session Log (2026-12-15, cont.) — Secondary Positions

- `secondaryPosition` (already in types + quick view) is now populated: ~75% of players get one, chosen from adjacent positions (PG→SG/SF, C→PF/SF, etc.) by which candidate's key ratings fit best; <60 fit score = one-position player.
- Applies to league generation AND draft prospects (createRookiePlayer). Old saves backfilled in migrateSnapshot (null = rolled, no secondary).
- Used by: roster meta line (PG/SG), position filter (matches either), detail modal, cpuAI starter fill, and sim matchup defender selection.
- Verification: tsc + lint clean; verify:engine 5 seasons pass.

## 51. Session Log (2026-12-15, cont.) — Tier-1 Balance Fixes

- **Salary-floor deflation FIXED** (`gmActions.ts`): root cause was `estimateFreeAgentSalary`'s 2.35 exponent pricing the OVR 70-84 bulk far below what a 14-15 man roster needs to reach the 90% floor — NOT cheap incumbent contracts (diagnostic showed salary/market ratio ~1.1, i.e. deals were already above market). Flattened exponent to 2.0 so the market curve matches the generation curve's mid-tier generosity. Measured via new `scripts/debugPayroll.ts` (5-season payroll/floor/discount report): FarBelowFloor dropped from 15-21/30 to 0-11/30 depending on run (high variance); league median payroll now tracks ~the floor instead of deflating to ~$114M vs $146M floor. Star pricing ($46M max) unchanged; vet min unchanged.
- **Pace possession-share rebalanced** (`simulateGame.ts`): the linear clamp at ±15% (65/35 split) let pace extremes produce ~2:1 possession advantages and 96-100% win rates for mismatched styles. Replaced with `0.5 + 0.035*tanh(paceDiff/30)` clamped [0.465, 0.535] — max ~53/47 split with diminishing returns. Verified via `npm run analyze:strategy`: pace 75-vs-25 between mid teams now ~82% (was ~96-100%), maximally-mismatched strong teams hold ~58% win rate (was 24-34%), and style-matched extremes still dominate ~91%.

## 52. Session Log (2026-12-15, cont.) — Tier-2 Features

- **Season recap card** (`OffseasonScreen.tsx`): SEASON {year} RECAP card at top of offseason showing champion/finals score, MVP+stats, Finals MVP, ROY, DPOY, All-NBA, and the user's record/playoff result — data was already computed into `history[0]` by beginOffseason, now surfaced. User awardees get a 🏅 marker (matched by name against user roster).
- **News unread badges** (`types.ts`, `utils/news.ts`, `hybridStore.ts`, `App.tsx`, `LeagueScreen.tsx`): `newsSeenKey` watermark on LeagueSnapshot (key of newest viewed item, content-based since news items have no id). Badge count on the News segment inside League tab AND a red count badge on the League tab itself. Viewing the News segment marks read (persisted + cloud-synced). `migrateSnapshot` backfills the watermark to the newest item so old saves don't badge their whole backlog.
- **Trade deadline** (`schedule.ts`, `leagueDay.ts`, `TradeScreen.tsx`, `App.tsx`): `tradeDeadlineDay` = 75% of schedule length (~day 123 of ~164). On deadline day: news announcement + CPU trades spike to 5 (vs normal 2) + CPU offer chance 0.4→0.7. After deadline: CPU trades and offers stop entirely; user proposing AND accepting pending offers is blocked (`isPastTradeDeadline` guard in App handlers + disabled Propose button + banner in TradeScreen). News ticker announces deadline day and the day after.
- **Injury leaders** (`StandingsScreen.tsx`): new INJ category in Leaders tab — ranks by season games missed, includes currently-injured players even with 0 GP, shows "OUT Nd" in the sub-line.
- Verification: tsc + lint clean; verify:engine 5 seasons pass (FarBelowFloor 0-5/30).

## 53. Session Log (2026-12-15, cont.) — Tier-3 Features

- **Player watchlist / big board** (`types.ts`, `RosterScreen.tsx`, `App.tsx`): `watchlistIds?: string[]` on LeagueSnapshot (persists locally + cloud). New "⭐ Watchlist" scope chip on RosterScreen — a league-wide saved-players view that composes with all existing filters/sorts. Toggle via "☆ Watchlist" / "★ Watchlisted" button in the player detail modal (sits beside the VS compare button); watchlisted rows get a ☆ prefix. Also reachable via the team-picker modal and the ◀▶ team cycler. `handleToggleWatchlist` in App.tsx persists through the normal snapshot path.
- **Franchise milestones** (`milestones.ts` new, `types.ts`, `DashboardScreen.tsx`): `computeMilestones(snapshot)` derives achievements purely from data — per-season 🏆 titles / 🥈 Finals appearances / 🥉 Conference Finals (newest first), 👑 dynasty (3+ titles), 🎟️ playoff berth count, 🌟 roster award case (MVPs/FMVP/ROY/DPOY/All-NBA/titles held by current roster), 🏛️ HOF inductees developed (hof.teamId match), 🔥 best-record-in-league when applicable. Rendered as FRANCHISE MILESTONES card on Dashboard above CHAMPIONS & MVP HISTORY; empty state prompts the user toward first achievements.
- Playoff series detail was already fully built (PlayoffsScreen SeriesCard → modal with game-by-game scores, box scores, series leaders) — no changes needed.
- Verification: tsc + lint clean; verify:engine 5 seasons pass (FarBelowFloor 0-7/30).

## 54. Session Log (2026-12-15, cont.) — Offline Polish Pass

- **Potential-priced contracts** (`gmActions.ts`): new `contractValueOvr()` prices players at current OVR plus a share of remaining upside for young players (<=23: 70%, <=25: 45%, <=27: 20% of potential-overall gap). Used by `estimateFreeAgentSalary`, so CPU re-signs, FA signings, and extension offers all pay for development upside — fixes the last salary-floor leak where developed rookies stayed on stale cheap deals. `debugPayroll.ts` shows below85 teams at 0-1/30 across all 5 seasons (was 0-11).
- **All-Star names persisted** (`types.ts`, `offseason.ts`, `OffseasonScreen.tsx`, `milestones.ts`): `allStarNames` added to `SeasonHistoryEntry` (was computed but only the count hit the news ticker). Shown in the season recap card with 🏅 markers, and All-Star counts now appear in the milestones roster award case.
- **Trade rule tightened to NBA spec** (`gmActions.ts`): salary match is now 125% + $100K (was $250K). Second-apron hard-cap restrictions remain unmodeled.
- **How to Play modal** (`DashboardScreen.tsx`): "?" button next to GM Setup opens a scrollable guide covering the sim loop, roster/style, trades/waivers/deadline, offseason flow, and goals.
- **Offline indicator** (`hybridStore.ts`, `App.tsx`, `DashboardScreen.tsx`): `checkAndAdvanceServerDays` now returns `cloudSynced`; `persist` captures push results. When Supabase is configured but pushes fail, the sync card badge turns amber "OFFLINE — SAVED LOCALLY". Clears automatically on the next successful push.
- **Pace extremes softened** (`simulateGame.ts`): possession-share amplitude 0.035 -> 0.025 (max ~52.5/47.5 split, was ~53/47). Pace-mismatch win swing dropped ~82% -> ~71% in strategy sims; still a real lever via turnovers/transition.
- Verification: tsc + lint clean; verify:engine 5 seasons pass.

## 55. Session Log (2026-12-15, cont.) — Offline Experience Audit & Fixes

Audit of offline paths found and fixed four real gaps:

- **Long-absence catch-up** (`App.tsx`): `checkAndAdvanceServerDays` caps at 5 days per call, so a player gone for weeks only got 5 days simulated per app open / sync tap. New `catchUpServerDays` helper loops until the league is current (75-day cap per call, yields between batches). Used by both the launch init and the Sync Server Time button. A `catchingUpRef` guards against concurrent catch-up runs (which could double-sim the same days).
- **Foreground resume catch-up** (`App.tsx`): new AppState listener — when the app returns to 'active', it runs the same catch-up under the busy overlay ("Catching up on game days...") so taps can't race a stale snapshot, then alerts "Welcome back — simulated N game days while you were away."
- **Corrupt save preservation** (`hybridStore.ts`): `loadLocalSnapshot` previously returned null on JSON parse failure, silently starting a fresh league. Now the corrupt blob is stashed under `hoopsgm:snapshot:corrupt-backup` before the fresh start.
- **Sync offline feedback** (`App.tsx`): tapping Sync Server Time while the server is unreachable now explains that the sim advanced on the local clock and cloud sync will resume automatically (previously a silent no-op when 0 days were due).
- **Onboarding copy refresh** (`App.tsx`): bullets updated for the current feature set — League tab contents, Edit Lineup, Watchlist, trade deadline + 125%/$100K rule, and a pointer to the How to Play modal.
- Verified still-solid offline: news badges, milestones, watchlist, and all progression persist via AsyncStorage; cloud push failures degrade gracefully.
- Verification: tsc + lint clean.

## 56. Session Log (2026-12-15, cont.) — Box Score Lazy Loading (Startup Perf)

Second offline audit found a real performance problem: `loadLocalBoxScores` eagerly loaded ALL stored box scores at every app launch — measured ~19KB per game x 1600 retained games ≈ **30MB** of JSON.parse + multiGet on the loading screen, and ~30MB resident memory for data only viewed occasionally.

- **Lazy per-game loading** (`hybridStore.ts`, `App.tsx`, `LeagueScreen.tsx`, `ScheduleScreen.tsx`, `PlayoffsScreen.tsx`, `BoxScoreModal.tsx`): startup now loads only the box-score *index* (~30KB of ids). `boxScores` state is a session cache (new sims + games the user opens); `boxScoreIds` Set drives "has box" checks. Tapping a game calls `handleLoadBoxScore` → `loadLocalBoxScore(id)` single-key read, cached in state. `BoxScoreModal` gained a `loading` prop ("Loading box score…") so the modal opens instantly while the fetch resolves. Inspect handlers use a seq ref to ignore stale responses.
- **`saveLocalBoxScores` merge semantics** (`hybridStore.ts`): rewritten to merge-by-index — only ids not already stored are written, retention cap drops oldest by index order. Previously it pruned by the passed record, which would have deleted all history once callers stopped holding the full record. `loadLocalBoxScores` (bulk loader) removed — no remaining callers.
- **Reset-league fix** (`App.tsx`): `clearLocalData()` (previously dead code) now runs on "Start New Fresh League" so the old league's ~30MB of box scores don't orphan in storage — important since game ids could collide across leagues.
- Verification: tsc + lint clean.

## 57. Session Log (2026-12-15, cont.) — Multiplayer Sync Hardening + Team Claiming

**ACTION REQUIRED**: re-run `supabase/schema.sql` — it now adds a `rev bigint` column to `leagues` (via `add column if not exists`). Without it, cloud pushes will fail and show the OFFLINE badge.

- **Optimistic concurrency** (`types.ts`, `hybridStore.ts`, `App.tsx`): new `cloudRev` on LeagueSnapshot + `rev` column on `leagues`. `pushSnapshotToCloud` now does compare-and-swap (`UPDATE ... WHERE rev = expected`) instead of blind upsert — two devices can no longer silently overwrite each other. Saves from before tracking fetch the remote rev first so the CAS still protects. On conflict: `checkAndAdvanceServerDays` pulls the latest cloud state and discards its simulated days; `persist` pulls latest, alerts "Sync Conflict — your last change was not applied" (once per streak), and refreshes box-score ids.
- **Full state sync** (`hybridStore.ts`): `state_json` now carries `news`, `newsSeenKey`, `watchlistIds`, `history`, `hallOfFame`, `pendingTradeOffer`, and `waivers` — previously every push/pull silently dropped them (HOF, records, offers, watchlist all vanished for cloud leagues).
- **Team claiming** (`hybridStore.ts`, `App.tsx`, `DashboardScreen.tsx`): per-install GM id (`mp-…`, AsyncStorage `hoopsgm:player-id`) stored in `teams[].ownerUserId` — the engine already treated claimed teams as human-controlled (CPU roster management, trades, waivers, and FA all skip them). Auto-claims your franchise on app load and after joining a league; selecting a franchise in GM Setup claims it and releases prior claims; teams owned by other GMs show an "OTHER GM" tag and can't be selected (Alert guard). Join flow now also relocates you to a free franchise if your old team id doesn't exist or is claimed.
- **Trade offer scoping** (`TradeScreen.tsx`, `App.tsx`): `pendingTradeOffer` is league-wide but `userTeamId` is per-device — offers are now only shown/responded to when `toTeamId` matches your team (previously device B could accept device A's offer and execute it with the wrong roster).
- **Box-score league collision fix** (`hybridStore.ts`, `App.tsx`): game ids (`g-{year}-{day}-{n}`) aren't league-scoped — joining a different league or resetting could show another league's box scores. `clearLocalBoxScores()` now runs on league join (reset already cleared via `clearLocalData`).
- **Multiplayer model**: share league ID → other GM pulls via GM Setup → claims a free team → each device manages its own franchise while the league sims on the shared clock. CAS ensures the last writer can't clobber; conflicts resolve by pulling latest.
- **Known limitations (documented, not bugs)**: no auth — the league ID is the secret and anyone with it can join/claim (fine for friends); each device sims the full league locally so concurrent sims waste work before CAS resolves (proper fix = server-side sim Edge Function); `league_members` table remains unused (claims live in `state_json`); other GMs' teams can't be managed for waivers/trades by your device — each GM acts only for their own team.
- Verification: tsc + lint clean; verify:engine 5 seasons pass.

## 58. Initial roster deal randomization (2025-XX)
- **Bug**: `generateBellCurvePlayers` dealt the best players to Pacific Harbor Titans (team-01) every league. Two causes: (a) the talent-balancing term `(75 - avgOvr) * 2` was inverted — higher-OVR rosters scored *lower* (better) so stars snowballed onto already-strong teams; (b) all score ties broke to the lowest team index in CITIES order.
- **Fix** (`generateLeague.ts`): score term corrected to `avgOvr * 1.5` (prefer less-talented rosters, per the comment's intent) and a shuffled `dealOrder` randomizes tie-breaks per league.
- **Verified**: across 3 generated leagues the top-10 OVR players land on 10 different random teams, team avg OVR spread is ~0.1, and 85+ OVR players distribute 0–1 per team (was concentrated).
- **Note**: only affects NEW leagues — existing saves keep their dealt rosters.
- Verification: tsc + lint clean; verify:engine 5 seasons pass (FarBelowFloor 0/30).

## 59. App-wide light/dark theming (2025-XX)
- **`src/theme.ts`** (new): `Theme` token interface + `buildTheme(mode, accentLogo)` producing dark/light palettes. Accent colors derive from the user's franchise `logo.primaryColor` (accentSoft/accentBorder/accentText/onAccent computed via hex shade/alpha/luminance helpers). `ThemeContext`/`useTheme()` exported; `defaultTheme` = dark.
- **App.tsx**: theme mode state persisted to AsyncStorage (`hoopsgm-theme`, default dark), provider wraps app, accent follows `userTeam.logo`, StatusBar + loading/busy/onboarding/tab-bar styles themed. Active tab label uses `accentText`.
- **All screens/components converted** from module `StyleSheet.create` + hardcoded hex to `makeStyles(t: Theme)` + `useTheme()`/`useMemo`. Sub-components that use styles (PlayoffsScreen TeamLine/SeriesCard/PlaceholderCard, OffseasonScreen Chip/ProgressionLine) each call `useTheme`. Active/selected states use `accentSoft`+`accentBorder`+`accentText`; solid CTAs use `accent`+`onAccent`; semantic fills (successSoft/dangerSoft/warningSoft) pair with matching text colors — fixed several white-on-light-fill contrast bugs this introduces in light mode (signBtn, autoLineupBtn, vsBtn, waiveBtn→solid danger).
- **`ratingColor(val, t)`** in Offseason/Roster now theme-aware (was returning light-theme-hostile hexes like #E2E8F0).
- **Theme toggle**: Appearance Dark/Light segmented control in GM & Multiplayer Setup modal (DashboardScreen).
- **app.json**: `userInterfaceStyle` → `automatic`; added `expo-splash-screen` plugin with light `#F1F5F9` / dark `#0B1120` backgrounds + splash-icon.png; Android adaptive icon bg → `#0B1120`.
- Notes: `expo-splash-screen` only affects standalone/release builds (Expo Go shows app icon); grade colors in `utils/grades.ts` left as mid-tones (readable on both); `#FFFFFF` literals kept only on saturated team-color/semantic fills.
- Verification: tsc + lint clean.

## 60. Player name variety (2025-XX)
- `generateLeague.ts`: name pools expanded ~10x — FIRST_NAMES 40→~90, LAST_NAMES 40→~550 (incl. compound names like "De La Cruz", "Jean-Baptiste"). `FIRST_NAME_POOL`/`LAST_NAME_POOL` dedupe the literals via `Set`.
- New `drawName(usedNames)` helper: retries until the full name is unused this league. Real player names are allowed — common first+last pairs (e.g. "Trae Young", "Kobe Bryant") can now occur naturally with fictional ratings.
- `generateBellCurvePlayers` shares one `usedNames` Set across all ~500 players (rosters + free agents) → zero duplicate full names per league.
- `createRookiePlayer` accepts optional `usedNames`; `generateDraftClass` passes a shared Set → unique names within each draft class.
- Verified: 500 league players all unique, 45-prospect class all unique, real names permitted. Existing saves keep old names — only new leagues/draft classes benefit.

## 61. Trade valuation & salary-cap realism (2025-XX)
User report: stars were too cheap via pick packages; salary cap felt inconsequential.
Root causes found & fixed:
- **Payroll leak in trades**: `validateTrade` only enforced the 125%+$100K rule when BOTH sides sent players — pick-only "star for picks" packages bypassed all salary constraints. New post-trade payroll check: neither team may end above `salaryCap * 1.1` unless it was already deeper and isn't getting deeper (same ceiling CPU FA signings use). `validateTrade`/`executeTrade` take `salaryCap`; TradeScreen pre-flight passes it.
- **Salary-blind valuation**: `playerTradeValueForTeam` now takes optional `salaryCap` and subtracts contract drag — `(annualSalary - estimateFreeAgentSalary) / $1M * 1.5` pts for over-market deals (expiring 0y contracts exempt). Threaded through cpuAI (`runCpuTrades`, `generateCpuTradeOffer` — new `salaryCap` param, leagueDay passes it) and executeTrade's acceptance check.
- **Pick values up ~30%**: 1st rounders 30-50→40-64 pts base (floor discount 0.5→0.55), 2nds 10-16→13-21. A star (~115-125 pts) now costs multiple firsts AND matching salary.
- Verified: star-for-2x1st rejected on payroll; star+partial-salary rejected on 125%; verify:engine 5 seasons clean (FarBelowFloor 0-4/30). CPU star packages self-gate via validation — CPU buyers with real cap room can still do them.

## 62. Team-relative trade value refinement (2025-XX)
Follow-up to salary-cap trade fixes — two valuation corrections:
- **Dead-weight players**: incoming players below the team's ~12th-best OVR (rotation cutoff) now get `need *= 0.35` plus an extra dead-money penalty of `overpay/$1M * 0.5` — an overpaid depth player values NEGATIVE (verified: 63 OVR/$18M → -7.1; same player cheap → +1.1). Positional `need` floor lowered 0.6→0.35, "much worse than best peer" cap 0.8→0.55 so salary ballast can't prop up lopsided deals.
- **Pick values now reflect draft equity**: 1st-round curve changed from flat `40+(1-pct)*24` to `24+(1-pct)^1.8*52` — tanking team's 1st ≈ 63 pts vs contender's late 1st ≈ 30 pts (was nearly flat ~47-50). 2nds similarly compressed 8-26. Verified across .15/.50/.70 win% teams.
- Note: pick value keys off `originalTeamId` strength — a contender's traded pick stays cheap wherever it lands (correct).
- `tsc`/`lint`/`verify:engine` clean (FarBelowFloor 0-1/30).

## 63. Deliberate roster-strength variance at league gen (2025-XX)
Follow-up to the deal-randomization fix: perfect parity made every team a "Playoff Bubble" (scout mode thresholds top8-avg ≥80 contender / ≤77 rebuilding). Fix in `generateBellCurvePlayers`:
- Each team draws a hidden `teamTargetOvr` ~ N(74.5, 5.2) clamped [62,87]; deal score is now `posN*1000 + len*20 + (avgOvr - target)*5` — rosters converge to their target mean OVR instead of league parity. Target weight (5) chosen to outweigh the len*20 parity step.
- Result across test leagues: top8-avg spread ~75-83, every league has 4-9 contenders and 1-7 rebuilding teams; star concentration follows targets (top teams hold 90+ players, bottom teams max ~85). All rosters still 15, positions balanced, names unique.
- Note: team strength is random per league — the user's franchise can land anywhere on the spectrum (feature, not bug).
- `tsc`/`lint`/`verify:engine` clean.

## 64. Team-quality selection at onboarding (2025-XX)
- `generateLeague.ts`: new `TeamQualityPreference` type + optional `preferredTeam`/`options` params through `generateBellCurvePlayers`/`generateBellCurveLeague`. Preferred slot draws its talent target from a tight band: contender N(84,1.6)→[80,88], average N(75.5,1.5)→[72,80], rebuilding N(66,2.2)→[60,71]; all other teams keep N(74.5,5.2)→[62,87]. Verified: contender ~81 top8 (5-6/6 contender mode), average ~78-79 (6/6 bubble), rebuilding ~75 (6/6 rebuilding).
- `hybridStore.createFreshLeagueSnapshot` accepts `preferredTeam: {teamIndex, quality}`.
- `App.tsx`: TEAM QUALITY segmented control (Random/Contender/Average/Rebuilding) in onboarding above franchise picker. `handlePickTeamWithQuality` regenerates the fresh league targeted at the chosen slot when quality≠random and `currentGameDay<=1`, preserving `league.id` (same cloud row/shared link), clearing box scores, claiming the team. 'random' = pregenerated draw, no regen.
- Note: quality selection only exists in onboarding (fresh league). Mid-season team switches via GM Setup don't regenerate — by design.
- `tsc`/`lint`/`verify:engine` clean.

## 65. Deferred league dealing (2025-XX)
Follow-up to quality selection — generation is now two-phase so the player deal runs exactly once:
- `generateLeague.ts`: split into `generateLeagueTeams` (deterministic 30-team shell, cheap) + `dealLeaguePlayers` (expensive deal + CPU strategies). `generateBellCurveLeague` = shell + deal (API unchanged for verifyEngine/scripts).
- `hybridStore.ts`: `createLeagueShellSnapshot` (teams only, players/schedule/picks empty), `dealLeagueSnapshot(shell, preferred?)` (deals into existing teams — preserves ownerUserId claims, league.id, cloudRev), `createFreshLeagueSnapshot` = shell+deal (compat).
- `App.tsx`: init/reset now create the SHELL — no players generated until the GM picks a franchise in onboarding. First pick deals once (random or quality-targeted); re-picking a different team/quality on day 1 re-deals in place. Closing onboarding without a pick deals a random draw for the default franchise. Undealt guards added to sim/sync/resume paths; undealt shells are never pushed to cloud or simmed by catch-up.

## 66. Initial contract curve rework — true $1M minimum (2025-XX)
`buildContractForOverall` replaced: old curve had a 0.25 multiplier floor → every rostered player ≥$7.5M (246/420 at exactly that), inconsistent with the $2.1M market minimum and feeding phantom "overpaid" drag in trade valuation.
New anchored piecewise curve: ≤54 OVR → $1M flat ramp to ~$2.5M at 66; 66-78 quadratic $3.5M→$12M×MID_PREMIUM(1.3); 78-95 quadratic $12M→$40M×TOP_PREMIUM(1.3), cap $44M. Concave top prevents contender star-hoards from blowing payroll (k=1.6+ hit the cap and produced $200M payrolls).
Result: roster min ~$2M (FAs reach $1M), median ~$8M, max $44M; mean payroll ~$129M with realistic spread (bad teams cheap, contenders pricey). ~half of teams start below the $126M floor — intentional: CPU FA signings (in-season + offseason) correct them, verify:engine shows FarBelowFloor 0-3/30 by season end.

## 67. Initial contracts now cap-indexed
`buildContractForOverall` accepts `capScale` (= `capScaleFor(league.salaryCap)`): everything above the absolute $1M floor scales proportionally, and the $44M ceiling scales too — matching `estimateFreeAgentSalary`. Minimums stay flat at $1M regardless of cap (same convention as MIN_VETERAN_SALARY). Threaded through `generateBellCurvePlayers` → `dealLeaguePlayers`/`generateBellCurveLeague` options → `dealLeagueSnapshot` in hybridStore. Verified: cap $112M → mean payroll $108.8M/max $32.5M; $168M → $154.2M/$48.2M; $140M unchanged. Scripts calling generateBellCurveLeague without capScale default to 1 (identical output).

## 68. Contract variance in league generation
`buildContractForOverall` now applies a per-player factor for mid-tier OVR (58-89): uniform 0.70-1.30 (mean ~1.0) plus age drift `1 + (age-27)*0.01` (vets paid for their prime, kids still cheap), clamped 0.60-1.45. Extremes pinned: <=57 OVR stays ~$1M floor, >=90 OVR stays on the star curve. Mean payroll unchanged (~$126M) but team payroll spread widens naturally. Verified: 70-72 OVR band spans $3.8M-$8.2M; 76-78 spans $8.8M-$19.4M. Bonus synergy: contract-drag trade valuation now sees real over/under-paid players — aging overpaid vets become negative-value chips, cheap late bloomers become premium.

## 69. NBA-style cap-space salary matching in trades
`validateTrade` 125% + $100K rule now only binds a team whose POST-trade payroll exceeds the cap — under-cap teams absorb mismatched salary outright (real "contract for assets" dumps). Payroll before/after moved above the matching check to support this. The cap×1.1 post-trade ceiling still applies universally, and pick-only deals still bypass matching. Verified: $97M-payroll team absorbs a $40M star for $1.9M → post $135.8M allowed; same trade leaving a team over $140M still rejected.

## 70. Named NBA-style playstyles
TeamStrategy gains optional `defStyle` ('switch'|'drop'|'blitz'|'zone'); offense stays pure presets over pace/threePointRate. teamStyle.ts: OFF_PRESETS (pace-space 76/74, motion 58/56, pnr 64/42, heliocentric 44/34), DEF_PRESETS (switch 78, drop 22, blitz 88, zone 34), strategyForStyles, offStyleOf/defStyleOf derivation (nearest preset; defStyle field wins). suggestedStrategy: offense = ideal continuous dials snapped to nearest preset; defense = argmax fit scores (all 4 reachable — verified drop 7-9, zone 4-6, switch 3-8, blitz 8-14 per 30 teams). coachNudge adopts suggested defStyle on identity change, eases magnitudes. simulateGame buildTeamPlan: zone = 0.3x tovPressure +0.12 three-funnel (sags, concedes threes); blitz = 1.9x tovPressure +0.08 inside-funnel (weak-side risk); switch = 1.15x tov + better 3pt makeMod. Legacy saves (no defStyle) get neutral continuum behavior. generateLeague: ~65% roster-fit suggested, ~35% random style per axis + ±10 dial jitter. RosterScreen TEAM STYLE card: OFFENSE/DEFENSE chip pickers replace dial rows; AUTO applies suggestedStrategy incl defStyle. verifyEngine PPG rose ~109→~116 (more perimeter-leaning scheme mix) — still realistic.

## 71. Team Style Pros/Cons, Matchup Counters & Single-Button Picker UI (2026-12-17)
- **Types & Profile (`types.ts`, `teamStyle.ts`):** Added `OffensiveSchemeStyle` (`'pace-space' | 'motion' | 'pnr' | 'heliocentric'`) and `TeamStrategy.offStyle` (with `offStyleOf` fallback for legacy saves). Extended `TeamStyleProfile` with `avgOffIQ`, `avgDefIQ`, `avgPassing`, `avgBallHandling`, `avgSteals`, `avgBlocks`, `avgRebounding`, and `starGap`; updated `suggestedStrategy` to score all 4 offense & defense styles by roster fit. Added `OFF_STYLE_DETAILS` and `DEF_STYLE_DETAILS` (`label`, `pros`, `cons`, `idealFor`).
- **Sim Matchup Counters (`simulateGame.ts`):** Wired tactical pros/cons into `buildTeamPlan` and the possession loop:
  - `pace-space`: +0.008 `paceRisk` (TOV tradeoff for tempo/3s).
  - `motion`: `iqBoost` scaled by `avgOffIQ`, 1.25x pass rate, countered by `switch` (-4% make mod).
  - `pnr`: hunts weakest individual defenders (`mismatchW`), countered by high-IQ defenses (`avgDefIQ >= 78`, -3% make mod).
  - `heliocentric`: concentrates ball-handling (`weight^2.6`), adds +0.09 creator fatigue per handled possession, countered by `blitz` (+0.035 TOV pressure).
  - `switch` / `zone`: `offRebAllowedMult` (1.14x / 1.12x) in `resolveRebound`; `drop` / `zone` interior vs perimeter make modifiers; `blitz` punished by `>=74` passers (+3% make mod); `zone` punished by `avgOffIQ >= 78` (+3% make mod).
- **UI (`RosterScreen.tsx`):** Replaced the 4-chip rows in the `TEAM STYLE` card with compact single-button dropdown triggers (`OFFENSE` / `DEFENSE` side-by-side) that open a picker modal with each style's `+Pros`, `-Cons`, and `Ideal` fit, plus a `?` button in the card header opening a **Team Style Guide** modal.
- **Verification:** `npx tsc --noEmit` clean, `npx expo lint` clean, `npm run verify:engine` 5-season pass (PPG 112.4–115.1, FG% 45.9%–47.7%, ZeroRotMPG 0.00, MeanOVR 73.82–75.28, FarBelowFloor 2–4/30).

## 72. Style Calibration Refinements (2026-12-17)
- **3PT Rate Alignment (`teamStyle.ts`):** Adjusted `OFF_PRESETS` so `heliocentric` (`threePointRate: 60`), `pnr` (`52`), and `motion` (`60`) reflect modern NBA drive-and-kick / spread PnR shot diets instead of artificially suppressing 3PT volume.
- **Blitz / Trap Calibration (`simulateGame.ts`):** Added a `+0.015` base `tovPressure` for `blitz` (with `+0.03` vs `heliocentric`) and increased the weak-side pass punish to `+4.5%` when beaten by `>=74` passers.
- **Zone Defender Blending (`simulateGame.ts`):** Extracted `defenderZoneBase` and blended individual `matchupDefender` ratings 50/50 with the 5-man `defLineup` average when `defStyle === 'zone'`, so Zone genuinely masks weak individual defenders.
- **Pace Ceiling (`simulateGame.ts`):** Tightened `paceFactor` multiplier from `0.35` to `0.25` so fastest matchups cap around ~105–107 possessions/team.
- **Verification:** `npx tsc --noEmit` clean, `npx expo lint` clean, `npm run verify:engine` 5-season pass (PPG 109.1–112.2, FG% 45.5%–46.3%, ZeroRotMPG 0.00, MeanOVR 73.31–74.31, FarBelowFloor 5–7/30).

## 73. Real-World Style Distribution Calibration & Unified Descriptions (2026-12-17)
- **Unified Style Explanations (`teamStyle.ts`):** Updated `OFF_STYLE_DETAILS` and `DEF_STYLE_DETAILS` with parallel phrasing and exact alignment to actual engine behavior (PnR pace/assist tradeoff, Heliocentric 3PT kickout diet, Switch/Zone opponent ORB concession, Zone 50/50 defender blending, Blitz turnover pressure).
- **NBA-Realistic Distribution (`teamStyle.ts` `suggestedStrategy`):** Rebalanced base offsets and raised `starF` threshold (`(starGap - 10) / 10`) so pure roster-fit recommendations across 10 simulated 30-team leagues match real NBA proportions instead of skewing 62% Heliocentric / 75% Blitz:
  - **Offense (Pure Fit / Initial Gen):** `pnr` 12.5 / 9.5, `pace-space` 7.9 / 7.6, `motion` 5.6 / 7.5, `heliocentric` 4.0 / 5.4.
  - **Defense (Pure Fit / Initial Gen):** `drop` 15.1 / 12.6, `switch` 7.1 / 8.2, `blitz` 4.0 / 4.8, `zone` 3.8 / 4.4.
- **Verification:** `npx tsc --noEmit` clean, `npx expo lint` clean, `npm run verify:engine` 5-season pass (PPG 114.5–116.4, FG% 42.8%–43.9%, ZeroRotMPG 0.00, MeanOVR 73.93–75.09, FarBelowFloor 0–6/30).

## 74. Player Archetypes (2026-12-17)
- **Engine (`src/engine/archetype.ts`):** Added `getPlayerArchetype(player)` deriving concise, position-aware NBA archetype labels (`3&D Wing`, `Floor General`, `Stretch Rim Protector`, `Glass-Cleaning Big`, `Two-Way Superstar`, etc.) using `ELITE = 87` (`A-`, between `B+` 85 and `A` 89 in `grades.ts`) and `GOOD = 82` (`B+`), with honest fallbacks (`Upside/Energy/Balanced/Depth Guard|Wing|Big`).
- **UI (`src/screens/RosterScreen.tsx`):** Added an `archetypeBadge` pill in the Player Detail modal header right below the player's position/height/age/OVR line.
- **Verification:** `npx tsc --noEmit` clean, `npx expo lint` clean.
