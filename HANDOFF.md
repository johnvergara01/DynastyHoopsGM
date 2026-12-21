# Dynasty Hoops GM — Agent Handoff

**Last updated:** 2026-12-21 (§112: negotiated contract offers — re-signing and extensions now take a salary and length offer and use the free-agency acceptance rule (`resignPlayer` / `extendPlayerContract` reject offers below the ask, with the asking salary in the error; re-signing has no patience discount, extensions keep the 5% discount); team options implemented (`PlayerContract.teamOption`, `OffseasonState.teamOptionIds`): the user picks up or declines his pending team options in the re-sign phase, CPU teams auto-decide by the 115% rule, first-round rookies and some generated contracts carry a team option; schema v5; 163 tests; §111: player options are now the player's own call — they resolve automatically in `beginOffseason` for every team including the user's (the player opts out when his market ask is above 115% of the option salary, otherwise he opts in); the user Exercise/Decline buttons, `exercisePlayerOption` / `declinePlayerOption` / `getUserPlayerOptionPlayers` and the OffseasonScreen PLAYER OPTIONS card were removed; legacy `playerOptionIds` in old saves still auto-resolve in `advanceToDraft`; 158 tests; §110: retirement is now a yearly roll tied to the existing age/rating floor — `retirementChance(age, overall)` rises with age and with closeness to the floor (stars last longer, borderline players retire sooner; no fixed retirement age); contract length preferences and extensions use a dynamic `getCareerHorizonYears` (age, rating above the floor, durability, per-player roll) that drops as the player ages; over-36 rule and schema v4 unchanged; 158 tests; §109: removed the fixed age cap on extensions and contract lengths — each player now has a deterministic planned retirement age (31–42, durability-nudged; some retire in their early 30s, some play into their 40s) that drives retirement and contract/extension preferences; NBA-style over-36 rule charges the salary of seasons at age 37+ in 4+ year deals up front against the cap (payroll, signings, extensions and waivers use that cap hit); schema v4; 158 tests; §108: fixed the bugs from the §107 audit list — schedule home/away balance (41-41 for 30/82, even pair splits), dead money on waived contracts (contract stays on the cap, ticks down each offseason, clears on claim; schema v3), user waiver claims enforce cap/exceptions and the regular-season phase, claims inherit the waived contract, `waivePlayerToWire` adds the wire entry, requested MLE used before TPE and TPE reduced by the salary used, extension length capped by the player's age-based length preference, `ios.bundleIdentifier` added to `app.json`; 153 tests; §107: test-suite expansion and audit fixes — 147 tests across 16 files (leagueDay, schedule, simulateGame, waivers, gmActions, draft/lottery, season goals, cpuAI, scouting, teamStyle/misc, HoF, storage migrations + cloud mapping); pure storage modules extracted to `src/storage/migrations.ts` and `cloudState.ts`; corrected the 0-0 tiebreaker test; new open bug: schedule home/away imbalance; §106: post-§105 diagnostics re-run — styles, engine, blowouts, payroll — all within band, plus a 42-test `npm test` suite for the trade model, playoffs/Play-In and offseason (and a small-league draft-lottery fix the tests found); §105: trade logic rebuilt around one shared model — team direction, asset value (win-now/future split, star curve, age/injury risk, multi-year contract surplus, positional need, core premium), pick value blended with roster strength, and a shared acceptance rule with human-readable decline reasons, used by executeTrade, the Trade screen verdict, scouting, CPU–CPU trades and CPU offers; added `npm run analyze:trades`; §104: trade validation messages name the real team instead of "Team A/Team B" placeholders; §103: potential is now dynamic — major injuries lower a player's ceiling, breakout seasons / big minutes / first-time awards raise it; growth uses games and minutes and runs through age 27 for late bloomers; §102: player generation now follows the retirement criteria — no old low-rated players in the initial league or draft classes; the retirement table moved to `gmActions.ts`; §101: draft class raised to 100 prospects for 30 teams (60 drafted in two rounds, 40 undrafted FAs) and players retire sooner by age/rating so bad players wash out and the free-agent pool stays smaller; §100: draft class covers two full rounds — 60 picks for 30 teams; §99: contract negotiation — offers below a player's preference (shorter/longer length or lower salary) are allowed and the player accepts or rejects them; demand drops up to 20% across free agency; CPU teams also offer shorter deals; §98: players have contract-length preferences (NBA-style, by age/OVR/upside) — the ask rises for each year away from the preferred length, lengths outside the player's range are rejected, and CPU re-signs, FA signings, rival bids and extensions use the preferred length; §97: offseason free agency now uses offers — the user submits a bid, the player decides on the next simulated FA day against rival offers (no more instant signings or Alert); §96: offseason season-recap card removed (already in League History); §95: CPU playoff injury replacements, longer FA (14 days) and waiver (3 game days) windows, named game-loop constants in `simulateGame.ts`; §94: docs schemaVersion fix, season-goal variety (new 'seed' goal + two goal sets per tier), renamed real-franchise team nicknames, drawName duplicate fix, league-scaled draft class; §93: §92 confirmed items fixed — standings tiebreakers (H2H / conference / point diff), strength-scaled forfeit scores, HOF career peak + stricter thresholds, games-played-gated development, minimum contracts no longer escalate, UI fixes + rival-offer memoization, schemaVersion 2; §92: §90 medium-confidence items re-verified — Stepien rule, forfeit path, 10-OVR jump, news key "collisions" and RosterScreen deps were false alarms; confirmed issues listed in §92; §91: §90 audit bugs 1–6 fixed — CPU FA true-cap rule, scouting secondary positions, schedule assertion + waiver 0-0, history split + visible save errors, sync-conflict Keep Mine/Load Latest, schemaVersion migrations + cloud mapping; §90: whole-codebase deep audit — verified bug list + feature backlog; this file condensed — Appendix A §3–§85 are now one-line summaries, §86–§108 kept in full; §89: Play-In waiters no longer show "Missed the playoffs"; §88: 110% trade payroll ceiling replaced by cap room + TPE absorption; §87: over-cap salary-matched trades allowed again; §86: AGENTS.md sync, mobile responsiveness, Pace & Space tuning, GM loop depth — FA rival offers, CPU exceptions, season goals, Play-In; the pre-restructure version is kept as `HANDOFF.previous.md`)**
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
| Appendix A | Condensed session log (§3–§85 one-liners, §86–§109 full). Entry IDs are the **original section numbers**, so cross-references like "see §14" still work. Full history is in git; `HANDOFF.previous.md` covers the pre-§86 restructure. |

---

## 1. Quick start

### Commands

```bash
npm start                    # expo start (dev server)
npm run android              # expo run:android — builds a dev client (needs Android SDK)
npx tsc --noEmit             # typecheck
npx expo lint                # lint
npm test                     # unit tests: 163 tests across engine + storage (tests/*.test.ts)
npm run verify:engine        # 5-season headless sim + assertions (scripts/verifyEngine.ts)
npm run analyze:strategy     # team-style matchup analysis (scripts/analyzeStrategy.ts)
npm run analyze:styles       # multi-roster style sweep: counters, reviews, paired fit test (scripts/analyzeStyleSweep.ts)
npm run analyze:engine       # same-roster scheme box-score diagnostics (scripts/analyzeEngine.ts)
npm run analyze:trades       # trade-model scenario checks + seeded CPU trade/offer sweeps (scripts/analyzeTrades.ts)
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
- Offseason steps (all in `offseason.ts`, with `draft.ts` / `freeAgency.ts`): `beginOffseason` (awards, aging/progression, retirements, expiring contracts, player options) → **resign** (`resignPlayer` with an offered salary and length — the player accepts at his ask for that length; `releaseExpiringPlayer`; `exerciseTeamOption` / `declineTeamOption` for the user's pending team options; final-year player options were already resolved in `beginOffseason` by the player himself) → `advanceToDraft` (CPU re-sign decisions, undecided user team options and legacy pending player options auto-resolved, lottery, order resolved from future-pick ownership) → **draft** (`draftProspect`, `simulateDraft`) → `advanceToFreeAgency` (undrafted prospects become free agents) → **free agency** (`simulateFreeAgencyDays`: the user submits offers with `submitFreeAgentOffer`; each next simulated day resolves them against `bestRivalOffer`, then CPU teams sign) → `startNextSeason` (trims/fills CPU rosters, cap escalation, future-pick roll-forward, new schedule). `autoCompleteOffseason` runs the whole thing on auto-pilot.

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
| `waivers.ts` | 3-game-day waiver wire; user and CPU claims with priority. |
| `scouting.ts` | Team intentions (contender/bubble/rebuilding), trade block, likely targets. |
| `teamStyle.ts` | Roster-fit profile, offense/defense style presets, suggested strategy, coach nudges, style pros/cons text. |
| `seasonGoals.ts` | User season goals (from roster strength), grading at `beginOffseason`, `ensureSeasonGoals` for old saves. |
| `archetype.ts` | Position-aware player archetype labels (§74). |
| `milestones.ts` | Franchise milestones derived purely from data. |

**Screens (`src/screens/`):** `DashboardScreen`, `OffseasonScreen`, `RosterScreen`, `TradeScreen`, `LeagueScreen` (hosts `NewsScreen`, `HistoryScreen`, `StandingsScreen`, `PlayoffsScreen`, `ScheduleScreen`).

**Components / utils / theme:** `components/BoxScoreModal.tsx` (box score + play-by-play, lazy-loaded), `components/PlayerQuickView.tsx`, `components/TeamLogo.tsx`; `utils/grades.ts` (letter grades), `utils/news.ts` (unread watermark); `theme.ts` (`useTheme()`, `buildTheme`, light/dark, franchise-colored accents).

**Storage (`src/storage/`):** `supabaseClient.ts` (client, disabled when env vars are unset), `hybridStore.ts` (AsyncStorage snapshot + per-game box scores, cloud push/pull with compare-and-swap, server time, catch-up; re-exports `CURRENT_SCHEMA_VERSION`), `migrations.ts` (pure `CURRENT_SCHEMA_VERSION` / `migrateSnapshot` / migration steps), `cloudState.ts` (pure cloud `state_json` mapping: `buildCloudStateJson`, `snapshotFromCloudRow`).

**Scripts (`scripts/`):** `verifyEngine.ts`, `analyzeStrategy.ts`, `analyzeBalance.ts`, `analyzeStyleSweep.ts` (supports `--paired-offense` / `--paired-defense` / `--paired-only`), `analyzeEngine.ts`, `sim10Seasons.ts`, `debugPayroll.ts`, `testHof.ts`, `seededRandom.ts`. **Tests (`tests/`):** Node test runner via `tsx --test` (`npm test`, 163 tests in 16 files, ~1.9 s): `helpers.ts` (builders + seeded-random wrapper), `trade.test.ts` (15), `playoffs.test.ts` (9), `offseason.test.ts` (23), `leagueDay.test.ts` (7), `schedule.test.ts` (9), `simulateGame.test.ts` (8), `waivers.test.ts` (11), `gmActions.test.ts` (17), `draft.test.ts` (9), `seasonGoals.test.ts` (11), `cpuAI.test.ts` (9), `scouting.test.ts` (8), `teamStyle.test.ts` (6), `misc.test.ts` (9), `hof.test.ts` (2), `storageMigrations.test.ts` (10). See §107–§112. **Supabase (`supabase/`):** `schema.sql`, `README.md`. **Config:** `app.json`, `eas.json` (development / preview / production profiles).

### 2.4 Persistence & sync

- **Local:** the snapshot is stored in AsyncStorage (`dynastyhoopsgm:` key prefix); season history is split into one key per season (`dynastyhoopsgm:history:<year>` + index) so the main entry stays small (§91). Box scores are stored one row per game (`dynastyhoopsgm:box:<gameId>`) plus an ordered index, capped at `MAX_STORED_BOX_SCORES = 1600`. Only the index is loaded at startup; individual games load on demand (§56). A corrupt snapshot is stashed under `dynastyhoopsgm:snapshot:corrupt-backup` before a fresh start (§55). `saveLocalSnapshot` returns `{ ok, error, bytes, warning }`, logs failures, and warns above 1.5MB (§91).
- **Old saves:** `LeagueSnapshot.schemaVersion` + ordered `MIGRATION_STEPS` (`CURRENT_SCHEMA_VERSION = 5`; v0→v1 holds all legacy backfills: future picks, strategy field rename, secondary positions, news watermark, bracket (§91); v1→v2 backfills `Player.peakOverall` from the current rating (§93); v2→v3 adds an empty `Team.deadMoney` ledger (§108); v3→v4 adds optional `PlayerContract.over36` terms — old contracts keep their flat cap hit (§109); v4→v5 adds optional `PlayerContract.teamOption` and `OffseasonState.teamOptionIds` — old saves get no team options (§112)). When you add a snapshot field: bump `CURRENT_SCHEMA_VERSION` and add the next migration step in `src/storage/migrations.ts`, and add the field to the cloud `state_json` push/pull mapping in `src/storage/cloudState.ts` (both covered by `tests/storageMigrations.test.ts`) — otherwise it silently disappears for cloud leagues (§57, §91, §107).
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
| Free agency | 14 days (`FREE_AGENCY_DAYS`) | offseason build, §95 |
| Waivers | 3 game days (`WAIVER_WINDOW_DAYS`); user claims are regular-season only and must fit the cap/115% apron or a TPE/MLE; CPU claims are roster-spot only | §12, §95, §108 |
| Dead money | a waived player's contract stays on the team's cap as `Team.deadMoney` until it expires (ticks down each `beginOffseason`) or another team claims him (claim team inherits the contract) | §108 |
| Extensions | 2 or fewer years remaining; the user offers 1 year up to the player's horizon cap and the 5-year total limit; he accepts when the salary is at least 95% of the ask for the added years (no fixed age cap); 130% apron check except minimum offers | §3, §109, §110, §112 |
| Retirement | hard floor: rating below `RETIREMENT_MIN_OVERALL` for his age; plus a yearly voluntary-retirement roll (`retirementChance(age, overall)`: 0 under 30, rising with age and nearness to the age floor, capped at 95%); no fixed retirement age | §102, §110 |
| Career horizon | `getCareerHorizonYears(player)`: dynamic intention (age, overall above the age floor, durability, per-player roll; 1–8 seasons incl. the current one); sets the contract-length max (`min(4, horizon)`) and extension cap (`min(5, horizon)`) | §109, §110 |
| Player options | final-year player option is the player's own call, resolved in `beginOffseason` for every team: opts out when his market ask > 115% of the option salary, else opts in; no user exercise/decline | §18, §111, §112 |
| Team options | final-year team option is the team's call: the user picks up or declines his in the re-sign phase; CPU teams pick it up when the salary is at most 115% of the player's market ask, else decline; undecided user options auto-resolve in `advanceToDraft`; generated on some young contracts and first-round rookie deals | §112 |
| Over-36 rule | a new deal or extension of 4+ seasons that includes seasons at age 37+ charges the late-season salary in the earlier seasons (cap hit = total salary ÷ seasons through age 36; late seasons 0; if every season is late, all salary counts in season one); payroll, signings, extensions and waivers use the cap hit | §109 |
| CPU cadence | roster management and trades every 10th game day; playoff injury replacements daily for live CPU teams | §11, §12, §95 |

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
9. **Verify before claiming done:** `npx tsc --noEmit`, `npx expo lint`, `npm test` (for trade / offseason / playoff logic), and `npm run verify:engine` for engine changes. If engine behavior changes, also check `scripts/debugPayroll.ts` (economy) and the PPG / FG% ranges in §73.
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
- Free agency offers (bid, then the player decides on the next simulated FA day against rival offers; §97), contract-length preferences (each player has a preferred length and acceptable range, tied to his current career horizon; §98, §110), the over-36 cap rule (§109), extensions, waivers (user can claim), mid-level exception, traded player exception, player options (the player decides at season wrap-up: he opts out when his market ask is over 115% of the option salary) and team options (the team decides: the user picks up or declines in the re-sign phase, CPU teams auto-decide by the same 115% rule; §3, §12, §14, §18–§20, §97, §98, §111, §112).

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
- Blowout rate (20+ margin) started ~43% in early sims; balanced integer possession allocation (§75), talent-adjusted style fit (§85) and roster/opponent-scaled style effects (§78) brought it to ~26.5–30% vs NBA ~22.8%; the remainder is mostly single-game variance plus real roster-strength spread. Narrowing generated team-strength spread was tested (§85) and rejected. Re-run after §105 (2026-12-21, §106): overview 29.0% blowouts / 22.9% close / 14.7 mean margin / 113.6 avg team points (top of the band); paired fit: all four suggested offenses and all four suggested defenses are still own-best (PnR offense near-tie −0.18 SE 0.52); `debugPayroll` below-85% teams 2–7/30 each stage.
- Style sweep (§76–§82): all four offenses land within ~0.3 margin on equal rosters; counters hold (Heliocentric weak vs Blitz/Trap, Motion relatively better vs Switch); no flat style bonuses remain — every effect scales by roster/opponent stats.
- Keep `analyze:engine` + `analyze:styles --paired-*` in the loop before any style change; re-run `scripts/analyzeBlowouts.ts` after sim changes.

**Open bugs:** §90's verified bugs 1–6 are fixed in §91 (CPU FA cap bypass, scouting `secondaryPosition`, schedule-completion assertion + waiver 0-0, storage hardening/`schemaVersion`, sync-conflict choice). Confirmed §90 medium items are fixed in §93 (tiebreakers, forfeit scores, offseason edge cases, UI issues); §90 also records false positives already checked — don't re-investigate them. §90 **#7 `ios.bundleIdentifier`** is now set in `app.json` (§108), and the §107 schedule home/away imbalance is fixed (§108: 41-41 for 30/82, even pair splits). Only the low-priority §90 items remain open.

**Needs a human decision or an environment check**
1. **Live Supabase schema.** `supabase/schema.sql` adds the `rev` column (§57) but whether the live project has it applied can't be verified from the repo — if not, cloud pushes fail and the badge shows OFFLINE. Re-run `schema.sql` in the Supabase SQL editor.

**Multiplayer limitations** (documented in `supabase/README.md`, not bugs)
2. No auth: the league ID is the secret; anyone with it can join and claim a team.
3. Each device simulates the whole league locally; concurrent sims waste work before the CAS resolves (proper fix: server-side Edge Function sim).
4. `league_members` is unused (claims live in `state_json`); box scores are local-only.

**Economy and balance — watch items**
5. **Salary floor.** Payroll deflation is structural (flat-ish cap + OVR-priced salaries + cheap rookie deals); mitigated in §51/§54/§67, `FarBelowFloor` usually 0–7/30 by season 5 but high-variance. Watch with `scripts/debugPayroll.ts` after any contract/cap change. §109/§110's retirement changes add roster turnover: after §110, `verify:engine` gave FarBelowFloor 1–3/30 over 5 seasons and `debugPayroll` below-85% teams 0–1/30 per stage (FA pool 50→147). Two earlier fixes were tried and **reverted** (§4, §7) — don't retry without new evidence.
6. **Scoring** sits ~43% FG / ~114–116 PPG after §72–§73 calibration — within envelope, lower than early runs; re-check if shot diets change.
7. **Hall of Fame** inductions intentionally rare — §93 tightened thresholds (400 GP minimum; MVP/FMVP, 5 All-NBA, 3 DPOY, 2 titles + 8k points, 15k points, or peak 86+ with 10k) and stores career peak; `sim10Seasons` has 6 HOF members by season 10 (first induction season 6).
8. **Trade AI:** CPU accepts user overpayment by design (§35); no second-apron hard cap (§54); CPU waiver claims ignore the hard cap by design (§12, §108 — user claims enforce cap/exceptions).

**UI**
9. Roster table header scrolls with content rather than sticking (§23).
10. Extreme pace/style mismatches are intentionally swingy, though softened (§47, §51, §54).

**Unverified carry-over**
11. Some generated team names are real major-league franchises — check `generateLeague.ts` and rename before publishing.
12. Unit tests run on Node's built-in test runner via `tsx` (`npm test`, `tests/*.test.ts`, 163 tests in 16 files, ~1.9 s) covering the trade model, playoffs/Play-In, offseason phases, day advance, schedule balance, game-sim invariants, waivers/dead money, GM actions (incl. the yearly retirement roll, career horizon and over-36 rule), draft/lottery, season goals, CPU AI, scouting, team style, HoF, storage migrations and the cloud state mapping; §112 adds negotiated re-sign/extension offers and team options (§106–§112). `verify:engine` and the `scripts/` harnesses remain the broader multi-season regression gate; no Jest/React Native component tests. Intentional rules kept as-is: veteran-minimum deals bypass the 115% apron; the MLE stays unused when a signing fits under the apron; HoF championships include a title won in the season being closed; CPU waiver claims check only roster space.

---

## 6. Suggested next steps

1. **Low-priority §90 items:** duplicate surnames, fixed `DRAFT_CLASS_SIZE`, short FA/waiver windows, magic numbers; review `ios.buildNumber` / `android.versionCode` strategy for release builds.
2. **Style balance:** validated after §86 and again after §105 (§106: all suggested groups own-best; overview blowouts 29.0%); the §108 schedule fix changes home/away assignments, so re-run `scripts/analyzeBlowouts.ts` and `npm run analyze:styles` before the next release; keep the analyze scripts in the loop before style changes; watch PnR's suggested-group near-tie.
3. **Mobile responsiveness (§86, not device-tested):** draft/offseason/playoff steps yield with busy labels; `beginOffseason`, `advanceToDraft`, `startNextSeason` and 5-day catch-up batches are still single calls — split only if slow on device.
4. **GM loop depth (next candidates):** CPU TPE use when over the apron; show dead money on the Roster/Dashboard payroll breakdown (it already counts in payroll totals); consider CPU waiver-claim cap realism.
5. **Deferred while single-player is the focus:** multiplayer/Supabase work on hold; production EAS release-readiness. The unit suite now covers trade, offseason, playoffs, day advance, schedule, sim invariants, waivers, GM actions, draft, goals, CPU AI, scouting, style, HoF and storage migrations (`npm test`, §107–§108); no React Native component tests.

---

# Appendix A — Session log (condensed)

IDs are the original section numbers (§3–§90), kept so cross-references in sections 1–6 stay valid. Entries §3–§85 are one-line summaries; §86–§112 are kept in full as the most recent sessions. The pre-condensation full log is in git history (`HANDOFF.previous.md` covers the pre-§86 restructure).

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

### §94 · 2026-12-20 — Docs fix, season-goal variety, low-priority cleanup (team names, name draw, league-scaled draft class)

- **Docs (`HANDOFF.md` §2.4, `AGENTS.md`):** corrected `CURRENT_SCHEMA_VERSION` to 2 (with the v1→v2 `peakOverall` backfill from §93) and replaced the stale `AGENTS.md` line that called `schemaVersion` a pending improvement with the bump-and-migrate rule.
- **Season-goal variety (`types.ts`, `seasonGoals.ts`):** new `'seed'` goal kind (finish with seed ≤ target). `evaluateSeasonGoals` grades it from `playoffs.seeds` (team without a seed = not met) and reports `#N seed, W wins`. Each strength tier now has two goal sets picked deterministically by a hash of season + team: contender = 52 wins / Conf Finals / title or 50 wins / top-2 seed / title; tier 2 = 46 wins / playoffs / series win or 45 wins / top-4 seed / series win; mid = 38 wins / playoffs or 40 wins / top-6 seed; play-in tiers swing the wins target 32↔34 and 26↔28. Goals are still generated once and stored on the snapshot, so old saves keep their list; Dashboard grading needs no change.
- **Team names (`generateLeague.ts`):** renamed the 14 fictional clubs that reused current NFL/MLB/NHL/G-League/XFL nicknames: Dallas Dynamos (was Titans), Chicago Cobras (Vipers), Denver Summit (Mariners), San Francisco Peaks (Avalanche), Toronto Towers (Royals), Minneapolis Frost (Sharks), Detroit Foundry (Patriots), Sacramento Skyline (Legends), Orlando Orbit (Outlaws), Washington Brigade (Eagles), San Antonio Centurions (Bears), Indianapolis Founders (Dolphins), Atlanta Talons (Steelers), Salt Lake City Alpine (Condors). Team ids, abbreviations and colors are unchanged; existing saves keep their old names.
- **Name draw (`generateLeague.ts` `drawName`):** after 200 random retries it scans the pools for any unused pair and records it, so a random collision no longer returns a duplicate full name (the `LAST_NAME_POOL` Set already removes the duplicate literal surnames).
- **League-scaled draft class (`draft.ts`, `offseason.ts`):** `draftClassSizeFor(teamCount)` = `max(10, round(teamCount × 1.5))` (= 45 for 30 teams, unchanged); `computeDraftOrder` round 2 and `advanceToDraft` use it, so other league sizes get a matching class.
- **Left as-is (deliberate):** FA window (10 days) and waiver window (2 game days, about the NBA 48-hour rule); the calibrated numeric coefficients in `simulateGame.ts` (naming them all would be a large no-behavior diff, and they change together with style tuning).
- **Verification:** `npx tsc --noEmit` clean, `npx expo lint` clean; `npm run verify:engine` 5-season pass; ad hoc `.tmp-test/checkFixLow.ts` passed (seed goal met/missed/absent-seed, deterministic variant generation, draftClassSizeFor 30→45 / 20→30 / 4→10, renamed clubs have no repeated nicknames, drawName never repeats a used pair). UI not viewed on a device.

### §95 · 2026-12-20 — CPU playoff injury replacements, longer FA/waiver windows, named sim constants

- **Playoff injury replacements (`leagueDay.ts` `signPlayoffInjuryReplacements`):** on each playoff day (after the games, unless a champion was just crowned), every CPU team still alive (has a series and is not eliminated) that has an injured player and an open roster spot (<15) signs the best free agent it can legally pay for: true cap room, the vet minimum, the traded-player exception (consumed), or the mid-level exception (consumed, one per season) — the same rules CPU teams use in free agency. One signing per team per day, 1-year contract, news line "ABBR signs Name (POS, OVR) as a playoff injury replacement". The user's team and claimed teams are skipped; no trades or waivers run in the playoffs. `simulateLeagueDay` now also returns the updated `teams` in the playoff branch.
- **Longer windows (`freeAgency.ts`, `waivers.ts`):** `FREE_AGENCY_DAYS` 10 → 14; `WAIVER_WINDOW_DAYS` 2 → 3 game days. Offseason UI reads `off.freeAgencyDays`, so the day counter follows automatically.
- **Named sim constants (`simulateGame.ts`):** the game-loop numbers (possession model, rating effectiveness, lineup weights, shot-zone weights/exponents, make-probability baselines and clamps, rebound weights, game flow and OT, in-game fatigue, turnovers/passing/handlers, matchup counters, fouls/and-ones/free throws, blocks, assists, injury rates) are now named `const`s at the top of the file with the same values, replacing inline literals. The style-scheme block in `buildTeamPlan` stays inline next to its comments (tuned as one block with the style sweep); attribute blend weights in `defenderZoneBase` and the rebound attribute weights also stay inline.
- **Verification:** `npx tsc --noEmit` clean, `npx expo lint` clean; `npm run verify:engine` 5-season pass (PPG 114.2–114.4, FG% 46.5–47.0%, StarterMPG 28.9–29.1, ZeroRotMPG 4.12–4.53, MeanOVR 74.02–75.19, FarBelowFloor 1–3/30); ad hoc `.tmp-test/checkPlayoffFill.ts` passed (regular season → playoffs; a CPU play-in loser is correctly skipped; a live CPU team with one injured player and an open spot signs a replacement — roster 14 → 15 and the news line appears; a $176M-payroll team used the MLE). UI not viewed on a device.

### §96 · 2026-12-20 — Offseason season-recap card removed

- **Removed recap card (`OffseasonScreen.tsx`):** the "SEASON {year} RECAP" card (champion, awards, All-League, All-Star teams, your season) is no longer shown during the offseason. That data is already in the League History tab. Also removed the now-unused `recap`, `userAwardNames`, `nameChips` helpers and their styles.
- **Verification:** `npx tsc --noEmit` clean, `npx expo lint` clean. UI not viewed on a device.

### §97 · 2026-12-20 — Offseason free agency uses offers (no instant signings)

- **Bug/design gap:** during offseason free agency the user signed any free agent at once with the "Sign $XM" button; only OVR ≥ 73 players drew a rival bid, and that bid was handled with a pop-up Alert. There was no bidding step. (HANDOFF §6 item 4 listed "multi-day FA bidding UI (replacing the Alert)".)
- **Offers (`types.ts`, `freeAgency.ts`, `offseason.ts`):** `OffseasonState.userOffers?: FreeAgentOffer[]` (`{ playerId, salary, years }`, cleared in `advanceToFreeAgency`). `submitFreeAgentOffer(snapshot, playerId, salary, years)` validates the offer (FA phase, days left, free agent not on waivers, salary ≥ asking price `getContractAsk`, 1–4 years, and a dry-run of `signFreeAgent` through cap room/TPE/MLE/roster so a pending offer cannot fail later) and stores it as pending — the player does not sign. `withdrawFreeAgentOffer(snapshot, playerId)` removes it.
- **Resolution (`freeAgency.ts` `simulateFreeAgencyDay`):** before CPU signings, each pending offer is resolved: the player compares the user's offer with `bestRivalOffer` for that same day (the bid the screen showed). If the user's salary is higher (or no rival), he signs through `signFreeAgent` (TPE/MLE rules; MLE retry), news "FA Day N - You sign …". If the rival is higher, the rival team signs him at its bid through the CPU cap rules (TPE/MLE consumed), news "FA Day N - ABBR outbids you for …". A failed user offer falls through with a news line; if a rival exists the rival takes him. `bestRivalOffer` now checks affordability against the actual bid salary (minimum deals stay at the minimum, others ask × 1.05–1.15) so a rival bid is always legal.
- **UI (`OffseasonScreen.tsx`, `App.tsx`):** FA rows show the asking price ("Asking: $X.XM/yr") and a "Negotiate" button, which opens an inline editor (salary ±$0.5M, Ask reset chip, 1–4 year chips, Submit Offer / Cancel). Other teams' bids stay hidden — the screen no longer reads `bestRivalOffer` and shows no rival status or amount. Rows with a pending offer show "Pending: $X.XM/yr, Ny" and a Withdraw button. The editor is hidden when free agency is over. Intro text explains the offer flow. Roster screen's "Sign to Roster" during the FA phase submits an offer at the ask and shows an Alert (no instant signing); outside the FA phase instant signing is unchanged. New App handlers `handleOfferFreeAgent` / `handleWithdrawOffer`; `onSignFreeAgent` prop removed from `OffseasonScreen`.
- **Verification:** `npx tsc --noEmit` clean, `npx expo lint` clean; `npm run verify:engine` 5-season pass (PPG 112.6–114.4, FG% 45.5–46.4%, MeanOVR 74.64–75.58, FarBelowFloor 0/30); ad hoc `.tmp-test/checkFaBid.ts` passed (below-ask offer rejected; beating offer stays pending; next day signs with user at offered salary/years; below-rival offer loses the player to the rival at the rival bid; withdraw clears; offer after the last day rejected; no-rival offer signs with the user at the ask). UI not viewed on a device.

### §98 · 2026-12-20 — Player contract-length preferences

- **Preference (`gmActions.ts` `getContractLengthPreference`):** deterministic per player (FNV hash of the player id, so it never changes between renders). NBA-style rules: age ≤ 24 non-stars want 3–4 years ("Long-term security", min 2, max 4); age ≤ 24 stars (OVR ≥ 80, upside ≥ 6) "Bet on himself" with 2–3 years (2–4); prime 25–30 stars (OVR ≥ 86) take a "Short max deal" (2–3 years, 2–4) to reach the 10-year veteran max sooner; other 25–30 players want 3–4 years (min 3, max 4); 31–33 "One more long deal" (2–3 years, 2–4); 34–35 "Short-term deal" (1–2 years, 1–3); 36+ "Year-to-year" (1 year, max 2). `contractLengthError(player, years)` returns the rejection message when the length is outside `minYears..maxYears`.
- **Asking price by length (`getContractAsk(player, capScale, years?)`):** unchanged without `years` (preferred-length ask). With `years`, the ask rises by 6% (`CONTRACT_LENGTH_DEVIATION_PREMIUM`) per year away from the player's preferred length, floored at the vet minimum. `getExtensionOffer` now adds the player's preferred years at 95% of the preferred-length ask.
- **Enforcement:** `resignPlayer` and `submitFreeAgentOffer` reject lengths outside the player's range and use the length-adjusted ask; the Roster-screen FA quick offer uses the player's preferred length. CPU behavior follows the same preferences: `offseason.ts` `advanceToDraft` re-sign years and auto-pilot re-signs use `preferredYears`; `freeAgency.ts` rival offers and CPU FA signings use `preferredYears` (the old age-based `contractYearsForAge` helper was removed).
- **UI (`OffseasonScreen.tsx`, `App.tsx`):** expiring, player-option and FA rows show one ask line that combines amount and length — "$21.7M/yr for 3 years" (the expiring row follows the selected length and appends "· prefers Ny" when it differs); the re-sign card shows the ask for the selected length and a red warning when the length is outside the player's range (App shows the engine error if Re-sign is pressed anyway); the FA offer editor defaults to the player's preferred length, disables out-of-range length chips, bumps the salary to the new ask when a length is picked, and shows the wants-range plus the ask for the chosen length; the FA card's global Length row was removed (each offer picks its own length).
- **Verification:** `npx tsc --noEmit` clean, `npx expo lint` clean; `npm run verify:engine` 5-season pass on rerun (first run hit the pre-existing flaky "Traded pick did not resolve to teamB" assertion after CPU trades moved the pick again; PPG 114.4–115.5, FG% 46.3–47.6%, MeanOVR 74.18–75.08, FarBelowFloor 0–2/30); ad hoc `.tmp-test/checkFaBid.ts` passed (preference variety 14/50/219/217 for 1/2/3/4 years, young non-stars want 3–4y, 36+ year-to-year, bounds/preferred valid and deterministic, preferred-length ask equals base ask, +6% per year away from preferred (floor-clamped), re-sign rejects out-of-range length and prices off-range lengths higher, FA offer rejects out-of-range length and below-ask salary for the chosen length, rival offer years match preferred length, extension adds preferred years at 95% of the preferred ask). UI not viewed on a device.

### §99 · 2026-12-20 — Contract negotiation: offers below a player's preference are allowed, player decides

- **Soft preference (`gmActions.ts`):** removed the hard `contractLengthError` lockout. Added `getAcceptableSalary(player, capScale, years?, faDay)` — the asking price for that length (which rises 6% per year away from the preferred length), reduced by `FREE_AGENCY_PATIENCE_PER_DAY` (1.5%) per free-agency day up to `FREE_AGENCY_PATIENCE_CAP` (20%) and floored at the vet minimum — and `acceptsContractOffer(player, salary, years, capScale, faDay)` (`salary >= acceptable`). Any 1–4 year length can now be offered; players may take a shorter/longer deal or less money, especially later in free agency.
- **User offers (`freeAgency.ts` `submitFreeAgentOffer`):** no longer rejects length outside the preference range or salaries below the ask. Only the veteran minimum (and the existing cap/roster/TPE/MLE dry-run) is enforced. The Roster-screen quick offer still uses the preferred length at the ask.
- **Resolution (`freeAgency.ts` `simulateFreeAgencyDay`):** each pending user offer is accepted or rejected on that FA day; the rival offer is checked the same way; the player signs with the highest offer he accepts. If both lose or nobody signs him, a rejected user offer produces "FA Day N - NAME rejected your offer (he wants about $X/yr for Ny)" and clears. CPU day signings now require acceptance too: CPU teams sometimes offer a shorter deal than the player prefers (30% chance, deterministic per team/player/day) and the player only accepts if the market salary meets that day's acceptable amount, so some players keep waiting and take less later.
- **CPU offers below preference:** `bestRivalOffer` sometimes bids one year below the preferred length (30% chance per team, salary = ask for that length + 5–15%, always acceptable); CPU re-signs in `offseason.ts` `advanceToDraft` sometimes offer one year fewer (30%) at ask +0–5%; `cpuAI.ts` roster fill/upgrade signs free agents to the preferred length or one year fewer (50/50, `cpuOfferYears`) instead of a fixed 2 years. CPU re-sign pay moved from ask × 0.95–1.05 to × 1.00–1.05 so the player accepts.
- **Re-sign (`offseason.ts` `resignPlayer`):** any 1–4 year length is accepted; salary is the asking price for the chosen length, so off-preferred lengths cost more.
- **UI (`OffseasonScreen.tsx`):** re-sign warning removed (rows still show "· prefers Ny"); FA offer editor length chips are no longer disabled and the salary − button stops at the veteran minimum; the editor shows only "Asks $X/yr for N years" (no preference reasoning label) and a warning "Below his asking price — he may reject and wait for a better offer." when the salary is under the ask. The bottom "Skip offseason (auto-pilot)" link was removed: the auto-pilot button (now "Auto-Pilot Offseason") sits next to "Start Season" in one action row below the phase content (in the free agency phase both show side by side; in the re-sign and draft phases only the auto-pilot button shows). Confirm dialogs explain the difference: Start Season keeps your roster as built and wraps up remaining FA days; Auto-Pilot makes every remaining decision for you. Offseason news highlights user-relevant lines (lines with you/your, Goal met/missed, or the user's team name or abbreviation) in bold accent color while other lines stay muted. The FA row's "Over cap" tag was removed and the Negotiate button is never grayed out for being over the cap (the engine still rejects an offer that breaks the cap/roster/exception rules with an Alert on submit).
- **Verification:** `npx tsc --noEmit` clean, `npx expo lint` clean; `npm run verify:engine` 5-season pass (PPG 114.6–115.7, FG% 47.2–47.8%, MeanOVR 73.26–74.22, FarBelowFloor 2–7/30); ad hoc `.tmp-test/checkFaNegotiation.ts` passed (acceptance threshold = ask by length, below-ask rejected on day 0, patience discount grows to 20% by day 14, out-of-preferred length + lowball allowed for submission, below vet minimum rejected, rejection news when the player declines, late below-ask accepted at the discount, 12/28 rival offers below the preferred length and all acceptable to the player, 276 CPU deals below the player's preferred length over 6 days, re-sign accepts an out-of-preferred length at the higher length-adjusted ask). UI not viewed on a device.

### §100 · 2026-12-20 — Draft class covers two full rounds (60 picks for 30 teams)

- **Bug:** `draftClassSizeFor(teamCount)` used 1.5 picks per team (`DRAFT_PICKS_PER_TEAM = 1.5`), so a 30-team league had only 45 picks and 45 prospects: round 2 was cut to 15 picks (`computeDraftOrder` sliced round 2 to `classSize - round1` = 15), leaving 15 second-round picks out of the draft entirely. Real NBA drafts have 30 first-round and 30 second-round picks.
- **Fix (`draft.ts`):** `DRAFT_PICKS_PER_TEAM` 1.5 → 2 and `DRAFT_CLASS_SIZE` 45 → 60; `draftClassSizeFor(30)` = 60 (20 teams → 40, small leagues keep the 10 minimum). `computeDraftOrder` now keeps all 30 second-round slots, and `advanceToDraft` generates a 60-prospect class for a 30-team league. Rookie scale for picks 31+ is unchanged (vet minimum, 2 years).
- **Verification:** `npx tsc --noEmit` clean, `npx expo lint` clean; `npm run verify:engine` 5-season pass (PPG 113.2–115.7, FG% 45.4–47.3%, MeanOVR 74.03–75.22, FarBelowFloor 1–2/30); ad hoc `.tmp-test/checkDraft.ts` passed (class sizes 30→60 / 20→40 / 4→10; 30 R1 + 30 R2 picks for 30 teams; full simulated draft makes all 60 picks, 60 prospects drafted, 60 rookies on rosters). UI not viewed on a device.

### §101 · 2026-12-20 — Draft class raised to 100; bad players retire sooner

- **Draft class (`draft.ts`):** `DRAFT_CLASS_SIZE` 60 → 100; `DRAFT_PROSPECTS_PER_TEAM = 100 / 30` replaces the picks-per-team constant, so `draftClassSizeFor(30)` = 100 (20 teams → 67, small leagues keep the 10 minimum). The draft order is unchanged at two full rounds (30 first-round + 30 second-round picks, so 40 prospects per 30-team class go undrafted); `computeDraftOrder` no longer slices round 2 by the class size, and `advanceToDraft` generates the 100-prospect class. Undrafted prospects become free agents as before (`advanceToFreeAgency`).
- **Earlier retirement (`offseason.ts`):** new `RETIREMENT_MIN_OVERALL` table + `shouldRetire(age, overall)`: no hard age cutoff — 38+ players still play if they have 78+ OVR; 36+ needs 74+; 35+ needs 72+; 33+ needs 70+; 30+ needs 68+; 27+ needs 65+; 24+ needs 63+; 21+ needs 60+. Replaces the old rule (age 38, or age 35+ with OVR < 70). Used in `beginOffseason` (progression/retirement loop).
- **Leftover FA washout (`offseason.ts` `startNextSeason`):** after CPU roster management/trades, unsigned free agents who meet `shouldRetire` leave the league (mostly undrafted rookies who are not good enough to stick), with a news line "N free agents retired before the YYYY season". `MAX_LEFTOVER_FREE_AGENTS` stays 60.
- **Diagnostic (seeded 20261220, 8 seasons, 30 teams):** season-start FA pool ~145–163 before → ~112–133 after; post-trim FAs ~55–62 → ~54–57; total players ~577–599 → ~543–562; retired per season 4–21 → 19–28 (plus 89 in the first transition, which also retires initial low-rated FAs); OVR p25/p50 rose ~65-69/72 → ~68-70/73 (bad players removed).
- **Verification:** `npx tsc --noEmit` clean, `npx expo lint` clean; `npm run verify:engine` 5-season pass (PPG 113.4–114.0, FG% 45.9–47.1%, MeanOVR 74.18–75.56, FarBelowFloor 0–1/30); ad hoc `.tmp-test/checkDraft.ts` passed (class sizes 30→100 / 20→67 / 4→13; 30 R1 + 30 R2 picks; 60 drafted; 40 undrafted left) and `.tmp-test/checkFaPool.ts` produced the 8-season numbers above. UI not viewed on a device.

### §102 · 2026-12-20 — Initial generation matches the retirement criteria

- **Shared rule (`gmActions.ts`):** `RETIREMENT_MIN_OVERALL`, `shouldRetire(age, overall)`, `minOverallForAge(age)` and `maxAgeForOverall(overall)` moved from `offseason.ts` to `gmActions.ts` so generation and retirement use the same table. `shouldRetire` is now `overall < minOverallForAge(age)` (same thresholds: 38+ needs 78, 36+ 74, 35+ 72, 33+ 70, 30+ 68, 27+ 65, 24+ 63, 21+ 60; no rule under 21).
- **Initial league (`generateLeague.ts` `generateBellCurvePlayers`):** after rolling age and ratings, age is capped at `maxAgeForOverall(overall)` — a low-rated roll becomes younger (e.g., an OVR 63 player is at most 26, an OVR 67 player is at most 29), and potential is recomputed with the final age's growth room. Rosters and the initial FA pool therefore never hold a player below the retirement line for his age.
- **Draft classes (`createRookiePlayer`):** same age cap, so a low-rated 21-22 roll becomes a 20-year-old prospect instead of a player below the line.
- **Verification:** `npx tsc --noEmit` clean, `npx expo lint` clean; `npm run verify:engine` 5-season pass (PPG 113.3–114.8, FG% 46.0–46.6%, MeanOVR 74.63–75.81, FarBelowFloor 0/30); ad hoc `.tmp-test/checkGen.ts` checked 12,000 generated players (20 leagues + 20 draft classes) and found 0 violations; sample league age buckets: 24-26 min 63, 27-29 min 65, 30-32 min 68, 33-35 min 70. UI not viewed on a device.

### §103 · 2026-12-20 — Dynamic potential (injuries, breakouts, minutes)

- **`dynamicPotential` (`offseason.ts`):** runs each `beginOffseason` before progression, so the same summer's growth uses the new ceiling. Returns `{ potential, change, reason }`; potential is floored at the player's current overall and capped at 99.
  - **Injuries:** longest injury this season (`injuryHistory` for the current season, daysOut) sets a weighted potential-drop roll (`INJURY_POTENTIAL_DROP_WEIGHTS`, index = drop points, value = relative weight; no age scaling): 21–44 days → 0–2 (weights 60/30/10); 45–89 days → 0–5 (35/25/17/12/7/4); 90+ days (season-ending Torn ACL, 400 days) → 0–10 (14/13/12/11/11/10/9/8/5/4/3; mean 3.8, 8+ drops 12%; milder tail chosen from a balance analysis of 22 season-ending injuries over 8 seeded seasons). Injuries under 21 days cost no potential. Inspired by Derrick Rose (ACL at 23) / Victor Oladipo (27) vs Paul George (24) and Kevin Durant (30) coming back near their ceiling. Potential never drops below current overall.
  - **Breakout / big minutes (age ≤ 26):** per-game impact = `(pts + 0.7*reb + 0.8*ast + 0.5*(stl+blk)) / gp`; expected for a full-time starter is `overall − 59` (calibrated on sim stats: young starters average ~overall − 59). Breakout = `gp ≥ 50`, `mpg ≥ 24`, impact at least 1.5 above expected → +2–4 potential (+0–2 more at age ≤ 22). Role leap (bench → starter: prior career mpg ≥ 8 and current mpg ≥ prior + 7, gp ≥ 50) → +1–3, +1 extra with a breakout. Reliable heavy load (`gp ≥ 60`, `mpg ≥ 30`, no other gain) → 35% chance +1. First-time All-Star +1–2, first-time All-NBA +1–2, ROY +2–3, MVP +1–2. Gain capped at +7 per offseason. Inspired by Giannis, Butler, Siakam, Oladipo, Markkanen.
  - **News:** offseason news gets up to 10 lines for changes of 2+ — "NAME: breakout season raises his potential to X" / "NAME: major injury lowers his potential to X".
- **Growth (`progressPlayerRatings`):** participation now uses games and minutes (`0.3 + 0.4*min(1, games/60) + 0.3*min(1, minutes/1800)`, clamped 0.3–1) instead of games only. New late-bloomer branch: ages 25–27 with a potential gap still grow toward it at a slower rate (step ≤ 2, prob ≤ 0.4); ages 28–29 keep the neutral prime polish; 30+ decline as before. Growth cap at potential now applies through age 27. Veterans (30+) lose 0–2 potential per offseason (never below overall); potential is always kept ≥ overall.
- **Diagnostics (seeded 20261220, 8 seasons):** breakout candidates 2–8 per season, major injuries 0–5 per season, offseason news raises 6–10 and drops 0–3 per season; mean OVR 74.83 → 75.97 over 7 transitions; POT ≥ 90 count 27 → 50. `npm run verify:engine` 5-season pass (PPG 113.1–115.3, FG% 45.5–47.3%, MeanOVR 73.72–75.18, FarBelowFloor 0–2/30); `npx tsc --noEmit` and `npx expo lint` clean. UI not viewed on a device.

### §104 · 2026-12-20 — Trade validation messages name the real team

- **`validateTrade` (`gmActions.ts`):** no more "Team A / Team B" or bare "a team" wording. A local `teamLabel(teamId)` helper returns `${team.city} ${team.name}` (fallback "the other team" if the id is unknown). Messages now read e.g. "Boston Forge cannot absorb the incoming salary — no cap room or trade exception covers it.", "Salaries do not match within the 125% + $100K trade rule — Boston Forge would be over the cap.", "Trade exceeds max roster size (15) for Boston Forge.", "Trade leaves Miami Stags below 12 players.", "Stepien Rule: Boston Forge cannot trade consecutive future 1st-round picks." (the team list joins with "and" when both sides break the same rule). `executeTrade` returns the same messages.
- **Verification:** `.tmp-test/checkTradeMsg.ts` showed the named messages for salary absorption and the 125% rule; `npx tsc --noEmit` clean, `npx expo lint` clean; `npm run verify:engine` 5-season pass. UI not viewed on a device.

### §105 · 2026-12-20 — Shared trade logic (direction, valuation, acceptance)

- **Why:** a screenshot trade (a contender giving up a 90 OVR core center for a 76 OVR center, a 74 OVR wing and one first) was accepted as "likely accepts" because the old check only compared raw summed values from one team's view. Goal: fewer lopsided deals and the same answer everywhere.
- **One model in `gmActions.ts`:** `getTeamDirection`, `buildTradeContext`, `playerAssetValues`, `pickValueForTeam`, `evaluateTradeAcceptance`. `executeTrade`, `TradeScreen`, `scouting.ts`, `runCpuTrades` and `generateCpuTradeOffer` all use it. No snapshot fields added and no migration.
- **Team direction (`getTeamDirection`):** blended win% = `(wins + prior × 10) / (games + 10)`, where the prior comes from top-8 roster strength (`clamp(0.436 + (strength − 77.3) × 0.054, 0.25, 0.75)`), so a 0-0 team still has a direction. Tiers and win-now weights: title 0.92, contender 0.82, playoff 0.68, playin 0.52, rebuild 0.28, tank 0.12. Untouchables: win-now teams protect starters/top-5 OVR; rebuild/tank teams protect young cornerstones (age ≤ 24 and POT ≥ 82 or OVR ≥ 80); middle teams protect their top-2 OVR ≥ 84. `shoppingIds` lists veterans, expiring deals and overpaid players.
- **Player value (`playerAssetValues`):** splits `now` / `future` / `total`. Base curve: ≤ 70 OVR `(ovr − 50) × 1.8`, ≤ 84 `36 + (ovr − 70) × 2.6`, above 84 `72.4 + (ovr − 84) × 4.2 + (ovr − 84)^1.6 × 2` (a 90 OVR player ≈ 133 base; `TRADE_STAR_OVR = 86`, `TRADE_CORE_OVR = 80`). Multipliers: age risk (1.0 up to 29, 0.58 at 36+), future age keep, injury risk (durability, injury history, current injury), positional need (primary + secondary positions, capped at 1.25; dead-weight positions × 0.35), own-team core premium × 1.1 for win-now teams. Contract surplus/deficit per year = `clamp((fair − salary) / $1M, −30, 30) × 1.5` (player option counts as 0.5 year) and counts for every guaranteed year regardless of direction: `total = winNow × qualityNow + (1 − winNow) × qualityFuture + surplus × guaranteedYears`.
- **Pick value:** `evaluateDraftPickTradeValue` takes an optional `players` list; after 20 games (`PICK_PRIOR_GAMES`) the record is blended with the roster-strength prior. `pickValueForTeam` weights picks at `1 − 0.4 × winNowWeight` (rebuilders value picks more than title teams).
- **Acceptance (`evaluateTradeAcceptance`):** tolerance 1.0 for star/untouchable deals, 0.98 for notable deals (OVR ≥ 80 or a 1st-round pick), 0.97 for bench/2nds. Extra rules: an untouchable core player needs a star-level replacement (incoming OVR ≥ max(84, player OVR − 2)); a star traded away without a comparable star back needs ≥ 1.2× value and either two firsts or a blue-chip young player; win-now teams moving an 80+ OVR player need at least as much win-now value back; rebuild/tank teams need future value back. Returns `{ accepted, incoming, outgoing, reasons }` with plain-English reasons.
- **`executeTrade`:** non-user partner declines with `"<City> <Name> declined: <reason>."`. `TradeScreen` uses the same function in `useMemo`; the declined banner shows the first reason plus both values.
- **`cpuAI.ts`:** `runCpuTrades` pairs title/contender buyers with rebuild/tank sellers; `buildCpuPackages` searches ≤ 2 players + ≤ 3 picks (capped by buyer cost ≤ chip buyer value, prefiltered by a seller value lower bound, checked with `validateTrade` and both acceptances) and keeps the 5 cheapest accepted packages; neutral pairings use `findEvenSwap` with second-round cover. `generateCpuTradeOffer` targets a scout-report need, excludes untouchables and validates via `validateTrade` + CPU acceptance with a user fairness gap ≤ 10.
- **`scouting.ts`:** `teamModeOf` / `scoutTeam` use `getTeamDirection`; the trade block drops untouchables and adds an `overpaid` reason.
- **`scripts/analyzeTrades.ts` + `npm run analyze:trades`:** 24 scenario checks (the screenshot trade now declined: gets ~50, gives ~194, reasons list value, core piece, star and win-now rules; rebuilder accepts 3 firsts + blue-chip for a star, declines a young role player + one first; contender protects its core from a picks-only offer; contract/bargain/option/age/injury/pick-direction curve checks; pick-only swap still allowed) plus seeded CPU sweeps. Results: all checks pass; 3 CPU trades and 45 offers across 3 seeds (every generated offer passes the CPU acceptance rule); one seeded season had 8 CPU trades and 2 offers, with no giveaway lines.
- **Not done (from the plan):** counteroffers, pick protections/swaps, tax/apron tiers.
- **Verification:** `npx tsc --noEmit` clean, `npx expo lint` clean, `npm run verify:engine` 5-season pass (PPG 113.1–115.2, FG% 45.9–47.3%, StarterMPG 29.4–29.6, ZeroRotMPG 4.16–4.32, MeanOVR 73.97–75.40, FarBelowFloor 1–2/30), `npm run analyze:trades` all pass, `npx tsx scripts/sim10Seasons.ts` completed. UI not viewed on a device.

### §106 · 2026-12-21 — Post-§105 diagnostics re-run + unit test suite (`npm test`)

- **Diagnostics (no tuning changes).** `npm run analyze:styles` (full, seeds 20261218–20261220): counters hold (Blitz vs Heliocentric margin −5.34 / TOV/g +5.18; vs PnR −0.32 / +1.99; Switch vs Motion −2.21; PnR effect of Switch +0.44). Named reviews: offenses pace-space −0.32, motion +0.16, pnr −0.29, heliocentric −1.01; defenses switch +0.24, drop +0.36, blitz −0.21, zone +0.30. Paired fit (150 games/roster/cell): ALL offense means pace-space +0.06, motion +0.28, pnr +0.52, heliocentric −0.13 (best-other +0.42 SE 0.24, beats-all 63%); every suggested offense is its own best mean (pace-space 1.62, motion 1.91, pnr −1.11, heliocentric 5.98) — PnR's own-best edge is the near-tie (−0.18 SE 0.52, 50%). Defense ALL switch +1.12, drop +0.93, blitz +1.12, zone +1.51 (best-other −0.39 SE 0.23); every suggested defense is own-best. `npm run analyze:engine` (seed 20261218): offenses pace-space −0.24 (TOV 15.6), motion −0.22, pnr −0.45, heliocentric −1.00; defenses switch −0.40, drop −0.39, blitz +0.46, zone +0.04. `scripts/analyzeBlowouts.ts` (all sections): overview (3 fresh leagues, 2610 games) blowouts ≥20 29.0%, close ≤5 22.9%, OT 2.2%, mean margin 14.7, avg team points 113.6, home wins 50.5%, stronger-team wins 60.4% (top of the documented 26.5–30% band); paired decomposition fitted model 27.9% / 21.4% / 14.8 (true-edge share 20.8%, within-cell game SD 16.37); in-season 11070 games across 9 seasons 29.4% blowouts / 23.3% close / 14.8 margin. `scripts/debugPayroll.ts` (5 seasons): below-85%-of-floor teams per stage gen 5, s1 7/3, s2 5/4, s3 4/6, s4 7/3, s5 5/2 (all in the documented 0–7 range); payroll median $125M → $154M; FA pool 50 → 144. All readings stay inside the documented bands; the overview blowout rate (29.0%) sits at the top of the 26.5–30% band and is not like-for-like with the 26.5% recorded in §86, so this is "within the band" rather than proof of no change.
- **Unit tests (`package.json` `npm test` = `tsx --test tests/*.test.ts`; Node's built-in test runner, no new dependency).** `tests/helpers.ts` (player/team/pick/snapshot builders); `tests/trade.test.ts` (15 tests: `validateTrade` asset/roster-limit/125% match/absorption via cap room + TPE/Stepien rules incl. acquired-pick cover; `executeTrade` swaps, TPE grant, named decline, immutability; `evaluateTradeAcceptance` screenshot/rebuilder/contender cases, rebuilder young-cornerstone overpay, determinism; player value contract/option/age/injury effects; pick projection + direction weighting); `tests/playoffs.test.ts` (9 tests: Play-In structure 7v8 + 9v10, Game C → seeds 7/8 → Round 1 pairings 1v8/4v5/3v6/2v7, status labels incl. the §89 "#1 seed - waiting on the Play-In", 8-team skip, tiny-league champion, `maybeStartPlayoffs` gate, full bracket to champion + Finals MVP + result text, single/double forfeits incl. the strength-scaled 38–0 score, `sortStandings` H2H/conference/point-diff/0-0 no-decision); `tests/offseason.test.ts` (18 tests on a seeded 18-team league (8 East, 10 West) with a real simulated bracket: `getSeasonPhase`, phase guards, `beginOffseason` aging/retirement/report/career/peak/goals/history graded from the real Finals result, score and Finals MVP, CPU player options auto-resolving (cheap star opts out, paid veteran stays), re-sign at the length-adjusted ask/release/exercise/decline option, `advanceToDraft` class size 60 + two-round order + 2-team lottery + CPU expiring resolution + undecided user expiring players walking and user option auto-resolution, user draft pick/validation/rookie scale/full draft, undrafted → FA pool, offer validation/pending/replace/withdraw, offer dry-run rejections (roster full, over-apron above/within the MLE, MLE used, TPE cover), user signing day, patience discount 1.5%/day cap 20% with day-0 rejection then day-8 acceptance on a full-CPU snapshot, higher rival bid wins, roster min/max validation, `startNextSeason` reset/schedule/picks/goals, `autoCompleteOffseason` and step-generator labels).
- **Engine fix found by the tests:** `computeDraftOrder` bounded its lottery loop with `Math.min(LOTTERY_PICKS, pool.length)` while the pool shrank by one after each winner, so a league with 2–4 non-playoff teams drew one winner too few (a 2-team pool produced 1 lottery entry). The draw count is now fixed before the loop; 30-team leagues are unchanged (still 4 winners). `scripts/verifyEngine.ts` was also made robust to §105: the pick-only swap tries partner teams until one accepts (pick value is team-relative), and the traded-pick check compares against the pick's owner at draft time (CPU trades can move the pick again).
- **Types:** `@types/node` (^26.6.12) is now a declared devDependency; each test file still starts with `/// <reference types="node" />` so `node:test` / `node:assert/strict` load.
- **Verification:** `npm test` 42/42 pass (~1.0 s), `npx tsc --noEmit` clean, `npx expo lint` clean, `npm run verify:engine` 5-season pass after the lottery fix and the `verifyEngine.ts` updates (PPG 113.0–113.9, FG% 46.1–47.7%, StarterMPG 29.4–29.5, ZeroRotMPG 4.08–4.27, MeanOVR 73.51–75.00, FarBelowFloor 0–2/30). Only engine source change: the `computeDraftOrder` lottery draw fix; no app/UI code changed, UI not involved.

### §107 · 2026-12-21 — Test-suite audit fixes + broad coverage (147 tests)

- **Audit fixes.** `tests/playoffs.test.ts` 0-0 no-decision case rewritten: the old case already had `zz` ahead 2-0 in head-to-head, so it passed even if a 0-0 game counted as a win. It now uses a 1-1 split tied on record, conference record and point differential, where a counted 0-0 (either orientation) would flip the order. `withSeededRandom` now lives in `tests/helpers.ts` (copy; `scripts/seededRandom.ts` unchanged for scripts) and tests import it from there. Stale §6 "season-goal grading is still untested" line removed; `tests/offseason.test.ts` count corrected to 18 in §106.
- **Pure storage modules (behavior unchanged).** Migrations (`CURRENT_SCHEMA_VERSION`, `migrateSnapshot`, `migrateV0ToV1`, `migrateV1ToV2`) moved from `hybridStore.ts` to `src/storage/migrations.ts`; the cloud `state_json` mapping (`buildCloudStateJson`, `snapshotFromCloudRow`) moved to `src/storage/cloudState.ts`. `hybridStore.ts` re-exports `CURRENT_SCHEMA_VERSION` and keeps the AsyncStorage/Supabase logic. Both new modules have no native imports, so Node tests can run them.
- **New test files (105 tests; total 147 in 16 files, ~1.8 s).** `tests/leagueDay.test.ts` (7): regular day plays only that day's slate and advances the calendar, finished/offseason no-op, last game opens playoffs, waivers before games, deadline freeze + deadline news, playoff day injuries/gamesMissed/fatigue/CPU injury replacements only for live teams, `autoCompletePlayoffs` to a champion. `tests/schedule.test.ts` (8): 82 games per team, unique ids/no doubleheaders, odd team count, impossibility throw, deadline helpers, completion check, forfeit score scaling. `tests/simulateGame.test.ts` (8): box-score points sum to scores, makes <= attempts, minutes 240 + OT, players on correct roster, 5-player roster, possession count, purity, same-seed determinism, fatigue bounds, all 16 style matchups, injury events, forfeit via `simulateCurrentGameDay`. `tests/waivers.test.ts` (8): priority order, claim validation/effects/immutability, expiry and stale-entry clearing, CPU claim order, stop at the user's slot, one claim per team per day. `tests/gmActions.test.ts` (13): cap/floor/MLE math, `signFreeAgent` rules (apron, MLE once, TPE coverage/priority, override), `waivePlayer` (min 8, starter replacement, contract cleared), extensions, minutes clamp, `toggleStarter`, ask length premium, retirement boundaries. `tests/draft.test.ts` (9): direct `computeDraftOrder` lottery tests (pool 1-4, 4 winners from 10, winners' slots, `seedBefore`, non-winner/playoff order, round-2 inverse, ties, determinism, purity, pick ownership), future picks, rookie scale boundaries, class size/unique names. `tests/seasonGoals.test.ts` (11): 5 tiers at boundary ranks, both variants, all six goal kinds met/missed, result text, purity, `ensureSeasonGoals` old saves. `tests/cpuAI.test.ts` (9): lineup optimizer, CPU roster management (skips user/claimed teams, 8-15, MLE/TPE flags, determinism), CPU trades legal across seeds, CPU offers validatable and never untouchables. `tests/scouting.test.ts` (8): `teamModeOf`, untouchables off the block, rebuilding youth, `secondaryPosition` logjam/weakest-position regression guard. `tests/teamStyle.test.ts` (6), `tests/misc.test.ts` (9: archetype, milestones, grades, news unread count, playoff text/slate/home pattern), `tests/hof.test.ts` (2: turns the print-only `scripts/testHof.ts` path into assertions, including threshold edges). `tests/storageMigrations.test.ts` (7): v0->v2 and v1->v2 backfills, current/future versions untouched, purity/idempotence, cloud state_json key-list guard, defaults, push->pull round trip, pulled old cloud saves migrated.
- **Engine oddities found by the new tests (recorded, not changed).**
  - **Schedule home/away imbalance (open bug).** `generateSeasonSchedule` flips home/away only after each full round-robin cycle (`reverseHome = floor(cycle / singleRoundPairs.length) % 2`). With 30 teams and 82 games, each team gets 29-53 home games (not 41); many pairs meet at the same venue every time. The schedule test therefore checks only that every team has home and away games.
  - `claimWaiverPlayer` has no salary-cap check and no season-phase gate (an over-apron user team can claim; a claim succeeds while an offseason state exists). §5 item 8 already noted CPU claims ignore the hard cap.
  - `waivePlayer` clears the contract to zero (no dead money) and does not add a `WaiverEntry`.
  - `signFreeAgent` clears the whole `tradeExceptionAmount` when a TPE is used (not reduced by the salary), and uses the TPE before the MLE.
  - A veteran-minimum deal bypasses the apron check; the MLE is not consumed when the signing already fits under 115% of the cap.
  - `extendPlayerContract` has no age/OVR rule beyond 2-year eligibility and the 130% apron check (skipped for minimum offers).
  - `tradeDeadlineDay` on a schedule whose last day is day 1 equals day 1, so deadline activity runs on day 1.
  - HoF `championships` includes a title won in the season being closed (matches code).
- **Verification:** `npx tsc --noEmit` clean, `npx expo lint` clean, `npm test` 147/147 pass (~1.8 s). No engine source change in §107 (storage split only), so `verify:engine` was not re-run; UI not involved.

### §108 · 2026-12-21 — Fix the §107 findings: schedule balance, dead money, waiver/TPE/extension rules

- **Schedule home/away balance (`schedule.ts` `generateSeasonSchedule`):** replaced the flip-after-full-cycle logic with a deterministic post-pass (`orientHomeAway`): games are grouped by unordered pair, each pair's meetings alternate home/away, then odd-meeting pairs are modeled as orientable edges and a breadth-first augmenting-path loop moves "extra home" edges until every team is within floor/ceil of `gamesPerTeam / 2`. Result: 30 teams/82 games gives every team 41 home and 41 away (was 29-53); every pair splits evenly (2 meetings 1-1, 3 meetings 2-1); same games/days/ids/BYE handling/throw, deterministic. `tests/schedule.test.ts` now asserts exact 41-41, pair splits for 30/82 and 15/14, and a config sweep (16/82, 18/82, 8/8, 10/20, 6/6, 4/2, 4/3, 4/5, 30/81) plus determinism.
- **Dead money + waiver wire from waive (`types.ts`, `gmActions.ts`, `waivers.ts`, `offseason.ts`, `App.tsx`, screens):** new `Team.deadMoney?: DeadMoneyEntry[]` (`playerId`, `annualSalary`, `yearsRemaining`). `waivePlayer` now keeps the player's contract (instead of zeroing it) and records it on his team's dead-money ledger; `getTeamPayroll(teamId, players, teams?)` adds dead money when `teams` is passed (all engine cap checks, screens' payroll, and the diagnostics scripts pass it; the parameter is optional so older callers/tests keep working). New `waivePlayerToWire(snapshot, playerId)` in `waivers.ts` performs the waive and adds the 3-day `WaiverEntry` in one snapshot; `App.tsx` uses it (it previously added the entry itself). `beginOffseason` ticks dead money down one year and drops expired entries. Claims inherit the waived contract (market 2-year deal fallback for legacy zero-contract wire entries); a claim clears the former team's dead-money entry (the new team pays the contract); expiry clears the contract to `NO_CONTRACT` while the former team keeps paying dead money until it runs out.
- **User waiver claims (`waivers.ts` `claimWaiverPlayer`):** now regular-season only (`offseason`/`playoffs` reject with "Waivers are only available during the regular season.") and must fit the cap like a signing: payroll + salary within 115% of the cap, a veteran-minimum deal, a TPE that covers the salary (TPE reduced by the salary used), or the MLE (one per season, salary <= MLE; else "already used" / insufficient cap space). CPU claims remain roster-spot only by design.
- **TPE use (`gmActions.ts` `signFreeAgent`):** a requested mid-level exception is now used first (TPE untouched); without an MLE request a covering TPE is used and reduced by the contract salary (was: cleared to $0). If the MLE is already used, a covering TPE still completes the signing. MLE stays unused when the deal already fits under 115% of the cap, and veteran-minimum deals still bypass the apron (intentional).
- **Extensions (`gmActions.ts` `getExtensionOffer` / `extendPlayerContract`):** the player's age-based length preference now caps an extension: total years cap = the preference's `maxYears` when below 4 (34-35 -> 3, 36+ -> 2) and 5 otherwise. A player whose cap leaves no added year is rejected ("Player is not eligible for an extension at his age.") — e.g. a 37-year-old on a 2-year deal; a 37-year-old on a 1-year deal can add one year (2 total). `extendPlayerContract` takes an optional `teams` parameter for dead-money payroll; `App.tsx` passes `snapshot.teams`.
- **Storage (`src/storage/migrations.ts`):** `CURRENT_SCHEMA_VERSION` 2 -> 3 with `migrateV2ToV3` giving every team an empty `deadMoney` ledger. Cloud mapping is unchanged (teams travel whole in `state_json`); `tests/storageMigrations.test.ts` covers v2 -> v3 and the v1/v0 chain.
- **`app.json`:** added `ios.bundleIdentifier: "com.dynastyhoopsgm.app"` (matches `android.package`), closing §90 bug #7.
- **Not changed (intended or harmless):** veteran-minimum apron exemption; MLE preserved when cap room suffices; HoF `championships` includes a title won in the season being closed; CPU waiver claims skip cap checks; `tradeDeadlineDay` on a synthetic 1-day schedule still equals day 1 (real 82-game seasons are unaffected).
- **Tests:** `tests/gmActions.test.ts` (dead-money payroll, new TPE order/reduction, waive dead money, extension age cap), `tests/waivers.test.ts` (cap/exception rules + phase gate; inherited contract + dead-money clearing; `waivePlayerToWire`; CPU claim/expiry contract rules), `tests/offseason.test.ts` (dead-money tick), `tests/schedule.test.ts` (balance/pair splits), `tests/storageMigrations.test.ts` (v2 -> v3). Total 153 tests in 16 files.
- **Verification:** `npx tsc --noEmit` clean, `npx expo lint` clean, `npm test` 153/153 pass (~1.9 s), `npm run verify:engine` 5-season pass (PPG 112.5-114.5, FG% 45.6-46.9%, StarterMPG 29.5-29.7, ZeroRotMPG 3.99-4.40, MeanOVR 74.05-75.44, FarBelowFloor 0-2/30), `npm run analyze:trades` all checks pass (3 CPU trades / 45 offers across 3 seeds; seeded season completes). UI not viewed on a device (payroll displays now include dead money; waiver/extend flows unchanged).

### §109 · 2026-12-21 — Per-player retirement plans, length preferences, over-36 rule (replaces the §108 age cap)

- **Why:** the §108 extension cap (34–35 max 3 total years, 36+ max 2) was a fixed age cut-off. Each player now has his own career plan, and contract/extension preferences follow that plan plus role; there is no fixed age cap.
- **Planned retirement age (`gmActions.ts` `plannedRetirementAgeFor(id, durability)` / `getPlannedRetirementAge(player)` / `shouldPlayerRetire(player, nextAge, nextOverall)`):** deterministic per player from the `retire:<id>` hash plus durability: base 31–42, +1 if durability >= 80, −1 if <= 45, clamped 30–43. Some players retire in their early 30s; some plan to play into their 40s. `shouldPlayerRetire` = rating below the age floor (`shouldRetire`) **or** `nextAge >= planned age`. `beginOffseason` and the `startNextSeason` leftover-FA trim use it; `generateLeague` caps generated ages at plan − 1 so nobody starts past his plan. `shouldRetire(age, overall)` stays as the rating-floor helper.
- **Contract length preferences (`getContractLengthPreference`):** the under-24 and 25–30 role patterns are unchanged (clamped to the horizon). From age 31 the cap is `min(4, plannedRetirementAge − age)`, and the preferred length follows it (3–4 years for a long plan, 1–2 for a short one) with per-player roll variance. Labels: `Year-to-year` (1), `Short-term deal` (2), `One more long deal` (3+). No fixed age bracket.
- **Extensions (`getExtensionOffer` / `extendPlayerContract`):** adds the player's preferred years, capped only by his planned retirement age and the 5-year total limit (`MAX_EXTENSION_TOTAL_YEARS = 5`). `yearsToAdd` is now the real number added (before, it over-reported when the 5-year limit trimmed the deal). If no year can be added (his plan ends with the contract), `yearsToAdd` is 0 and `extendPlayerContract` rejects with "Player does not plan to play beyond his current contract." A 37-year-old with a long plan can extend; a player of any age whose plan ends with the deal cannot. The extension ask uses the actual added years, and the new contract replaces the old one with fresh over-36 terms.
- **Over-36 rule (`types.ts` `PlayerContract.over36?: { capHit, zeroYears }`, `gmActions.ts` `buildContract` / `getContractCapHit` / `firstYearCapHit`):** NBA-style deferred-compensation rule adapted to the flat-salary model. It applies to any new contract or extension covering 4+ seasons from signing (`OVER_36_MIN_YEARS = 4`) that includes a season at age 37 or older (seasons after the player's age-36 season; `OVER_36_MIN_AGE = 37`). The salary of those late seasons is charged up front: the cap hit for the early seasons = total contract salary ÷ number of seasons through age 36, and the trailing late seasons carry a 0 cap hit; if every season is late (player already 37+), the whole contract counts in season one (`capHit` = total salary, `zeroYears` = years − 1). The player still earns his full `annualSalary`. `getTeamPayroll` sums `getContractCapHit`. `signFreeAgent` (apron and MLE/TPE coverage and TPE drawdown), the `extendPlayerContract` apron, cap-room checks in `freeAgency.ts` (rival offers + CPU signings), `cpuAI.ts` (roster fill/upgrade), `leagueDay.ts` (injury replacements) and `claimWaiverPlayer` use the first-season cap charge. Trade salary matching still uses `annualSalary`; the post-trade payroll check uses cap hits. Waiving an over-36 contract books dead money only for the charged seasons left (`capHit × (yearsRemaining − zeroYears)` when positive); a claim inherits the contract and its over-36 terms. The `startNextSeason` 3% escalator scales `over36.capHit` with `annualSalary`. New contracts are built through `buildContract` in `signFreeAgent`, `resignPlayer`, `advanceToDraft` CPU re-signs, `freeAgency.ts` signings, `cpuAI.ts` signings and `generateLeague.ts` initial contracts.
- **Storage (`src/storage/migrations.ts`):** `CURRENT_SCHEMA_VERSION` 3 → 4 with `migrateV3ToV4` (old contracts keep flat cap hits; no backfill). Cloud mapping is unchanged (players travel whole). Tests cover v3 → v4 and the v0/v1/v2 chain.
- **UI (`RosterScreen.tsx`, `OffseasonScreen.tsx`):** the Roster inspector shows "Plans to retire at age X" and, for an over-36 deal, the current cap hit; the Extend button is replaced by "Not eligible for an extension: he plans to retire when this contract ends." when `yearsToAdd` is 0. Roster payroll uses `getTeamPayroll`; Offseason `committedPayroll` uses `getContractCapHit`. No new screens.
- **Tests:** `tests/gmActions.test.ts` (rewritten extension age section: long-plan 37-year-old extends, plan-ending player rejected, over-36 extension terms; preference variation across 37-year-olds; 2 over-36-rule tests; planned-retirement test), `tests/offseason.test.ts` (planned-age retirement in `beginOffseason` plus survivor plan assertion), `tests/storageMigrations.test.ts` (v3 → v4). Total 158 tests in 16 files.
- **Verification:** `npx tsc --noEmit` clean, `npx expo lint` clean, `npm test` 158/158 pass (~1.8 s), `npm run verify:engine` 5-season pass (PPG 112.7–114.5, FG% 45.3–47.2%, StarterMPG 29.3–29.6, ZeroRotMPG 3.91–4.18, MeanOVR 73.30–74.11, FarBelowFloor 2–6/30), `npm run analyze:trades` all pass, `npx tsx scripts/debugPayroll.ts` 5-season run completed (below-85%-of-floor teams 0–1/30 per stage; payroll median $136M → $165M; FA pool 50 → 133 — more roster turnover from planned retirements, within the watched range). UI not viewed on a device (Roster inspector retirement line / over-36 note and extension eligibility message need a device look).

### §110 · 2026-12-21 — Yearly retirement roll + dynamic career horizon (replaces the fixed retirement age)

- **Why:** the §109 planned retirement age was fixed at player creation. Retirement is now rolled each offseason and tied to the existing age/rating retirement logic; contract and extension preferences use a current career horizon that changes as the player ages.
- **Retirement roll (`gmActions.ts` `RETIREMENT_CHANCE_BY_AGE`, `retirementChance(age, overall)`, `shouldPlayerRetire(age, overall, roll?)`):** the hard floor `shouldRetire(age, overall)` (rating below `RETIREMENT_MIN_OVERALL` for his age) is unchanged and returns chance 1. Above it, the voluntary chance is an age table (30 → 1%, 32 → 3%, 34 → 7%, 36 → 14%, 38 → 25%, 40 → 42%, 42 → 65%, 44 → 90%) times a rating factor `clamp(1.35 − headroom × 0.06, 0.4, 1.75)` where `headroom = overall − minOverallForAge(age)`: stars far above the age floor get a lower chance, role players near it get a higher chance; the result is capped at 0.95. `shouldPlayerRetire` = hard floor OR `roll < chance` (default roll = Math.random); under 30 the voluntary chance is 0. `beginOffseason` and the `startNextSeason` leftover-FA trim call it; `generateLeague` no longer caps ages by any plan (it still uses `maxAgeForOverall` for the rating floor).
- **Career horizon (`getCareerHorizonYears(player)`):** replaces `plannedRetirementAgeFor` / `getPlannedRetirementAge`. Seasons the player currently intends to keep playing, including this one, recalculated from current age and rating: base by age (+10 up to 25, 6 up to 29, 4 up to 32, 3 up to 35, 2 up to 38, else 1) plus headroom bonus (+2 at ≥12, +1 at ≥6, −1 at ≤2), durability (+1 at ≥80, −1 at ≤45), and a stable per-player roll variance (−1 / 0 / +1), clamped 1–8. Young players return 8; a 37-year-old star has 3–5; a 37-year-old near the floor has 1–2; the same player drops as he ages or declines. Contract-length preferences (`getContractLengthPreference`) cap `maxYears` at `min(4, horizon)`; extensions (`getExtensionOffer`) cap total years at `min(5, horizon)`. The over-36 rule and everything else from §109 is unchanged (schema stays 4; no storage change).
- **UI (`RosterScreen.tsx`):** the career horizon is hidden until the player's final season (`getCareerHorizonYears(player) <= 1`); then the inspector shows "Final season — plans to retire after this one". A separate line shows the current over-36 cap hit when the contract has over-36 terms. The extension eligibility message is "Not eligible for an extension: he does not plan to play beyond this contract."
- **Tests:** `tests/gmActions.test.ts` (rewritten extension age section and preference variation over near-floor vs star 37-year-olds; new `retirement roll` + career-horizon test replacing the planned-retirement test), `tests/offseason.test.ts` (rewritten `beginOffseason` test: a high roll keeps healthy 40-year-olds, a low roll retires them, the hard-floor player retires on both; survivor assertion uses roll 1). Total 158 tests in 16 files.
- **Verification:** `npx tsc --noEmit` clean, `npx expo lint` clean, `npm test` 158/158 pass (~1.9 s), `npm run verify:engine` 5-season pass (PPG 114.2–115.8, FG% 46.3–47.8%, StarterMPG 29.3–29.6, ZeroRotMPG 4.02–4.21, MeanOVR 74.05–75.41, FarBelowFloor 1–3/30), `npm run analyze:trades` all pass, `npx tsx scripts/debugPayroll.ts` 5-season run completed (below-85%-of-floor teams 0–1/30 per stage; payroll median $144M → $162M; FA pool 50 → 147). UI not viewed on a device (Roster inspector horizon line and extension message need a device look).

### §111 · 2026-12-21 — Player options are the player's own call (no user Exercise/Decline)

- **Why:** the re-sign phase showed a PLAYER OPTIONS card with Exercise/Decline buttons for the user's players. A player option belongs to the player; the user should not decide it (the buttons would fit a team option, which is a separate contract feature and is not added here).
- **Engine (`offseason.ts`):** final-year player options now resolve in `beginOffseason` for every team, including the user's, with the same rule CPU teams already used: the player opts out (released to free agency, contract cleared) when `getContractAsk(nextRatings, capScale) > annualSalary × 1.15`, otherwise he opts in (option cleared, `yearsRemaining: 1`, stays at the current salary). Both outcomes add a news line (`... exercises his player option and stays with ...` / `... declines his player option and hits free agency`). `beginOffseason` no longer creates `playerOptionIds` and no longer adds the "need a decision" news line. Removed `exercisePlayerOption`, `declinePlayerOption`, `getUserPlayerOptionPlayers` and the `playerOptionGuard` helper.
- **Legacy saves (`types.ts`, `offseason.ts`):** `OffseasonState.playerOptionIds` is kept as an optional legacy field only. Pending option ids from older saves are still auto-resolved in `advanceToDraft` with the same 115% rule; no migration bump (saves load unchanged).
- **UI (`OffseasonScreen.tsx`, `App.tsx`):** removed the PLAYER OPTIONS card (Exercise/Decline buttons, market-ask row) and the `onExerciseOption` / `onDeclineOption` props and handlers. Option outcomes appear in the offseason news feed.
- **Tests (`tests/offseason.test.ts`):** fixture option player is paid above his ask so he opts in on his own; `beginOffseason` test checks the auto-resolved option and news line; auto-resolve test now also checks a user-team player opts out with no pending `playerOptionIds`; re-sign test renamed and no longer calls the removed option actions. Total 158 tests in 16 files.
- **Verification:** `npx tsc --noEmit` clean, `npx expo lint` clean, `npm test` 158/158 pass (~1.8 s), `npm run verify:engine` 5-season pass (PPG 114.3–115.2, FG% 46.3–47.6%, StarterMPG 29.4–29.6, ZeroRotMPG 3.96–4.14, MeanOVR 73.83–75.19, FarBelowFloor 0–2/30). UI not viewed on a device (OffseasonScreen should no longer show the PLAYER OPTIONS card).

### §112 · 2026-12-21 — Negotiated re-sign / extension offers + team options (schema v5)

- **Why:** the re-sign phase only let the user pick a length at the exact ask, and extensions were a single fixed take-it-or-leave-it offer. Both now use the free-agency offer rule (offer a salary and length; the player accepts when the salary meets his ask for that length). Team options are added so the Exercise/Decline control fits a contract type the team actually controls.
- **Negotiated re-signing (`offseason.ts` `resignPlayer(snapshot, playerId, years, offerSalary?)`):** with `offerSalary`, the offer is rounded to $100K and must be at least the veteran minimum; the player accepts when `acceptsContractOffer(player, offer, length, capScale, 0)` is true (same asking price as free agency for that length, with no patience discount because he has not reached the open market). A lower offer is rejected with `Offer rejected. He wants at least $X.XM/yr for N year(s).` and the snapshot is unchanged; an accepted offer signs at the offered salary. Without `offerSalary` he signs at the ask (auto-pilot/CPU callers unchanged).
- **Negotiated extensions (`gmActions.ts` `getExtensionMaxYearsToAdd`, `getExtensionAsk`, `getExtensionOffer`, `extendPlayerContract(..., terms?)`):** extensions can add 1 year up to `min(5, career horizon) − yearsRemaining` years. `getExtensionAsk(player, capScale, yearsToAdd)` is the length-adjusted ask with the 5% hometown extension discount (floored at the minimum). `getExtensionOffer` returns the default (preferred years added at that price). `extendPlayerContract` takes an optional `{ years, salary }` terms object: out-of-range years are rejected (`Extensions can add 1 to N years.`), offers below the ask are rejected with the asking salary in the error, accepted offers create the new contract at the offered salary and total years (same 130% apron check and over-36 rule; player/team option flags carry over). Without terms it signs the default offer (existing callers/tests unchanged).
- **Team options (`types.ts` `PlayerContract.teamOption?`, `OffseasonState.teamOptionIds?`, `gmActions.ts` `buildContract(..., teamOption = false)`):** player and team options are mutually exclusive (team option wins in `buildContract`). First-round draft picks sign rookie deals with a team option on the final season (`draft.ts`); `generateLeague.ts` gives some young rotation players (age ≤ 30, OVR ≥ 68, 2+ year deals, not player options) a deterministic team option (hash roll, so the seeded generator stream is unchanged). In `beginOffseason`, a final-year team option resolves for CPU teams: pick it up when `annualSalary <= getContractAsk(...) * 1.15`, else decline and release to free agency (news lines for both). The user's pending team options go to `teamOptionIds` and appear in the OffseasonScreen `TEAM OPTIONS` card (`getUserTeamOptionPlayers`); `exerciseTeamOption` keeps the player for the final year at his current salary and clears the option, `declineTeamOption` releases him to free agency. Undecided user options are auto-resolved in `advanceToDraft` with the same 115% rule. Player options remain player-decided (§111). Trade valuation treats a team option as a guaranteed year (no code change; player options still count as 0.5 years).
- **Storage (`src/storage/migrations.ts`):** `CURRENT_SCHEMA_VERSION` 4 → 5 with `migrateV4ToV5` (no-op; both new fields are optional). Cloud mapping is unchanged (players and offseason travel whole in `state_json`).
- **UI (`OffseasonScreen.tsx`, `App.tsx`, `RosterScreen.tsx`, `PlayerQuickView.tsx`):** expiring-contract rows now have a Negotiate editor (salary -/+ $0.5M, 1–4 year chips that reset the salary to the new ask, Submit Offer; no accept/reject hint is shown in the editor); rejection shows an Alert with the asking salary and keeps the editor open. Roster inspector extension: a Negotiate Extension editor (+1..max added year chips, salary -/+ $0.5M and Ask reset, total years, live hint, Submit Offer with Alert on rejection); inspector and quick view show "team option" / "final season is a team option". Offseason re-sign phase shows the TEAM OPTIONS card (Pick Up / Decline) and the "Undecided players" confirm notes pending team options.
- **Tests:** `tests/gmActions.test.ts` (negotiated extension acceptance/rejection, length range, `buildContract` option exclusivity; 17 tests), `tests/offseason.test.ts` (negotiated re-sign acceptance/rejection/minimum, CPU team option auto-decision, user team option pick-up/decline/auto-resolve and guards; 23 tests), `tests/storageMigrations.test.ts` (v4 → v5; 10 tests). Total 163 tests in 16 files.
- **Verification:** `npx tsc --noEmit` clean, `npx expo lint` clean, `npm test` 163/163 pass (~1.9 s), `npm run verify:engine` 5-season pass (PPG 113.3–113.8, FG% 45.8–46.7%, StarterMPG 29.3–29.7, ZeroRotMPG 4.06–4.28, MeanOVR 73.68–74.91, FarBelowFloor 0–2/30). UI not viewed on a device (new re-sign/extension offer editors, TEAM OPTIONS card and team option labels need a device look).
