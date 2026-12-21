import { runCpuRosterManagement } from '../src/engine/cpuAI';
import { generateFutureDraftPicks } from '../src/engine/draft';
import { generateBellCurveLeague } from '../src/engine/generateLeague';
import { estimateFreeAgentSalary, getSalaryFloor, getTeamPayroll } from '../src/engine/gmActions';
import { simulateLeagueDay } from '../src/engine/leagueDay';
import {
  autoCompleteOffseason,
  beginOffseason,
  isRegularSeasonComplete,
} from '../src/engine/offseason';
import { generateSeasonSchedule } from '../src/engine/schedule';
import { LeagueSnapshot, Player } from '../src/engine/types';

function createTestSnapshot(): LeagueSnapshot {
  const generated = generateBellCurveLeague(30, 15, 50);
  const ai = runCpuRosterManagement(
    generated.teams.map((t) => ({ ...t, ownerUserId: null })),
    generated.players,
    140_000_000,
    '__none__'
  );
  return {
    league: {
      id: 'diag-league',
      name: 'Diag',
      seasonYear: 2026,
      currentGameDay: 1,
      nextSimTimestamp: new Date().toISOString(),
      simIntervalHours: 24,
      salaryCap: 140_000_000,
    },
    teams: ai.teams.map((t) => ({ ...t, ownerUserId: null })),
    players: ai.players,
    schedule: generateSeasonSchedule(ai.teams, 82),
    futurePicks: generateFutureDraftPicks(ai.teams, 2026, 3),
    userTeamId: ai.teams[0].id,
    lastSyncedAt: new Date().toISOString(),
    history: [],
  };
}

function report(snap: LeagueSnapshot, label: string) {
  const cap = snap.league.salaryCap;
  const floor = getSalaryFloor(cap);
  const pay = snap.teams.map((t) => getTeamPayroll(t.id, snap.players, snap.teams));
  pay.sort((a, b) => a - b);
  const below = pay.filter((p) => p < floor * 0.85).length;
  const median = pay[Math.floor(pay.length / 2)];
  const rosterSizes = snap.teams.map((t) => snap.players.filter((p) => p.teamId === t.id).length);
  rosterSizes.sort((a, b) => a - b);
  const faCount = snap.players.filter((p) => p.teamId === null).length;

  // Contract discount: rostered players' salary vs OVR market estimate
  const rostered = snap.players.filter((p) => p.teamId !== null && p.contract.annualSalary > 0);
  const discounts = rostered.map((p: Player) => {
    const market = estimateFreeAgentSalary(p, cap / 140_000_000);
    return { ratio: p.contract.annualSalary / market, ovr: p.ratings.overall, age: p.age, yrs: p.contract.yearsRemaining };
  });
  discounts.sort((a, b) => a.ratio - b.ratio);
  const avgRatio = discounts.reduce((s, d) => s + d.ratio, 0) / discounts.length;
  const deepDiscount = discounts.filter((d) => d.ratio < 0.5).length;
  const sample = discounts.slice(0, 8).map((d) => `${d.ovr}OVR/${d.age}y/${d.yrs}y=${d.ratio.toFixed(2)}`).join(' ');

  console.log(
    `${label} cap=${(cap / 1e6).toFixed(0)}M floor=${(floor / 1e6).toFixed(0)}M ` +
      `payroll med=${(median / 1e6).toFixed(0)}M min=${(pay[0] / 1e6).toFixed(0)}M max=${(pay[pay.length - 1] / 1e6).toFixed(0)}M ` +
      `below85=${below}/30 rosterSz med=${rosterSizes[Math.floor(rosterSizes.length / 2)]} min=${rosterSizes[0]} max=${rosterSizes[rosterSizes.length - 1]} FA=${faCount} | salary/market avg=${avgRatio.toFixed(2)} deepDisc=${deepDiscount}/${discounts.length} | cheapest: ${sample}`
  );
}

function main() {
  let snap = createTestSnapshot();
  report(snap, '[gen ]');
  for (let s = 1; s <= 5; s++) {
    let guard = 0;
    while (!isRegularSeasonComplete(snap.schedule) && guard < 250) {
      snap = simulateLeagueDay(snap).snapshot;
      if (snap.league.currentGameDay % 10 === 0) {
        const ai = runCpuRosterManagement(snap.teams, snap.players, snap.league.salaryCap, '__none__');
        snap = { ...snap, teams: ai.teams, players: ai.players };
      }
      guard++;
    }
    report(snap, `[s${s} reg]`);
    snap = autoCompleteOffseason(beginOffseason(snap).snapshot);
    report(snap, `[s${s} off]`);
  }
}

main();
