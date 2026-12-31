import React from 'react';
import { Alert } from 'react-native';
import { SettingsModal } from '../components/SettingsModal';
import {
  isLeagueCommissioner,
  setLeagueDraftTimerMinutes,
  setLeagueInactivitySeasons,
} from '../engine/clockControl';
import type { LeagueClockCommand, LeagueSnapshot, Team } from '../engine/types';
import type { LeagueMemberInfo } from '../storage/cloudSync';

/** Cloud admin calls injected by App (the modal does not import storage). */
export interface SettingsCloudActions {
  setPassword: (
    leagueId: string,
    password: string | null
  ) => Promise<{ ok: boolean; error?: string }>;
  listMembers: (
    leagueId: string
  ) => Promise<{ ok: boolean; members?: LeagueMemberInfo[]; error?: string }>;
  removeMember: (leagueId: string, userId: string) => Promise<{ ok: boolean; error?: string }>;
  unbanMember: (leagueId: string, userId: string) => Promise<{ ok: boolean; error?: string }>;
  releaseTeam: (leagueId: string, teamId: string) => Promise<{ ok: boolean; error?: string }>;
  promoteMember: (leagueId: string, userId: string) => Promise<{ ok: boolean; error?: string }>;
}

export interface AppSettingsModalProps {
  visible: boolean;
  onClose: () => void;
  snapshot: LeagueSnapshot;
  playerId: string | null;
  teamPickerSignal?: number;
  cloud: {
    configured: boolean;
    synced: boolean;
    offline: boolean;
    syncing: boolean;
    pendingCreation: boolean;
    onSyncServer: () => void;
    onJoinLeague: (leagueId: string, password?: string) => void | Promise<unknown>;
    getTeams: () => Team[];
    onRefreshActiveLeague: (leagueId: string) => Promise<void> | void;
    actions: SettingsCloudActions;
  };
  league: {
    onSelectUserTeam: (teamId: string) => void;
    onDraftPushToken: (token: string | null) => void;
    onClockCommand: (action: LeagueClockCommand['action']) => Promise<boolean> | void;
    onSaveSnapshot: (snapshot: LeagueSnapshot) => void;
    onReplayHubTour: () => void;
    onRestoreSnapshot: (snapshot: LeagueSnapshot) => void;
  };
  prefs: {
    stopOnEvents: boolean;
    onToggleStopOnEvents: (value: boolean) => void;
    autoSimAway: boolean;
    onToggleAutoSimAway: (value: boolean) => void;
    smartNotifications?: boolean;
    onToggleSmartNotifications?: (value: boolean) => void;
    onSimIntervalChange?: (hours: number) => void;
    lastLocalSaveAt: string | null;
  };
  debug: {
    log: string[];
    onAdvanceDays: () => void;
    onSkipToOffseason: () => void;
  };
  navigation: {
    fromMainMenu: boolean;
    onBackToMainMenu: () => void;
  };
}

/**
 * Wires the grouped app state into SettingsModal. Cloud admin calls come in
 * through `cloud.actions`, so this file has no storage dependency and tests
 * do not need native storage mocks.
 */
export function AppSettingsModal({
  visible,
  onClose,
  snapshot,
  playerId,
  teamPickerSignal,
  cloud,
  league,
  prefs,
  debug,
  navigation,
}: AppSettingsModalProps) {
  const cloudReady = cloud.synced && !cloud.pendingCreation;
  const ops = cloudReady ? cloud.actions : null;
  return (
    <SettingsModal
      visible={visible}
      onClose={onClose}
      snapshot={snapshot}
      hasLeague={snapshot.players.length > 0}
      isCloudConfigured={cloud.configured}
      cloudOffline={cloud.offline}
      isSyncing={cloud.syncing}
      onSyncServer={cloud.onSyncServer}
      onJoinCloudLeague={cloud.onJoinLeague}
      pendingCloudCreation={cloud.pendingCreation}
      onSetLeaguePassword={
        ops
          ? async (password) => {
              const res = await ops.setPassword(snapshot.league.id, password);
              return { ok: res.ok, error: res.error };
            }
          : undefined
      }
      onListLeagueMembers={
        ops
          ? async () => {
              const res = await ops.listMembers(snapshot.league.id);
              // Show the member's team abbreviation instead of a raw GM id;
              // membership team_id is only set at join time, before the claim.
              const teams = cloud.getTeams();
              const members = (res.members ?? []).map((m) => {
                const team = m.gm_id
                  ? teams.find((t) => t.ownerUserId === m.gm_id)
                  : undefined;
                return team ? { ...m, team_id: team.abbreviation } : m;
              });
              return { ok: res.ok, members, error: res.error };
            }
          : undefined
      }
      onRemoveLeagueMember={
        ops
          ? async (userId) => {
              const leagueId = snapshot.league.id;
              const res = await ops.removeMember(leagueId, userId);
              if (res.ok) await cloud.onRefreshActiveLeague(leagueId);
              return { ok: res.ok, error: res.error };
            }
          : undefined
      }
      onUnbanLeagueMember={
        ops
          ? async (userId) => {
              const res = await ops.unbanMember(snapshot.league.id, userId);
              return { ok: res.ok, error: res.error };
            }
          : undefined
      }
      onReleaseLeagueTeam={
        ops
          ? async (teamId) => {
              const leagueId = snapshot.league.id;
              const res = await ops.releaseTeam(leagueId, teamId);
              if (res.ok) await cloud.onRefreshActiveLeague(leagueId);
              return { ok: res.ok, error: res.error };
            }
          : undefined
      }
      onPromoteLeagueMember={
        ops
          ? async (userId) => {
              const leagueId = snapshot.league.id;
              const res = await ops.promoteMember(leagueId, userId);
              // The transfer transaction updates state_json.commissionerUserId
              // and bumps rev atomically; pull the fresh row instead of pushing
              // a second copy from the old commissioner's device.
              if (res.ok) await cloud.onRefreshActiveLeague(leagueId);
              return { ok: res.ok, error: res.error };
            }
          : undefined
      }
      onSelectUserTeam={league.onSelectUserTeam}
      teamPickerSignal={teamPickerSignal}
      playerId={playerId}
      onDraftPushToken={league.onDraftPushToken}
      onClockCommand={league.onClockCommand}
      onDraftTimerMinutes={
        cloud.synced
          ? (minutes) => {
              const res = setLeagueDraftTimerMinutes(snapshot, minutes, playerId);
              if (res.ok && res.snapshot) league.onSaveSnapshot(res.snapshot);
              else if (res.error) Alert.alert('League Settings', res.error);
            }
          : undefined
      }
      onInactivitySeasons={
        cloud.synced
          ? (seasons) => {
              const res = setLeagueInactivitySeasons(snapshot, seasons, playerId);
              if (res.ok && res.snapshot) league.onSaveSnapshot(res.snapshot);
              else if (res.error) Alert.alert('League Settings', res.error);
            }
          : undefined
      }
      stopOnEvents={prefs.stopOnEvents}
      onToggleStopOnEvents={prefs.onToggleStopOnEvents}
      autoSimAway={prefs.autoSimAway}
      onToggleAutoSimAway={prefs.onToggleAutoSimAway}
      smartNotifications={prefs.smartNotifications}
      onToggleSmartNotifications={prefs.onToggleSmartNotifications}
      onSimIntervalHours={
        !cloud.synced && !snapshot.league.serverManagedClock
          ? prefs.onSimIntervalChange
          : undefined
      }
      onReplayHubTour={league.onReplayHubTour}
      onRestoreSnapshot={league.onRestoreSnapshot}
      onDebugAdvanceDays={debug.onAdvanceDays}
      onDebugSkipToOffseason={
        !cloud.synced || isLeagueCommissioner(snapshot, playerId)
          ? debug.onSkipToOffseason
          : undefined
      }
      lastLocalSaveAt={prefs.lastLocalSaveAt}
      debugLog={debug.log}
      onBackToMainMenu={navigation.fromMainMenu ? undefined : navigation.onBackToMainMenu}
      fromMainMenu={navigation.fromMainMenu}
    />
  );
}
