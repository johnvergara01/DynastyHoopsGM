/// <reference types="jest" />
/**
 * Component smoke tests for the League sub-screens (Standings, Schedule,
 * Draft, History) and the Playoffs screen. Run with `npm run test:ui`.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import type {
  HallOfFameEntry,
  LeagueSnapshot,
  Player,
  PlayoffState,
  SeasonHistoryEntry,
} from '../../src/engine/types';
import { DraftScreen } from '../../src/screens/DraftScreen';
import { HistoryScreen } from '../../src/screens/HistoryScreen';
import { PlayoffsScreen } from '../../src/screens/PlayoffsScreen';
import { ScheduleScreen } from '../../src/screens/ScheduleScreen';
import { StandingsScreen } from '../../src/screens/StandingsScreen';
import { makePlayer } from '../helpers';
import { makeTestLeague, PARTNER_TEAM_ID, USER_TEAM_ID } from './fixtures';

describe('StandingsScreen', () => {
  test('shows conference standings and switches to league leaders', async () => {
    const snapshot = makeTestLeague();
    await render(
      <StandingsScreen
        teams={snapshot.teams}
        players={snapshot.players}
        userTeamId={USER_TEAM_ID}
        schedule={snapshot.schedule}
      />
    );

    expect(screen.getByText('TEAM')).toBeTruthy();
    expect(screen.getByText('Metro Dynamos')).toBeTruthy();
    expect(screen.getByText('Harbor Comets')).toBeTruthy();

    await fireEvent.press(screen.getByText('Leaders'));
    expect(screen.getByText('PLAYER')).toBeTruthy();
    expect(screen.getAllByText('PPG').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Reed|Lane|Cruz|Park|Stone/).length).toBeGreaterThan(0);
  });
});

describe('ScheduleScreen', () => {
  const teams = makeTestLeague().teams;
  const schedule = [
    {
      id: 'g-2026-1-1',
      gameDay: 1,
      homeTeamId: USER_TEAM_ID,
      awayTeamId: PARTNER_TEAM_ID,
      played: true,
      homeScore: 101,
      awayScore: 98,
    },
    { id: 'g-2026-1-2', gameDay: 1, homeTeamId: 'T3', awayTeamId: 'T4', played: false },
    { id: 'g-2026-2-1', gameDay: 2, homeTeamId: 'T4', awayTeamId: USER_TEAM_ID, played: false },
  ];

  test('shows the current day slate and toggles the team filter', async () => {
    await render(
      <ScheduleScreen
        currentGameDay={2}
        schedule={schedule}
        teams={teams}
        userTeamId={USER_TEAM_ID}
        boxScores={{}}
        boxScoreIds={new Set<string>()}
        onLoadBoxScore={jest.fn(async () => null)}
      />
    );

    expect(screen.getByText('League Calendar')).toBeTruthy();
    expect(screen.getByText(/Day 2 \(Today\)/)).toBeTruthy();
    // Today's game (T4 vs T1) is listed.
    expect(screen.getAllByText('T4').length).toBeGreaterThan(0);

    await fireEvent.press(screen.getByText('League Calendar'));
    expect(screen.getByText('My Team Schedule')).toBeTruthy();
  });

  test('pins the next game and jumps to its day when tapped', async () => {
    await render(
      <ScheduleScreen
        currentGameDay={1}
        schedule={schedule}
        teams={teams}
        userTeamId={USER_TEAM_ID}
        boxScores={{}}
        boxScoreIds={new Set<string>()}
        onLoadBoxScore={jest.fn(async () => null)}
      />
    );

    // Day 1 has the played game; the pinned card shows the Day 2 game (at Alpine Hawks).
    expect(screen.getByText('NEXT GAME')).toBeTruthy();
    expect(screen.getByText(/@ Alpine Hawks/)).toBeTruthy();
    expect(screen.getByText(/Day 2/)).toBeTruthy();
    expect(screen.getByText(/Day 1 \(Today\)/)).toBeTruthy();

    // Switch to the team list, then tap the pinned card to return to the league
    // calendar on the next game's day.
    await fireEvent.press(screen.getByText('League Calendar'));
    expect(screen.getByText('My Team Schedule')).toBeTruthy();
    await fireEvent.press(screen.getByText(/@ Alpine Hawks/));
    expect(screen.getByText('League Calendar')).toBeTruthy();
    expect(screen.getAllByText(/Day 2/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Day 1 \(Today\)/)).toBeNull();
  });

  test('hides the pinned card when the user has no unplayed games', async () => {
    await render(
      <ScheduleScreen
        currentGameDay={2}
        schedule={schedule.filter((g) => g.id !== 'g-2026-2-1')}
        teams={teams}
        userTeamId={USER_TEAM_ID}
        boxScores={{}}
        boxScoreIds={new Set<string>()}
        onLoadBoxScore={jest.fn(async () => null)}
      />
    );
    expect(screen.queryByText('NEXT GAME')).toBeNull();
  });
});

describe('DraftScreen', () => {
  test('shows a placeholder when no draft class preview exists', async () => {
    await render(<DraftScreen snapshot={makeTestLeague()} />);
    expect(screen.getByText('2027 DRAFT CLASS')).toBeTruthy();
    expect(screen.getByText('No draft class preview is available yet.')).toBeTruthy();
  });

  test('lists the preview class and opens a prospect scouting card', async () => {
    const base = makeTestLeague();
    const prospect: Player = {
      ...makePlayer({
        id: 'prospect-1',
        teamId: null,
        pos: 'SF',
        ovr: 78,
        pot: 88,
        age: 19,
        salaryM: 0,
        years: 0,
      }),
      firstName: 'Jalen',
      lastName: 'Prospect',
    };
    const snapshot: LeagueSnapshot = {
      ...base,
      draftPreview: { draftYear: 2027, prospects: [prospect] },
    };
    await render(<DraftScreen snapshot={snapshot} />);

    expect(screen.getByText('2027 DRAFT CLASS')).toBeTruthy();
    expect(screen.getByText(/Jalen Prospect/)).toBeTruthy();
    expect(screen.getByText(/1 prospects/)).toBeTruthy();

    await fireEvent.press(screen.getByText(/Jalen Prospect/));
    expect(screen.getAllByText('OVR').length).toBeGreaterThan(0);
    expect(screen.getAllByText('POT').length).toBeGreaterThan(0);
  });
});

describe('HistoryScreen', () => {
  const historyEntry: SeasonHistoryEntry = {
    seasonYear: 2026,
    championTeamId: 'T1',
    championName: 'Metro Dynamos',
    runnerUpName: 'Harbor Comets',
    finalsScore: '4-2',
    mvpPlayerId: 'T1-p1',
    mvpName: 'Marcus Reed',
    mvpStatsLine: '30.1 PPG, 8.2 RPG',
    userRecord: '55-27',
  };
  const hofEntry: HallOfFameEntry = {
    playerId: 'leg-1',
    name: 'Legacy Legend',
    position: 'SG',
    retiredYear: 2025,
    peakOverall: 90,
    careerGames: 900,
    careerPoints: 20000,
    careerRebounds: 5000,
    careerAssists: 4000,
    mvps: 1,
    finalsMvps: 1,
    championships: 2,
    teamId: 'T1',
    jerseyNumber: 7,
  };

  test('shows an empty state without completed seasons', async () => {
    await render(<HistoryScreen snapshot={makeTestLeague()} />);
    expect(screen.getByText('SEASON HISTORY')).toBeTruthy();
    expect(screen.getByText('No completed seasons yet.')).toBeTruthy();
  });

  test('lists completed seasons, records and the Hall of Fame', async () => {
    const base = makeTestLeague();
    const snapshot: LeagueSnapshot = {
      ...base,
      history: [historyEntry],
      hallOfFame: [hofEntry],
    };
    await render(<HistoryScreen snapshot={snapshot} />);

    expect(screen.getByText(/Metro Dynamos def\. Harbor Comets/)).toBeTruthy();
    expect(screen.getByText('RECORDS')).toBeTruthy();
    expect(screen.getByText('HALL OF FAME')).toBeTruthy();
    expect(screen.getByText(/Legacy Legend/)).toBeTruthy();
  });

  test('shows a provisional champion entry before season awards are saved', async () => {
    const base = makeTestLeague();
    const snapshot: LeagueSnapshot = {
      ...base,
      history: [
        {
          ...historyEntry,
          mvpPlayerId: '',
          mvpName: '',
          mvpStatsLine: '',
          finalsMvpName: 'Khari Fitzpatrick',
          finalsMvpStatsLine: '26.3 PPG / 4.0 RPG / 1.3 APG',
        },
      ],
    };
    await render(<HistoryScreen snapshot={snapshot} />);

    expect(screen.getByText(/Metro Dynamos def\. Harbor Comets/)).toBeTruthy();
    expect(screen.getByText('FMVP')).toBeTruthy();
    expect(screen.getAllByText('Khari Fitzpatrick').length).toBeGreaterThan(0);
  });
});

describe('PlayoffsScreen', () => {
  const playoffs: PlayoffState = {
    seasonYear: 2026,
    round: 1,
    seeds: { T1: 1, T2: 2, T3: 1, T4: 2 },
    series: [
      {
        id: 'E-R1-1',
        round: 1,
        conference: 'East',
        slot: 0,
        highSeedId: USER_TEAM_ID,
        lowSeedId: PARTNER_TEAM_ID,
        highSeedNum: 1,
        lowSeedNum: 2,
        highWins: 1,
        lowWins: 0,
        games: [
          {
            gameId: 'po-2026-E-R1-1-g1',
            gameNumber: 1,
            gameDay: 100,
            homeTeamId: USER_TEAM_ID,
            awayTeamId: PARTNER_TEAM_ID,
            homeScore: 101,
            awayScore: 98,
            winnerId: USER_TEAM_ID,
          },
        ],
        playerStats: {},
        winnerId: null,
      },
    ],
    championId: null,
  };

  test('renders the conference series and the leaders tab', async () => {
    const snapshot: LeagueSnapshot = { ...makeTestLeague(), playoffs };
    await render(
      <PlayoffsScreen
        snapshot={snapshot}
        boxScores={{}}
        boxScoreIds={new Set<string>()}
        onLoadBoxScore={jest.fn(async () => null)}
      />
    );

    for (const tab of ['East', 'West', 'Finals', 'Leaders']) {
      expect(screen.getAllByText(tab).length).toBeGreaterThan(0);
    }
    // Both teams in the East series show up.
    expect(screen.getAllByText('T1').length).toBeGreaterThan(0);
    expect(screen.getAllByText('T2').length).toBeGreaterThan(0);

    await fireEvent.press(screen.getByText('Leaders'));
    expect(screen.getByText('Play at least one playoff day to see leaders.')).toBeTruthy();
  });

  test('renders the champion card when the Finals are decided', async () => {
    const snapshot: LeagueSnapshot = {
      ...makeTestLeague(),
      playoffs: {
        ...playoffs,
        round: 4,
        championId: USER_TEAM_ID,
        series: [
          {
            ...playoffs.series[0],
            id: 'F-1',
            round: 4,
            conference: 'Finals',
            highWins: 4,
            lowWins: 2,
            winnerId: USER_TEAM_ID,
          },
        ],
        finalsMvp: {
          playerId: 'T1-p1',
          name: 'Marcus Reed',
          teamId: USER_TEAM_ID,
          statsLine: '31.4 PPG',
        },
      },
    };
    await render(<PlayoffsScreen snapshot={snapshot} boxScores={{}} />);

    await fireEvent.press(screen.getByText('Finals'));
    expect(screen.getByText('2026 Champions')).toBeTruthy();
    expect(screen.getByText(/Finals MVP: Marcus Reed/)).toBeTruthy();
  });
});
