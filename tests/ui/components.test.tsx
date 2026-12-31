/// <reference types="jest" />
/**
 * React Native component smoke tests for the shared modals
 * (PlayerQuickView, BoxScoreModal). Run with `npm run test:ui`.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { BoxScoreModal } from '../../src/components/BoxScoreModal';
import { PlayerQuickView } from '../../src/components/PlayerQuickView';
import { ThemeContext, defaultTheme, type ThemeContextValue } from '../../src/theme';
import { TeamLogo } from '../../src/components/TeamLogo';
import { LeagueAccessPanel } from '../../src/components/LeagueAccessPanel';
import { TEAM_EMBLEMS } from '../../src/components/teamLogoArtwork';
import { LEAGUE_TEAM_COLORS, LEAGUE_TEAM_LOGOS } from '../../src/engine/generateLeague';
import { makeGameBox, makeTestLeague } from './fixtures';

describe('PlayerQuickView', () => {
  test('renders the player name, summary boxes and rating groups', async () => {
    const snapshot = makeTestLeague();
    const player = snapshot.players.find((p) => p.id === 'T1-p1')!;
    const teams = snapshot.teams;
    const onClose = jest.fn();

    await render(<PlayerQuickView player={player} teams={teams} onClose={onClose} />);

    expect(screen.getByText('Marcus Reed')).toBeTruthy();
    expect(screen.getByText('OVR')).toBeTruthy();
    expect(screen.getByText('POT')).toBeTruthy();
    // Debug valuations are hidden by default.
    expect(screen.queryByText('VALUE')).toBeNull();
    expect(screen.getByText('OFFENSE')).toBeTruthy();
    expect(screen.getByText('DEFENSE')).toBeTruthy();
    expect(screen.getByText('ATHLETICISM')).toBeTruthy();
    // Team + position summary line
    expect(screen.getByText(/Metro Dynamos · PG/)).toBeTruthy();

    await fireEvent.press(screen.getByText('Close'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  test('shows the VALUE box when debug valuations are on', async () => {
    const snapshot = makeTestLeague();
    const player = snapshot.players.find((p) => p.id === 'T1-p1')!;
    const themeValue: ThemeContextValue = {
      mode: 'dark',
      setMode: jest.fn(),
      theme: defaultTheme,
      highContrast: false,
      largeText: false,
      compact: false,
      teamAccent: true,
      haptics: true,
      colorBlind: false,
      showValuations: true,
      showExactRatings: false,
      revealHiddenInfo: false,
      showTradeDetails: false,
      showIds: false,
      showSimDetails: false,
      showPlayerNumbers: false,
      showStorageInfo: false,
      debugActionLog: false,
      setHighContrast: jest.fn(),
      setLargeText: jest.fn(),
      setCompact: jest.fn(),
      setTeamAccent: jest.fn(),
      setHaptics: jest.fn(),
      setColorBlind: jest.fn(),
      setShowValuations: jest.fn(),
      setShowExactRatings: jest.fn(),
      setRevealHiddenInfo: jest.fn(),
      setShowTradeDetails: jest.fn(),
      setShowIds: jest.fn(),
      setShowSimDetails: jest.fn(),
      setShowPlayerNumbers: jest.fn(),
      setShowStorageInfo: jest.fn(),
      setDebugActionLog: jest.fn(),
    };
    await render(
      <ThemeContext.Provider value={themeValue}>
        <PlayerQuickView player={player} teams={snapshot.teams} onClose={jest.fn()} />
      </ThemeContext.Provider>
    );
    expect(screen.getByText('VALUE')).toBeTruthy();
  });

  test('renders nothing when there is no player', async () => {
    await render(<PlayerQuickView player={null} onClose={jest.fn()} />);
    expect(screen.queryByText('OVR')).toBeNull();
  });
});

describe('BoxScoreModal', () => {
  test('renders the score, team box sections and the play-by-play tab', async () => {
    const snapshot = makeTestLeague();
    const awayTeam = snapshot.teams.find((t) => t.id === 'T2')!;
    const homeTeam = snapshot.teams.find((t) => t.id === 'T1')!;
    const onClose = jest.fn();

    await render(
      <BoxScoreModal
        visible
        title="Dynamos vs Comets"
        awayTeam={awayTeam}
        homeTeam={homeTeam}
        awayScore={98}
        homeScore={101}
        box={makeGameBox()}
        onClose={onClose}
      />
    );

    expect(screen.getByText('Dynamos vs Comets')).toBeTruthy();
    expect(screen.getByText('98')).toBeTruthy();
    expect(screen.getByText('101')).toBeTruthy();
    // Yahoo-style scoreboard: quarter columns and total header.
    expect(screen.getByText('T')).toBeTruthy();
    expect(screen.getAllByText('25').length).toBe(5);
    // Player stats start on the home team, with one team table at a time.
    expect(screen.getByText('PLAYER STATS')).toBeTruthy();
    expect(screen.getByText('Metro Dynamos')).toBeTruthy();
    expect(screen.getByText('Harbor Comets')).toBeTruthy();
    expect(screen.getByText('Marcus Reed')).toBeTruthy();
    expect(screen.queryByText('Eli Vance')).toBeNull();
    expect(screen.getByText('Starters')).toBeTruthy();
    // Yahoo-style stat table: shared column headers, split FG/3PT/FT values,
    // one horizontal stats ScrollView for the selected team, Team Totals row.
    expect(screen.getAllByText('PLAYER').length).toBe(1);
    expect(screen.getAllByText('MIN').length).toBe(1);
    expect(screen.getAllByText('PTS').length).toBe(1);
    expect(screen.getAllByText('FG').length).toBe(1);
    expect(screen.getAllByText('3PT').length).toBe(1);
    expect(screen.getAllByText('FT').length).toBe(1);
    expect(screen.getByText('OR')).toBeTruthy();
    expect(screen.getByText('DR')).toBeTruthy();
    expect(screen.getByText('+/-')).toBeTruthy();
    // Each value appears for the player row and again in the Team Totals row.
    expect(screen.getAllByText('8/16').length).toBe(2);
    expect(screen.getAllByText('2/5').length).toBe(2);
    expect(screen.getAllByText('2/2').length).toBe(2);
    expect(screen.getByText('Team Totals')).toBeTruthy();
    expect(screen.getByTestId('box-stats-T1')).toBeTruthy();
    expect(screen.queryByTestId('box-stats-T2')).toBeNull();
    // Pressing the other team in the toggle shows its table instead.
    await fireEvent.press(screen.getByText('Comets'));
    expect(screen.getByText('Eli Vance')).toBeTruthy();
    expect(screen.queryByText('Marcus Reed')).toBeNull();
    expect(screen.getByTestId('box-stats-T2')).toBeTruthy();

    await fireEvent.press(screen.getByText('Play-by-Play'));
    expect(screen.getByText('Q1 12:00 — Tip-off, Dynamos ball.')).toBeTruthy();

    await fireEvent.press(screen.getByText('Close'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  test('shows the archived message when there is no box score and it is not loading', async () => {
    await render(
      <BoxScoreModal visible title="Old Game" loading={false} box={undefined} onClose={jest.fn()} />
    );
    expect(screen.getByText(/archived for this game/)).toBeTruthy();
  });
});

describe('TeamLogo', () => {
  test('has a bespoke SVG emblem for every generated league team', async () => {
    const entries = Object.entries(LEAGUE_TEAM_LOGOS);
    expect(entries.length).toBe(30);
    await render(
      <>
        {entries.map(([id, cfg]) => {
          expect(TEAM_EMBLEMS[cfg.monogram]).toBeDefined();
          const colors = LEAGUE_TEAM_COLORS[id];
          return (
            <TeamLogo
              key={id}
              logo={{
                primaryColor: colors.primary,
                secondaryColor: colors.secondary,
                shape: cfg.shape,
                monogram: cfg.monogram,
              }}
              size={40}
            />
          );
        })}
      </>
    );
    for (const [, cfg] of entries) {
      expect(screen.getByLabelText(`${cfg.monogram} team logo`)).toBeTruthy();
    }
  });

  test('falls back to the monogram text badge for custom teams', async () => {
    await render(
      <TeamLogo
        logo={{
          primaryColor: '#123456',
          secondaryColor: '#ABCDEF',
          shape: 'shield',
          monogram: 'XYZ',
        }}
        size={40}
      />
    );
    expect(screen.getByText('XYZ')).toBeTruthy();
  });
});

describe('LeagueAccessPanel', () => {
  test('commissioner can free a claimed team and refresh member rows', async () => {
    const onListMembers = jest.fn().mockResolvedValue({
      ok: true,
      members: [
        {
          user_id: 'u1',
          gm_id: 'gm-1',
          team_id: 'MET',
          role: 'member' as const,
          joined_at: '2026-01-01T00:00:00.000Z',
        },
      ],
    });
    const onReleaseLeagueTeam = jest.fn().mockResolvedValue({ ok: true });

    await render(
      <LeagueAccessPanel
        leagueId="league-test"
        isCommissioner
        onListMembers={onListMembers}
        onReleaseLeagueTeam={onReleaseLeagueTeam}
        teams={[
          {
            id: 'T1',
            city: 'Metro',
            name: 'Dynamos',
            abbreviation: 'MET',
            ownerUserId: 'gm-1',
          },
        ]}
      />
    );

    await waitFor(() => expect(screen.getByText(/Claimed teams/)).toBeTruthy());
    expect(onListMembers).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByLabelText('Free Metro Dynamos team'));

    await waitFor(() => expect(onReleaseLeagueTeam).toHaveBeenCalledWith('T1'));
    await waitFor(() => expect(screen.getByText(/Team freed/)).toBeTruthy());
    await waitFor(() => expect(onListMembers).toHaveBeenCalledTimes(2));
  });
});
