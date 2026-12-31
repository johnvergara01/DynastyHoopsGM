import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  Platform,
  useColorScheme,
  View,
} from 'react-native';
import { useFonts, BebasNeue_400Regular } from '@expo-google-fonts/bebas-neue';
import { DisplayText, Text } from './src/components/AppText';
import { Icon, Reveal, ScreenSwap, Skeleton } from './src/components/ui';
import { SettingsModal } from './src/components/SettingsModal';
import { EMPTY_IDS, claimTeamForGm, releaseTeamClaim } from './src/app/teamClaims';
import { AppSettingsModal, type SettingsCloudActions } from './src/app/AppSettingsModal';
import {
  accessAlertTitle,
  membershipFailureDecision,
  prepareManualSync,
  skipCloudCheck,
} from './src/app/cloudAccessFlow';
import { makeStyles } from './src/app/appStyles';
import { MultiplayerActionInbox } from './src/components/MultiplayerActionInbox';
import { QuickSearchModal, type QuickSearchScreen } from './src/components/QuickSearchModal';
import { PlayerQuickView } from './src/components/PlayerQuickView';
import { getMultiplayerActions } from './src/engine/multiplayerActions';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import {
  capScaleFor,
  estimateFreeAgentSalary,
  executeTrade,
  validateTrade,
  getContractAsk,
  getContractLengthPreference,
  extendPlayerContract,
  signFreeAgent,
  toggleStarter,
} from './src/engine/gmActions';
import type { TradeFinderPackage } from './src/engine/gmActions';
import { draftPickAssetError, draftPickMarket, getTradeableDraftPicks, syncDraftOrderWithPicks } from './src/engine/draft';
import {
  canAdvanceLeagueTime,
  ensureLeagueCommissioner,
  isLeagueCommissioner,
  requestClockCommand,
  setLeagueDraftTimerMinutes,
  setLeagueInactivitySeasons,
} from './src/engine/clockControl';
import { isHumanTeam, recordTeamAction } from './src/engine/teamControl';
import { executeThreeTeamTrade } from './src/engine/threeTeamTrades';
import { submitThreeTeamProposal, respondThreeTeamProposal, withdrawThreeTeamProposal } from './src/engine/pendingThreeTeamTrades';
import type {
  ThreeTeamLeg,
  ThreeTeamTradeFinderPackage,
} from './src/engine/threeTeamTrades';
import { optimizeTeamLineupAndRotation } from './src/engine/cpuAI';
import {
  bestRivalOffer,
  submitFreeAgentOffer,
  withdrawFreeAgentOffer,
} from './src/engine/freeAgency';
import { simulateLeagueDay } from './src/engine/leagueDay';
import { beginOffseasonSteps, runOffseasonCpuActivity } from './src/engine/offseason';
import { getSeasonPhase } from './src/engine/playoffs';
import { isPastTradeDeadline, tradeDeadlineDay } from './src/engine/schedule';
import { ensureSeasonGoals, generateSeasonGoals } from './src/engine/seasonGoals';
import { GameSimulationResult } from './src/engine/simulateGame';
import type { PendingCpuTrade } from './src/engine/types';
import {
  respondUserTrade,
  submitUserTrade,
  withdrawUserTrade,
} from './src/engine/userTrades';
import { claimWaiverPlayer, waivePlayerToWire } from './src/engine/waivers';
import { buyoutPlayer } from './src/engine/buyouts';
import { toggleTradeBlockPlayer } from './src/engine/tradeBlock';
import {
  isRestingTeam,
  normalizeTrainingFocus,
} from './src/engine/training';
import { signTwoWayContract } from './src/engine/twoWay';
import {
  LeagueClockCommand,
  LeagueNewsItem,
  LeagueSnapshot,
  PickProtection,
  Player,
  Team,
  TeamStrategy,
  TradeHistoryEntry,
  TrainingFocus,
  TrainingIntensity,
} from './src/engine/types';
import { DashboardScreen } from './src/screens/DashboardScreen';
import { LeagueScreen } from './src/screens/LeagueScreen';
import { MainMenuScreen, type NewLeagueMode } from './src/screens/MainMenuScreen';
import { RosterScreen } from './src/screens/RosterScreen';
import { TradeScreen } from './src/screens/TradeScreen';
import {
  applyDayOneTeamSetup,
  clearLocalBoxScores,
  clearPendingLeagueCreation,
  createFreshLeagueSnapshot,
  createLeagueInCloud,
  createLeagueShellSnapshot,
  dealLeagueSnapshot,
  deleteLeagueSlotData,
  ensureLeagueMembership,
  getPendingLeagueCreation,
  invalidateLocalCaches,
  joinLeagueInCloud,
  joinSavedLeague,
  listLeagueMembers,
  promoteLeagueMemberInCloud,
  releaseLeagueTeamInCloud,
  removeLeagueMemberInCloud,
  setLeaguePasswordInCloud,
  setPendingLeagueCreation,
  unbanLeagueMemberInCloud,
  fetchLeagueRev,
  fetchServerTime,
  fetchLeagueBoxScore,
  fetchSharedBoxScoreIds,
  fetchSharedBoxScores,
  forcePushSnapshotToCloud,
  getOrCreatePlayerId,
  getUnsyncedCloudFlag,
  isSlotOccupied,
  listStoredBoxScoreIds,
  loadLocalBoxScore,
  loadLocalSnapshot,
  loadSlotIndex,
  LOCAL_SLOT_IDS,
  makeTempLeagueId,
  MAIN_SLOT_ID,
  MAIN_STORAGE_NS,
  MAX_LOCAL_LEAGUES,
  MP_SLOT_ID,
  moveLeagueNamespace,
  nextFreeLocalSlot,
  nsForSlot,
  onlyLocalPrefsDiffer,
  pullLeagueFromCloud,
  pushSharedBoxScores,
  pushSnapshotToCloud,
  recordLeagueSlotMeta,
  saveLocalBoxScores,
  MAX_STORED_BOX_SCORES,
  saveLocalSnapshot,
  ServerTimeResult,
  setActiveSlot,
  setActiveStorageNamespace,
  setUnsyncedCloudFlag,
  subscribeLeagueUpdates,
  type LeagueSlotInfo,
} from './src/storage/hybridStore';
import {
  ensureCloudSession,
  getSupabaseClient,
  isSupabaseConfigured,
  leagueSyncsToCloud,
} from './src/storage/supabaseClient';
import { RejoinLeagueModal } from './src/components/RejoinLeagueModal';
import { appAlert, alertSaveFailed } from './src/app/alertAdapter';
import { sanitizeRestoredSnapshot } from './src/storage/backupValidation';
import { validateLeaguePassword } from './src/storage/cloudAccess';
import {
  DEFAULT_APP_SETTINGS,
  loadAppSettings,
  saveAppSettings,
  type AppSettings,
  type ChecklistState,
} from './src/app/appSettings';
import {
  isStarterChecklistComplete,
  normalizeStarterDone,
  type StarterChecklistId,
} from './src/app/checklistState';
import { applyMinutesChange, applyMinutesChanges } from './src/app/lineupRules';
import { hapticSelection, setHapticsEnabled } from './src/app/haptics';
import { requestSimReminderPermission, syncSimReminder } from './src/app/localNotifications';
import {
  configureSmartNotifications,
  notifySmartEvents,
  requestSmartNotificationPermission,
} from './src/app/smartNotifications';
import { BusyOverlay } from './src/app/BusyOverlay';
import {
  GameDaySplash,
  type GameSplashData,
  type GameSplashResult,
} from './src/app/GameDaySplash';
import { detectMilestone, MilestoneBanner, type MilestoneData } from './src/app/MilestoneBanner';
import { UndoToast } from './src/app/UndoToast';
import { HubTourModal } from './src/app/HubTourModal';
import { OnboardingModal } from './src/app/OnboardingModal';
import { OffseasonTab } from './src/app/OffseasonTab';
import { observeProspect } from './src/engine/prospectScouting';
import { useSimHandlers } from './src/app/useSimHandlers';
import type { TeamQuality } from './src/app/OnboardingModal';
import { PersistController } from './src/app/persistController';
import {
  alertStartupWarning,
  applyStartupState,
  planStartupLoad,
} from './src/app/startupFlow';
import { TabBar } from './src/app/TabBar';
import type { TabKey } from './src/app/TabBar';
import { useCatchUpServerDays } from './src/app/useCatchUpServerDays';
import { newsItemKey, unreadNewsCount } from './src/utils/news';
import type { NewsDestination } from './src/utils/newsLinks';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  buildTheme,
  THEME_STORAGE_KEY,
  ThemeContext,
  ThemeMode,
} from './src/theme';

export default function App() {
  const [fontsLoaded, fontError] = useFonts({ BebasNeue_400Regular });
  const [snapshot, setSnapshot] = useState<LeagueSnapshot | null>(null);
  const [cloudOffline, setCloudOffline] = useState(false);
  const [pendingCloudCreation, setPendingCloudCreation] = useState(false);
  const pendingCreationRef = useRef(false);
  const [rejoinPrompt, setRejoinPrompt] = useState<{ leagueId: string; error?: string } | null>(null);
  const rejoinSuppressedRef = useRef<string | null>(null);
  // Single-flight guard for pending multiplayer league creation: concurrent
  // saves/retries share one server request instead of creating duplicates.
  const creationRetryRef = useRef<Promise<{
    snapshot: LeagueSnapshot;
    pending: boolean;
    created: boolean;
    terminal?: boolean;
    error?: string;
  }> | null>(null);
  const creationRetryPauseUntilRef = useRef(0);
  const catchingUpRef = useRef(false);
  const busyRef = useRef(false);
  const simulatingRef = useRef(false);
  const snapshotRef = useRef<LeagueSnapshot | null>(null);
  const respondToOfferRef = useRef<(accept: boolean) => { ok: boolean; error?: string }>(() => ({ ok: true }));
  const boxScoresRef = useRef<Record<string, GameSimulationResult>>({});
  const [playerId, setPlayerId] = useState<string | null>(null);
  const playerIdRef = useRef<string | null>(null);
  const [boxScores, setBoxScores] = useState<Record<string, GameSimulationResult>>({});
  // Game ids of the cloud league's shared box scores (side table). Payloads
  // are lazy-loaded on demand, so ids can be known before the sims are.
  const [cloudBoxScoreIds, setCloudBoxScoreIds] = useState<ReadonlySet<string>>(new Set());
  // Latest values for event handlers that should not re-subscribe on every change.
  snapshotRef.current = snapshot;
  boxScoresRef.current = boxScores;
  playerIdRef.current = playerId;
  // Ids of every box score in local storage (full history isn't held in
  // memory — individual games are fetched on demand via handleLoadBoxScore)
  const [serverTime, setServerTime] = useState<ServerTimeResult>({
    iso: new Date().toISOString(),
    ms: Date.now(),
    source: 'local-clock',
  });
  const [activeTab, setActiveTab] = useState<TabKey>('hub');
  const TAB_ORDER: Record<TabKey, number> = { hub: 0, roster: 1, trade: 2, league: 3 };
  const previousTabRef = useRef<TabKey>(activeTab);
  const tabDirection: -1 | 0 | 1 =
    activeTab === previousTabRef.current
      ? 0
      : TAB_ORDER[activeTab] > TAB_ORDER[previousTabRef.current]
        ? 1
        : -1;
  useEffect(() => {
    previousTabRef.current = activeTab;
  }, [activeTab]);
  // Bumped when a draft-push notification is tapped: LeagueScreen jumps to Draft.
  const [leagueDraftSignal, setLeagueDraftSignal] = useState(0);
  // Bumped when a News row links to a League segment (draft / playoffs).
  const [leagueJump, setLeagueJump] = useState<{
    seg: 'news' | 'draft' | 'standings' | 'playoffs' | 'schedule';
    nonce: number;
  }>();
  // Title screen on app load. The shared settings hub opens from the main
  // menu, the Hub card and the offseason card.
  const [showMainMenu, setShowMainMenu] = useState(true);

  const pushLeagueId = snapshot?.league.id;
  const pushTeamId = snapshot?.userTeamId;
  useEffect(() => {
    if (Platform.OS === 'web' || !pushLeagueId || !pushTeamId) return;
    let cancelled = false;
    let remove: (() => void) | undefined;
    void import('expo-notifications').then((notifications) => {
      if (cancelled) return;
      const handle = (response: import('expo-notifications').NotificationResponse) => {
        const data = response.notification.request.content.data;
        if (data?.leagueId !== pushLeagueId || data.teamId !== pushTeamId) return;
        const kind = data.kind;
        if (kind === 'draft') {
          setActiveTab('league');
          setShowMainMenu(false);
          setLeagueDraftSignal((n) => n + 1);
        } else if (kind === 'trade-offer' || kind === 'trade-proposal' || kind === 'three-team' || kind === 'deadline' || kind === 'trade-accepted' || kind === 'trade-declined') {
          setActiveTab('trade');
          setShowMainMenu(false);
        } else if (kind === 'injury') {
          setActiveTab('roster');
          setShowMainMenu(false);
        } else if (kind === 'sim-result') {
          setActiveTab('hub');
          setShowMainMenu(false);
        } else {
          return;
        }
        notifications.clearLastNotificationResponse();
      };
      const previous = notifications.getLastNotificationResponse();
      if (previous) handle(previous);
      const subscription = notifications.addNotificationResponseReceivedListener(handle);
      remove = () => subscription.remove();
    }).catch(() => { /* Native notifications may be unavailable in preview builds. */ });
    return () => { cancelled = true; remove?.(); };
  }, [pushLeagueId, pushTeamId]);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchPlayer, setSearchPlayer] = useState<Player | null>(null);
  const [rosterFocus, setRosterFocus] = useState<{ teamId: string; nonce: number } | null>(null);
  const [teamPickerNonce, setTeamPickerNonce] = useState(0);
  const [hubTourForceOpen, setHubTourForceOpen] = useState(false);
  const [tradeTarget, setTradeTarget] = useState<{
    teamId: string;
    playerIds: string[];
    userPlayerIds?: string[];
    userPickIds?: string[];
    partnerPickIds?: string[];
    pickSwaps?: Record<string, string>;
    pickProtections?: Record<string, PickProtection>;
    /** Three-team Trade Finder package opened in the Trade screen */
    threeTeam?: {
      teamIds: [string, string, string];
      legs: ThreeTeamLeg[];
      pickProtections?: Record<string, PickProtection>;
      pickSwaps?: Record<string, string>;
    };
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [simulating, setSimulating] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [teamQuality, setTeamQuality] = useState<TeamQuality>('random');
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [simSplash, setSimSplash] = useState<GameSplashData | null>(null);
  const [simMilestone, setSimMilestone] = useState<MilestoneData | null>(null);
  const simMilestoneShownRef = useRef(false);
  const pendingStopAlertRef = useRef<{ title: string; message: string } | null>(null);
  const [undoOffer, setUndoOffer] = useState<{ snapshot: LeagueSnapshot; label: string } | null>(
    null
  );
  const [themeMode, setThemeModeState] = useState<ThemeMode>('system');
  // 'system' follows the OS appearance and re-renders on change.
  const systemScheme = useColorScheme();
  const resolvedThemeMode =
    themeMode === 'system' ? (systemScheme === 'light' ? 'light' : 'dark') : themeMode;
  // App-level preferences (haptics, high contrast, large text); outside the snapshot.
  const [appSettings, setAppSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);
  const appSettingsRef = useRef<AppSettings>(DEFAULT_APP_SETTINGS);
  const [debugLog, setDebugLog] = useState<string[]>([]);
  const [lastLocalSaveAt, setLastLocalSaveAt] = useState<string | null>(null);
  // Which saved-league slot is loaded (main = legacy keys, s1/s2 = extra local
  // leagues, mp = the multiplayer league). Drives the storage namespace.
  const [activeSlotId, setActiveSlotId] = useState<string>(MAIN_SLOT_ID);
  const activeSlotIdRef = useRef<string>(MAIN_SLOT_ID);
  const [slotInfos, setSlotInfos] = useState<LeagueSlotInfo[]>([]);
  const refreshSlotInfos = useCallback(async () => {
    const index = await loadSlotIndex();
    // Only dealt leagues belong in the saved-league picker; undealt shells are
    // placeholders and must not appear as phantom saved leagues.
    setSlotInfos(index.slots.filter((s) => s.dealt));
  }, []);

  // Persist queue + cloud sync orchestration (saves, pushes, conflict choice).
  const controllerRef = useRef<PersistController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new PersistController({
      isCloudEnabled: () =>
        leagueSyncsToCloud(snapshotRef.current ?? controllerRef.current?.latest ?? null),
      maxBoxScores: MAX_STORED_BOX_SCORES,
      saveLocalSnapshot,
      pushSnapshotToCloud,
      forcePushSnapshotToCloud,
      pullLeagueFromCloud: (leagueId, userTeamId) => {
        const local = controllerRef.current?.latest ?? snapshotRef.current;
        return pullLeagueFromCloud(leagueId, userTeamId, true, {
          includeBoxScores: true,
          ...(local && local.league.id === leagueId
            ? {
                localPrefs: {
                  watchlistIds: local.watchlistIds,
                  newsSeenKey: local.newsSeenKey,
                },
              }
            : {}),
        });
      },
      saveLocalBoxScores,
      listStoredBoxScoreIds,
      alert: appAlert,
      onSnapshot: (update) => setSnapshot(update),
      onBoxScores: (boxes) => setBoxScores(boxes),
      onBoxScoreIds: (ids) => setBoxScoreIds(ids),
      onOfflineChange: setCloudOffline,
      // PersistController owns access-failure state; this only shows the alert.
      onAccessError: (message, code) => appAlert(accessAlertTitle(code), message),
      setUnsyncedFlag: (leagueId) => setUnsyncedCloudFlag(leagueId),
      onLocalSaved: (saved) => {
        void recordLeagueSlotMeta(activeSlotIdRef.current, saved).then(() =>
          refreshSlotInfos()
        );
      },
    });
  }
  const controller = controllerRef.current as PersistController;

  const setPendingCreationState = useCallback((value: boolean) => {
    pendingCreationRef.current = value;
    setPendingCloudCreation(value);
  }, []);

  /**
   * Retries the pending league-admin `create-league` call for a new multiplayer
   * league. On success the temporary `pending-...` id is replaced with the
   * returned invite code in the snapshot, storage, slot metadata and cloud rev.
   */
  const retryPendingLeagueCreation = useCallback(
    (
      snap: LeagueSnapshot
    ): Promise<{
      snapshot: LeagueSnapshot;
      pending: boolean;
      created: boolean;
      terminal?: boolean;
      error?: string;
    }> => {
      if (creationRetryRef.current) return creationRetryRef.current;
      const run = (async (): Promise<{
        snapshot: LeagueSnapshot;
        pending: boolean;
        created: boolean;
        terminal?: boolean;
        error?: string;
      }> => {
        if (!leagueSyncsToCloud(snap) || snap.players.length === 0) {
          return { snapshot: snap, pending: pendingCreationRef.current, created: false };
        }
        const marker = await getPendingLeagueCreation();
        if (!marker || marker.leagueId !== snap.league.id) {
          if (pendingCreationRef.current) setPendingCreationState(false);
          return { snapshot: snap, pending: false, created: false };
        }
        // After a server rejection (rate limit, bad input), back off instead
        // of retrying every 30 seconds and burning the allowance further.
        if (Date.now() < creationRetryPauseUntilRef.current) {
          return { snapshot: snap, pending: true, created: false };
        }
        const gmId = playerIdRef.current ?? (await getOrCreatePlayerId());
        const created = await createLeagueInCloud(snap, {
          gmId,
          password: marker.password,
        });
        if (!created.ok || !created.leagueId) {
          if (created.offline) setCloudOffline(true);
          if (created.errorCode === 'rate_limited') {
            creationRetryPauseUntilRef.current = Date.now() + 5 * 60 * 1000;
          } else if (
            created.terminal ||
            created.errorCode === 'invalid_input' ||
            created.errorCode === 'state_too_large'
          ) {
            creationRetryPauseUntilRef.current = Date.now() + 60 * 60 * 1000;
          }
          return {
            snapshot: snap,
            pending: true,
            created: false,
            terminal:
              created.terminal ||
              created.errorCode === 'invalid_input' ||
              created.errorCode === 'state_too_large',
            error: created.error,
          };
        }
        creationRetryPauseUntilRef.current = 0;
        await clearPendingLeagueCreation();
        setPendingCreationState(false);
        setCloudOffline(false);
        const replaced: LeagueSnapshot = {
          ...snap,
          league: { ...snap.league, id: created.leagueId },
          cloudRev: 0,
        };
        invalidateLocalCaches(nsForSlot(activeSlotIdRef.current));
        controller.resetCloudState();
        controller.setLatest(replaced);
        controller.recordCloudRev(replaced);
        controller.markCloudSynced(replaced);
        setSnapshot(replaced);
        await saveLocalSnapshot(replaced);
        void recordLeagueSlotMeta(activeSlotIdRef.current, replaced);
        void refreshSlotInfos();
        return { snapshot: replaced, pending: false, created: true };
      })();
      creationRetryRef.current = run;
      const release = () => {
        if (creationRetryRef.current === run) creationRetryRef.current = null;
      };
      void run.then(release, release);
      return run;
    },
    [controller, refreshSlotInfos, setPendingCreationState]
  );

  /**
   * Ensures a cloud league can sync: finishes any pending server creation and
   * checks membership (auto-rejoining legacy saves; prompting for a password
   * when the league requires one).
   */
  const ensureCloudAccess = useCallback(
    async (
      snap: LeagueSnapshot,
      force = false
    ): Promise<{ ok: boolean; snapshot: LeagueSnapshot; reason?: string; message?: string }> => {
      if (!leagueSyncsToCloud(snap) || snap.players.length === 0) {
        return { ok: true, snapshot: snap };
      }
      let cur = snap;
      if (pendingCreationRef.current || cur.league.id.startsWith('pending-')) {
        const retried = await retryPendingLeagueCreation(cur);
        cur = retried.snapshot;
        if (retried.pending) {
          return { ok: false, snapshot: cur, reason: 'pending', message: retried.error };
        }
      }
      // Terminal membership results (deleted, removed, denied) are owned by
      // PersistController: polls do not repeat an alert, permanent codes block
      // cloud work, and a manual Sync passes force=true to check again and
      // allow one new alert.
      const dead = controller.deadLeagueInfo(cur.league.id);
      if (skipCloudCheck(dead, force) && dead) {
        return { ok: false, snapshot: cur, reason: dead.code, message: dead.message };
      }
      const gmId = playerIdRef.current ?? (await getOrCreatePlayerId());
      const membership = await ensureLeagueMembership(cur.league.id, gmId);
      if (!membership.ok) {
        const decision = membershipFailureDecision(membership.code, {
          rejoinSuppressed: rejoinSuppressedRef.current === cur.league.id,
        });
        if (decision === 'report') {
          controller.reportAccessFailure(cur.league.id, membership.code, membership.message);
        } else if (decision === 'rejoin') {
          setRejoinPrompt({ leagueId: cur.league.id });
        } else if (decision === 'offline') {
          setCloudOffline(true);
        }
        return { ok: false, snapshot: cur, reason: membership.code, message: membership.message };
      }
      controller.clearAccessFailure(cur.league.id);
      return { ok: true, snapshot: cur };
    },
    [retryPendingLeagueCreation, controller]
  );

  // Server-day catch-up, known box-score ids and the box-score id setter.
  const { boxScoreIds, setBoxScoreIds, rememberBoxIds, catchUpServerDays: rawCatchUpServerDays } =
    useCatchUpServerDays(controller);
  // Catch-up saves bypass the persist controller, so refresh slot metadata and
  // check cloud access/pending creation before any cloud hook work.
  const catchUpServerDays = useCallback(
    async (
      snap: LeagueSnapshot,
      boxes: Record<string, GameSimulationResult>,
      onProgress?: (label: string) => void,
      forceAccess = false
    ) => {
      let startSnap = snap;
      if (leagueSyncsToCloud(startSnap) && startSnap.players.length > 0) {
        const access = await ensureCloudAccess(startSnap, forceAccess);
        startSnap = access.snapshot;
        if (!access.ok) {
          // Keep real server time so a removed/denied member is not shown as
          // offline with a misleading local-clock state.
          const time = await fetchServerTime(true);
          return {
            snapshot: startSnap,
            boxScores: boxes,
            daysSimulated: 0,
            serverTime: time,
            saveFailed: false,
            accessBlocked: true,
          };
        }
        // Pull a newer cloud row before catch-up. A server clock tick flips
        // serverManagedClock and can advance the league, but a local copy that
        // has not seen that flag would only check its stale nextSimTimestamp
        // (Sync and foreground catch-up then appeared to do nothing).
        if (!startSnap.league.id.startsWith('pending-')) {
          const remoteRev = await fetchLeagueRev(startSnap.league.id);
          if (remoteRev !== null && remoteRev > (startSnap.cloudRev ?? -1)) {
            const pulled = await pullLeagueFromCloud(
              startSnap.league.id,
              startSnap.userTeamId,
              false,
              {
                localPrefs: {
                  watchlistIds: startSnap.watchlistIds,
                  newsSeenKey: startSnap.newsSeenKey,
                },
              }
            );
            if (
              pulled.snapshot &&
              pulled.snapshot.league.id === startSnap.league.id &&
              (pulled.snapshot.cloudRev ?? 0) > (startSnap.cloudRev ?? -1)
            ) {
              startSnap = pulled.snapshot;
              if (pulled.sharedBoxScoreIds) {
                setCloudBoxScoreIds(new Set(pulled.sharedBoxScoreIds));
              }
              const saved = await saveLocalSnapshot(startSnap);
              if (!saved.ok) alertSaveFailed(saved.error);
              controller.setLatest(startSnap);
              controller.recordCloudRev(startSnap);
              controller.markCloudSynced(startSnap);
            }
          }
        }
      }
      const res = await rawCatchUpServerDays(startSnap, boxes, onProgress);
      if (res.accessError) {
        // Record the terminal result (alert once; a manual Sync rechecks) and
        // discard any simulated days from this blocked batch.
        const code = res.accessErrorCode ?? 'access_denied';
        controller.reportAccessFailure(startSnap.league.id, code, res.accessError);
        return { ...res, daysSimulated: 0, accessBlocked: true };
      }
      void recordLeagueSlotMeta(activeSlotIdRef.current, res.snapshot);
      return res;
    },
    [rawCatchUpServerDays, ensureCloudAccess, controller]
  );

  // Retry a pending league creation periodically while the app is open.
  useEffect(() => {
    if (!pendingCloudCreation) return;
    const timer = setInterval(() => {
      const cur = snapshotRef.current;
      if (!cur || cur.players.length === 0 || busyRef.current || catchingUpRef.current) return;
      void retryPendingLeagueCreation(cur);
    }, 30000);
    return () => clearInterval(timer);
  }, [pendingCloudCreation, retryPendingLeagueCreation]);

  // Keeping simulating in a ref lets the AppState listener (subscribed once)
  // skip foreground catch-up while a Sim Day/Week/Playoffs run is still going.
  const setSimulatingSafe = useCallback((busy: boolean) => {
    simulatingRef.current = busy;
    setSimulating(busy);
  }, []);

  const setThemeMode = useCallback((m: ThemeMode) => {
    setThemeModeState(m);
    void AsyncStorage.setItem(THEME_STORAGE_KEY, m);
  }, []);

  const updateAppSetting = useCallback(<K extends keyof AppSettings,>(key: K, value: AppSettings[K]) => {
    const next = { ...appSettingsRef.current, [key]: value } as AppSettings;
    appSettingsRef.current = next;
    setAppSettings(next);
    if (key === 'haptics') setHapticsEnabled(next.haptics);
    void saveAppSettings(next);
  }, []);

  // Remember that the user has had a league at least once. This hides the
  // fresh-install How to Play button for good, even after deleting all leagues.
  const hasEverHadLeague = !!snapshot && snapshot.players.length > 0;
  useEffect(() => {
    if (hasEverHadLeague && !appSettingsRef.current.hasCreatedLeague) {
      updateAppSetting('hasCreatedLeague', true);
    }
  }, [hasEverHadLeague, updateAppSetting]);

  // Marks a Getting started step only after the real action happens (lineup
  // change, player card opened, goals acknowledged, League tab opened).
  const markStarterStep = useCallback(
    (id: StarterChecklistId) => {
      const snap = snapshotRef.current;
      if (!snap) return;
      const map = appSettingsRef.current.onboardingChecklists ?? {};
      const current = map[snap.league.id] ?? {};
      const done = normalizeStarterDone(current.starterDone);
      if (done.includes(id)) return;
      updateAppSetting('onboardingChecklists', {
        ...map,
        [snap.league.id]: { ...current, starterDone: [...done, id] },
      });
    },
    [updateAppSetting]
  );
  const handlePlayerOpened = useCallback(() => markStarterStep('player'), [markStarterStep]);

  // Debug action log: records recent actions while the debug toggle is on.
  const dbg = useCallback((message: string) => {
    if (!appSettingsRef.current.debugActionLog) return;
    console.log('[debug]', message);
    const stamp = new Date().toLocaleTimeString();
    setDebugLog((prev) => [`${stamp} ${message}`, ...prev].slice(0, 40));
  }, []);

  // Accent colors follow the user's franchise. The undealt league shell
  // pre-assigns a random userTeamId for the picker highlight — ignore it until
  // rosters exist so the theme falls back to the brand gold.
  const userLogo =
    snapshot && snapshot.players.length > 0
      ? snapshot.teams.find((t) => t.id === snapshot.userTeamId)?.logo
      : undefined;
  const theme = useMemo(
    () =>
      buildTheme(
        resolvedThemeMode,
        appSettings.teamAccent ? userLogo : null,
        appSettings.highContrast
      ),
    [resolvedThemeMode, userLogo, appSettings.highContrast, appSettings.teamAccent]
  );
  const styles = useMemo(() => makeStyles(theme), [theme]);

  /**
   * Shows the busy overlay, yields a frame so it actually paints, then runs
   * the (usually CPU-heavy, synchronous) work. The native spinner keeps
   * animating even while the JS thread is blocked.
   */
  const runWithBusy = useCallback(
    async (label: string, work: () => void | Promise<void>) => {
      setBusyLabel(label);
      busyRef.current = true;
      await new Promise((r) => setTimeout(r, 80));
      try {
        await work();
      } finally {
        busyRef.current = false;
        setBusyLabel(null);
      }
    },
    []
  );

  // Persists the snapshot (local first, then cloud). New multiplayer leagues
  // are created through league-admin before the first cloud UPDATE; the
  // temporary `pending-...` id never reaches cloud tables. The newest-wins
  // queue, prefs-only debounce and Sync Conflict choice live in the controller.
  const persist = useCallback(
    async (
      next: LeagueSnapshot,
      nextBoxes?: Record<string, GameSimulationResult>,
      opts?: { auto?: boolean }
    ) => {
      setLastLocalSaveAt(new Date().toISOString());
      dbg(
        `Save: ${next.league.seasonYear} season, day ${next.league.currentGameDay} (${next.players.length} players)`
      );
      let effective = next;
      if (leagueSyncsToCloud(effective)) {
        const marker = await getPendingLeagueCreation();
        if (marker && marker.leagueId === effective.league.id) {
          if (effective.players.length === 0) {
            controller.setLatest(effective);
            setSnapshot(effective);
            await saveLocalSnapshot(effective);
            return;
          }
          const retried = await retryPendingLeagueCreation(effective);
          if (retried.pending) {
            // Offline or failed creation: stay local; retried later without
            // pushing the temporary id to the cloud.
            controller.setLatest(retried.snapshot);
            setSnapshot(retried.snapshot);
            await saveLocalSnapshot(retried.snapshot);
            if (nextBoxes) await saveLocalBoxScores(nextBoxes);
            void recordLeagueSlotMeta(activeSlotIdRef.current, retried.snapshot);
            if (retried.terminal && retried.error) {
              appAlert('League Creation Failed', retried.error);
            }
            return;
          }
          effective = retried.snapshot;
        }
        // Automatic catch-up saves are not GM actions: only real user actions
        // refresh the idle-league activity record.
        if (!opts?.auto) effective = recordTeamAction(effective, Date.now());
      }
      return controller.persist(effective, nextBoxes);
    },
    [controller, dbg, retryPendingLeagueCreation]
  );

  // One-step undo for roster moves: keep the snapshot from before the action.
  const offerUndo = useCallback((prev: LeagueSnapshot, label: string) => {
    setUndoOffer({ snapshot: prev, label });
  }, []);
  const clearUndo = useCallback(() => setUndoOffer(null), []);
  const handleUndo = useCallback(() => {
    if (!undoOffer) return;
    const previous = undoOffer.snapshot;
    setUndoOffer(null);
    const current = snapshotRef.current;
    // Never apply an undo from another league, or after time moved on (a sim
    // or cloud clock step) since the action being undone.
    if (
      !current ||
      current.league.id !== previous.league.id ||
      current.league.seasonYear !== previous.league.seasonYear ||
      current.league.currentGameDay !== previous.league.currentGameDay
    ) {
      return;
    }
    setSnapshot(previous);
    void persist(previous);
  }, [undoOffer, persist]);

  // Switching leagues drops any undo from the league being closed.
  const activeLeagueIdForUndo = snapshot?.league.id;
  useEffect(() => {
    setUndoOffer((cur) =>
      cur && cur.snapshot.league.id !== activeLeagueIdForUndo ? null : cur
    );
  }, [activeLeagueIdForUndo]);

  // Cancel a pending prefs-only cloud push when the app unmounts.
  useEffect(() => () => controller.cancelScheduledPush(), [controller]);

  // Marks the news wire as read up to the newest item (drives the badge)
  const handleNewsViewed = useCallback(() => {
    const newest = snapshot?.news?.[0];
    if (!snapshot || !newest) return;
    const key = newsItemKey(newest);
    if (snapshot.newsSeenKey === key) return;
    // Passive view state: do not count it as a GM action or reset idle seasons.
    void persist({ ...snapshot, newsSeenKey: key }, undefined, { auto: true });
  }, [snapshot, persist]);

  // Fetch a single game's box score from local storage on demand. Reads the
  // ref and uses a functional update so the callback identity stays stable.
  const visibleBoxScoreIds = useMemo(
    () =>
      new Set([
        ...boxScoreIds,
        ...cloudBoxScoreIds,
        ...Object.keys(snapshot?.sharedBoxScores ?? {}),
      ]),
    [boxScoreIds, cloudBoxScoreIds, snapshot?.sharedBoxScores]
  );

  const handleLoadBoxScore = useCallback(async (gameId: string) => {
    const cached = boxScoresRef.current[gameId];
    if (cached) return cached;
    const snap = snapshotRef.current;
    const box =
      snap?.sharedBoxScores?.[gameId] ??
      (await loadLocalBoxScore(gameId)) ??
      // Cloud leagues keep recent sims as per-game rows in league_box_scores
      // (~20KB each) — fetch just this game instead of the whole payload.
      (leagueSyncsToCloud(snap) && snap && !snap.league.id.startsWith('pending-')
        ? await (async () => {
            const session = await ensureCloudSession();
            if (!session.ok) return undefined;
            const box = await fetchLeagueBoxScore(
              session.client,
              snap.league.id,
              gameId
            ).catch(() => null);
            if (box) {
              void saveLocalBoxScores({ [gameId]: box }).then((ids) => {
                if (ids) setBoxScoreIds(new Set(ids));
              });
            }
            return box ?? undefined;
          })()
        : undefined);
    if (box) {
      setBoxScores((prev) => ({ ...prev, [gameId]: box }));
    }
    return box ?? null;
  }, []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      const [slotIndex, storedTheme, storedSettings, pid] = await Promise.all([
        loadSlotIndex(),
        AsyncStorage.getItem(THEME_STORAGE_KEY),
        loadAppSettings(),
        getOrCreatePlayerId(),
      ]);
      if (!mounted) return;
      // Pre-slots cloud leagues lived in the legacy 'main' keys: move them to
      // the dedicated multiplayer namespace once so local leagues can use
      // main. This runs regardless of the active slot — checking only the
      // resolved slot would strand a cloud league in 'main' while s1/s2/mp
      // are in use. Skipped when 'mp' already has a save (never overwrite).
      const mpNs = nsForSlot(MP_SLOT_ID);
      // A snapshot row can exceed Android's ~2MB CursorWindow limit (legacy
      // saves with inline sharedBoxScores): a failed read must not reject the
      // whole startup — treat it as missing and let the normal load path run.
      const [mainSnapRaw, mpSnapRaw] = await Promise.all([
        AsyncStorage.getItem(`${MAIN_STORAGE_NS}snapshot:v1`).catch(() => null),
        AsyncStorage.getItem(`${mpNs}snapshot:v1`).catch(() => null),
      ]);
      let mpMigrated = false;
      if (mainSnapRaw && !mpSnapRaw) {
        try {
          const parsed = JSON.parse(mainSnapRaw) as {
            league?: { multiplayer?: boolean };
            players?: unknown[];
          } | null;
          if (
            parsed?.league?.multiplayer !== false &&
            (parsed?.players?.length ?? 0) > 0
          ) {
            await moveLeagueNamespace(MAIN_STORAGE_NS, mpNs);
            mpMigrated = true;
            // Drop the old main slot row as well; otherwise the same league
            // shows twice in Saved Leagues (main + mp) after the move.
            await deleteLeagueSlotData(MAIN_SLOT_ID);
            const migrated = await loadLocalSnapshot(mpNs);
            if (migrated.snapshot) {
              await recordLeagueSlotMeta(MP_SLOT_ID, migrated.snapshot);
            }
          }
        } catch {
          // Corrupt main snapshot: the normal load path handles it.
        }
      } else if (
        !mainSnapRaw &&
        mpSnapRaw &&
        slotIndex.slots.some(
          (s) => s.slotId === MAIN_SLOT_ID && s.kind === 'multiplayer'
        )
      ) {
        // Older builds left a stale main slot row after the main→mp migration.
        await deleteLeagueSlotData(MAIN_SLOT_ID);
        slotIndex.slots = slotIndex.slots.filter((s) => s.slotId !== MAIN_SLOT_ID);
        if (slotIndex.activeSlotId === MAIN_SLOT_ID) {
          slotIndex.activeSlotId = MP_SLOT_ID;
        }
      }

      // Resolve which saved league to open: the persisted active slot, falling
      // back to the first dealt league, then 'main'. When the migration just
      // emptied 'main' and it was the active slot, open the multiplayer slot.
      let slotId = slotIndex.activeSlotId;
      const slotKnown =
        slotId === MAIN_SLOT_ID || slotIndex.slots.some((s) => s.slotId === slotId);
      if (!slotKnown) {
        slotId = slotIndex.slots.find((s) => s.dealt)?.slotId ?? MAIN_SLOT_ID;
      }
      if (mpMigrated && slotId === MAIN_SLOT_ID) slotId = MP_SLOT_ID;
      let ns = nsForSlot(slotId);
      setActiveStorageNamespace(ns);
      let loadResult = await loadLocalSnapshot(ns);
      const [storedBoxIds, unsyncedLeagueId, pendingCreation] = await Promise.all([
        listStoredBoxScoreIds(ns),
        getUnsyncedCloudFlag(),
        getPendingLeagueCreation(),
      ]);
      if (!mounted) return;
      activeSlotIdRef.current = slotId;
      setActiveSlotId(slotId);
      // Persist the resolved slot when it differs (migration moved main→mp,
      // or the stored active slot no longer holds a save) so the next launch
      // doesn't reopen an empty slot.
      if (slotId !== slotIndex.activeSlotId) void setActiveSlot(slotId);
      const storedSnap = loadResult.snapshot;
      const needsResave = Boolean(loadResult.needsResave);
      if (storedTheme === 'light' || storedTheme === 'dark' || storedTheme === 'system') {
        setThemeModeState(storedTheme);
      }
      appSettingsRef.current = storedSettings;
      setAppSettings(storedSettings);
      setHapticsEnabled(storedSettings.haptics);
      setBoxScoreIds(new Set(storedBoxIds));
      setPlayerId(pid);
      void refreshSlotInfos();
      alertStartupWarning(appAlert, loadResult.warning);
      const { initial, showOnboarding: showOnboardingNow, saveInitial } = planStartupLoad(
        loadResult,
        createLeagueShellSnapshot
      );
      // First run opens the main menu; the franchise picker opens from there.
      if (showOnboardingNow && saveInitial) await saveLocalSnapshot(initial);
      const pendingCreationMatches =
        Boolean(pendingCreation) &&
        pendingCreation?.leagueId === initial.league.id &&
        leagueSyncsToCloud(initial);
      if (pendingCreationMatches) setPendingCreationState(true);
      // An undealt shell (players: []) can't sim — show it and skip server
      // catch-up until the GM picks a franchise and rosters are dealt.
      if (initial.players.length === 0) {
        if (!mounted) return;
        const shell = applyStartupState(initial, pid);
        controller.setLatest(shell);
        controller.recordCloudRev(shell);
        setSnapshot(shell);
        setLoading(false);
        void recordLeagueSlotMeta(slotId, shell);
        if (shell !== initial) await saveLocalSnapshot(shell);
        else if (needsResave && storedSnap) await saveLocalSnapshot(initial);
        void fetchServerTime(leagueSyncsToCloud(shell) && !pendingCreationMatches).then((time) => {
          if (mounted) setServerTime(time);
        });
        return;
      }
      let startSnap = initial;
      if (pendingCreationMatches) {
        const retried = await retryPendingLeagueCreation(initial);
        startSnap = retried.snapshot;
        if (retried.pending) {
          // Still waiting on server creation: stay local until it succeeds.
          if (!mounted) return;
          const finalSnap = applyStartupState(startSnap, pid);
          controller.setLatest(finalSnap);
          setSnapshot(finalSnap);
          setLoading(false);
          void recordLeagueSlotMeta(slotId, finalSnap);
          await saveLocalSnapshot(finalSnap);
          void fetchServerTime(false).then((time) => {
            if (mounted) setServerTime(time);
          });
          return;
        }
      }
      // Show the loaded league first; network catch-up must not hold the splash.
      controller.setLatest(startSnap);
      setSnapshot(startSnap);
      setLoading(false);
      // A previous session left an unsynced change for this cloud league:
      // queue it so catch-up retries the push before pulling a newer remote row.
      if (
        unsyncedLeagueId &&
        unsyncedLeagueId === startSnap.league.id &&
        leagueSyncsToCloud(startSnap)
      ) {
        controller.markPendingPush(startSnap);
      }
      // Single-player/local mode with "Sim while away" off: never catch up on
      // the clock. Cloud/multiplayer leagues always catch up so every device
      // stays in sync.
      if (!leagueSyncsToCloud(startSnap) && !storedSettings.autoSimWhileAway) {
        const finalSnap = applyStartupState(startSnap, pid);
        controller.setLatest(finalSnap);
        controller.recordCloudRev(finalSnap);
        setSnapshot(finalSnap);
        void recordLeagueSlotMeta(slotId, finalSnap);
        void fetchServerTime(false).then((time) => {
          if (mounted) setServerTime(time);
        });
        if (finalSnap !== startSnap) await saveLocalSnapshot(finalSnap);
        else if (needsResave && storedSnap) await saveLocalSnapshot(startSnap);
        return;
      }
      catchingUpRef.current = true;
      try {
        if (!mounted) return;
        await runWithBusy('Catching up on game days...', async () => {
          const checked = await catchUpServerDays(startSnap, {}, (label) => setBusyLabel(label));
          if (!mounted) return;
          // Add missing season goals; local saves auto-claim their franchise,
          // but cloud saves must not re-claim a team a commissioner freed.
          const finalSnap = applyStartupState(checked.snapshot, pid, {
            autoClaim: !leagueSyncsToCloud(checked.snapshot),
          });
          controller.setLatest(finalSnap);
          controller.recordCloudRev(finalSnap);
          setSnapshot(finalSnap);
          void recordLeagueSlotMeta(slotId, finalSnap);
          setBoxScores(checked.boxScores);
          setServerTime(checked.serverTime);
          if (checked.sharedBoxScoreIds) {
            setCloudBoxScoreIds(new Set(checked.sharedBoxScoreIds));
          }
          if (checked.saveFailed) alertSaveFailed(checked.saveError);
          // The rev probe can skip the pull entirely (unchanged cloud rev),
          // leaving cloud box-score ids unloaded — fetch the tiny id list
          // directly so shared games stay discoverable after a cold start.
          if (leagueSyncsToCloud(finalSnap) && !finalSnap.league.id.startsWith('pending-')) {
            if (!checked.sharedBoxScoreIds) {
              void ensureCloudSession()
                .then((session) =>
                  session.ok
                    ? fetchSharedBoxScoreIds(session.client, finalSnap.league.id)
                    : null
                )
                .then((ids) => {
                  if (ids) setCloudBoxScoreIds(new Set(ids));
                })
                .catch(() => {});
            }
          }
          if (finalSnap !== checked.snapshot) {
            // Never push an undealt shell to the cloud — deal first, then sync
            if (finalSnap.players.length > 0) {
              await persist(finalSnap, undefined, { auto: true });
            } else {
              await saveLocalSnapshot(finalSnap);
            }
          } else {
            // The cloud rev / synced snapshot are updated inside catchUpServerDays
            // only when the cloud actually matched the snapshot.
            // Save migrated/legacy layouts once when catch-up advanced nothing.
            if (needsResave && checked.daysSimulated === 0) {
              await saveLocalSnapshot(finalSnap);
            }
          }
        });
      } finally {
        catchingUpRef.current = false;
      }
    })();
    return () => {
      mounted = false;
    };
  }, [catchUpServerDays, persist, runWithBusy, controller, refreshSlotInfos, retryPendingLeagueCreation, setPendingCreationState]);

  const handleSimComplete = useCallback(
    (before: LeagueSnapshot, after: LeagueSnapshot) => {
      dbg(
        `Sim: ${before.league.seasonYear} day ${before.league.currentGameDay} -> ${after.league.seasonYear} day ${after.league.currentGameDay}`
      );
      if (
        appSettingsRef.current.smartNotifications &&
        !leagueSyncsToCloud(after)
      ) {
        void notifySmartEvents(before, after);
      }
      // Any sim invalidates a pending undo from an earlier roster move.
      setUndoOffer(null);
      const userTeamId = after.userTeamId;
      const milestone = detectMilestone(before, after);
      if (milestone) {
        setSimSplash(null);
        setSimMilestone(milestone);
        simMilestoneShownRef.current = true;
        return;
      }
      setSimMilestone(null);
      simMilestoneShownRef.current = false;
      const beforeById = new Map(before.schedule.map((g) => [g.id, g]));
      const beforePlayoffIds = new Set(
        (before.playoffs?.series ?? []).flatMap((s) => s.games.map((g) => g.gameId))
      );
      const newlyPlayed = [
        ...after.schedule
          .filter(
            (g) =>
              g.played &&
              !beforeById.get(g.id)?.played &&
              (g.homeTeamId === userTeamId || g.awayTeamId === userTeamId)
          )
          .map((g) => ({
            id: g.id,
            gameDay: g.gameDay,
            homeTeamId: g.homeTeamId,
            awayTeamId: g.awayTeamId,
            homeScore: g.homeScore,
            awayScore: g.awayScore,
          })),
        // Playoff games live on the bracket, not on the regular-season schedule.
        ...(after.playoffs?.series ?? []).flatMap((s) =>
          s.games
            .filter(
              (g) =>
                !beforePlayoffIds.has(g.gameId) &&
                (g.homeTeamId === userTeamId || g.awayTeamId === userTeamId)
            )
            .map((g) => ({
              id: g.gameId,
              gameDay: g.gameDay,
              homeTeamId: g.homeTeamId,
              awayTeamId: g.awayTeamId,
              homeScore: g.homeScore,
              awayScore: g.awayScore,
            }))
        ),
      ].sort((a, b) => a.gameDay - b.gameDay || a.id.localeCompare(b.id));
      if (newlyPlayed.length === 0) return;
      const game = newlyPlayed.reduce((a, b) => (b.gameDay >= a.gameDay ? b : a));
      const home = after.teams.find((t) => t.id === game.homeTeamId);
      const away = after.teams.find((t) => t.id === game.awayTeamId);
      if (!home || !away) return;
      const recap: GameSplashResult[] = [];
      for (const g of newlyPlayed) {
        const gHome = after.teams.find((t) => t.id === g.homeTeamId);
        const gAway = after.teams.find((t) => t.id === g.awayTeamId);
        if (!gHome || !gAway) continue;
        const userIsHome = g.homeTeamId === userTeamId;
        const userScore = userIsHome ? g.homeScore ?? 0 : g.awayScore ?? 0;
        const oppScore = userIsHome ? g.awayScore ?? 0 : g.homeScore ?? 0;
        const opponent = userIsHome ? gAway : gHome;
        recap.push({
          gameDay: g.gameDay,
          opponentAbbr: opponent.abbreviation,
          userScore,
          oppScore,
          outcome: userScore === oppScore ? 'tie' : userScore > oppScore ? 'win' : 'loss',
        });
      }
      setSimSplash({
        home,
        away,
        homeScore: game.homeScore ?? 0,
        awayScore: game.awayScore ?? 0,
        userTeamId,
        recap,
      });
    },
    [dbg]
  );
  const dismissSplash = useCallback(() => setSimSplash(null), []);
  const dismissMilestone = useCallback(() => {
    setSimMilestone(null);
    simMilestoneShownRef.current = false;
    const pending = pendingStopAlertRef.current;
    if (pending) {
      pendingStopAlertRef.current = null;
      appAlert(pending.title, pending.message, [{ text: 'OK' }]);
    }
  }, []);

  // Shared leagues: only the commissioner advances time by hand (the server
  // clock does it automatically once serverManagedClock flips on).
  const canAdvanceTime = snapshot ? canAdvanceLeagueTime(snapshot, playerId) : false;

  const { handleSimDays, handleSimPlayoffs } = useSimHandlers({
    snapshot,
    boxScores,
    simulating,
    setSimulating: setSimulatingSafe,
    setBusyLabel,
    persist,
    rememberBoxIds,
    stopOnEvents: appSettings.stopSimOnEvents,
    canAdvanceTime,
    onSimComplete: handleSimComplete,
    onSimStopped: (reason, simulatedDays) => {
      if (reason.kind === 'tradeOffer') {
        // A new CPU trade offer: the user can decline it here or open the
        // Trade tab to view and accept it. Accepting stays on the Trade tab.
        appAlert(
          'New trade offer',
          `Stopped after ${simulatedDays} ${simulatedDays === 1 ? 'day' : 'days'} — ${reason.message}`,
          [
            {
              text: 'Decline',
              style: 'cancel',
              onPress: () => {
                const res = respondToOfferRef.current(false);
                if (res && !res.ok && res.error) {
                  appAlert('Could not decline offer', res.error);
                }
              },
            },
            { text: 'View Offer', onPress: () => setActiveTab('trade') },
          ]
        );
        return;
      }
      const title = 'Sim stopped';
      const message = `Stopped after ${simulatedDays} ${simulatedDays === 1 ? 'day' : 'days'} — ${reason.title}.\n\n${reason.message}`;
      if (simMilestoneShownRef.current) {
        // A milestone modal is up: wait for its dismissal so two overlays
        // never stack on top of each other.
        pendingStopAlertRef.current = { title, message };
        return;
      }
      appAlert(title, message, [{ text: 'OK' }]);
    },
  });

  // Debug actions: advance 10 days or run league days until the offseason.
  const handleDebugAdvanceDays = useCallback(() => {
    dbg('Debug: advance 10 days');
    void handleSimDays(10);
  }, [handleSimDays, dbg]);

  const handleDebugSkipToOffseason = useCallback(async () => {
    const start = snapshotRef.current;
    const allowed =
      canAdvanceTime ||
      Boolean(start && leagueSyncsToCloud(start) && isLeagueCommissioner(start, playerId));
    if (!start || start.players.length === 0 || simulatingRef.current || !allowed) return;
    setSimulatingSafe(true);
    setUndoOffer(null);
    dbg('Debug: skip to offseason started');
    await runWithBusy('Skipping to offseason...', async () => {
      let current = start;
      const merged = { ...boxScoresRef.current };
      try {
        for (let i = 0; i < 400; i++) {
          const phase = getSeasonPhase(current);
          if (phase === 'offseason' || phase === 'finished') break;
          const step = simulateLeagueDay(current, true);
          if (!step.simulated) {
            current = step.snapshot;
            break;
          }
          current = step.snapshot;
          Object.assign(merged, step.results);
          if (i % 5 === 4) await new Promise((r) => setTimeout(r, 0));
        }
        // A crowned champion still needs the offseason opened (awards, aging,
        // expiring contracts). beginOffseasonSteps also plays out any playoff
        // days the loop did not reach.
        const endedPhase = getSeasonPhase(current);
        if (endedPhase === 'finished' || endedPhase === 'playoffs') {
          const gen = beginOffseasonSteps(current);
          for (;;) {
            const next = gen.next();
            if (next.done) {
              current = next.value.snapshot;
              break;
            }
            setBusyLabel(next.value.label);
            await new Promise((r) => setTimeout(r, 0));
          }
        }
        // Shared-clock leagues compare nextSimTimestamp against server time;
        // restamp it so the clock resumes one interval from now instead of
        // racing through catch-up steps.
        if (leagueSyncsToCloud(current)) {
          const time = await fetchServerTime(true);
          const intervalMs = Math.max(1, current.league.simIntervalHours) * 60 * 60 * 1000;
          current = {
            ...current,
            league: {
              ...current.league,
              nextSimTimestamp: new Date(time.ms + intervalMs).toISOString(),
            },
          };
        }
        // Mirror the shared clock: keep the most recent box scores so other
        // devices can open them. state_json no longer carries payloads, so
        // push them to the per-game side tables directly. `merged` only holds
        // games this device simulated or opened — union with the cloud set
        // first or the write's prune would delete box scores other devices
        // (or the clock) produced. Skip the push when the cloud read fails:
        // a local-only write would prune rows we couldn't see.
        const recentBoxes = Object.fromEntries(Object.entries(merged).slice(-120));
        // sharedBoxScores is a cloud-league field; a single-player save keeps
        // its box scores in the local per-game store only.
        if (leagueSyncsToCloud(current)) {
          current = { ...current, sharedBoxScores: recentBoxes };
        }
        rememberBoxIds(merged);
        // Skip to Offseason is a deliberate commissioner action: keep the
        // default persist so the GM's idle-league activity record refreshes.
        await persist(current, merged);
        if (leagueSyncsToCloud(current) && !current.league.id.startsWith('pending-')) {
          const session = await ensureCloudSession();
          const cloudBoxes = session.ok
            ? await fetchSharedBoxScores(session.client, current.league.id).catch(() => null)
            : null;
          if (session.ok && cloudBoxes) {
            const union = Object.fromEntries(
              Object.entries({ ...cloudBoxes, ...merged }).slice(-120)
            );
            setCloudBoxScoreIds((prev) => new Set([...prev, ...Object.keys(union)]));
            void pushSharedBoxScores(session.client, current.league.id, union).catch(() => {});
          } else {
            setCloudBoxScoreIds((prev) => new Set([...prev, ...Object.keys(recentBoxes)]));
          }
        }
        dbg(
          `Debug: skip to offseason done (season ${current.league.seasonYear}, phase ${getSeasonPhase(current)})`
        );
      } finally {
        setSimulatingSafe(false);
      }
    });
  }, [runWithBusy, persist, rememberBoxIds, dbg, setSimulatingSafe, canAdvanceTime, playerId]);

  const handleSyncServer = useCallback(async () => {
    if (
      !snapshot ||
      snapshot.players.length === 0 ||
      catchingUpRef.current ||
      simulatingRef.current
    )
      return;
    // Single-player/local mode with "Sim while away" off: Sync must not advance game days.
    if (!leagueSyncsToCloud(snapshot) && !appSettingsRef.current.autoSimWhileAway) {
      const time = await fetchServerTime(false);
      setServerTime(time);
      return;
    }
    catchingUpRef.current = true;
    rejoinSuppressedRef.current = null;
    try {
      await runWithBusy('Syncing with server...', async () => {
      if (controller.conflictPromptOpen) return;
      // Retry a queued offline push before pulling, stop on conflict/alert,
      // and allow one new access alert for this manual recheck.
      const gate = await prepareManualSync(
        {
          armRecheck: (leagueId) => controller.armAccessRecheck(leagueId),
          hasPendingPush: () => controller.hasPendingPush(),
          retryPendingPush: () => controller.retryPendingPush(),
          conflictPromptOpen: () => controller.conflictPromptOpen,
          accessAlertCount: () => controller.accessAlertCount,
        },
        snapshot.league.id
      );
      if (gate === 'conflict' || gate === 'access-alerted') return;
      if (gate === 'pending-push-failed') {
        Alert.alert(
          'Offline',
          'Could not reach the cloud — your change is saved on this device and will sync when you are back online.'
        );
        return;
      }
      const checked = await catchUpServerDays(
        controller.latest ?? snapshotRef.current ?? snapshot,
        boxScoresRef.current ?? boxScores,
        (label) => setBusyLabel(label),
        true
      );
      controller.setLatest(checked.snapshot);
      setSnapshot(checked.snapshot);
      setBoxScores(checked.boxScores);
      setServerTime(checked.serverTime);
      if (checked.sharedBoxScoreIds) {
        setCloudBoxScoreIds(new Set(checked.sharedBoxScoreIds));
      }
      if (checked.saveFailed) alertSaveFailed(checked.saveError);
      if (
        checked.serverTime.source === 'local-clock' &&
        !checked.accessBlocked &&
        leagueSyncsToCloud(snapshot) &&
        !pendingCreationRef.current &&
        rejoinPrompt === null &&
        !controller.hasPendingPush()
      ) {
        Alert.alert(
          'Offline',
          'Server unreachable — the sim advanced on your local clock and progress is saved on this device. Cloud sync resumes automatically when you\u2019re back online.'
        );
      } else if (checked.daysSimulated > 0 && !checked.accessBlocked) {
        Alert.alert(
          'Server Sync',
          `Advanced ${checked.daysSimulated} game day${checked.daysSimulated === 1 ? '' : 's'}.`
        );
      }
      });
    } finally {
      catchingUpRef.current = false;
    }
  }, [snapshot, boxScores, runWithBusy, catchUpServerDays, controller, rejoinPrompt]);

  // Pulls the active cloud league into memory after a server-side membership
  // or role change (remove/promote). The controller runs the pull on the
  // save/push queue so pending local edits and rev bookkeeping stay safe.
  const refreshActiveCloudLeague = useCallback(
    async (leagueId: string) => {
      const applied = await controller.refreshFromCloudAfterServerChange();
      if (!applied || applied.league.id !== leagueId) return;
      setSnapshot(applied);
      await recordLeagueSlotMeta(activeSlotIdRef.current, applied);
      await refreshSlotInfos();
    },
    [controller, refreshSlotInfos, recordLeagueSlotMeta]
  );

  // Refresh the shared draft board while the app is open. Avoid replacing
  // local edits made while a pull is in flight.
  const liveDraftActive = leagueSyncsToCloud(snapshot) && Boolean(snapshot?.players.length);
  const draftPhaseActive = snapshot?.offseason?.phase === 'draft';
  useEffect(() => {
    if (!liveDraftActive) return;
    let stopped = false;
    let polling = false;
    const refresh = async () => {
      const before = snapshotRef.current;
      if (!before || AppState.currentState !== 'active' || polling ||
          catchingUpRef.current || busyRef.current || simulatingRef.current) return;
      polling = true;
      const seq = controller.seq;
      try {
        await controller.chain;
        if (stopped || seq !== controller.seq) return;
        // Do not pull over an open conflict choice or an offline change that
        // hasn't reached the cloud yet: try to push it first. Membership and
        // pending league creation are checked before any cloud read.
        if (controller.conflictPromptOpen) return;
        if (controller.hasPendingPush()) {
          await controller.retryPendingPush();
          return;
        }
        const access = await ensureCloudAccess(before);
        if (!access.ok || access.snapshot.league.id !== before.league.id) return;
        // Cheap rev probe: the cloud row is ~400KB, but even that is waste
        // when nothing changed — skip the pull entirely on a matching rev.
        const remoteRev = await fetchLeagueRev(before.league.id);
        if (remoteRev !== null && remoteRev <= (before.cloudRev ?? -1)) return;
        // Server-managed leagues pull inside catchUpServerDays (once — the old
        // code pulled here AND inside the hook, doubling every refresh). Local
        // cloud leagues still pull first so catch-up sims the freshest state.
        const checked = before.league.serverManagedClock
          ? await catchUpServerDays(before, boxScoresRef.current)
          : await (async () => {
              const pulled = await pullLeagueFromCloud(
                before.league.id,
                before.userTeamId,
                false,
                {
                  localPrefs: {
                    watchlistIds: before.watchlistIds,
                    newsSeenKey: before.newsSeenKey,
                  },
                }
              );
              if (
                stopped ||
                seq !== controller.seq ||
                !pulled.snapshot ||
                snapshotRef.current?.league.id !== before.league.id ||
                (pulled.snapshot.cloudRev ?? 0) < (before.cloudRev ?? 0)
              ) {
                return null;
              }
              if (pulled.sharedBoxScoreIds) {
                setCloudBoxScoreIds(new Set(pulled.sharedBoxScoreIds));
              }
              return catchUpServerDays(pulled.snapshot, boxScoresRef.current);
            })();
        if (!checked || stopped || seq !== controller.seq) return;
        if (checked.sharedBoxScoreIds) {
          setCloudBoxScoreIds(new Set(checked.sharedBoxScoreIds));
        }
        controller.setLatest(checked.snapshot);
        controller.recordCloudRev(checked.snapshot);
        setSnapshot(checked.snapshot);
        setServerTime(checked.serverTime);
      } finally {
        polling = false;
      }
    };
    void refresh().catch(() => {});
    const timer = setInterval(() => { void refresh().catch(() => {}); }, draftPhaseActive ? 15000 : 60000);
    // Realtime pushes make cross-device updates near-instant; the interval
    // above stays as a fallback if the channel drops.
    const leagueId = snapshot?.league.id;
    let cancelledSub = false;
    let unsubscribe: (() => void) | null = null;
    if (leagueId && !leagueId.startsWith('pending-')) {
      void subscribeLeagueUpdates(leagueId, () => { void refresh().catch(() => {}); })
        .then((fn) => {
          if (cancelledSub) fn?.();
          else unsubscribe = fn;
        })
        .catch(() => {});
    }
    return () => {
      stopped = true;
      cancelledSub = true;
      clearInterval(timer);
      unsubscribe?.();
    };
  }, [liveDraftActive, draftPhaseActive, controller, catchUpServerDays, ensureCloudAccess, snapshot?.league.id]);

  // Single-player sim reminder: keep one local notification scheduled for the
  // league's next sim timestamp while "Sim while away" is on. Cloud leagues
  // already get server push alerts, so this is local-mode only.
  const simReminderKey = `${snapshot?.league.id ?? ''}:${snapshot?.league.nextSimTimestamp ?? ''}`;
  useEffect(() => {
    const local = Boolean(snapshot) && !leagueSyncsToCloud(snapshot);
    const reminders = local && (appSettings.autoSimWhileAway || appSettings.smartNotifications);
    void syncSimReminder(snapshot, reminders);
    if (local && appSettings.smartNotifications) {
      void configureSmartNotifications();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    simReminderKey,
    appSettings.autoSimWhileAway,
    appSettings.smartNotifications,
    snapshot?.league.id,
  ]);

  // Auto catch-up when the app returns to the foreground — the league
  // keeps simulating on the clock while you're away. Server-managed leagues
  // pull the latest cloud state at once (inside catchUpServerDays) instead of
  // waiting for the next poll. Native uses AppState; on web a tab can regain
  // focus without a visibility change, so window focus is listened to as well.
  useEffect(() => {
    const catchUpOnForeground = () => {
      const snap = snapshotRef.current;
      const boxes = boxScoresRef.current;
      if (
        !snap ||
        snap.players.length === 0 ||
        catchingUpRef.current ||
        busyRef.current ||
        simulatingRef.current
      )
        return;
      // Single-player/local mode with "Sim while away" off: do not advance on foreground.
      if (!leagueSyncsToCloud(snap) && !appSettingsRef.current.autoSimWhileAway) return;
      if (controller.conflictPromptOpen) return;
      // A change saved while offline is pushed before any remote pull/catch-up.
      if (controller.hasPendingPush()) {
        catchingUpRef.current = true;
        void controller
          .retryPendingPush()
          .catch(() => {})
          .finally(() => {
            catchingUpRef.current = false;
          });
        return;
      }
      catchingUpRef.current = true;
      void (async () => {
        try {
          await runWithBusy('Catching up on game days...', async () => {
            const checked = await catchUpServerDays(snap, boxes, (label) => setBusyLabel(label));
            controller.setLatest(checked.snapshot);
            setSnapshot(checked.snapshot);
            setBoxScores(checked.boxScores);
            setServerTime(checked.serverTime);
            if (checked.sharedBoxScoreIds) {
              setCloudBoxScoreIds(new Set(checked.sharedBoxScoreIds));
            }
            if (checked.saveFailed) alertSaveFailed(checked.saveError);
            if (checked.daysSimulated > 0 && !checked.accessBlocked) {
              if (
                appSettingsRef.current.smartNotifications &&
                !leagueSyncsToCloud(checked.snapshot)
              ) {
                void notifySmartEvents(snap, checked.snapshot);
              }
              Alert.alert(
                'Welcome back',
                `Simulated ${checked.daysSimulated} game day${checked.daysSimulated === 1 ? '' : 's'} while you were away.`
              );
            }
          });
        } finally {
          catchingUpRef.current = false;
        }
      })();
    };
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') catchUpOnForeground();
    });
    const web = Platform.OS === 'web' && typeof window !== 'undefined';
    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        catchUpOnForeground();
      }
    };
    const onFocus = () => catchUpOnForeground();
    if (web) {
      window.addEventListener('focus', onFocus);
      document.addEventListener('visibilitychange', onVisibility);
    }
    return () => {
      sub.remove();
      if (web) {
        window.removeEventListener('focus', onFocus);
        document.removeEventListener('visibilitychange', onVisibility);
      }
    };
  }, [catchUpServerDays, runWithBusy, controller]);

  const handleJoinCloudLeague = useCallback(
    async (leagueId: string, password?: string): Promise<boolean> => {
      if (!leagueId) return false;
      let joinedOk = false;
      await runWithBusy('Joining league...', async () => {
        // Flush + invalidate the current league before switching namespaces so
        // queued saves cannot write old league data into the mp slot.
        const before = snapshotRef.current;
        if (before && before.players.length > 0) await persist(before);
        await controller.prepareForReplace();
        controller.clearAllAccessFailures();
        // The multiplayer league always lives in its own namespace.
        const mpNs = nsForSlot(MP_SLOT_ID);
        setActiveStorageNamespace(mpNs);
        // Join through league-admin first (membership is the RLS gate); then
        // pull the league row as a member. Never pull by id without joining.
        const gmId = playerIdRef.current ?? (await getOrCreatePlayerId());
        const joinRes = await joinLeagueInCloud(leagueId, {
          gmId,
          ...(password ? { password } : {}),
        });
        if (!joinRes.ok || !joinRes.leagueId) {
          setActiveStorageNamespace(nsForSlot(activeSlotIdRef.current));
          Alert.alert('Join League Failed', joinRes.error ?? 'Could not join league.');
          return;
        }
        // Fetch first without caching: only clear the old multiplayer slot
        // after the join succeeds, and let the claimed snapshot be cached by
        // the persist below instead of writing and immediately deleting it.
        // Never pass the previous league's team id: userTeamId is not stored in
        // the cloud row, so it would claim that team id in the new league.
        const res = await pullLeagueFromCloud(joinRes.leagueId, '', false, {
          includeBoxScores: true,
        });
        if (res.error || !res.snapshot) {
          // Restore the previous namespace so the app keeps working on it.
          setActiveStorageNamespace(nsForSlot(activeSlotIdRef.current));
          Alert.alert('Join League Failed', res.error ?? 'Could not load league.');
          return;
        }
        let joined = res.snapshot;
        // A league with every franchise owned by another GM is full. Stop
        // before touching the saved multiplayer slot or claiming a team.
        const openTeam = joined.teams.find(
          (t) => !t.ownerUserId || (playerId !== null && t.ownerUserId === playerId)
        );
        if (!openTeam) {
          setActiveStorageNamespace(nsForSlot(activeSlotIdRef.current));
          Alert.alert(
            'League Full',
            'Every franchise in this league is managed by another GM. Ask the commissioner to free a team, then try again.'
          );
          return;
        }
        // Game ids aren't league-scoped — drop the old league's box scores
        // so they can't collide with the joined league's games. Wipe the rest
        // of the slot too: a different cloud league's per-season history keys
        // would otherwise be orphaned under the mp namespace.
        await deleteLeagueSlotData(MP_SLOT_ID);
        await clearLocalBoxScores(mpNs);
        setPendingCreationState(false);
        rejoinSuppressedRef.current = null;
        setRejoinPrompt(null);
        setBoxScores({});
        setBoxScoreIds(new Set());
        setCloudBoxScoreIds(new Set(res.sharedBoxScoreIds ?? []));
        controller.setCloudRev(res.snapshot.cloudRev);
        controller.markCloudSynced(res.snapshot);
        // If our previous team doesn't exist or is claimed by another GM,
        // prefer a franchise we already own before an unclaimed one; never
        // fall back to another GM's team.
        let joinedTeam = joined.teams.find((t) => t.id === joined.userTeamId);
        if (
          !joinedTeam ||
          (joinedTeam.ownerUserId && joinedTeam.ownerUserId !== playerId)
        ) {
          const ownedTeam = joined.teams.find(
            (t) => playerId !== null && t.ownerUserId === playerId
          );
          const targetTeam = ownedTeam ?? openTeam;
          joined = { ...joined, userTeamId: targetTeam.id };
          joinedTeam = targetTeam;
        }
        // Claim the franchise if it is unclaimed (or already ours). When a new
        // open team is claimed, release any other claim this GM still owns so
        // a rejoin can never leave one GM with two teams.
        if (
          playerId &&
          joinedTeam &&
          (!joinedTeam.ownerUserId || joinedTeam.ownerUserId === playerId)
        ) {
          const targetId = joinedTeam.id;
          joined = {
            ...joined,
            teams: joined.teams.map((t) => {
              if (t.id === targetId) return claimTeamForGm(t, playerId);
              if (t.ownerUserId === playerId) return releaseTeamClaim(t);
              return t;
            }),
          };
        }
        // Rejoining clears any cached access failure for this league.
        controller.clearAccessFailure(joined.league.id);
        controller.cancelScheduledPush();
        controller.setLatest(joined);
        setSnapshot(joined);
        activeSlotIdRef.current = MP_SLOT_ID;
        setActiveSlotId(MP_SLOT_ID);
        await setActiveSlot(MP_SLOT_ID);
        await recordLeagueSlotMeta(MP_SLOT_ID, joined);
        await refreshSlotInfos();
        await persist(joined);
        const time = await fetchServerTime();
        setServerTime(time);
        setActiveTab('hub');
        // Land the new GM on the franchise picker so they choose their team
        // instead of silently keeping the auto-assigned one.
        setSettingsOpen(true);
        setTeamPickerNonce((n) => n + 1);
        joinedOk = true;
      });
      return joinedOk;
    },
    [runWithBusy, persist, playerId, controller, refreshSlotInfos, setPendingCreationState]
  );

  const handleRejoinSavedLeague = useCallback(
    async (password: string) => {
      const prompt = rejoinPrompt;
      if (!prompt) return;
      const gmId = playerIdRef.current ?? (await getOrCreatePlayerId());
      const res = await joinSavedLeague(prompt.leagueId, gmId, password);
      if (!res.ok) {
        setRejoinPrompt({ leagueId: prompt.leagueId, error: res.message });
        return;
      }
      setRejoinPrompt(null);
      rejoinSuppressedRef.current = null;
      void handleSyncServer();
    },
    [rejoinPrompt, handleSyncServer]
  );

  const handleToggleAutoSimAway = useCallback(
    (value: boolean) => {
      updateAppSetting('autoSimWhileAway', value);
      // Turning it on in local mode: ask for notification permission (for the
      // sim reminder) and start the clock from now so time spent with the
      // setting off does not sim at once.
      const snap = snapshotRef.current;
      if (value && !leagueSyncsToCloud(snap) && snap && snap.players.length > 0) {
        void requestSimReminderPermission();
        const intervalMs = Math.max(1, snap.league.simIntervalHours) * 60 * 60 * 1000;
        persist({
          ...snap,
          league: {
            ...snap.league,
            nextSimTimestamp: new Date(Date.now() + intervalMs).toISOString(),
          },
        });
      }
    },
    [updateAppSetting, persist]
  );

  const handleToggleSmartNotifications = useCallback(
    (value: boolean) => {
      if (!value) {
        updateAppSetting('smartNotifications', false);
        return;
      }
      void requestSmartNotificationPermission().then((granted) => {
        if (!granted) {
          // Keep the setting off when permission is denied or revoked so the
          // toggle matches what the app can actually deliver.
          updateAppSetting('smartNotifications', false);
          Alert.alert(
            'Notifications off',
            'Allow notifications for Dynasty Hoops GM in your device or browser settings to turn on smart alerts.'
          );
          return;
        }
        // The sim-reminder effect reacts to the setting change on its own.
        updateAppSetting('smartNotifications', true);
        void configureSmartNotifications();
      });
    },
    [updateAppSetting]
  );

  // League alerts opt-in: store (or clear) this franchise's Expo token on the
  // team so the shared clock runner can find it in state_json.
  const handleDraftPushToken = useCallback(
    (token: string | null) => {
      const snap = snapshotRef.current;
      if (!snap) return;
      const teams = snap.teams.map((t) => {
        if (t.id !== snap.userTeamId) return t;
        if (token) return { ...t, draftPushToken: token };
        const next = { ...t };
        delete next.draftPushToken;
        return next;
      });
      void persist({ ...snap, teams });
    },
    [persist]
  );

  // Commissioner clock controls: queue a command the scheduled runner applies
  // on its next tick (about a minute).
  const handleClockCommand = useCallback(
    (action: LeagueClockCommand['action']): Promise<boolean> => {
      const snap = snapshotRef.current;
      if (!snap || !playerId) return Promise.resolve(false);
      return (async () => {
        // Server time keeps the runner's staleness check honest across devices.
        const time = await fetchServerTime(leagueSyncsToCloud(snap));
        const res = requestClockCommand(snap, action, playerId, time.ms);
        if (res.ok && res.snapshot) {
          void persist(res.snapshot);
          return true;
        }
        if (res.error) Alert.alert('League Clock', res.error);
        return false;
      })().catch(() => false);
    },
    [persist, playerId]
  );

  const handleReplayHubTour = useCallback(() => {
    if (!snapshot || snapshot.players.length === 0) return;
    setSettingsOpen(false);
    setShowMainMenu(false);
    setShowOnboarding(false);
    setActiveTab('hub');
    // Only the force flag opens the tour; finishing it still marks it seen.
    setHubTourForceOpen(true);
  }, [snapshot]);

  const handleRestoreSnapshot = useCallback(
    (restored: LeagueSnapshot) => {
      // Restoring only rewrites this device; a shared league would be replaced
      // again by the next cloud refresh, so keep backups single-player only.
      if (snapshot && leagueSyncsToCloud(snapshot)) {
        Alert.alert(
          'Backup & restore',
          'Restore is only available for Single Player leagues. Shared leagues sync from the cloud.'
        );
        return;
      }
      // Always sandbox a restore to Single Player: new local id, local-only
      // mode, no cloud rev/clock, no ownership or push tokens.
      const localRestored = sanitizeRestoredSnapshot(restored);
      void runWithBusy('Restoring backup...', async () => {
        await controller.prepareForReplace();
        await clearLocalBoxScores();
        controller.setLatest(localRestored);
        controller.resetCloudState();
        controller.clearAllAccessFailures();
        setPendingCreationState(false);
        setSnapshot(localRestored);
        setBoxScores({});
        setBoxScoreIds(new Set());
        setCloudBoxScoreIds(new Set());
        setUndoOffer(null);
        setSimSplash(null);
        setSimMilestone(null);
        setShowMainMenu(false);
        setShowOnboarding(false);
        setSettingsOpen(false);
        setActiveTab('hub');
        await saveLocalSnapshot(localRestored);
        await recordLeagueSlotMeta(activeSlotIdRef.current, localRestored);
        await refreshSlotInfos();
        Alert.alert('Backup restored', 'The league on this device now matches the backup.');
      });
    },
    [snapshot, runWithBusy, controller, setBoxScoreIds, refreshSlotInfos, setPendingCreationState]
  );

  // ---- Saved-league slots -------------------------------------------------

  /**
   * Loads a slot's snapshot into app state. Switches the storage namespace,
   * reloads snapshot + box-score ids, and optionally runs server catch-up.
   */
  const activateSlot = useCallback(
    async (slotId: string, opts?: { catchUp?: boolean }): Promise<boolean> => {
      const ns = nsForSlot(slotId);
      setActiveStorageNamespace(ns);
      const res = await loadLocalSnapshot(ns);
      if (!res.snapshot) return false;
      const [ids, unsyncedLeagueId, pendingCreation] = await Promise.all([
        listStoredBoxScoreIds(ns),
        getUnsyncedCloudFlag(),
        getPendingLeagueCreation(),
      ]);
      setBoxScores({});
      setBoxScoreIds(new Set(ids));
      // Cloud box-score ids belong to the previous league — the next pull
      // repopulates them for cloud leagues; leaving them would show phantom
      // "box score available" entries on local leagues.
      setCloudBoxScoreIds(new Set());
      controller.resetCloudState();
      // The slot being opened may be a different league: drop cached access
      // failures so its first check runs fresh and can alert again.
      controller.clearAllAccessFailures();
      let snap = res.snapshot;
      const pendingMatches =
        Boolean(pendingCreation) &&
        pendingCreation?.leagueId === snap.league.id &&
        leagueSyncsToCloud(snap);
      setPendingCreationState(pendingMatches);
      if (pendingMatches && snap.players.length > 0) {
        const retried = await retryPendingLeagueCreation(snap);
        snap = retried.snapshot;
        if (retried.pending) {
          controller.setLatest(snap);
          controller.recordCloudRev(snap);
          activeSlotIdRef.current = slotId;
          setActiveSlotId(slotId);
          await setActiveSlot(slotId);
          setSnapshot(snap);
          setUndoOffer(null);
          setSimSplash(null);
          setSimMilestone(null);
          await recordLeagueSlotMeta(slotId, snap);
          await refreshSlotInfos();
          setServerTime(await fetchServerTime(false));
          return true;
        }
      }
      controller.setLatest(snap);
      controller.recordCloudRev(snap);
      // Returning to a cloud league that still has an offline change queued:
      // retry it before any catch-up pull can replace it.
      if (
        unsyncedLeagueId &&
        unsyncedLeagueId === snap.league.id &&
        leagueSyncsToCloud(snap)
      ) {
        controller.markPendingPush(snap);
      }
      activeSlotIdRef.current = slotId;
      setActiveSlotId(slotId);
      await setActiveSlot(slotId);
      setSnapshot(snap);
      setUndoOffer(null);
      setSimSplash(null);
      setSimMilestone(null);
      await recordLeagueSlotMeta(slotId, snap);
      await refreshSlotInfos();
      const time = await fetchServerTime(leagueSyncsToCloud(snap));
      setServerTime(time);
      // Cloud box-score ids are tiny (~1KB) — fetch once per activation so
      // shared games are discoverable even when the rev probe skips pulls
      // (ids only arrive inside pull results, which unchanged revs skip).
      if (leagueSyncsToCloud(snap) && !snap.league.id.startsWith('pending-')) {
        const gmId = playerIdRef.current ?? (await getOrCreatePlayerId());
        const membership = await ensureLeagueMembership(snap.league.id, gmId);
        if (membership.ok) {
          void ensureCloudSession()
            .then((session) =>
              session.ok
                ? fetchSharedBoxScoreIds(session.client, snap.league.id)
                : null
            )
            .then((boxIds) => {
              if (boxIds) setCloudBoxScoreIds(new Set(boxIds));
            })
            .catch(() => {});
        }
      }
      // An undealt shell can't sim — land on the franchise picker instead.
      if (snap.players.length === 0) {
        setShowOnboarding(true);
        setShowMainMenu(false);
        return true;
      }
      if (
        opts?.catchUp &&
        (leagueSyncsToCloud(snap) ||
          appSettingsRef.current.autoSimWhileAway)
      ) {
        catchingUpRef.current = true;
        try {
          const checked = await catchUpServerDays(snap, {}, (label) =>
            setBusyLabel(label)
          );
          controller.setLatest(checked.snapshot);
          controller.recordCloudRev(checked.snapshot);
          setSnapshot(checked.snapshot);
          setBoxScores(checked.boxScores);
          setServerTime(checked.serverTime);
          if (checked.saveFailed) alertSaveFailed(checked.saveError);
        } finally {
          catchingUpRef.current = false;
        }
      }
      return true;
    },
    [controller, catchUpServerDays, refreshSlotInfos, retryPendingLeagueCreation, setPendingCreationState]
  );

  /** Main-menu league picker: swap the open league for another saved slot. */
  const handleSwitchLeague = useCallback(
    async (slotId: string) => {
      if (
        slotId === activeSlotIdRef.current ||
        simulatingRef.current ||
        catchingUpRef.current ||
        busyRef.current
      )
        return;
      await runWithBusy('Loading league...', async () => {
        // Flush the current league into its own namespace first.
        const cur = snapshotRef.current;
        if (cur && cur.players.length > 0) await persist(cur);
        await controller.prepareForReplace();
        const ok = await activateSlot(slotId, { catchUp: true });
        if (!ok) {
          await activateSlot(activeSlotIdRef.current);
          Alert.alert('League Not Found', 'That saved league could not be loaded.');
          return;
        }
        // "Open" on a saved-league row should enter that league right away.
        setShowMainMenu(false);
      });
    },
    [runWithBusy, persist, controller, activateSlot]
  );

  /** Creates an undealt league shell in a free local slot and returns to the
   *  main menu (post-delete fallback — never auto-starts onboarding). */
  const startFreshShellInFreeSlot = useCallback(async () => {
    const index = await loadSlotIndex();
    const target = nextFreeLocalSlot(index) ?? MAIN_SLOT_ID;
    const ns = nsForSlot(target);
    setActiveStorageNamespace(ns);
    await deleteLeagueSlotData(target);
    const fresh = createLeagueShellSnapshot('Dynasty Hoops GM', 8, 5, false);
    controller.resetCloudState();
    controller.clearAllAccessFailures();
    await clearPendingLeagueCreation();
    setPendingCreationState(false);
    controller.setLatest(fresh);
    setSnapshot(fresh);
    await saveLocalSnapshot(fresh);
    setBoxScores({});
    setBoxScoreIds(new Set(await listStoredBoxScoreIds(ns)));
    // A new local league must not keep the previous cloud league's box links.
    setCloudBoxScoreIds(new Set());
    activeSlotIdRef.current = target;
    setActiveSlotId(target);
    await setActiveSlot(target);
    await recordLeagueSlotMeta(target, fresh);
    await refreshSlotInfos();
    setShowOnboarding(false);
    setShowMainMenu(true);
    setActiveTab('hub');
  }, [controller, refreshSlotInfos, setPendingCreationState]);

  /** Deletes a saved league's data; reloads a fallback when it was open. */
  const handleDeleteLeague = useCallback(
    (slotId: string) => {
      const info = slotInfos.find((s) => s.slotId === slotId);
      const label = info?.teamName ?? info?.leagueName ?? 'this league';
      Alert.alert(
        'Delete League',
        `Delete ${label}? Its save, season history and box scores are removed from this device.`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Delete',
            style: 'destructive',
            onPress: () =>
              void runWithBusy('Deleting league...', async () => {
                const wasActive = slotId === activeSlotIdRef.current;
                // Only flush/replace the open league. Deleting another saved
                // league must not clear the active cloud league's pending push.
                if (wasActive) await controller.prepareForReplace();
                await deleteLeagueSlotData(slotId);
                await refreshSlotInfos();
                if (!wasActive) return;
                // The open league was deleted: load another dealt save, or
                // fall back to a fresh shell on the main menu (no auto-start).
                const index = await loadSlotIndex();
                const fallback = index.slots.find((s) => s.dealt);
                if (fallback && (await activateSlot(fallback.slotId, { catchUp: true }))) return;
                await startFreshShellInFreeSlot();
              }),
          },
        ]
      );
    },
    [slotInfos, runWithBusy, controller, refreshSlotInfos, activateSlot, startFreshShellInFreeSlot]
  );

  /** Creates a new undealt league shell in the given slot (clears it first). */
  const startLeagueInSlot = useCallback(
    async (target: string, mode: NewLeagueMode, password?: string) => {
      await runWithBusy('Creating new league...', async () => {
        // Flush the current league into its own namespace, then switch.
        const cur = snapshotRef.current;
        if (cur && cur.players.length > 0) await persist(cur);
        await controller.prepareForReplace();
        controller.clearAllAccessFailures();
        const ns = nsForSlot(target);
        setActiveStorageNamespace(ns);
        await deleteLeagueSlotData(target);
        // Shell only — rosters are dealt when the GM picks a franchise.
        const fresh = createLeagueShellSnapshot(
          'Dynasty Hoops GM',
          8,
          5,
          mode === 'multi'
        );
        controller.resetCloudState();
        if (mode === 'multi') {
          // Durable marker: league-admin create-league runs when rosters are
          // dealt (or on the next retry after an offline failure).
          await setPendingLeagueCreation({ leagueId: fresh.league.id, password });
          setPendingCreationState(true);
        } else {
          // A new Single Player league must never inherit an older pending
          // cloud-creation marker.
          await clearPendingLeagueCreation();
          setPendingCreationState(false);
        }
        controller.setLatest(fresh);
        setSnapshot(fresh);
        await saveLocalSnapshot(fresh);
        setBoxScores({});
        setBoxScoreIds(new Set(await listStoredBoxScoreIds(ns)));
        setCloudBoxScoreIds(new Set());
        activeSlotIdRef.current = target;
        setActiveSlotId(target);
        await setActiveSlot(target);
        await recordLeagueSlotMeta(target, fresh);
        await refreshSlotInfos();
        setShowOnboarding(true);
        setShowMainMenu(false);
        setActiveTab('hub');
      });
    },
    [runWithBusy, persist, controller, refreshSlotInfos, setPendingCreationState]
  );

  // Main menu "New League" / "Join League". Existing leagues are preserved in
  // their slots; only an occupied target slot asks for confirmation.
  const handleJoinLeagueFromMenu = useCallback(
    async (leagueId: string, password?: string) => {
      let ok = false;
      try {
        ok = await handleJoinCloudLeague(leagueId, password);
      } catch {
        ok = false;
      }
      // Stay on the title screen while joining; on success the joined league
      // opens the franchise picker. On failure the menu stays usable (gap fix).
      setShowMainMenu(!ok);
    },
    [handleJoinCloudLeague]
  );

  const handleNewLeagueFromMenu = useCallback(
    (mode?: NewLeagueMode, password?: string) => {
      const snap = snapshotRef.current;
      // Callers that don't pick a mode (Settings "new league") keep the
      // current league's mode so a multiplayer save stays multiplayer.
      const effective: NewLeagueMode =
        mode ?? (snap?.league.multiplayer === false ? 'single' : 'multi');
      // Re-check here so no path can create a league with an invalid password
      // (the server rejects it and the league would stay pending forever).
      if (effective === 'multi' && password) {
        const passwordError = validateLeaguePassword(password);
        if (passwordError) {
          appAlert('League Password', passwordError);
          return;
        }
      }
      if ((!snap || snap.players.length === 0) && effective === 'single') {
        // An undealt shell sitting in the multiplayer slot (for example after
        // cancelling the Multiplayer picker) must not become a single-player
        // league in that slot. Move it to a free local slot instead.
        if (activeSlotIdRef.current === MP_SLOT_ID) {
          void (async () => {
            const index = await loadSlotIndex();
            const free = nextFreeLocalSlot(index);
            if (!free) {
              Alert.alert(
                'League Slots Full',
                `You already have ${MAX_LOCAL_LEAGUES} single-player leagues. Delete one from the league list to start a new one.`
              );
              return;
            }
            setShowMainMenu(false);
            await startLeagueInSlot(free, 'single');
          })();
          return;
        }
        setShowMainMenu(false);
        // First-run undealt single-player shell: stamp the mode before
        // onboarding so it never pushes to the cloud after the pick.
        // Multiplayer always goes through the dedicated 'mp' slot below.
        if (snap && snap.league.multiplayer !== false) {
          const stamped: LeagueSnapshot = {
            ...snap,
            league: { ...snap.league, multiplayer: false },
          };
          void clearPendingLeagueCreation();
          setPendingCreationState(false);
          controller.setLatest(stamped);
          setSnapshot(stamped);
          void saveLocalSnapshot(stamped);
          void recordLeagueSlotMeta(activeSlotIdRef.current, stamped);
        }
        setShowOnboarding(true);
        return;
      }
      void (async () => {
        const index = await loadSlotIndex();
        if (effective === 'multi') {
          // Multiplayer leagues always live in the dedicated 'mp' slot.
          if (isSlotOccupied(index, MP_SLOT_ID)) {
            Alert.alert(
              'Start New League',
              'This replaces your saved multiplayer league on this device. Other saved leagues are not affected.',
              [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Replace League',
                  style: 'destructive',
                                      onPress: () => {
                    setShowMainMenu(false);
                    void startLeagueInSlot(MP_SLOT_ID, 'multi', password);
                  },
                },
              ]
            );
            return;
          }
          setShowMainMenu(false);
          void startLeagueInSlot(MP_SLOT_ID, 'multi', password);
          return;
        }
        const free = nextFreeLocalSlot(index);
        if (free) {
          // A free slot means the current league is preserved — no confirm.
          setShowMainMenu(false);
          void startLeagueInSlot(free, 'single');
          return;
        }
        // All local slots are full: the only overwrite is the open league —
        // and only when it is itself a local league (the mp slot can't hold
        // a single-player save).
        const activeIsLocal = (LOCAL_SLOT_IDS as readonly string[]).includes(
          activeSlotIdRef.current
        );
        const curTeam = snapshot?.teams.find((t) => t.id === snapshot.userTeamId);
        const curLabel = curTeam ? `${curTeam.city} ${curTeam.name}` : 'your current league';
        Alert.alert(
          'League Slots Full',
          activeIsLocal
            ? `You already have ${MAX_LOCAL_LEAGUES} single-player leagues. Delete one from the league list, or replace ${curLabel}.`
            : `You already have ${MAX_LOCAL_LEAGUES} single-player leagues. Delete one from the league list, or switch to a local league and replace it.`,
          [
            { text: 'Cancel', style: 'cancel' },
            ...(activeIsLocal
              ? [
                  {
                    text: `Replace ${curTeam?.name ?? 'Current'}`,
                    style: 'destructive' as const,
                    onPress: () => {
                      setShowMainMenu(false);
                      void startLeagueInSlot(activeSlotIdRef.current, 'single');
                    },
                  },
                ]
              : []),
          ]
        );
      })();
    },
    [snapshot, controller, startLeagueInSlot, setPendingCreationState]
  );

  // News rows with a matching screen open it directly.
  const handleNewsNavigate = useCallback((destination: NewsDestination) => {
    if (destination === 'trade') {
      setActiveTab('trade');
      return;
    }
    if (destination === 'roster') {
      setActiveTab('roster');
      return;
    }
    setLeagueJump((prev) => ({
      seg: destination === 'draft' ? 'draft' : 'playoffs',
      nonce: (prev?.nonce ?? 0) + 1,
    }));
    setActiveTab('league');
    markStarterStep('league');
  }, [markStarterStep]);

  // Local leagues: change the real-time sim interval. When Sim while away is
  // on, restart the countdown from now with the new interval.
  const handleSimIntervalChange = useCallback(
    (hours: number) => {
      const snap = snapshotRef.current;
      if (!snap || !Number.isFinite(hours) || hours <= 0) return;
      const league = { ...snap.league, simIntervalHours: hours };
      if (appSettingsRef.current.autoSimWhileAway) {
        league.nextSimTimestamp = new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
      }
      void persist({ ...snap, league });
    },
    [persist]
  );

  // Trade screen remembers the last partner team for this franchise.
  const handleRememberTradePartner = useCallback(
    (partnerId: string) => {
      const snap = snapshotRef.current;
      if (!snap || !partnerId) return;
      const prev = appSettingsRef.current.tradePartners ?? {};
      if (prev[snap.userTeamId] === partnerId) return;
      updateAppSetting('tradePartners', { ...prev, [snap.userTeamId]: partnerId });
    },
    [updateAppSetting]
  );

  const handleTradeForPlayer = useCallback((player: { teamId: string | null; id: string }) => {
    if (!player.teamId) return;
    setTradeTarget({ teamId: player.teamId, playerIds: [player.id] });
    setActiveTab('trade');
  }, []);

  const handleUseTradePackage = useCallback((pkg: TradeFinderPackage) => {
    const swaps = pkg.pickSwaps ?? {};
    // Swap picks stay with their owner: select them so the swap controls show.
    const userSwapPicks = Object.entries(swaps)
      .filter(([, holder]) => holder === pkg.partnerTeamId)
      .map(([pickId]) => pickId);
    const partnerSwapPicks = Object.entries(swaps)
      .filter(([, holder]) => holder !== pkg.partnerTeamId)
      .map(([pickId]) => pickId);
    setTradeTarget({
      teamId: pkg.partnerTeamId,
      playerIds: pkg.partnerPlayerIds,
      userPlayerIds: pkg.userPlayerIds,
      userPickIds: [...pkg.userPickIds, ...userSwapPicks],
      partnerPickIds: [...pkg.partnerPickIds, ...partnerSwapPicks],
      pickSwaps: pkg.pickSwaps,
      pickProtections: pkg.pickProtections,
    });
    setActiveTab('trade');
  }, []);

  const handleUseThreeTeamTradePackage = useCallback(
    (pkg: ThreeTeamTradeFinderPackage) => {
      if (!snapshot || !pkg.teamIds.includes(snapshot.userTeamId)) return;
      setTradeTarget({
        teamId: pkg.partnerTeamIds[0],
        playerIds: [],
        threeTeam: {
          teamIds: pkg.teamIds,
          legs: pkg.legs,
          pickProtections: pkg.pickProtections,
          pickSwaps: pkg.pickSwaps,
        },
      });
      setActiveTab('trade');
    },
    [snapshot]
  );

  const handleSelectUserTeam = useCallback(
    async (teamId: string) => {
      if (!snapshot) return;
      // Safety: an undealt shell must be dealt before a franchise can be set
      const undealt = snapshot.players.length === 0;
      const base = undealt ? dealLeagueSnapshot(snapshot) : snapshot;
      const target = base.teams.find((t) => t.id === teamId);
      if (!target) return;
      // Can't take a team another GM has claimed
      if (
        playerId &&
        target.ownerUserId &&
        target.ownerUserId !== playerId
      ) {
        Alert.alert(
          'Team Already Claimed',
          `${target.city} ${target.name} is managed by another GM in this league.`
        );
        return;
      }
      const prevTeamId = snapshot.userTeamId;
      // Claim the selected team (releasing any previous claim) so CPU
      // teams and other GMs leave it alone in shared leagues. When the GM
      // leaves a franchise, that team goes back to resting (like every CPU
      // team) so it does not keep the old GM's training program.
      const teams = base.teams.map((t) => {
        if (t.id === teamId) {
          return playerId ? claimTeamForGm(t, playerId) : t;
        }
        let next = t;
        if (playerId && t.ownerUserId === playerId) {
          next = releaseTeamClaim(next);
        }
        if (!undealt && prevTeamId !== teamId && next.id === prevTeamId) {
          const rest = { ...next };
          delete rest.trainingFocus;
          delete rest.trainingIntensity;
          next = rest;
        }
        return next;
      });
      const withTeam: LeagueSnapshot = { ...base, teams, userTeamId: teamId };
      // Goals belong to the franchise: keep them for the same team, but build
      // fresh goals when the GM switches franchises (or deals a new league).
      const next0 =
        undealt || prevTeamId !== teamId
          ? { ...withTeam, seasonGoals: generateSeasonGoals(withTeam) }
          : ensureSeasonGoals(withTeam);
      // Day 1 only: a newly claimed franchise gets the auto lineup/style/
      // training setup; mid-season switches keep the team's existing plan.
      const next =
        (undealt || prevTeamId !== teamId) &&
        withTeam.league.currentGameDay <= 1
          ? applyDayOneTeamSetup(next0, teamId)
          : next0;
      // The GM who deals a new multiplayer league becomes its commissioner.
      const stamped = undealt ? ensureLeagueCommissioner(next, playerId) : next;
      if (undealt) {
        // Game ids are not league-scoped: drop the old league's box scores so
        // the new season's games do not collide with them.
        await clearLocalBoxScores();
        await persist(stamped, {});
        setBoxScoreIds(new Set());
        setCloudBoxScoreIds(new Set());
        setBoxScores({});
      } else {
        await persist(stamped);
      }
    },
    [snapshot, persist, playerId, setBoxScoreIds]
  );

  // Onboarding team pick. The league starts as an undealt shell (players: [])
  // — the first pick deals rosters once, honoring the quality preference.
  // On a day-1 dealt league a non-random pick re-deals targeted; 'random'
  // just switches franchises on the existing draw.
  const handlePickTeamWithQuality = useCallback(
    async (teamId: string, qualityOverride?: TeamQuality, forceRedeal = false) => {
      if (!snapshot) return;
      const teamIndex = snapshot.teams.findIndex((t) => t.id === teamId);
      if (teamIndex < 0) return;
      // Same guard as handleSelectUserTeam: the deal path must not let a GM
      // take a franchise another GM has already claimed.
      const pickTarget = snapshot.teams[teamIndex];
      if (
        playerId &&
        pickTarget.ownerUserId &&
        pickTarget.ownerUserId !== playerId
      ) {
        Alert.alert(
          'Team Already Claimed',
          `${pickTarget.city} ${pickTarget.name} is managed by another GM in this league.`
        );
        return;
      }
      const undealt = snapshot.players.length === 0;
      const dayOne = snapshot.league.currentGameDay <= 1;
      // Multiplayer leagues always deal a random draw — no superteam picks.
      const quality =
        qualityOverride ?? (leagueSyncsToCloud(snapshot) ? 'random' : teamQuality);
      const wantsDeal = undealt || (forceRedeal && dayOne) || (quality !== 'random' && dayOne);
      if (!wantsDeal) {
        await handleSelectUserTeam(teamId);
        return;
      }
      const dealt = dealLeagueSnapshot(
        snapshot,
        quality !== 'random'
          ? { teamIndex, quality }
          : undefined
      );
      // Release any prior claim, claim the picked franchise
      const teams = dealt.teams.map((t) => {
        if (t.id === teamId) {
          return playerId ? claimTeamForGm(t, playerId) : t;
        }
        return playerId && t.ownerUserId === playerId ? releaseTeamClaim(t) : t;
      });
      await clearLocalBoxScores();
      const picked = { ...dealt, teams, userTeamId: teamId };
      // The GM who deals a new multiplayer league becomes its commissioner.
      const stamped = undealt ? ensureLeagueCommissioner(picked, playerId) : picked;
      await persist(
        ensureSeasonGoals(applyDayOneTeamSetup(stamped, teamId)),
        {}
      );
      setBoxScoreIds(new Set());
      setCloudBoxScoreIds(new Set());
      setBoxScores({});
    },
    [snapshot, teamQuality, playerId, handleSelectUserTeam, persist]
  );

  // Changing the quality chip after a team was already picked must re-deal
  // that team with the new quality; otherwise Start Managing keeps the old
  // roster while the picker shows the new quality.
  const handleSelectTeamQuality = useCallback(
    (quality: TeamQuality) => {
      setTeamQuality(quality);
      const snap = snapshotRef.current;
      if (
        !snap ||
        !showOnboarding ||
        leagueSyncsToCloud(snap) ||
        snap.players.length === 0 ||
        snap.league.currentGameDay > 1
      ) {
        return;
      }
      void handlePickTeamWithQuality(snap.userTeamId, quality, true);
    },
    [showOnboarding, handlePickTeamWithQuality]
  );

  const withNews = useCallback(
    (base: LeagueSnapshot, texts: string[]): LeagueSnapshot => ({
      ...base,
      news: [
        ...texts.map(
          (text): LeagueNewsItem => ({
            text,
            seasonYear: base.league.seasonYear,
          })
        ),
        ...(base.news ?? []),
      ].slice(0, 100),
    }),
    []
  );

  const playerName = useCallback(
    (players: { id: string; firstName: string; lastName: string }[], id: string) => {
      const p = players.find((x) => x.id === id);
      return p ? `${p.firstName} ${p.lastName}` : 'a player';
    },
    []
  );

  const handleSignFreeAgent = useCallback(
    (playerId: string, years = 2) => {
      if (!snapshot) return { ok: false, error: 'League not loaded.' };
      const name = playerName(snapshot.players, playerId);
      const target = snapshot.players.find((p) => p.id === playerId);

      // During the offseason free agents use offers in every offseason phase:
      // the player decides when the next free-agency day is simulated (see
      // submitFreeAgentOffer).
      if (snapshot.offseason && target) {
        const offerYears = getContractLengthPreference(target).preferredYears;
        const ask = getContractAsk(target, capScaleFor(snapshot.league.salaryCap), offerYears);
        const res = submitFreeAgentOffer(snapshot, playerId, ask, offerYears);
        if (!res.ok || !res.data) {
          return { ok: false, error: res.error ?? 'Could not submit the offer.' };
        }
        persist(res.data);
        Alert.alert(
          'Offer submitted',
          `${name} has a ${offerYears}-year offer at $${(ask / 1e6).toFixed(1)}M/yr. He decides when the next free-agency day is simulated.`
        );
        return { ok: true };
      }

      const attempt = (offerSalary?: number, snap: LeagueSnapshot = snapshot) => {
        const offerTarget = snap.players.find((p) => p.id === playerId);
        const offerName = playerName(snap.players, playerId);
        let res = signFreeAgent(
          playerId,
          snap.userTeamId,
          snap.players,
          snap.teams,
          snap.league.salaryCap,
          years,
          false,
          offerSalary,
          snap.league.seasonYear,
          false,
          Boolean(snap.offseason)
        );
        let usedMle = false;
        if (!res.ok) {
          // Retry once through the mid-level exception (one over-cap signing per season)
          const retry = signFreeAgent(
            playerId,
            snap.userTeamId,
            snap.players,
            snap.teams,
            snap.league.salaryCap,
            years,
            true,
            offerSalary,
            snap.league.seasonYear,
            false,
            Boolean(snap.offseason)
          );
          if (retry.ok) {
            res = retry;
            usedMle = true;
          }
        }
        if (res.ok && res.data) {
          const normalSalary = offerTarget
            ? estimateFreeAgentSalary(offerTarget, capScaleFor(snap.league.salaryCap))
            : 0;
          const outbid = offerSalary !== undefined && offerSalary > normalSalary;
          const next = withNews(
            {
              ...snap,
              players: res.data.players,
              teams: res.data.teams,
            },
            [
              `You sign ${offerName}${usedMle ? ' (mid-level exception)' : ''}${outbid ? ` — outbid a rival at $${((offerSalary ?? 0) / 1e6).toFixed(1)}M/yr` : ''}`,
            ]
          );
          offerUndo(snap, `Signed ${offerName}`);
          persist(next);
        }
        return { ok: res.ok, error: res.error };
      };

      // Offseason free agency: star free agents draw rival offers. The user must
      // beat the best rival salary or the player signs elsewhere.
      const rival = bestRivalOffer(snapshot, playerId);
      if (rival && target) {
        const normalSalary = estimateFreeAgentSalary(target, capScaleFor(snapshot.league.salaryCap));
        if (normalSalary < rival.salary) {
          const rivalTeam = snapshot.teams.find((t) => t.id === rival.teamId);
          const rivalName = rivalTeam ? `${rivalTeam.city} ${rivalTeam.name}` : 'A rival team';
          const winSalary = Math.round((rival.salary * 1.05) / 100_000) * 100_000;
          Alert.alert(
            'Rival Offer',
            `${rivalName} offered ${name} ${rival.years}y at $${(rival.salary / 1e6).toFixed(1)}M/yr. Sign him at $${(winSalary / 1e6).toFixed(1)}M/yr to win the bidding?`,
            [
              { text: 'Cancel', style: 'cancel' },
              {
                text: `Sign at $${(winSalary / 1e6).toFixed(1)}M`,
                onPress: () => {
                  // The alert can sit open while the league changes (for example
                  // a server pull or clock tick): sign against the latest data.
                  attempt(winSalary, snapshotRef.current ?? snapshot);
                },
              },
            ]
          );
          // The rival Alert above is the only prompt; tell the popup not to
          // show a second error alert for this handled case.
          return {
            ok: false,
            error: 'Rival offer on the table — beat it to sign the player.',
            handled: true,
          };
        }
      }
      return attempt();
    },
    [snapshot, persist, withNews, playerName, offerUndo]
  );

  const handleOfferFreeAgent = useCallback(
    (playerId: string, salary: number, years: number, noTrade?: boolean) => {
      if (!snapshot) return { ok: false, error: 'League not loaded.' };
      const res = submitFreeAgentOffer(snapshot, playerId, salary, years, { noTrade });
      if (res.ok && res.data) persist(res.data);
      else if (res.error) Alert.alert('Offer', res.error);
      return { ok: res.ok, error: res.error };
    },
    [snapshot, persist]
  );

  const handleWithdrawOffer = useCallback(
    (playerId: string) => {
      if (!snapshot) return;
      persist(withdrawFreeAgentOffer(snapshot, playerId));
    },
    [snapshot, persist]
  );

  const handleWaivePlayer = useCallback(
    (playerId: string) => {
      if (!snapshot) return { ok: false, error: 'League not loaded.' };
      const res = waivePlayerToWire(snapshot, playerId);
      if (res.ok && res.data) {
        const immediate = Boolean(snapshot.offseason || snapshot.playoffs);
        const next = withNews(res.data, [
          immediate
            ? `You waive ${playerName(snapshot.players, playerId)}`
            : `You waive ${playerName(snapshot.players, playerId)} (waivers)`,
        ]);
        offerUndo(snapshot, `Waived ${playerName(snapshot.players, playerId)}`);
        persist(next);
      }
      return { ok: res.ok, error: res.error };
    },
    [snapshot, persist, withNews, playerName, offerUndo]
  );

  const handleClaimWaiver = useCallback(
    (playerId: string) => {
      if (!snapshot) return { ok: false, error: 'League not loaded.' };
      const res = claimWaiverPlayer(snapshot, playerId);
      if (res.ok && res.data) {
        offerUndo(snapshot, `Claimed ${playerName(snapshot.players, playerId)}`);
        persist(res.data);
      }
      // RosterScreen shows the single error Alert for failed claims.
      return { ok: res.ok, error: res.error };
    },
    [snapshot, persist, playerName, offerUndo]
  );

  const handleBuyoutPlayer = useCallback(
    (playerId: string) => {
      if (!snapshot) return { ok: false, error: 'League not loaded.' };
      if (getSeasonPhase(snapshot) === 'playoffs') {
        return { ok: false, error: 'Contracts cannot be bought out during the playoffs.' };
      }
      const res = buyoutPlayer(
        snapshot.teams,
        snapshot.players,
        snapshot.userTeamId,
        playerId,
        snapshot.league.seasonYear,
        getSeasonPhase(snapshot) === 'offseason'
      );
      if (res.ok && res.data) {
        const next = withNews(
          { ...snapshot, teams: res.data.teams, players: res.data.players },
          [`You buy out ${playerName(snapshot.players, playerId)}`]
        );
        offerUndo(snapshot, `Bought out ${playerName(snapshot.players, playerId)}`);
        persist(next);
      }
      return { ok: res.ok, error: res.error };
    },
    [snapshot, persist, withNews, playerName, offerUndo]
  );

  const handleSignTwoWay = useCallback(
    (playerId: string) => {
      if (!snapshot) return { ok: false, error: 'League not loaded.' };
      if (snapshot.offseason && snapshot.offseason.phase !== 'freeAgency') {
        return { ok: false, error: 'Two-way deals can be signed during offseason free agency.' };
      }
      const res = signTwoWayContract(
        snapshot.teams,
        snapshot.players,
        snapshot.userTeamId,
        playerId,
        snapshot.league.seasonYear,
        snapshot.league.salaryCap
      );
      if (res.ok && res.data) {
        persist(
          withNews(
            { ...snapshot, teams: res.data.teams, players: res.data.players },
            [`You sign ${playerName(snapshot.players, playerId)} to a two-way contract`]
          )
        );
      }
      return { ok: res.ok, error: res.error };
    },
    [snapshot, persist, withNews, playerName]
  );

  const handleToggleTradeBlock = useCallback(
    (playerId: string) => {
      if (!snapshot) return;
      const teams = toggleTradeBlockPlayer(
        snapshot.teams,
        snapshot.players,
        snapshot.userTeamId,
        playerId
      );
      if (teams === snapshot.teams) return;
      persist({ ...snapshot, teams });
    },
    [snapshot, persist]
  );

  const handleUpdateTrainingFocus = useCallback(
    (focus: TrainingFocus) => {
      if (!snapshot) return;
      const teams = snapshot.teams.map((t) => {
        if (t.id !== snapshot.userTeamId) return t;
        // Changing the focus while resting keeps the team on Rest.
        if (isRestingTeam(t)) {
          return { ...t, trainingFocus: focus, trainingIntensity: 'rest' as const };
        }
        return { ...t, trainingFocus: focus };
      });
      persist({ ...snapshot, teams });
    },
    [snapshot, persist]
  );

  const handleUpdateTrainingIntensity = useCallback(
    (intensity: TrainingIntensity) => {
      if (!snapshot) return;
      const teams = snapshot.teams.map((t) => {
        if (t.id !== snapshot.userTeamId) return t;
        // A team with no focus yet starts with Offense when an active
        // intensity is picked; Rest leaves the saved focus alone.
        if (intensity !== 'rest' && normalizeTrainingFocus(t) === 'none') {
          return { ...t, trainingFocus: 'offense' as const, trainingIntensity: intensity };
        }
        return { ...t, trainingIntensity: intensity };
      });
      persist({ ...snapshot, teams });
    },
    [snapshot, persist]
  );

  // Rotation edits respect the 0-42 per-player range and the 240-minute team
  // budget. Only a real change persists and ticks the Getting started step.
  const handleUpdateMinutes = useCallback(
    (playerId: string, minutes: number) => {
      if (!snapshot) return;
      const updated = applyMinutesChange(
        snapshot.players,
        snapshot.userTeamId,
        playerId,
        minutes
      );
      if (!updated) return;
      offerUndo(snapshot, 'Rotation updated');
      persist({ ...snapshot, players: updated });
      markStarterStep('lineup');
    },
    [snapshot, persist, markStarterStep, offerUndo]
  );

  const handleUpdateMinutesBulk = useCallback(
    (targets: Record<string, number>) => {
      if (!snapshot) return;
      const updated = applyMinutesChanges(
        snapshot.players,
        snapshot.userTeamId,
        targets
      );
      if (!updated) return;
      offerUndo(snapshot, 'Lineup updated');
      persist({ ...snapshot, players: updated });
      markStarterStep('lineup');
    },
    [snapshot, persist, markStarterStep, offerUndo]
  );

  const handleToggleWatchlist = useCallback(
    (playerId: string) => {
      if (!snapshot) return;
      const current = snapshot.watchlistIds ?? [];
      const next = current.includes(playerId)
        ? current.filter((id) => id !== playerId)
        : [...current, playerId];
      // Passive view state: do not count it as a GM action or reset idle seasons.
      persist({ ...snapshot, watchlistIds: next }, undefined, { auto: true });
    },
    [snapshot, persist]
  );

  const handleToggleStarter = useCallback(
    (playerId: string) => {
      if (!snapshot) return { ok: false, error: 'League not loaded.' };
      const res = toggleStarter(playerId, snapshot.userTeamId, snapshot.teams);
      if (res.ok && res.data) {
        offerUndo(snapshot, 'Lineup updated');
        persist({ ...snapshot, teams: res.data });
        markStarterStep('lineup');
      }
      return { ok: res.ok, error: res.error };
    },
    [snapshot, persist, markStarterStep, offerUndo]
  );

  const handleDismissOnboarding = useCallback(() => {
    // Closing without a pick still needs a dealt league — deal a random draw
    // for the default franchise, claim it, and clear old-league box scores.
    if (snapshot && snapshot.players.length === 0) {
      const dealt = dealLeagueSnapshot(snapshot);
      const teams = playerId
        ? dealt.teams.map((t) =>
            t.id === dealt.userTeamId ? { ...t, ownerUserId: playerId } : t
          )
        : dealt.teams;
      void (async () => {
        await clearLocalBoxScores();
        const claimed = ensureLeagueCommissioner({ ...dealt, teams }, playerId);
        await persist(
          ensureSeasonGoals(applyDayOneTeamSetup(claimed, dealt.userTeamId)),
          {}
        );
        setBoxScoreIds(new Set());
        setCloudBoxScoreIds(new Set());
        setBoxScores({});
      })();
    }
    setShowOnboarding(false);
  }, [snapshot, persist, playerId, setBoxScoreIds]);

  /** Picker Cancel/back: return to the menu without dealing (a prior pick stays saved). */
  const handleCancelOnboarding = useCallback(() => {
    // Cancelling before a team is dealt discards the empty shell (and any
    // pending multiplayer creation marker) so it cannot sync or prompt later.
    if (snapshot && snapshot.players.length === 0) {
      void startFreshShellInFreeSlot();
      return;
    }
    setShowOnboarding(false);
    setShowMainMenu(true);
  }, [snapshot, startFreshShellInFreeSlot]);

  const handleAutoLineup = useCallback(() => {
    if (!snapshot) return;
    const userTeam = snapshot.teams.find((t) => t.id === snapshot.userTeamId);
    if (!userTeam) return;
    const optimized = optimizeTeamLineupAndRotation(userTeam, snapshot.players);
    offerUndo(snapshot, 'Lineup optimized');
    persist({
      ...snapshot,
      teams: snapshot.teams.map((t) =>
        t.id === optimized.team.id ? optimized.team : t
      ),
      players: optimized.players,
    });
    markStarterStep('lineup');
  }, [snapshot, persist, markStarterStep, offerUndo]);

  const handleUpdateTeamStrategy = useCallback(
    (patch: Partial<TeamStrategy>) => {
      if (!snapshot) return;
      persist({
        ...snapshot,
        teams: snapshot.teams.map((t) =>
          t.id === snapshot.userTeamId
            ? {
                ...t,
                strategy: {
                  pace: 50,
                  threePointRate: 50,
                  defensiveScheme: 50,
                  ...(t.strategy ?? {}),
                  ...patch,
                },
              }
            : t
        ),
      });
    },
    [snapshot, persist]
  );

  const handleAutoTeamPlan = useCallback(
    (strategy: TeamStrategy, focus: TrainingFocus, intensity: TrainingIntensity) => {
      if (!snapshot) return;
      persist({
        ...snapshot,
        teams: snapshot.teams.map((t) =>
          t.id === snapshot.userTeamId
            ? { ...t, strategy, trainingFocus: focus, trainingIntensity: intensity }
            : t
        ),
      });
    },
    [snapshot, persist]
  );

  const handleExtendPlayer = useCallback(
    (playerId: string, years: number, salary: number, noTrade = false) => {
      if (!snapshot) return { ok: false, error: 'League not loaded.' };
      const res = extendPlayerContract(
        playerId,
        snapshot.userTeamId,
        snapshot.players,
        snapshot.league.salaryCap,
        snapshot.teams,
        { years, salary, noTrade }
      );
      if (res.ok && res.data) {
        const name = playerName(snapshot.players, playerId);
        offerUndo(snapshot, `Extended ${name}`);
        persist(
          withNews(
            { ...snapshot, players: res.data },
            [`You extend ${name} (+${years}y, $${(salary / 1_000_000).toFixed(1)}M/yr)`]
          )
        );
      }
      return { ok: res.ok, error: res.error };
    },
    [snapshot, persist, withNews, playerName, offerUndo]
  );

  const handleExecuteTrade = useCallback(
    (
      partnerTeamId: string,
      userOutgoingPlayerIds: string[],
      partnerOutgoingPlayerIds: string[],
      userOutgoingPickIds: string[] = [],
      partnerOutgoingPickIds: string[] = [],
      pickProtections: Record<string, PickProtection> = {},
      pickSwaps: Record<string, string> = {}
    ) => {
      if (!snapshot) return { ok: false, error: 'League not loaded.' };
      if (
        getSeasonPhase(snapshot) !== 'offseason' &&
        isPastTradeDeadline(snapshot.league, snapshot.schedule)
      ) {
        return { ok: false, error: 'The trade deadline has passed.' };
      }
      const partner = snapshot.teams.find((t) => t.id === partnerTeamId);
      if (!partner) return { ok: false, error: 'Team not found.' };
      const isOffseason = getSeasonPhase(snapshot) === 'offseason';
      // Current-draft picks are available only until used; no new pick rights on them.
      const assetError = draftPickAssetError(
        snapshot,
        [...userOutgoingPickIds, ...partnerOutgoingPickIds],
        pickProtections,
        pickSwaps
      );
      if (assetError) return { ok: false, error: assetError };
      const draftInProgress = snapshot.offseason?.phase === 'draft';
      const lockedPickRightsSeasonYear = draftInProgress
        ? snapshot.league.seasonYear + 1
        : undefined;
      const sharedLeague = leagueSyncsToCloud(snapshot);
      // Another GM's team: send a proposal; only that GM can accept or reject it.
      if (isHumanTeam(partner, '') && partner.ownerUserId !== playerId) {
        const submitted = submitUserTrade(snapshot, {
          id: `gm-trade-${snapshot.league.seasonYear}-${snapshot.league.currentGameDay}-${Date.now().toString(36)}`,
          fromTeamId: snapshot.userTeamId,
          toTeamId: partnerTeamId,
          fromPlayerIds: userOutgoingPlayerIds,
          toPlayerIds: partnerOutgoingPlayerIds,
          fromPickIds: userOutgoingPickIds,
          toPickIds: partnerOutgoingPickIds,
          pickProtections,
          pickSwaps,
        });
        if (!submitted.ok || !submitted.snapshot) {
          return { ok: false, error: submitted.error ?? 'Trade offer could not be sent.' };
        }
        dbg(`Trade offer sent to GM team: ${partnerTeamId}`);
        void persist(submitted.snapshot);
        return {
          ok: true,
          queued: true,
          message: `Trade offer sent to ${partner.city} ${partner.name} — waiting for their answer.`,
        };
      }
      // Cloud/multiplayer leagues: offers to CPU teams queue and resolve at the
      // start of the next simulated day (see src/engine/pendingTrades.ts).
      // During the live draft the clock pauses, so draft-day deals execute now.
      if (sharedLeague && !isHumanTeam(partner, '') && !draftInProgress) {
        const validationError = validateTrade(
          snapshot.userTeamId,
          partnerTeamId,
          userOutgoingPlayerIds,
          partnerOutgoingPlayerIds,
          snapshot.players,
          snapshot.teams,
          snapshot.futurePicks ?? [],
          userOutgoingPickIds,
          partnerOutgoingPickIds,
          snapshot.league.salaryCap,
          pickProtections,
          pickSwaps,
          lockedPickRightsSeasonYear,
          isOffseason
        );
        if (validationError) return { ok: false, error: validationError };
        const pending: PendingCpuTrade = {
          id: `cpu-trade-${snapshot.league.seasonYear}-${snapshot.league.currentGameDay}-${Date.now().toString(36)}`,
          fromTeamId: snapshot.userTeamId,
          toTeamId: partnerTeamId,
          fromPlayerIds: userOutgoingPlayerIds,
          toPlayerIds: partnerOutgoingPlayerIds,
          fromPickIds: userOutgoingPickIds,
          toPickIds: partnerOutgoingPickIds,
          ...(Object.keys(pickProtections).length > 0 ? { pickProtections } : {}),
          ...(Object.keys(pickSwaps).length > 0 ? { pickSwaps } : {}),
          submittedAt: new Date().toISOString(),
          createdGameDay: snapshot.league.currentGameDay,
          seasonYear: snapshot.league.seasonYear,
        };
        dbg(`Trade queued for CPU: ${partnerTeamId}`);
        void persist({
          ...snapshot,
          pendingCpuTrades: [...(snapshot.pendingCpuTrades ?? []), pending],
        });
        return { ok: true, queued: true };
      }
      const res = executeTrade(
        snapshot.userTeamId,
        partnerTeamId,
        userOutgoingPlayerIds,
        partnerOutgoingPlayerIds,
        snapshot.players,
        snapshot.teams,
        snapshot.futurePicks ?? [],
        userOutgoingPickIds,
        partnerOutgoingPickIds,
        snapshot.league.seasonYear,
        snapshot.league.salaryCap,
        pickProtections,
        pickSwaps,
        draftPickMarket(snapshot),
        lockedPickRightsSeasonYear,
        isOffseason
      );
      if (res.ok && res.data) {
        const userTeam = snapshot.teams.find((t) => t.id === snapshot.userTeamId);
        const outgoingNames = userOutgoingPlayerIds.map((id) =>
          playerName(snapshot.players, id)
        );
        const incomingNames = partnerOutgoingPlayerIds.map((id) =>
          playerName(snapshot.players, id)
        );
        const pickNote =
          userOutgoingPickIds.length + partnerOutgoingPickIds.length > 0
            ? ' (+ draft picks)'
            : '';
        const summary = `Trade: ${userTeam?.abbreviation ?? 'You'} send ${outgoingNames.join(', ') || 'picks'}${pickNote} to ${partner?.abbreviation ?? partnerTeamId} for ${incomingNames.join(', ') || 'picks'}`;
        const entry: TradeHistoryEntry = {
          id: `trade-${snapshot.league.seasonYear}-${snapshot.league.currentGameDay}-${Date.now()}`,
          seasonYear: snapshot.league.seasonYear,
          gameDay: snapshot.league.currentGameDay,
          summary,
          kind: 'two-team',
        };
        const synced = syncDraftOrderWithPicks({
          ...snapshot,
          players: res.data.players,
          teams: res.data.teams,
          futurePicks: res.data.futurePicks,
        });
        if (!sharedLeague) offerUndo(snapshot, 'Trade completed');
        dbg(`Trade executed: ${summary}`);
        persist(
          withNews(
            {
              ...synced,
              tradeHistory: [entry, ...(snapshot.tradeHistory ?? [])].slice(0, 30),
            },
            [summary]
          )
        );
      }
      return { ok: res.ok, error: res.error };
    },
    [snapshot, persist, withNews, playerName, offerUndo, dbg, playerId]
  );

  const handleWithdrawPendingTrade = useCallback(
    (id: string) => {
      if (!snapshot) return;
      const next = (snapshot.pendingCpuTrades ?? []).filter((offer) => offer.id !== id);
      void persist({ ...snapshot, pendingCpuTrades: next });
    },
    [snapshot, persist]
  );

  const handleRespondUserTrade = useCallback(
    (offerId: string, accept: boolean) => {
      if (!snapshot) return { ok: false, error: 'League not loaded.' };
      const res = respondUserTrade(snapshot, offerId, snapshot.userTeamId, accept);
      if (!res.ok || !res.snapshot) {
        return { ok: false, error: res.error ?? 'Could not answer the trade offer.' };
      }
      // No one-sided undo for a two-GM deal: reverting it locally would erase
      // the other GM's accepted trade without their consent.
      void persist(res.snapshot);
      return { ok: true };
    },
    [snapshot, persist]
  );

  const handleWithdrawUserTrade = useCallback(
    (offerId: string) => {
      if (!snapshot) return;
      const res = withdrawUserTrade(snapshot, offerId, snapshot.userTeamId);
      if (res.ok && res.snapshot) void persist(res.snapshot);
    },
    [snapshot, persist]
  );

  const handleExecuteThreeTeamTrade = useCallback(
    (pkg: {
      teamIds: [string, string, string];
      legs: ThreeTeamLeg[];
      pickProtections?: Record<string, PickProtection>;
      pickSwaps?: Record<string, string>;
    }) => {
      if (!snapshot) return { ok: false, error: 'League not loaded.' };
      if (!pkg.teamIds.includes(snapshot.userTeamId)) {
        return { ok: false, error: 'This trade does not include your team.' };
      }
      if (
        getSeasonPhase(snapshot) !== 'offseason' &&
        isPastTradeDeadline(snapshot.league, snapshot.schedule)
      ) {
        return { ok: false, error: 'The trade deadline has passed.' };
      }
      const assetError = draftPickAssetError(
        snapshot,
        pkg.legs.flatMap((leg) => leg.pickIds),
        pkg.pickProtections ?? {},
        pkg.pickSwaps ?? {}
      );
      if (assetError) return { ok: false, error: assetError };
      const draftInProgress = snapshot.offseason?.phase === 'draft';
      const lockedPickRightsSeasonYear = draftInProgress
        ? snapshot.league.seasonYear + 1
        : undefined;
      const sharedLeague = leagueSyncsToCloud(snapshot);
      if (sharedLeague) {
        const queued = submitThreeTeamProposal(snapshot, pkg, `three-${Date.now()}-${snapshot.userTeamId}`, new Date().toISOString());
        if (queued.ok && queued.snapshot) void persist(queued.snapshot);
        return { ok: queued.ok, error: queued.error, queued: queued.ok };
      }
      const res = executeThreeTeamTrade(
        {
          teamIds: pkg.teamIds,
          legs: pkg.legs,
          ...(pkg.pickProtections ? { pickProtections: pkg.pickProtections } : {}),
          ...(pkg.pickSwaps ? { pickSwaps: pkg.pickSwaps } : {}),
        },
        snapshot.players,
        snapshot.teams,
        snapshot.futurePicks ?? [],
        snapshot.league.seasonYear,
        snapshot.league.salaryCap,
        snapshot.userTeamId,
        undefined,
        draftPickMarket(snapshot),
        lockedPickRightsSeasonYear,
        getSeasonPhase(snapshot) === 'offseason'
      );
      if (res.ok && res.data) {
        const abbr = (id: string) => {
          if (id === snapshot.userTeamId) return 'You';
          return snapshot.teams.find((t) => t.id === id)?.abbreviation ?? id;
        };
        const assetNames = (playerIds: string[], pickIds: string[]) =>
          [
            ...playerIds.map((id) => playerName(snapshot.players, id)),
            ...pickIds.map((id) => {
              const fp = (snapshot.futurePicks ?? []).find((x) => x.id === id);
              return fp ? `${fp.seasonYear} R${fp.round} pick` : 'pick';
            }),
          ].join(', ');
        const summary = pkg.legs
          .map(
            (leg) =>
              `${abbr(leg.fromTeamId)} send ${assetNames(leg.playerIds, leg.pickIds)} to ${abbr(
                leg.toTeamId
              )}`
          )
          .join('; ');
        const entry: TradeHistoryEntry = {
          id: `trade-${snapshot.league.seasonYear}-${snapshot.league.currentGameDay}-${Date.now()}`,
          seasonYear: snapshot.league.seasonYear,
          gameDay: snapshot.league.currentGameDay,
          summary,
          kind: 'three-team',
        };
        const synced = syncDraftOrderWithPicks({
          ...snapshot,
          players: res.data.players,
          teams: res.data.teams,
          futurePicks: res.data.futurePicks,
        });
        if (!sharedLeague) offerUndo(snapshot, 'Three-team trade completed');
        persist(
          withNews(
            {
              ...synced,
              tradeHistory: [entry, ...(snapshot.tradeHistory ?? [])].slice(0, 30),
            },
            [`Three-team trade: ${summary}`]
          )
        );
      }
      return { ok: res.ok, error: res.error };
    },
    [snapshot, persist, withNews, playerName, offerUndo]
  );

  const handleThreeTeamResponse = useCallback((id: string, accept: boolean | 'withdraw') => {
    if (!snapshot) return { ok: false, error: 'League not loaded.' };
    const res = accept === 'withdraw'
      ? withdrawThreeTeamProposal(snapshot, id, snapshot.userTeamId)
      : respondThreeTeamProposal(snapshot, id, snapshot.userTeamId, accept);
    if (res.ok && res.snapshot) void persist(res.snapshot);
    return { ok: res.ok, error: res.error };
  }, [snapshot, persist]);

  const handleRespondToTradeOffer = useCallback(
    (accept: boolean) => {
      const offer = snapshot?.pendingTradeOffers?.find((o) => o.toTeamId === snapshot.userTeamId) ??
        (snapshot?.pendingTradeOffer?.toTeamId === snapshot?.userTeamId ? snapshot?.pendingTradeOffer : null);
      if (!snapshot || !offer) {
        return { ok: false, error: 'No pending trade offer.' };
      }
      const remainingOffers = (snapshot.pendingTradeOffers ?? []).filter((o) => o.id !== offer.id);
      if (offer.toTeamId !== snapshot.userTeamId) {
        return { ok: false, error: 'That offer is for another team.' };
      }
      const cpuTeam = snapshot.teams.find((t) => t.id === offer.fromTeamId);
      const cpuName = cpuTeam ? `${cpuTeam.city} ${cpuTeam.name}` : 'A CPU team';

      if (!accept) {
        persist(
          withNews(
            { ...snapshot, pendingTradeOffer: snapshot.pendingTradeOffer?.id === offer.id ? null : snapshot.pendingTradeOffer, pendingTradeOffers: remainingOffers },
            [`You decline ${cpuName}'s trade offer`]
          )
        );
        return { ok: true };
      }

      if (
        accept &&
        getSeasonPhase(snapshot) !== 'offseason' &&
        isPastTradeDeadline(snapshot.league, snapshot.schedule)
      ) {
        return { ok: false, error: 'The trade deadline has passed.' };
      }

      const assetError = draftPickAssetError(
        snapshot,
        [...offer.userPickIds, ...offer.cpuPickIds],
        offer.pickProtections ?? {},
        offer.pickSwaps ?? {}
      );
      if (assetError) return { ok: false, error: assetError };
      const lockedPickRightsSeasonYear =
        snapshot.offseason?.phase === 'draft' ? snapshot.league.seasonYear + 1 : undefined;
      const res = executeTrade(
        snapshot.userTeamId,
        offer.fromTeamId,
        offer.userPlayerIds,
        offer.cpuPlayerIds,
        snapshot.players,
        snapshot.teams,
        snapshot.futurePicks ?? [],
        offer.userPickIds,
        offer.cpuPickIds,
        snapshot.league.seasonYear,
        snapshot.league.salaryCap,
        offer.pickProtections ?? {},
        offer.pickSwaps ?? {},
        draftPickMarket(snapshot),
        lockedPickRightsSeasonYear,
        getSeasonPhase(snapshot) === 'offseason'
      );
      if (res.ok && res.data) {
        const outgoingNames = offer.userPlayerIds.map((id) =>
          playerName(snapshot.players, id)
        );
        const incomingNames = offer.cpuPlayerIds.map((id) =>
          playerName(snapshot.players, id)
        );
        const pickNote =
          offer.userPickIds.length + offer.cpuPickIds.length > 0
            ? ' (+ draft picks)'
            : '';
        const summary = `You accept ${cpuName}'s offer: send ${outgoingNames.join(', ') || 'picks'}${pickNote} for ${incomingNames.join(', ') || 'picks'}`;
        const entry: TradeHistoryEntry = {
          id: `trade-${snapshot.league.seasonYear}-${snapshot.league.currentGameDay}-${Date.now()}`,
          seasonYear: snapshot.league.seasonYear,
          gameDay: snapshot.league.currentGameDay,
          summary,
          kind: 'two-team',
        };
        const synced = syncDraftOrderWithPicks({
          ...snapshot,
          players: res.data.players,
          teams: res.data.teams,
          futurePicks: res.data.futurePicks,
          pendingTradeOffer: snapshot.pendingTradeOffer?.id === offer.id ? null : snapshot.pendingTradeOffer,
          pendingTradeOffers: remainingOffers,
        });
        if (!leagueSyncsToCloud(snapshot)) offerUndo(snapshot, 'Trade accepted');
        persist(
          withNews(
            {
              ...synced,
              tradeHistory: [entry, ...(snapshot.tradeHistory ?? [])].slice(0, 30),
            },
            [summary]
          )
        );
      }
      return { ok: res.ok, error: res.error };
    },
    [snapshot, persist, withNews, playerName, offerUndo]
  );
  respondToOfferRef.current = handleRespondToTradeOffer;

  const themeCtx = useMemo(
    () => ({
      mode: themeMode,
      setMode: setThemeMode,
      theme,
      highContrast: appSettings.highContrast,
      largeText: appSettings.largeText,
      compact: appSettings.compact,
      teamAccent: appSettings.teamAccent,
      haptics: appSettings.haptics,
      colorBlind: appSettings.colorBlind,
      showValuations: appSettings.showValuations,
      showExactRatings: appSettings.showExactRatings,
      revealHiddenInfo: appSettings.revealHiddenInfo,
      showTradeDetails: appSettings.showTradeDetails,
      showIds: appSettings.showIds,
      showSimDetails: appSettings.showSimDetails,
      showPlayerNumbers: appSettings.showPlayerNumbers,
      showStorageInfo: appSettings.showStorageInfo,
      debugActionLog: appSettings.debugActionLog,
      setHighContrast: (v: boolean) => updateAppSetting('highContrast', v),
      setLargeText: (v: boolean) => updateAppSetting('largeText', v),
      setCompact: (v: boolean) => updateAppSetting('compact', v),
      setTeamAccent: (v: boolean) => updateAppSetting('teamAccent', v),
      setHaptics: (v: boolean) => updateAppSetting('haptics', v),
      setColorBlind: (v: boolean) => updateAppSetting('colorBlind', v),
      setShowValuations: (v: boolean) => updateAppSetting('showValuations', v),
      setShowExactRatings: (v: boolean) => updateAppSetting('showExactRatings', v),
      setRevealHiddenInfo: (v: boolean) => updateAppSetting('revealHiddenInfo', v),
      setShowTradeDetails: (v: boolean) => updateAppSetting('showTradeDetails', v),
      setShowIds: (v: boolean) => updateAppSetting('showIds', v),
      setShowSimDetails: (v: boolean) => updateAppSetting('showSimDetails', v),
      setShowPlayerNumbers: (v: boolean) => updateAppSetting('showPlayerNumbers', v),
      setShowStorageInfo: (v: boolean) => updateAppSetting('showStorageInfo', v),
      setDebugActionLog: (v: boolean) => updateAppSetting('debugActionLog', v),
    }),
    [themeMode, setThemeMode, theme, appSettings, updateAppSetting]
  );

  // These values depend only on the snapshot. Memoizing them keeps App renders
  // (settings, overlays, busy labels) from redoing list scans and sorting.
  const tradeablePicks = useMemo(
    () => (snapshot ? getTradeableDraftPicks(snapshot) : []),
    [snapshot]
  );
  // Draft order (after the lottery) and class strength for the next draft.
  const tradeDraftMarket = useMemo(
    () => (snapshot ? draftPickMarket(snapshot) : null),
    [snapshot]
  );
  const unreadNews = useMemo(
    () => (snapshot ? unreadNewsCount(snapshot.news, snapshot.newsSeenKey) : 0),
    [snapshot]
  );
  const multiplayerActions = useMemo(
    () => (snapshot ? getMultiplayerActions(snapshot) : []),
    [snapshot]
  );
  const nextOpponentId = useMemo(() => {
    if (!snapshot) return undefined;
    const next = snapshot.schedule
      .filter(
        (g) =>
          !g.played &&
          (g.homeTeamId === snapshot.userTeamId || g.awayTeamId === snapshot.userTeamId)
      )
      .sort((a, b) => a.gameDay - b.gameDay)[0];
    if (!next) return undefined;
    return next.homeTeamId === snapshot.userTeamId ? next.awayTeamId : next.homeTeamId;
  }, [snapshot]);

  if (loading || !snapshot || (!fontsLoaded && !fontError)) {
    return (
      <ThemeContext.Provider value={themeCtx}>
        <SafeAreaProvider>
          <View style={styles.loadingScreen}>
            <View style={styles.loadingCard}>
              <View style={styles.loadingBadge}>
                <Icon name="trophy" size={30} color={theme.goldLight} />
              </View>
              <DisplayText style={styles.loadingTitle}>DYNASTY HOOPS GM</DisplayText>
              <Skeleton rows={3} style={styles.loadingSkeleton} />
              <Text style={styles.loadingText}>Loading Dynasty Hoops GM...</Text>
            </View>
          </View>
        </SafeAreaProvider>
      </ThemeContext.Provider>
    );
  }

  const phase = getSeasonPhase(snapshot);
  const showHubTour =
    hubTourForceOpen ||
    (snapshot.players.length > 0 &&
      !showMainMenu &&
      !showOnboarding &&
      activeTab === 'hub' &&
      phase !== 'offseason' &&
      !appSettings.hubTourSeen);

  const currentLeagueChecklist =
    appSettings.onboardingChecklists?.[snapshot.league.id];
  const starterChecklistDone = normalizeStarterDone(currentLeagueChecklist?.starterDone);
  const isMultiplayerLeague = leagueSyncsToCloud(snapshot);
  const showStarterChecklist =
    snapshot.players.length > 0 &&
    !currentLeagueChecklist?.starterDismissed &&
    !isStarterChecklistComplete(starterChecklistDone) &&
    (snapshot.league.currentGameDay <= 5 || starterChecklistDone.length > 0);
  const checklistUserTeam = snapshot.teams.find((t) => t.id === snapshot.userTeamId);
  const multiplayerChecklistComplete = Boolean(
    playerId &&
      checklistUserTeam?.ownerUserId === playerId &&
      checklistUserTeam?.draftPushToken &&
      snapshot.league.serverManagedClock
  );
  const showMultiplayerChecklist =
    isMultiplayerLeague &&
    snapshot.players.length > 0 &&
    !currentLeagueChecklist?.multiplayerDismissed &&
    !multiplayerChecklistComplete;
  const updateLeagueChecklist = (patch: Partial<ChecklistState>) => {
    const currentMap = appSettingsRef.current.onboardingChecklists ?? {};
    const current = currentMap[snapshot.league.id] ?? {};
    updateAppSetting('onboardingChecklists', {
      ...currentMap,
      [snapshot.league.id]: { ...current, ...patch },
    });
  };

  const settingsCloudActions: SettingsCloudActions = {
    setPassword: setLeaguePasswordInCloud,
    listMembers: listLeagueMembers,
    removeMember: removeLeagueMemberInCloud,
    unbanMember: unbanLeagueMemberInCloud,
    releaseTeam: releaseLeagueTeamInCloud,
    promoteMember: promoteLeagueMemberInCloud,
  };

  const settingsModal = (
    <AppSettingsModal
      visible={settingsOpen}
      onClose={() => setSettingsOpen(false)}
      snapshot={snapshot}
      playerId={playerId}
      teamPickerSignal={teamPickerNonce}
      cloud={{
        configured: isSupabaseConfigured,
        synced: leagueSyncsToCloud(snapshot),
        offline: cloudOffline,
        syncing: simulating,
        pendingCreation: pendingCloudCreation,
        onSyncServer: () => void handleSyncServer(),
        onJoinLeague: showMainMenu ? handleJoinLeagueFromMenu : handleJoinCloudLeague,
        getTeams: () => snapshotRef.current?.teams ?? [],
        onRefreshActiveLeague: refreshActiveCloudLeague,
        actions: settingsCloudActions,
      }}
      league={{
        onSelectUserTeam: handleSelectUserTeam,
        onDraftPushToken: handleDraftPushToken,
        onClockCommand: handleClockCommand,
        onSaveSnapshot: (next) => void persist(next),
        onReplayHubTour: handleReplayHubTour,
        onRestoreSnapshot: handleRestoreSnapshot,
      }}
      prefs={{
        stopOnEvents: appSettings.stopSimOnEvents,
        onToggleStopOnEvents: (v) => updateAppSetting('stopSimOnEvents', v),
        autoSimAway: appSettings.autoSimWhileAway,
        onToggleAutoSimAway: handleToggleAutoSimAway,
        smartNotifications: appSettings.smartNotifications,
        onToggleSmartNotifications: handleToggleSmartNotifications,
        onSimIntervalChange: handleSimIntervalChange,
        lastLocalSaveAt,
      }}
      debug={{
        log: debugLog,
        onAdvanceDays: handleDebugAdvanceDays,
        onSkipToOffseason: () => void handleDebugSkipToOffseason(),
      }}
      navigation={{
        fromMainMenu: showMainMenu,
        onBackToMainMenu: () => {
          setSettingsOpen(false);
          setShowMainMenu(true);
        },
      }}
    />
  );
  if (showMainMenu) {
    return (
      <ThemeContext.Provider value={themeCtx}>
        <SafeAreaProvider>
          <SafeAreaView style={styles.safeArea}>
            <StatusBar style={resolvedThemeMode === 'dark' ? 'light' : 'dark'} />
            <MainMenuScreen
              snapshot={snapshot}
              hasLeague={snapshot.players.length > 0}
              showHowToPlay={!appSettings.hasCreatedLeague && snapshot.players.length === 0}
              cloudConfigured={isSupabaseConfigured}
              leagues={slotInfos}
              activeSlotId={activeSlotId}
              onContinue={() => setShowMainMenu(false)}
              onSelectLeague={(slotId) => void handleSwitchLeague(slotId)}
              onDeleteLeague={handleDeleteLeague}
              onNewLeague={handleNewLeagueFromMenu}
              onJoinLeague={handleJoinLeagueFromMenu}
              onOpenSettings={() => setSettingsOpen(true)}
            />
            {settingsModal}
            <RejoinLeagueModal
              visible={rejoinPrompt !== null}
              leagueId={rejoinPrompt?.leagueId ?? ''}
              error={rejoinPrompt?.error}
              onSubmit={(password) => void handleRejoinSavedLeague(password)}
              onClose={() => {
                if (rejoinPrompt) rejoinSuppressedRef.current = rejoinPrompt.leagueId;
                setRejoinPrompt(null);
              }}
            />
            <BusyOverlay visible={busyLabel !== null} label={busyLabel} theme={theme} />
          </SafeAreaView>
        </SafeAreaProvider>
      </ThemeContext.Provider>
    );
  }

  return (
    <ThemeContext.Provider value={themeCtx}>
    <SafeAreaProvider>
      <SafeAreaView style={styles.safeArea}>
        <StatusBar style={resolvedThemeMode === 'dark' ? 'light' : 'dark'} />
        <View style={styles.body}>
          {activeTab === 'hub' && (
            <MultiplayerActionInbox
              actions={multiplayerActions}
              onOpen={(destination) => setActiveTab(destination)}
            />
          )}
          <ScreenSwap key={activeTab} direction={tabDirection} style={styles.tabReveal}>
          {activeTab === 'hub' && phase === 'offseason' && snapshot.offseason ? (
            <OffseasonTab
              snapshot={snapshot}
              simulating={simulating}
              canAdvanceTime={canAdvanceTime}
              runWithBusy={runWithBusy}
              setBusyLabel={setBusyLabel}
              persist={persist}
              onOfferFreeAgent={handleOfferFreeAgent}
              onWithdrawOffer={handleWithdrawOffer}
              onSignTwoWay={handleSignTwoWay}
              onOpenSettings={() => setSettingsOpen(true)}
              onOpenTrade={() => setActiveTab('trade')}
              offerUndo={offerUndo}
              serverOffsetMs={serverTime.ms - Date.now()}
            />
          ) : activeTab === 'hub' ? (
            <DashboardScreen
              snapshot={snapshot}
              boxScores={boxScores}
              boxScoreIds={visibleBoxScoreIds}
              onLoadBoxScore={handleLoadBoxScore}
              serverTimeSource={serverTime.source}
              serverOffsetMs={serverTime.ms - Date.now()}
              isCloudConfigured={leagueSyncsToCloud(snapshot)}
              autoSimEnabled={leagueSyncsToCloud(snapshot) || appSettings.autoSimWhileAway}
              cloudOffline={cloudOffline}
              isSyncing={simulating}
              onSimulateDays={handleSimDays}
              onSimulatePlayoffs={handleSimPlayoffs}
              canAdvanceTime={canAdvanceTime}
              onBeginOffseason={() => {
                if (snapshot.league.serverManagedClock || !canAdvanceTime) return;
                void runWithBusy('Starting the offseason...', async () => {
                  let current = snapshot;
                  // Finish any unplayed playoff days here so the UI can yield and show progress
                  for (let day = 1; getSeasonPhase(current) === 'playoffs' && day <= 400; day++) {
                    setBusyLabel(`Finishing the playoffs — day ${day}...`);
                    await new Promise((r) => setTimeout(r, 0));
                    const step = simulateLeagueDay(current, true);
                    if (!step.simulated) break;
                    current = step.snapshot;
                  }
                  let finalized: LeagueSnapshot = current;
                  const gen = beginOffseasonSteps(current);
                  for (;;) {
                    const next = gen.next();
                    if (next.done) {
                      finalized = next.value.snapshot;
                      break;
                    }
                    setBusyLabel(next.value.label);
                    await new Promise((r) => setTimeout(r, 0));
                  }
                  await persist(runOffseasonCpuActivity(finalized));
                });
              }}
              onOpenOffseason={() => setActiveTab('hub')}
              onSyncServerTime={handleSyncServer}
              onResumeControl={() => { void persist(snapshot); }}
              onOpenSettings={() => setSettingsOpen(true)}
              onOpenTrade={() => setActiveTab('trade')}
              onOpenRoster={() => setActiveTab('roster')}
              onOpenLeague={() => setActiveTab('league')}
              showStarterChecklist={showStarterChecklist}
              starterChecklistDone={starterChecklistDone}
              onStarterChecklistStep={markStarterStep}
              onDismissStarterChecklist={() => updateLeagueChecklist({ starterDismissed: true })}
              showMultiplayerChecklist={showMultiplayerChecklist}
              onDismissMultiplayerChecklist={() => updateLeagueChecklist({ multiplayerDismissed: true })}
              playerId={playerId}
            />
          ) : null}

          {activeTab === 'roster' && (
            <RosterScreen
              teams={snapshot.teams}
              players={snapshot.players}
              userTeamId={snapshot.userTeamId}
              salaryCap={snapshot.league.salaryCap}
              onSignFreeAgent={(id) => handleSignFreeAgent(id, 2)}
              onWaivePlayer={handleWaivePlayer}
              onClaimWaiver={handleClaimWaiver}
              onBuyoutPlayer={handleBuyoutPlayer}
              onToggleTradeBlock={handleToggleTradeBlock}
              onUpdateTrainingFocus={handleUpdateTrainingFocus}
              onUpdateTrainingIntensity={handleUpdateTrainingIntensity}
              onUpdateMinutes={handleUpdateMinutes}
              onUpdateMinutesBulk={handleUpdateMinutesBulk}
              onToggleStarter={handleToggleStarter}
              onPlayerOpened={handlePlayerOpened}
              onExtendPlayer={handleExtendPlayer}
              onAutoOptimizeTeam={handleAutoLineup}
              onUpdateStrategy={handleUpdateTeamStrategy}
              onAutoTeamPlan={handleAutoTeamPlan}
              onTradeForPlayer={handleTradeForPlayer}
              futurePicks={tradeablePicks}
              seasonYear={snapshot.league.seasonYear}
              nextOpponentId={nextOpponentId}
              onUseTradePackage={handleUseTradePackage}
              onExecuteThreeTeamTrade={handleExecuteThreeTeamTrade}
              onUseThreeTeamTradePackage={handleUseThreeTeamTradePackage}
              onRunBusy={runWithBusy}
              watchlistIds={snapshot.watchlistIds ?? EMPTY_IDS}
              onToggleWatchlist={handleToggleWatchlist}
              schedule={snapshot.schedule}
              playoffs={snapshot.playoffs}
              onLoadBoxScore={handleLoadBoxScore}
              focusTeamId={rosterFocus?.teamId}
              focusTeamSignal={rosterFocus?.nonce}
            />
          )}

          {activeTab === 'league' && (
            <LeagueScreen
              snapshot={snapshot}
              onScout={(id) => { const next = observeProspect(snapshot, id); if (next !== snapshot) void persist(next); }}
              boxScores={boxScores}
              boxScoreIds={visibleBoxScoreIds}
              onLoadBoxScore={handleLoadBoxScore}
              unreadNews={unreadNews}
              onNewsViewed={handleNewsViewed}
              draftSignal={leagueDraftSignal}
              onNavigateNews={handleNewsNavigate}
              jump={leagueJump}
              onRefresh={handleSyncServer}
            />
          )}

          {activeTab === 'trade' && (
            <TradeScreen
              teams={snapshot.teams}
              players={snapshot.players}
              futurePicks={tradeablePicks}
              userTeamId={snapshot.userTeamId}
              salaryCap={snapshot.league.salaryCap}
              seasonYear={snapshot.league.seasonYear}
              draftMarket={tradeDraftMarket}
              lockedPickRightsSeasonYear={
                snapshot.offseason?.phase === 'draft'
                  ? snapshot.league.seasonYear + 1
                  : undefined
              }
              isOffseason={phase === 'offseason'}
              tradeDeadlinePassed={
                phase !== 'offseason' &&
                isPastTradeDeadline(snapshot.league, snapshot.schedule)
              }
              tradeDeadlineDay={
                phase !== 'offseason' ? tradeDeadlineDay(snapshot.schedule) : undefined
              }
              currentGameDay={snapshot.league.currentGameDay}
              pendingOffer={snapshot.pendingTradeOffers?.find((o) => o.toTeamId === snapshot.userTeamId) ?? snapshot.pendingTradeOffer ?? null}
              onRespondToOffer={handleRespondToTradeOffer}
              tradeHistory={snapshot.tradeHistory ?? []}
              rememberedPartnerId={appSettings.tradePartners?.[snapshot.userTeamId]}
              onRememberPartner={handleRememberTradePartner}
              initialPartnerId={tradeTarget?.teamId}
              initialPartnerPlayerIds={tradeTarget?.playerIds}
              initialUserPlayerIds={tradeTarget?.userPlayerIds}
              initialUserPickIds={tradeTarget?.userPickIds}
              initialPartnerPickIds={tradeTarget?.partnerPickIds}
              initialUserPickSwapIds={
                tradeTarget?.pickSwaps
                  ? Object.entries(tradeTarget.pickSwaps)
                      .filter(([, holder]) => holder === tradeTarget.teamId)
                      .map(([pickId]) => pickId)
                  : undefined
              }
              initialPartnerPickSwapIds={
                tradeTarget?.pickSwaps
                  ? Object.entries(tradeTarget.pickSwaps)
                      .filter(([, holder]) => holder === snapshot.userTeamId)
                      .map(([pickId]) => pickId)
                  : undefined
              }
              initialPartnerPickProtections={tradeTarget?.pickProtections}
              initialThreeTeamTrade={tradeTarget?.threeTeam}
              onExecuteTrade={handleExecuteTrade}
              onExecuteThreeTeamTrade={handleExecuteThreeTeamTrade}
              pendingCpuTrades={snapshot.pendingCpuTrades ?? []}
              onWithdrawPendingTrade={handleWithdrawPendingTrade}
              pendingThreeTeamTrades={snapshot.pendingThreeTeamTrades ?? []}
              onThreeTeamResponse={handleThreeTeamResponse}
              pendingUserTrades={snapshot.pendingUserTrades ?? []}
              onRespondUserTrade={handleRespondUserTrade}
              onWithdrawUserTrade={handleWithdrawUserTrade}
            />
          )}
          </ScreenSwap>
        </View>

        <TabBar
          activeTab={activeTab}
          offseason={phase === 'offseason'}
          unreadNews={unreadNews}
          onSelectTab={(key) => {
            if (key !== 'trade') setTradeTarget(null);
            setLeagueJump(undefined);
            setActiveTab(key);
            if (key === 'league') markStarterStep('league');
            hapticSelection();
          }}
          onOpenSearch={() => setSearchOpen(true)}
          compact={appSettings.compact}
          theme={theme}
        />

        {/* Global busy overlay — covers the whole app (incl. tab bar) while
            CPU-heavy work runs, so users know the app isn't frozen */}
        <BusyOverlay visible={busyLabel !== null} label={busyLabel} theme={theme} />

        <GameDaySplash data={simSplash} onDismiss={dismissSplash} theme={theme} />
        <MilestoneBanner
          milestone={simMilestone}
          onDismiss={dismissMilestone}
          theme={theme}
        />
        <UndoToast
          label={undoOffer?.label ?? null}
          onUndo={handleUndo}
          onDismiss={clearUndo}
          theme={theme}
        />

        {showHubTour && (
          <HubTourModal
            theme={theme}
            multiplayer={leagueSyncsToCloud(snapshot)}
            onFinish={() => {
              setHubTourForceOpen(false);
              updateAppSetting('hubTourSeen', true);
            }}
          />
        )}

        <OnboardingModal
          visible={showOnboarding}
          teams={snapshot.teams}
          userTeamId={snapshot.userTeamId}
          teamQuality={teamQuality}
          multiplayer={leagueSyncsToCloud(snapshot)}
          playerId={playerId}
          picked={snapshot.players.length > 0}
          onSelectQuality={handleSelectTeamQuality}
          onPickTeam={(teamId) => void handlePickTeamWithQuality(teamId)}
          onDismiss={handleDismissOnboarding}
          onCancel={handleCancelOnboarding}
          theme={theme}
        />

        <RejoinLeagueModal
          visible={rejoinPrompt !== null}
          leagueId={rejoinPrompt?.leagueId ?? ''}
          error={rejoinPrompt?.error}
          onSubmit={(password) => void handleRejoinSavedLeague(password)}
          onClose={() => {
            if (rejoinPrompt) rejoinSuppressedRef.current = rejoinPrompt.leagueId;
            setRejoinPrompt(null);
          }}
        />
        {settingsModal}
        {searchOpen && (
          <QuickSearchModal
            visible={searchOpen}
            players={snapshot.players}
            teams={snapshot.teams}
            userTeamId={snapshot.userTeamId}
            onClose={() => setSearchOpen(false)}
            onSelectPlayer={(player) => setSearchPlayer(player)}
            onSelectTeam={(team) => {
              setTradeTarget(null);
              setLeagueJump(undefined);
              setRosterFocus({ teamId: team.id, nonce: Date.now() });
              setActiveTab('roster');
            }}
            onSelectScreen={(screen: QuickSearchScreen) => {
              if (screen === 'settings') {
                setSettingsOpen(true);
                return;
              }
              if (screen === 'sync') {
                void handleSyncServer();
                return;
              }
              if (
                screen === 'standings' ||
                screen === 'schedule' ||
                screen === 'draft' ||
                screen === 'playoffs'
              ) {
                setTradeTarget(null);
                setActiveTab('league');
                setLeagueJump({ seg: screen, nonce: Date.now() });
                return;
              }
              if (screen !== 'trade') setTradeTarget(null);
              setLeagueJump(undefined);
              setActiveTab(screen);
              if (screen === 'league') markStarterStep('league');
            }}
          />
        )}
        {searchPlayer && (
          <PlayerQuickView
            player={searchPlayer}
            teams={snapshot.teams}
            onClose={() => setSearchPlayer(null)}
          />
        )}
      </SafeAreaView>
    </SafeAreaProvider>
    </ThemeContext.Provider>
  );
}
