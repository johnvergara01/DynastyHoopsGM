/**
 * Real 2024-25 NBA style benchmarks, used by scripts/analyzeStyleRealism.ts.
 *
 * All values are DELTAS between a style and the all-style / league mean, so
 * the game's own 2025-26 baseline stays the reference. Sources (2024-25
 * regular season):
 *  - Team totals / pace / ratings / rebound / turnover rates: Basketball-
 *    Reference team pages and the 2024-25 season summary
 *    (https://www.basketball-reference.com/leagues/NBA_2025.html).
 *  - 3PA shot share: NBA.com (https://www.nba.com/news/5-standout-stats-2024-25-season);
 *    league average 42.1% of shots from three (BOS 53.6%, CHI 45.7%, GSW 46.9%,
 *    DEN 35.6%, IND 40.1%, LAC 38.7%, DAL 38.9%).
 *  - AST/FGM: derived from AST and FGM on Basketball-Reference (GSW 71.3%,
 *    DEN 68.3%, IND 67.0%, CHI 67.4%, LAC 60.6%, DAL 60.1%).
 *  - Turnovers / offensive rebounds / free-throw rate: Basketball-Reference
 *    (CHI 12.7% TOV, 22.3% OREB, .214 FTA/FGA; IND 21.3% OREB; GSW 27.3% OREB;
 *    DEN 26.7% OREB; LAC 13.4% TOV, 60.6% AST/FGM).
 *  - Play-type shares and points per play: NBA.com / Synergy public tables
 *    copied at github.com/gabriel1200/site_Data (2024/playtype/*.csv):
 *    GSW cut 10.5%, off-screen 9.8%, handoff 4.9%; DEN cut 8.9%, handoff 6.4%;
 *    IND PnR ball handler 18.1%, roll man 7.0% (1.34 PPP); CHI 19.4% / 7.9%;
 *    LAC isolation 12.0%; DAL isolation 10.5%.
 *  - Zone defense: Second Spectrum tracking via The F5
 *    (https://thef5.substack.com/p/zone-defense): 2024-25 regular season
 *    league Offensive Rating was 112.7 vs zone and 112.1 vs man in the
 *    half-court, so zone is roughly neutral, slightly worse than man.
 *  - Blitz / trap: NBA.com storylines (Pistons went from 4% to 15% of ball
 *    screens blitzed; league blitz rates 4-15%), Brew Hoop / hoopbrief:
 *    blitzes rarely force turnovers, and good short-roll passers beat them
 *    (1.15+ PPP); the paint and roll man are left open.
 *  - Drop: Second Spectrum via lowmanhelp / NBA.com: Gobert allowed 0.901 PPP
 *    as the screener's defender in drop (6th best), Jokic 1.02 PPP (68th of
 *    78), so drop depends on the rim protector and concedes pull-up threes.
 *  - Switch: NBA.com / Miami Heat notebook: switching 52 times vs Boston held
 *    Boston to its third-lowest shot quality; SB Nation (2024-10-22) found
 *    heavily targeted defenders held up about league average, so mismatch
 *    hunting is modest; switching costs defensive rebounds.
 *
 * Each metric entry is [lowDelta, highDelta]; 'info' rows are measured but
 * not enforced because real-life style differences are tiny or noisy.
 *
 * AST/FGM targets are centered: the real examples (CHI/BOS, GSW/DEN, IND,
 * LAC/DAL) all sit above or below the 2024-25 league average by +1.9 points
 * on average, while the sim's style deltas are measured against the mean of
 * its four exhaustive styles and must sum to zero across the four styles.
 * Subtracting that +1.9 offset gives relative deltas from the real data.
 */
import type { DefStyleKey, OffStyleKey, PlayType } from '../src/engine/simulation/playTypes';

export type StyleMetricKey =
  | 'pace'
  | 'ortg'
  | 'threeAr'
  | 'threePct'
  | 'astPct'
  | 'ast'
  | 'tovPct'
  | 'orbPct'
  | 'ftaRate'
  | 'paintShare'
  | 'paintFgPct'
  | 'transitionShare'
  | 'transitionPts'
  | 'topFgaShare'
  | 'oppThreeAr'
  | 'oppThreePct'
  | 'oppAstPct'
  | 'oppTovPct'
  | 'oppOrbPct'
  | 'oppPaintShare'
  | 'oppPaintFgPct'
  | 'oppOrtg'
  | 'oppTransitionShare';

export const STYLE_METRIC_LABELS: Record<StyleMetricKey, string> = {
  pace: 'Pace (poss/48)',
  ortg: 'Off rating',
  threeAr: '3PA share %',
  threePct: '3P%',
  astPct: 'AST/FGM %',
  ast: 'AST/g',
  tovPct: 'TOV%',
  orbPct: 'ORB%',
  ftaRate: 'FTA/100 FGA',
  paintShare: 'Paint shot share %',
  paintFgPct: 'Paint FG%',
  transitionShare: 'Transition play share %',
  transitionPts: 'Transition pts/g',
  topFgaShare: 'Top-scorer FGA share %',
  oppThreeAr: 'Opp 3PA share %',
  oppThreePct: 'Opp 3P%',
  oppAstPct: 'Opp AST/FGM %',
  oppTovPct: 'Opp TOV%',
  oppOrbPct: 'Opp ORB%',
  oppPaintShare: 'Opp paint share %',
  oppPaintFgPct: 'Opp paint FG%',
  oppOrtg: 'Opp off rating',
  oppTransitionShare: 'Opp transition share %',
};

export type StyleTargetMap = Partial<Record<StyleMetricKey, [number, number]>>;

/** Offense-style deltas versus the mean of the four offense styles. */
export const OFF_STYLE_DELTAS: Record<OffStyleKey, StyleTargetMap> = {
  'pace-space': {
    pace: [2.0, 5.0],
    threeAr: [5.0, 11.0],
    astPct: [-3.0, 1.0],
    tovPct: [-0.2, 1.0],
    orbPct: [-2.5, 0.5],
    transitionShare: [0.5, 3.5],
    ortg: [-1.5, 1.5],
  },
  motion: {
    pace: [-1.0, 1.0],
    // Golden State (+4.8) and Denver (-6.5) straddle the league average, so
    // motion is not a 3-point-volume style by itself.
    threeAr: [-1.5, 4.0],
    astPct: [2.5, 6.5],
    ast: [1.3, 3.7],
    tovPct: [-0.9, 0.3],
    orbPct: [0.5, 2.5],
    ortg: [-1.5, 1.5],
  },
  pnr: {
    pace: [0.0, 2.0],
    threeAr: [-2.0, 1.0],
    astPct: [-0.5, 2.5],
    orbPct: [-3.2, -0.8],
    tovPct: [-1.0, 0.0],
    ortg: [-1.5, 1.5],
  },
  heliocentric: {
    // LAC 97.5 (-1.4) and DAL 99.4 (+0.4) around the 2024-25 league average.
    pace: [-2.5, 0.0],
    threeAr: [-4.5, -1.5],
    astPct: [-6.0, -3.5],
    ast: [-2.0, -0.5],
    tovPct: [0.0, 1.0],
    orbPct: [-1.5, 0.5],
    topFgaShare: [1.5, 4.5],
    ortg: [-1.5, 1.5],
  },
};

/** Play-type share deltas versus the mean style (percentage points). */
export const OFF_PLAY_SHARE_DELTAS: Record<
  OffStyleKey,
  Partial<Record<PlayType, [number, number]>>
> = {
  'pace-space': {
    transition: [0.5, 3.5],
    spotUp: [1.5, 4.5],
    isolation: [-1.5, 0.0],
    postUp: [-1.0, 0.0],
  },
  motion: {
    cut: [2.5, 4.5],
    offScreen: [1.5, 4.5],
    handoff: [0.5, 2.0],
    isolation: [-2.5, -1.0],
  },
  pnr: {
    pnrBallHandler: [1.0, 3.0],
    pnrRollMan: [0.5, 2.0],
    offScreen: [-1.5, 0.0],
  },
  heliocentric: {
    isolation: [2.5, 5.5],
    cut: [-2.0, -0.5],
    offScreen: [-1.5, -0.3],
    handoff: [-1.2, 0.0],
  },
};

/** Defense-style deltas of the OPPONENT offense versus the mean of four defenses. */
export const DEF_STYLE_DELTAS: Record<DefStyleKey, StyleTargetMap> = {
  switch: {
    oppThreePct: [-2.0, -0.3],
    oppThreeAr: [-2.5, 0.5],
    oppPaintFgPct: [-1.5, 0.3],
    oppOrbPct: [0.5, 2.5],
    oppTovPct: [-0.3, 0.7],
    oppOrtg: [-1.2, 0.5],
  },
  drop: {
    oppThreeAr: [1.0, 4.0],
    oppThreePct: [0.5, 2.0],
    oppPaintShare: [-3.0, -0.3],
    oppPaintFgPct: [-2.0, 0.5],
    oppTovPct: [-0.8, 0.2],
    oppOrtg: [-1.0, 0.6],
  },
  blitz: {
    oppTovPct: [0.6, 2.2],
    oppPaintShare: [1.0, 4.0],
    oppPaintFgPct: [0.3, 2.5],
    oppThreeAr: [-2.0, 1.5],
    oppOrtg: [-0.5, 1.0],
  },
  zone: {
    oppThreeAr: [2.5, 6.5],
    oppPaintShare: [-4.0, -1.0],
    oppTovPct: [-0.8, 0.2],
    oppOrbPct: [0.5, 3.0],
    oppOrtg: [-0.3, 1.2],
  },
};
