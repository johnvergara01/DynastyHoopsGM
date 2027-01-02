/// <reference types="node" />
/**
 * Regression tests for two fixes:
 *  - Playoff injury replacements must not sign the same free agent twice in one
 *    day (two teams needing a replacement, one free agent left).
 *  - Free-agency news lines show the user's offer terms and why the player
 *    signed elsewhere / rejected the offer.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { bestRivalOffer, simulateFreeAgencyDay } from '../src/engine/freeAgency';
import {
  acceptsContractOffer,
  capScaleFor,
  getAcceptableSalary,
  getContractLengthPreference,
} from '../src/engine/gmActions';
import { simulateLeagueDay } from '../src/engine/leagueDay';
import { createPlayoffState } from '../src/engine/playoffs';
import type {
  LeagueSnapshot,
  Player,
  Position,
  Team,
} from '../src/engine/types';
import { makePlayer, makeSnapshotShell, makeTeam, withSeededRandom } from './helpers';

const POSITIONS: Position[] = ['PG', 'SG', 'SF', 'PF', 'C'];
const CAP = 140_000_000;

// ---------------------------------------------------------------------------
// Playoff injury replacements: one free agent, two teams in need
// ---------------------------------------------------------------------------

function playoffDoubleSignFixture(): { teams: Team[]; players: Player[] } {
  const teams: Team[] = [];
  const players: Player[] = [];

  const addTeam = (
    id: string,
    conference: 'East' | 'West',
    wins: number,
    size: number,
    opts: { salaryM?: number; injured?: boolean } = {}
  ) => {
    const team = makeTeam(id, {
      conference,
      wins,
      losses: 82 - wins,
      city: id,
      name: 'Club',
    });
    teams.push(team);
    const roster: Player[] = [];
    for (let i = 0; i < size; i++) {
      const pid = `${id}-p${i + 1}`;
      const injured = Boolean(opts.injured) && i === 0;
      const p = makePlayer({
        id: pid,
        teamId: id,
        pos: POSITIONS[i % POSITIONS.length],
        ovr: 77 - (i % 5),
        age: 27,
        salaryM: opts.salaryM ?? 10,
        years: 2,
        jersey: i + 1,
        injury: injured
          ? { description: 'Sore ankle', daysRemaining: 5, seasonEnding: false }
          : null,
      });
      // Legal rotation (sum 210) leaves room for an 8-minute injury signing.
      p.rotationMinutes = i < 5 ? 30 : i < 10 ? 12 : 0;
      players.push(p);
      roster.push(p);
    }
    team.startingLineupIds = roster
      .filter((p) => !p.injury)
      .slice(0, 5)
      .map((p) => p.id);
  };

  const eastWins = [70, 63, 56, 49, 42, 35, 28, 21];
  for (let i = 1; i <= 8; i++) {
    if (i === 1) {
      // User team: no injury, so it is never auto-filled.
      addTeam('E1', 'East', eastWins[i - 1], 15);
    } else if (i === 2 || i === 3) {
      // Two CPU teams with an open spot, an injured player and cap room.
      addTeam(`E${i}`, 'East', eastWins[i - 1], 14, { salaryM: 2.1, injured: true });
    } else {
      addTeam(`E${i}`, 'East', eastWins[i - 1], 15);
    }
  }
  for (let i = 1; i <= 8; i++) {
    addTeam(`W${i}`, 'West', 64 - i * 6, 15);
  }

  const fa = makePlayer({
    id: 'fa-only',
    teamId: null,
    ovr: 72,
    age: 27,
    salaryM: 0,
    years: 0,
  });
  return { teams, players: [...players, fa] };
}

test('playoff injury replacements: one free agent signs with only one team', () => {
  const { teams, players } = playoffDoubleSignFixture();
  const playoffs = createPlayoffState(teams, 2026);
  const shell = makeSnapshotShell(teams, players, { playoffs });
  const snap: LeagueSnapshot = {
    ...shell,
    userTeamId: 'E1',
    league: { ...shell.league, currentGameDay: 100 },
  };

  const out = withSeededRandom(11, () => simulateLeagueDay(snap, false));
  assert.equal(out.simulated, true);

  const fa = out.snapshot.players.find((p) => p.id === 'fa-only');
  assert.ok(fa);
  assert.ok(
    fa.teamId === 'E2' || fa.teamId === 'E3',
    `expected the free agent to sign with E2 or E3, got ${String(fa.teamId)}`
  );
  const signedTeamId = fa.teamId as string;
  const otherTeamId = signedTeamId === 'E2' ? 'E3' : 'E2';

  // The signing team has 15 players; the team left out keeps its 14.
  assert.equal(
    out.snapshot.players.filter((p) => p.teamId === signedTeamId).length,
    15
  );
  assert.equal(
    out.snapshot.players.filter((p) => p.teamId === otherTeamId).length,
    14
  );
  assert.equal(fa.rotationMinutes, 8);
  assert.equal(fa.contract.yearsRemaining, 1);

  // Exactly one injury-replacement news line, naming the team that kept him.
  const signer = out.snapshot.teams.find((t) => t.id === signedTeamId);
  assert.ok(signer);
  const newsLines = (out.snapshot.news ?? []).filter((n) =>
    n.text.includes('playoff injury replacement') && n.text.includes('fa-only')
  );
  assert.equal(newsLines.length, 1, newsLines.map((n) => n.text).join(' | '));
  assert.ok(
    newsLines[0].text.startsWith(`${signer.abbreviation} signs fa-only`),
    newsLines[0].text
  );

  // Input snapshot was not mutated.
  const inputFa = snap.players.find((p) => p.id === 'fa-only') as Player;
  assert.equal(inputFa.teamId, null);
});

test('playoff recovery restores a CPU player\'s rotation and skips a replacement when the injury heals', () => {
  const { teams, players } = playoffDoubleSignFixture();
  // Ironclad durability keeps today's simulated game from adding a new
  // injury that would legitimately trigger a replacement signing.
  for (const p of players) p.ratings = { ...p.ratings, durability: 99 };
  const e2p1 = players.find((p) => p.id === 'E2-p1') as Player;
  const e3p1 = players.find((p) => p.id === 'E3-p1') as Player;
  e2p1.injury = { description: 'Sore ankle', daysRemaining: 1, seasonEnding: false };
  e2p1.rotationMinutes = 0;
  e2p1.ratings = { ...e2p1.ratings, overall: 95 };
  e3p1.injury = null;
  const playoffs = createPlayoffState(teams, 2026);
  const shell = makeSnapshotShell(teams, players, { playoffs });
  const snap: LeagueSnapshot = {
    ...shell,
    userTeamId: 'E1',
    league: { ...shell.league, currentGameDay: 100 },
  };

  const out = withSeededRandom(11, () => simulateLeagueDay(snap, false));
  const after = out.snapshot.players.find((p) => p.id === 'E2-p1') as Player;
  assert.equal(after.injury, null);
  assert.equal(after.injuryReturnGames, 2);
  assert.ok(after.rotationMinutes > 0, 'recovered CPU player gets rotation minutes back');
  const fa = out.snapshot.players.find((p) => p.id === 'fa-only') as Player;
  assert.equal(fa.teamId, null, 'no replacement signing on the day the injury heals');
  assert.ok(
    !(out.snapshot.news ?? []).some((n) => n.text.includes('playoff injury replacement'))
  );
});

test('playoff injury replacements skip free agents who are themselves injured', () => {
  const { teams, players } = playoffDoubleSignFixture();
  const fa = players.find((p) => p.id === 'fa-only') as Player;
  fa.injury = { description: 'Hamstring Strain', daysRemaining: 10, seasonEnding: false };
  const playoffs = createPlayoffState(teams, 2026);
  const shell = makeSnapshotShell(teams, players, { playoffs });
  const snap: LeagueSnapshot = {
    ...shell,
    userTeamId: 'E1',
    league: { ...shell.league, currentGameDay: 100 },
  };

  const out = withSeededRandom(11, () => simulateLeagueDay(snap, false));
  assert.equal(out.snapshot.players.find((p) => p.id === 'fa-only')?.teamId, null);
  assert.ok(
    !(out.snapshot.news ?? []).some((n) => n.text.includes('playoff injury replacement'))
  );
});

// ---------------------------------------------------------------------------
// Free-agency news explanations
// ---------------------------------------------------------------------------

function makeFaSnapshot(
  rosterPlayers: Player[],
  cpuRosterSize: number
): LeagueSnapshot {
  const userTeam = makeTeam('ME', { city: 'My City', name: 'Mine' });
  const cpuTeam = makeTeam('CPU', { city: 'Cpu City', name: 'Club' });
  const players: Player[] = [...rosterPlayers];

  for (let i = 0; i < 5; i++) {
    players.push(
      makePlayer({
        id: `me-${i}`,
        teamId: 'ME',
        pos: POSITIONS[i % POSITIONS.length],
        ovr: 70,
        age: 27,
        salaryM: 2.1,
        years: 2,
      })
    );
  }
  for (let i = 0; i < cpuRosterSize; i++) {
    players.push(
      makePlayer({
        id: `cpu-${i}`,
        teamId: 'CPU',
        pos: POSITIONS[i % POSITIONS.length],
        ovr: 70,
        age: 27,
        salaryM: 2.1,
        years: 2,
      })
    );
  }

  return makeSnapshotShell([userTeam, cpuTeam], players, {
    userTeamId: 'ME',
    offseason: {
      seasonYear: 2026,
      phase: 'freeAgency',
      report: { risers: [], fallers: [], userTeam: [], retired: [], retiredCount: 0 },
      expiringPlayerIds: [],
      prospects: [],
      draftOrder: [],
      lottery: [],
      freeAgencyDay: 0,
      freeAgencyDays: 14,
      userOffers: [],
      news: [],
    },
  });
}

interface RivalScenario {
  snap: LeagueSnapshot;
  fa: Player;
  rival: { teamId: string; salary: number; years: number };
  ask: number;
  years: number;
}

/** Finds a free agent with a rival offer the player would accept on day 0. */
function findRivalScenario(cpuRosterSize: number): RivalScenario | null {
  const capScale = capScaleFor(CAP);
  for (let i = 0; i < 60; i++) {
    const fa = makePlayer({
      id: `fa-rival-${i}`,
      teamId: null,
      ovr: 83,
      age: 27,
      pot: 83,
      salaryM: 0,
      years: 0,
    });
    const snap = makeFaSnapshot([fa], cpuRosterSize);
    const rival = bestRivalOffer(snap, fa.id);
    if (!rival) continue;
    if (!acceptsContractOffer(fa, rival.salary, rival.years, capScale, 0)) continue;
    const pref = getContractLengthPreference(fa);
    const ask = getAcceptableSalary(fa, capScale, pref.preferredYears, 0);
    if (ask >= rival.salary) continue;
    if (!acceptsContractOffer(fa, ask, pref.preferredYears, capScale, 0)) continue;
    return { snap, fa, rival, ask, years: pref.preferredYears };
  }
  return null;
}

test('free agency news: a rival outbids an accepted user offer', () => {
  const scenario = findRivalScenario(5);
  assert.ok(scenario, 'expected a synthetic free agent with a higher rival bid');
  const { snap, fa, rival, ask, years } = scenario;

  const pending: LeagueSnapshot = {
    ...snap,
    offseason: {
      ...(snap.offseason as NonNullable<LeagueSnapshot['offseason']>),
      userOffers: [{ playerId: fa.id, salary: ask, years }],
    },
  };
  const out = simulateFreeAgencyDay(pending);
  const signed = out.players.find((p) => p.id === fa.id);
  assert.ok(signed);
  assert.equal(signed.teamId, rival.teamId);
  assert.equal(signed.contract.annualSalary, rival.salary);

  const line = (out.offseason?.news ?? []).find(
    (n) => n.includes('outbids you') && n.includes(fa.id)
  );
  assert.ok(line, (out.offseason?.news ?? []).join(' | '));
  assert.match(line, /outbids you/);
  assert.match(line, /your offer: \d+y, \$\d+\.\dM — the rival paid more/);
});

test('free agency news: a rival outbids a rejected user offer', () => {
  const scenario = findRivalScenario(5);
  assert.ok(scenario, 'expected a synthetic free agent with a higher rival bid');
  const { snap, fa, rival, ask, years } = scenario;
  const lowball = Math.max(ask - 5_000_000, 1_000_000);
  assert.ok(lowball < ask);

  const pending: LeagueSnapshot = {
    ...snap,
    offseason: {
      ...(snap.offseason as NonNullable<LeagueSnapshot['offseason']>),
      userOffers: [{ playerId: fa.id, salary: lowball, years }],
    },
  };
  const out = simulateFreeAgencyDay(pending);
  const signed = out.players.find((p) => p.id === fa.id);
  assert.ok(signed);
  assert.equal(signed.teamId, rival.teamId);

  const line = (out.offseason?.news ?? []).find(
    (n) => n.includes('outbids you') && n.includes(fa.id)
  );
  assert.ok(line, (out.offseason?.news ?? []).join(' | '));
  assert.match(line, /outbids you/);
  assert.match(line, /your offer: \d+y, \$\d+\.\dM — he wanted about \$\d+\.\dM\/yr for \d+y/);
});

test('free agency news: a rival signs when the user better offer cannot be completed', () => {
  const scenario = findRivalScenario(5);
  assert.ok(scenario, 'expected a synthetic free agent with a higher rival bid');
  const { snap, fa, rival } = scenario;
  const extraMe: Player[] = [];
  for (let i = 0; i < 10; i++) {
    extraMe.push(
      makePlayer({
        id: `me-extra-${i}`,
        teamId: 'ME',
        pos: POSITIONS[i % POSITIONS.length],
        ovr: 65,
        age: 27,
        // Push the user payroll over the second apron so the signing cannot
        // be completed (offseason signings may now go over 15 players).
        salaryM: 18,
        years: 2,
      })
    );
  }
  const fullUser: LeagueSnapshot = {
    ...snap,
    players: [...snap.players, ...extraMe],
    offseason: {
      ...(snap.offseason as NonNullable<LeagueSnapshot['offseason']>),
      // The player accepts this offer and it matches/beats the rival bid, but
      // the user's payroll cannot complete the signing.
      userOffers: [{ playerId: fa.id, salary: rival.salary, years: rival.years }],
    },
  };
  assert.equal(fullUser.players.filter((p) => p.teamId === 'ME').length, 15);

  const out = simulateFreeAgencyDay(fullUser);
  const signed = out.players.find((p) => p.id === fa.id);
  assert.ok(signed);
  assert.equal(signed.teamId, rival.teamId);

  const line = (out.offseason?.news ?? []).find(
    (n) => n.includes(fa.id) && n.includes('signs')
  );
  assert.ok(line, (out.offseason?.news ?? []).join(' | '));
  assert.ok(!line.includes('outbids you'), line);
  assert.match(line, /your offer: \d+y, \$\d+\.\dM could not be completed: Second apron/);
});

test('free agency news: a failed user offer with no rival shows the offer terms', () => {
  const fa = makePlayer({
    id: 'fa-fall',
    teamId: null,
    ovr: 75,
    age: 27,
    pot: 75,
    salaryM: 0,
    years: 0,
  });
  const base = makeFaSnapshot([fa], 15);
  const extraMe: Player[] = [];
  for (let i = 0; i < 10; i++) {
    extraMe.push(
      makePlayer({
        id: `me-extra-${i}`,
        teamId: 'ME',
        pos: POSITIONS[i % POSITIONS.length],
        ovr: 65,
        age: 27,
        // Over the second apron so the user's offer cannot be completed.
        salaryM: 18,
        years: 2,
      })
    );
  }
  const pref = getContractLengthPreference(fa);
  const ask = getAcceptableSalary(fa, capScaleFor(CAP), pref.preferredYears, 0);
  const fullUser: LeagueSnapshot = {
    ...base,
    players: [...base.players, ...extraMe],
    offseason: {
      ...(base.offseason as NonNullable<LeagueSnapshot['offseason']>),
      userOffers: [{ playerId: fa.id, salary: ask, years: pref.preferredYears }],
    },
  };
  assert.equal(bestRivalOffer(fullUser, fa.id), null);
  assert.equal(fullUser.players.filter((p) => p.teamId === 'ME').length, 15);

  const out = simulateFreeAgencyDay(fullUser);
  assert.equal(out.players.find((p) => p.id === fa.id)?.teamId, null);
  const line = (out.offseason?.news ?? []).find(
    (n) => n.includes('fell through') && n.includes(fa.id)
  );
  assert.ok(line, (out.offseason?.news ?? []).join(' | '));
  assert.match(line, /Second apron/);
  assert.match(line, /\(your offer: \d+y, \$\d+\.\dM\)/);
});

test('free agency news: a rejected offer shows the user offer and the demand', () => {
  // CPU roster is full, so no rival offer and no CPU signing; user team is skipped.
  const fa = makePlayer({
    id: 'fa-reject',
    teamId: null,
    ovr: 75,
    age: 27,
    pot: 75,
    salaryM: 0,
    years: 0,
  });
  const snap = makeFaSnapshot([fa], 15);
  assert.equal(bestRivalOffer(snap, fa.id), null);
  const pref = getContractLengthPreference(fa);
  const ask = getAcceptableSalary(fa, capScaleFor(CAP), pref.preferredYears, 0);
  const lowball = Math.max(ask - 5_000_000, 1_000_000);
  assert.ok(lowball < ask);

  const pending: LeagueSnapshot = {
    ...snap,
    offseason: {
      ...(snap.offseason as NonNullable<LeagueSnapshot['offseason']>),
      userOffers: [{ playerId: fa.id, salary: lowball, years: pref.preferredYears }],
    },
  };
  const out = withSeededRandom(3, () => simulateFreeAgencyDay(pending));
  const after = out.players.find((p) => p.id === fa.id);
  assert.ok(after);
  assert.equal(after.teamId, null);

  const line = (out.offseason?.news ?? []).find(
    (n) => n.includes('rejected your offer') && n.includes(fa.id)
  );
  assert.ok(line, (out.offseason?.news ?? []).join(' | '));
  assert.match(line, /rejected your offer \(your offer: \d+y, \$\d+\.\dM — he wants about \$\d+\.\dM\/yr for \d+y\)/);
});

test('free agency signing news: CPU signings are news only at 83 OVR or higher', () => {
  const signWithCpu = (ovr: number) => {
    const fa = makePlayer({
      id: `fa-cpu-${ovr}`,
      teamId: null,
      ovr,
      age: 27,
      pot: ovr,
      salaryM: 0,
      years: 0,
    });
    const fillers: Player[] = [];
    for (let i = 0; i < 10; i++) {
      fillers.push(
        makePlayer({
          id: `me-fill-${i}`,
          teamId: 'ME',
          pos: POSITIONS[i % POSITIONS.length],
          ovr: 65,
          age: 27,
          salaryM: 2.1,
          years: 2,
        })
      );
    }
    const base = makeFaSnapshot([fa, ...fillers], 5);
    for (let seed = 1; seed < 120; seed++) {
      const out = withSeededRandom(seed, () => simulateFreeAgencyDay(base));
      const signed = out.players.find((p) => p.id === fa.id);
      if (signed?.teamId === 'CPU') return { fa, news: out.offseason?.news ?? [] };
    }
    return null;
  };
  const high = signWithCpu(83);
  assert.ok(high, 'expected the CPU to sign the 83 OVR free agent');
  assert.ok(high.news.some((line) => line.includes('CPU signs') && line.includes(high.fa.id)));
  const low = signWithCpu(82);
  assert.ok(low, 'expected the CPU to sign the 82 OVR free agent');
  assert.ok(!low.news.some((line) => line.includes(' signs ') && line.includes(low.fa.id)));
});
