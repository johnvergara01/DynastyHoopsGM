import { generateBellCurveLeague } from '../src/engine/generateLeague';
import { runCpuRosterManagement } from '../src/engine/cpuAI';
import { simulateGame } from '../src/engine/simulateGame';
import { profileForRotation, suggestedStrategy } from '../src/engine/teamStyle';
import { withSeededRandom } from './seededRandom';

const argPairings = Number(process.argv[2] ?? 12);
const argGames = Number(process.argv[3] ?? 30);
const argSeed = Number(process.argv[4] ?? 45122);
if (
  !Number.isInteger(argPairings) || argPairings < 1 || argPairings > 15 ||
  !Number.isInteger(argGames) || argGames < 1 || argGames > 1000 ||
  !Number.isInteger(argSeed)
) {
  throw new Error('Usage: tsx scripts/analyzeRotations.ts [pairings 1-15] [games 1-1000] [seed]');
}
const pairings = argPairings;
const games = argGames;

withSeededRandom(argSeed, () => {
  const gen = generateBellCurveLeague(30, 14, 50);
  const cpu = runCpuRosterManagement(gen.teams, gen.players, 140_000_000, '__none__');
  const modes = ['possession', 'window', 'incremental'] as const;
  const totals = Object.fromEntries(modes.map((m) => [m, { games: 0, close: 0, blow: 0, error: 0, fatigue: 0 }])) as
    Record<typeof modes[number], { games: number; close: number; blow: number; error: number; fatigue: number }>;
  const differences: number[] = [];
  console.log(`Rotation audit: ${pairings} pairings x ${games} games, seed ${argSeed}`);
  for (let r = 0; r < pairings; r++) {
    const home = cpu.teams[r * 2], away = cpu.teams[r * 2 + 1];
    const hr = cpu.players.filter((p) => p.teamId === home.id);
    const ar = cpu.players.filter((p) => p.teamId === away.id);
    const base = suggestedStrategy(profileForRotation(hr));
    const matchup = suggestedStrategy(profileForRotation(hr), { profile: profileForRotation(ar), strategy: away.strategy });
    let baseMargin = 0, matchupMargin = 0;
    for (let g = 0; g < games; g++) {
      const seed = r * 10000 + g + 100;
      for (const mode of modes) {
        const result = withSeededRandom(seed, () => simulateGame(home, away, hr, ar, undefined, undefined, true, mode));
        const t = totals[mode]; t.games++;
        const margin = Math.abs(result.homeScore - result.awayScore);
        if (margin <= 5) t.close++;
        if (margin >= 20) t.blow++;
        for (const p of [...hr, ...ar]) {
          const box = result.boxScores[p.id];
          t.error += Math.abs(box.minutes - p.rotationMinutes);
          if (p.rotationMinutes > 0) t.fatigue += box.fatigueEnd;
        }
      }
      // Use a single game for each arm.
      const margin = (strategy: typeof base) => withSeededRandom(seed, () => {
        const result = simulateGame({ ...home, strategy }, away, hr, ar);
        return result.homeScore - result.awayScore;
      });
      baseMargin += margin(base);
      matchupMargin += margin(matchup);
    }
    differences.push((matchupMargin - baseMargin) / games);
  }
  for (const mode of modes) {
    const t = totals[mode];
    console.log(mode, { games: t.games, closePct: (100 * t.close / t.games).toFixed(1),
      blowPct: (100 * t.blow / t.games).toFixed(1), minuteErrorPerGame: (t.error / t.games).toFixed(1),
      rotationFatigueSumPerGame: (t.fatigue / t.games).toFixed(1) });
  }
  const mean = differences.reduce((a, b) => a + b, 0) / differences.length;
  const se = Math.sqrt(differences.reduce((s, x) => s + (x - mean) ** 2, 0) / (differences.length - 1) / differences.length);
  console.log('Opponent recommendation minus roster-only margin per game', mean.toFixed(2), 'roster SE', se.toFixed(2));
});
