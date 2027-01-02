# Game-Day Simulation Deep Dive and Redesign Plan

**Date:** 2027-01-01
**Scope:** `src/engine/simulateGame.ts` (2,268 lines), its helpers (`teamStyle.ts`, `rotation.ts`, `morale.ts`, `playoffCoaching.ts`) and the diagnostics that guard it.
**Status (updated 2027-01-01):** implemented in `simulateGame.ts` as a chain-of-events possession model (play type → actors → zone → shot quality → outcome) with the pure helper module `src/engine/simulation/playTypes.ts`; the sections below keep the original analysis and staged plan. Measured results against the 2025-26 targets are in `HANDOFF.md` §5 ("2025-26 realism model + chain-of-events sim").

---

## 1. Goals

1. Add **contextual shot quality**: the chance of a make should depend on how the shot was created, not only on who shot it and who guarded him.
2. Keep the league averages we calibrated on 2026-12-29/2027-01-01 (about 115 points, 46-47% FG, 36 3PA, 25% blowouts, 19-20% close games, 4% OT).
3. Make the game-day sim easier to test and tune. The main loop is one function with many coupled constants.
4. Do not change the public `GameSimulationResult` contract in a way that breaks stored box scores, UI or shared leagues without a schema step.

---

## 2. How a game runs today

`simulateGame(homeTeam, awayTeam, homeRoster, awayRoster, totalPossessions?, shotRatingCoefficient?, balancedPossessionAllocation?, rotationMode?)` runs one possession loop until the real game clock (4 × 12:00 + 5:00 overtimes) ends. All state is local variables in that function.

Order of work inside each possession (`simulateGame.ts`):

| Step | Lines (approx.) | What happens |
|---|---|---|
| Lineup | 1380-1510 | `selectActiveLineup` (fast precomputed cache, slow fallback after foul-outs), incremental unit changes every 4 possessions, closing unit in the last 35 s, garbage-time unit. |
| Minutes/fatigue | 1555-1575 | On-court players gain minutes and fatigue by possession length; bench recovers. |
| Handler | 1577-1610 | Weighted pick: ball handling 0.35, passing 0.45, `scoringGravity` 0.20. Heliocentric raises the top scorer's weight and stamina cost. |
| Primary defender | 1612-1620 | Weighted pick: perimeter defense 0.6, steals 0.4. |
| Fouls | 1640-1760 | Intentional foul (late, close), reach-in (6%... `REACH_FOUL_PROB = 0.11`, bonus FTs in penalty), offensive foul (`OFFENSIVE_FOUL_PROB = 0.012`, turnover + personal foul). |
| Turnover/steal | 1830-1870 | `BASE_TURNOVER_PROB = 0.113`, adjusted by steal vs handle rating, pace risk, scheme pressure, blitz-vs-heliocentric. 62% of turnovers are steals. |
| Pass | 1872-1896 | Handler passes with probability from passing skill, `scoringGravity`, style pass scale; target chosen by `scoringGravity^3.2`. |
| Matchup defender | 1898-1930 | PnR and Switch hunt weak defenders; otherwise position match (or defenseIQ weighted fallback). |
| Shot zone | 1932-1950, `chooseShotZone` 731-771 | Weighted pick from the shooter's four zone ratings (`^1.8` to `^2.2`, plus vertical/strength for inside/close), multiplied by team `threeWMult`/`insideWMult`, defense `funnelThree`/`funnelInside`, `THREE_VOLUME_SCALE = 2.05`. Heave forces a three; late and down 3+ hunts threes; late and down 1-2 prefers twos. |
| Make probability | 1971-1998, `baseMakeProbability` 778-834 | See formula below. |
| Shooting foul | 2003-2060 | Zone-only probability (`FOUL_PROB_PAINT = 0.158`, `FOUL_PROB_PERIMETER = 0.052`); and-1 chance scales with `makeProb`. |
| Block | 2065-2092 | Non-threes only. Blocker chosen from the five by blocks/vertical (`^2.6`); block chance uses only the blocker's blocks rating (no shooter, zone, or context). |
| Make/miss | 2094-2240 | On a miss: rebound (`resolveRebound`), and on an offensive rebound an immediate putback attempt. |

### 2.1 Make probability today

```
offEff = effectiveRating(shooter zone rating, offenseIQ, fatigue)
defEff = effectiveRating(defender zone base (zone-weighted), defenseIQ,
                         defender fatigue + 22 if 5+ fouls)
diff   = (offEff - defEff) * 0.0045

p0 = 0.645 (inside) | 0.537 (close) | 0.467 (mid) | 0.348 (three)
base = clamp(p0 + diff, 0.18, 0.78)

raw  = clamp( heaveMult(0.55 or 1) * base
              * (1 + catchShootBonus)                 // 0..2% for a pass
              * offPlan.makeMult                      // style fit, pace, IQ, PnR, Helio, chemistry
              * defPlan.makeMod(zone)                 // paint/perimeter dial + named scheme
              * matchupMod                            // scheme counters (switch vs motion, blitz, zone IQ, PnR IQ)
              * (1 + homeCourtEdge),                  // 0..2%
              0.05, 0.92 )

makeProb = clamp(raw + clamp(-0.003 * teamLuck, -0.05, 0.05), 0.05, 0.92)
```

### 2.2 What context exists today, and what does not

| Context | Used now? | Where |
|---|---|---|
| Shooter zone skill, offense IQ, fatigue | Yes | `baseMakeProbability` |
| Primary defender zone defense, defense IQ, fatigue, foul trouble | Yes | `baseMakeProbability` |
| Zone help defense (zone scheme only) | Partial | `zoneLineupAvgDef` blends 50% toward lineup average |
| Pass that led to the shot | Tiny only | `CATCH_SHOOT_BONUS`: +0.8% to +2% make probability, scaled by passer passing |
| Team scheme/style, chemistry, home court | Yes (flat multipliers) | `offPlan.makeMult`, `defPlan.makeMod`, `matchupMod` |
| Shot type (transition, catch-and-shoot, pull-up, post, putback, drive) | No | The only type hints are zone and heave |
| Transition vs half-court | No | Steals/rebounds start the next possession with no fast-break state |
| Shot clock pressure | Only for shot selection | Trailing/need-three rules change the zone, not the difficulty |
| Contest level beyond the primary defender | No | No closeout, no help rotation, no open-look or heavily-contested states |
| Pass count / ball movement | No | One pass roll per possession; a pass never changes the zone choice |
| Mismatch quality | Indirect only | It changes *who* is the matchup defender, not how the shot is created |
| Rebound context | Only team-level multiplier | No location effect (long threes vs rim shots), no tip-outs |
| Putback context | Minimal | Always an `inside` shot with a big defender picked by position; no foul, no quality input |
| Blocks | Partial | Independent of shot type, contest and shooter; no block on threes (correct) |

### 2.3 Current strengths to keep

- Real game clock with possession lengths, late-game clock rules, buzzer heaves, two-for-one, timeouts, garbage time, clutch units.
- Lineup selection is cached and tuned (rotation minutes, fatigue, foul trouble, closing unit).
- Every rating family has a measured effect (`tests/attributeImpact.test.ts`).
- Deterministic under `withSeededRandom`; pure engine; box-score invariants are tested.
- Diagnostics exist and are cheap enough for loops: `analyze:engine`, `analyze:styles`, `analyze:blowouts` (overview/league/paired/season/levers/isolate), `verify:engine`.

### 2.4 Weak points found in this pass

1. **The make-probability model is a flat product of team multipliers.** Chemistry, pace fit, IQ, style fit, PnR fit, heliocentric, scheme effects and the pass bonus all collapse into three multipliers. It is hard to see what is context and what is talent, and easy to double-count.
2. **Shot selection and shot conversion are almost independent.** A pass, a mismatch or a broken play changes *who* shoots, almost never *what kind of shot* it is or *how open* it is. So assists do not create better shots, and a good creator's main value (creating quality) is not modeled.
3. **Scheme counters are flat make-probability terms**, not changes in the shot context. Example: Zone concedes threes through `funnelThree` (zone choice) and has make modifiers; Blitz forces turnovers and gives up inside shots; but none of these interact with the new quality layer (e.g. a scrambling defense after a trap should give up an open look).
4. **The possession loop is monolithic.** `simulateGame` mixes clock, lineups, fouls, shots, rebounds, play-by-play, injuries, plus nested helper closures (`addPoints`, `shootFreeThrows`, `subOutFouledDefender`, `updateUnit`, `closingUnit`). Each new contextual rule adds another branch there.
5. **Several outcomes are disconnected:** blocks do not depend on shot quality or shooter; shooting fouls do not depend on contest; offensive rebounds do not depend on shot zone; putbacks bypass fouls and blocks.
6. **Team-level luck only.** `SHOT_LUCK_PULL` is one running number per team; there is no separation of player shot-making luck, defense variance, or "hot hand" beyond the team pull.

---

## 3. Where contextual shot quality can slot in

Small, low-risk path first. Add one pure function and feed it from the existing context; do not redesign the loop yet.

### 3.1 Proposed `ShotContext` and `shotQuality`

New module `src/engine/shotQuality.ts` (no imports from `simulateGame.ts`):

```ts
export type ShotType =
  | 'heave' | 'putback' | 'transition' | 'rim-drive'
  | 'catch-and-shoot' | 'pull-up' | 'post' | 'mid-range' | 'spot-up';

export interface ShotContext {
  zone: ShotZone;
  type: ShotType;
  shooter: Player;
  defender: Player;            // primary matchup defender
  defenderFouls: number;
  passer: Player | null;
  offensePlan: Pick<TeamPlan, 'offStyle' | 'avgOffIQ' | 'avgPassing' | 'helioConc'>;
  defensePlan: Pick<TeamPlan, 'defStyle' | 'zoneBlend' | 'avgDefIQ' | 'perimDefFit' | 'switchVersatility'>;
  helpDefender: Player | null; // best interior/help defender on court
  passCount: number;           // 0, 1, 2+ in this possession
  mismatch: number;            // attacker rating minus matchup defender rating, -20..20
  closeout: number;            // time/space pressure from scheme + defender speed, -1..1
  clockPressure: number;       // 0 (early) .. 1 (last 4 s)
  transition: boolean;         // live-ball turnover or defensive rebound push
  homeEdge: number;
  luck: number;
}

export interface ShotQuality {
  quality: number;             // 0..1 (0.5 = league average look)
  expectedMake: number;        // quality-derived make probability for a league-average shooter
  tags: string[];              // 'open', 'contested', 'fast-break', 'second-chance', ... (diagnostics/PBP)
}

export function judgeShot(ctx: ShotContext): ShotQuality;
export function shotQualityModifier(q: ShotQuality): number; // centered around 0
```

- `judgeShot` is pure and testable on its own. It produces a **centered** result: average context = `quality 0.5`, `modifier 0`.
- `shotQualityModifier` returns a small make-probability shift (proposal: ±0.06 max, typical ±0.01-0.03), *not* a re-scaled baseline. That keeps league averages stable while redistributing makes between good and bad looks.
- Add optional diagnostics only under a `debugShotContext` flag (or a separate collector) so the game loop stays allocation-free when the flag is off.

### 3.2 Slot points in the current loop

| What to add | Where it slots in | Notes |
|---|---|---|
| Shot type and pass count | After the pass roll (line ~1896), before `chooseShotZone` | Track `passCount` in the possession; a second pass roll can be added later. Type starts as `catch-and-shoot` if `passer`, `pull-up` if no pass and not driving, `heave`, `putback` for the separate putback path. |
| Context-aware zone choice | `chooseShotZone` (line 731) | Add an optional context arg: transition raises inside/close, a mismatch raises rim attacks, late clock flattens the weights toward threes, good-passing teams with a passer shift toward threes and rim. Keep the current 4 weights as the base. |
| Help defender and contest | Compute once per possession in `baseMakeProbability` or before it | Help defender = highest `interiorDefense`/`blocks`/`defenseIQ` among `defLineup`; help strength scales with zone (rim help big, three help small), scheme (drop helps rim, zone helps paint, blitz leaves help short), and how far the ball moved (passCount). |
| Closeout and mismatch | At the same point | Mismatch = attacker's shooting rating for the zone vs matchup defender; closeout = defender's speed vs handler's ball handling plus whether the pass came from the weak side. |
| Clock pressure | Already computed (`secondsLeft`, period clock, `poss`) | Pass a 0..1 value into `judgeShot`; makes late-clock forced shots lower quality instead of only changing the zone. |
| Fold in existing flat terms | Replace `CATCH_SHOOT_BONUS`, and the style/`matchupMod` parts that are really context | Keep `makeMult` for team efficiency talent; move pass, scheme counter and mismatch quality pieces into `judgeShot` one at a time, measured against the baseline. |
| Shooting foul | Lines 2003-2010 | Make foul chance depend on contest: more fouls on contested drives and close-range shots, fewer on open jumpers. Keep the league total near today's 19-20 PF. |
| Block | Lines 2065-2092 | Block chance scales with low quality (forced/contested shots) and shot type (rim attacks, not floaters/pull-ups); keep blocks near 5.1/game. |
| Rebound | `resolveRebound` | Add zone effect to offensive rebound share: long threes produce fewer offensive boards (`offRebMult`), inside/close slightly more; putbacks use the same quality function and can draw fouls later. |
| Transition state | At the top of the loop | One boolean/enum carried from the previous possession: live-ball steal or defensive rebound within ~4 s starts a transition possession; transition raises shot quality only if the opponent's transition defense is weak (use existing `transitionDefAdj` idea). |
| Play-by-play | Make/miss/foul lines | Add optional tag text ("open three", "fast-break dunk", "contested layup") only when the quality is far from 0.5, to avoid bloating text. |

### 3.3 Expected effect on balance

- `shotQualityModifier` is centered, so league FG% should move only slightly. Good offensive teams and good creators gain a little (they generate more `open` and `transition` looks); poor shot selectors and broken plays lose a little. Blowout rate may move, so re-run `analyze:blowouts` (overview + paired) and `analyze:engine` before keeping it.
- Hard gates: points 114-116, FG% 45.5-47.5, 3PA 35-38, FTA 23-25, PF 19-21, blocks 4.5-5.5, home wins ~52%, stronger-team wins ~62-64%, blowouts ≤ ~25%, close ≥ ~19%, OT ~4%, scheme margins in `analyze:engine` within ±1.5 pts.
- Add diagnostics for the new layer: shot quality distribution (mean, P10/P50/P90), FG% by quality bucket, FG% by shot type, share of assisted/open looks per scheme. Without this, the layer is hard to tune.

---

## 4. Do we need a full game-day redesign?

Not to add basic contextual shot quality. The minimal path above fits in the current loop if it is kept small.

But the current loop has structural problems that will slow down anything bigger (transition, pass chains, scheme counters as context, richer box scores, possession-level UI):

- One ~1,000-line function owns clock, lineups, fatigue, fouls, shots, rebounds, play-by-play, injuries.
- Pure helpers are nested closures over shared local state (`addPoints`, `shootFreeThrows`, `subOutFouledDefender`).
- New context needs new per-possession state (pass count, transition flag, help defender, clock pressure, shot type) that has nowhere clean to live.
- Tuning means editing constants inside a dense block and running 4-minute checks.

So the recommendation is a **staged redesign**: first a no-behavior-change extraction into small pure modules, then add the quality layer on top. This keeps the game shippable at every step.

### 4.1 Target module layout

Replace the single file with `src/engine/simulation/` (simulateGame.ts stays as the public entry and re-exports):

| Module | Responsibility | Purity |
|---|---|---|
| `types.ts` | `ShotZone`, `ShotContext`, `ShotType`, `ShotQuality`, internal `PossessionEvent`, result types | Pure types |
| `plans.ts` | `buildTeamPlan`, `TeamPlan`, `schemeValue`, `starFactor` (moved from simulateGame) | Pure: team + profiles -> plan |
| `lineups.ts` | `buildLineupPrep`, `selectActiveLineup`, `updateUnit`, `closingUnit`, `withInjuryReplacementTargets`, fatigue/minutes helpers | Pure: roster + box state -> unit |
| `shotQuality.ts` | `judgeShot`, `shotQualityModifier`, `chooseShotType` | Pure: context -> quality |
| `shot.ts` | `chooseShotZone`, `baseMakeProbability`, `resolveShot` (foul check, block, make/miss, putback) | Pure: context + random -> events |
| `rebounds.ts` | `resolveRebound`, team rebounds, FT rebounds | Pure |
| `possession.ts` | One full possession: handler, defender, fouls, turnover, pass chain, shot, rebound -> events + deltas | Pure: state -> new state + events |
| `clock.ts` | Period/OT clock, late-game rules, timeouts, possession length sampling | Pure |
| `game.ts` | Orchestrator: loop over possessions, box scores, injuries, play-by-play assembly | Local mutable state only |
| `simulateGame.ts` | Public exports, keeps the existing function signature | Entry |

Key contracts:

- A possession resolver returns a small, allocation-light result: ended-by (`make`, `miss`, `turnover`, `foul`, `timeout`), points, events, and box-stat deltas. The orchestrator applies deltas and decides clock/lineup transitions.
- Randomness stays `Math.random()` (seeded only in scripts/tests via `withSeededRandom`). Do not change the draw order in Stage 1, so seeded snapshots stay identical.
- Performance: precompute plans, roster indices, lineups and fatigue rates once per game (already done); avoid objects per possession in the hot path or reuse scratch arrays like today's `pickWeights`.

### 4.2 Staged plan

**Stage 0 — Baseline and instrument (no behavior change)**
- Record a baseline: `verify:engine`, `analyze:engine`, `analyze:styles --paired-only`, `analyze:blowouts --section=overview,paired`, unit tests.
- Add a diagnostics script `scripts/analyzeShots.ts` (seeded) that runs fresh games and reports: zone mix, make% by zone, points by zone, assisted share, fouls/blocks/rebounds per game, and (once Stage 2 lands) use it as the main tuning loop. Today it can only report what exists; it defines the target table.
- Add a seeded "golden game" regression test (e.g. 3 seeded games hashed from `GameSimulationResult`) to prove Stage 1 changes nothing.
- Exit: all checks pass, baseline documented.

**Stage 1 — Extract modules with zero behavior change**
- Move `TeamPlan`, plans, lineups, clock, rebounds, shot resolution out of `simulateGame.ts` into `src/engine/simulation/` **without changing logic or random draw order**.
- `simulateGame.ts` delegates and keeps its signature and exports.
- Add unit tests for pure pieces (`judge` not yet; plans/lineups/clock ready).
- Exit: golden test byte-identical, `npm test`, `tsc`, `lint`, `verify:engine` time not worse (~4 min).

**Stage 2 — Contextual shot quality (the main feature)**
- Add `shotQuality.ts` and `ShotContext` (passer, mismatch, help defender, closeout, clock pressure, shot type, transition placeholder = false).
- Track pass count; allow a second pass roll with a style-dependent chance (Motion higher, heliocentric lower) so ball movement has a quality effect. If a second pass is added, it changes turnover/assist behavior — tune and gate it separately.
- Add context-aware zone selection (optional multipliers, no change when context is neutral).
- Fold `CATCH_SHOOT_BONUS` into quality.
- Center the modifier and tune with `analyzeShots`, `analyzeBlowouts`, `analyze:engine`.
- Add play-by-play tags for extreme quality only.
- Exit: balance gates in §3.3; `verify:engine`, unit tests (new pure tests for `judgeShot`: average context = 0 modifier, open > contested, transition > half-court, heave lowest).

**Stage 3 — Let context touch the other outcomes**
- Shooting fouls, blocks, offensive-rebound share, putback quality/fouls (and putback can be three? no, keep 2).
- Optional: show context in play-by-play for replay text only, not box scores yet.
- Exit: fouls 19-21, blocks 4.5-5.5, rebounds 42-44, FG% and points gates hold; style margins unchanged.

**Stage 4 — Transition and scheme-as-context**
- Carry a transition flag from live-ball turnovers and long defensive rebounds; validate with `analyzeShots` (share of transition possessions, eFG% by type).
- Move scheme counters (Zone help, Blitz scramble, Switch switching, Drop rim protection) from flat make modifiers into context terms where they belong, one scheme at a time, keeping `analyze:engine` margins within ±1.5 pts and `analyze:styles` paired checks in range.
- Add loose-ball fouls and rebound tip-outs as small outcome additions (optional; keep rates tiny).
- Exit: full diagnostics pass; no scheme gets a free buff (check all four offense and four defense rows).

**Stage 5 — Optional visible stats and schema**
- If we want new box-score stats (points in paint, fast-break points, second-chance points, contested attempts), add them as optional `PlayerBoxScore` / `GameSimulationResult` fields, bump `CURRENT_SCHEMA_VERSION` (28) if stored, add a migration, and add root-level cloud mapping only for root fields. Nested box scores travel in `boxScoreStore`; check `tests/storageMigrations.test.ts` and `cloudState.ts` rules.
- UI: box score / game log columns only if the user wants them.

### 4.3 Risks and mitigations

| Risk | Mitigation |
|---|---|
| Balance drifts (FG%, blowouts, scheme fairness) | Centered quality modifier; gate every stage on the existing diagnostics; keep old constants visible and remove them one at a time with a measured delta. |
| Seed/golden test breaks in Stage 1 | Keep random draw order identical; if a move reorders a `Math.random()` call, fix the order, not the test. |
| Sim gets slower | Hot path stays synchronous with scratch arrays; measure `verify:engine` wall time before/after (currently ~4 min); don't add allocations inside the possession loop. |
| Shared-league replays differ across app versions | `simulateGame` is server/client shared. Version the sim (`SIM_VERSION`) in league state or docs if behavior changes are shipped mid-season; at minimum, note it in `HANDOFF.md` and redeploy `league-clock` after tuning changes. |
| Too many new stats break old saves | Optional fields only; never make stored fields required; validate in `backupValidation.ts`. |
| Scope creep | Stage 2 is shippable on its own. Stages 4-5 are optional follow-ups. |

### 4.4 Decisions needed before Stage 1

1. Is a zero-behavior-change extraction (Stage 1) acceptable as a big diff with no new features? (Recommended: yes, it makes Stage 2-4 much cheaper.)
2. Should shot quality be internal only, or visible on the box score / play-by-play?
3. Should we add a second pass roll per possession (more ball movement and assist variety) in Stage 2, given it changes turnover/assist distribution?
4. Keep `simulateGame`'s current 8-parameter signature, or introduce an options object while keeping the old call sites working?
5. If sim behavior changes while shared leagues are live, do we gate it by a sim version per league, or apply it to all leagues at once? (Recommended: apply at once and redeploy the clock; the snapshot is shared, so a mixed-version season would be inconsistent.)

---

## 5. Quick reference: files and checks

- Sim: `src/engine/simulateGame.ts`; plans: `src/engine/teamStyle.ts`; rotations: `src/engine/rotation.ts`; chemistry: `src/engine/morale.ts`; playoff rotation: `src/engine/playoffCoaching.ts`.
- Tests: `tests/simulateGame.test.ts` (invariants, seeded determinism, play-by-play, foul-outs, injury), `tests/attributeImpact.test.ts`, `tests/rotationBudget.test.ts`.
- Diagnostics: `npm run analyze:engine`, `npm run analyze:styles --paired-only`, `npm run analyze:styles`, `npx tsx scripts/analyzeBlowouts.ts --section=overview`, `--section=paired`, `--section=season`, `--section=levers`, `npm run verify:engine`.
- Current baseline after the chain-of-events model (2027-01-01, `scripts/analyzeRealism.ts --seasons=3`): 83 inside tolerance, 1 out (regular Off rating, a pace-formula target mismatch), 2 not measured; 114.8 PPG, 47.2% FG, 55.0% home wins, 23.4% close, 24.5% blowouts, 4.0% OT; `verify:engine` seasons 113.5-114.4 PPG, 46.8-47.5% FG; details in `HANDOFF.md` §5.
