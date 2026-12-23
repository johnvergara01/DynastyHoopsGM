import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import {
  capScaleFor,
  estimateFreeAgentSalary,
  executeTrade,
  getContractAsk,
  getContractLengthPreference,
  extendPlayerContract,
  signFreeAgent,
  toggleStarter,
  updatePlayerMinutes,
} from './src/engine/gmActions';
import type { TradeFinderPackage } from './src/engine/gmActions';
import { executeThreeTeamTrade } from './src/engine/threeTeamTrades';
import type {
  ThreeTeamLeg,
  ThreeTeamTradeFinderPackage,
} from './src/engine/threeTeamTrades';
import { optimizeTeamLineupAndRotation } from './src/engine/cpuAI';
import { draftProspect, simulateDraftStep } from './src/engine/draft';
import {
  bestRivalOffer,
  simulateFreeAgencyDay,
  submitFreeAgentOffer,
  withdrawFreeAgentOffer,
} from './src/engine/freeAgency';
import { simulateLeagueDay } from './src/engine/leagueDay';
import {
  advanceToDraftSteps,
  advanceToFreeAgency,
  autoCompleteOffseasonSteps,
  beginOffseasonSteps,
  declineTeamOption,
  exerciseTeamOption,
  releaseExpiringPlayer,
  resignPlayer,
  startNextSeasonSteps,
} from './src/engine/offseason';
import { getSeasonPhase, PlayoffSimMode } from './src/engine/playoffs';
import { isPastTradeDeadline } from './src/engine/schedule';
import { ensureSeasonGoals } from './src/engine/seasonGoals';
import { GameSimulationResult } from './src/engine/simulateGame';
import { claimWaiverPlayer, waivePlayerToWire } from './src/engine/waivers';
import {
  FutureDraftPick,
  LeagueNewsItem,
  LeagueSnapshot,
  PickProtection,
  TeamStrategy,
} from './src/engine/types';
import { DashboardScreen } from './src/screens/DashboardScreen';
import { OffseasonScreen } from './src/screens/OffseasonScreen';
import { LeagueScreen } from './src/screens/LeagueScreen';
import { RosterScreen } from './src/screens/RosterScreen';
import { TradeScreen } from './src/screens/TradeScreen';
import {
  checkAndAdvanceServerDays,
  clearLocalBoxScores,
  clearLocalData,
  createFreshLeagueSnapshot,
  createLeagueShellSnapshot,
  dealLeagueSnapshot,
  fetchServerTime,
  forcePushSnapshotToCloud,
  getOrCreatePlayerId,
  listStoredBoxScoreIds,
  loadLocalBoxScore,
  loadLocalSnapshot,
  onlyLocalPrefsDiffer,
  pullLeagueFromCloud,
  pushSnapshotToCloud,
  saveLocalBoxScores,
  MAX_STORED_BOX_SCORES,
  saveLocalSnapshot,
  ServerTimeResult,
} from './src/storage/hybridStore';
import { isSupabaseConfigured } from './src/storage/supabaseClient';
import { newsItemKey, unreadNewsCount } from './src/utils/news';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  buildTheme,
  THEME_STORAGE_KEY,
  Theme,
  ThemeContext,
  ThemeMode,
} from './src/theme';

type TabKey = 'hub' | 'roster' | 'trade' | 'league';

/** Keeps only the most recent box scores (insertion order is chronological). */
function pruneBoxScores(
  boxes: Record<string, GameSimulationResult>
): Record<string, GameSimulationResult> {
  const entries = Object.entries(boxes);
  if (entries.length <= MAX_STORED_BOX_SCORES) return boxes;
  return Object.fromEntries(entries.slice(-MAX_STORED_BOX_SCORES));
}

/** One shared message for local-save failures after catch-up, pull or join. */
function alertSaveFailed(error?: string) {
  Alert.alert(
    'Save Failed',
    `${error ?? 'Could not save the league on this device.'} The league is open, but progress may be lost if you close the app.`
  );
}

/** Stable empty defaults so memoized screens do not rebuild on every render. */
const EMPTY_IDS: string[] = [];
const EMPTY_FUTURE_PICKS: FutureDraftPick[] = [];

/** Startup-only local fixes: claim the user's franchise and add season goals. */
function applyStartupState(snap: LeagueSnapshot, pid: string): LeagueSnapshot {
  let finalSnap = snap;
  // Auto-claim your franchise so CPU teams and other GMs leave it alone
  const userTeam = finalSnap.teams.find((t) => t.id === finalSnap.userTeamId);
  if (userTeam && userTeam.ownerUserId === null) {
    finalSnap = {
      ...finalSnap,
      teams: finalSnap.teams.map((t) =>
        t.id === userTeam.id ? { ...t, ownerUserId: pid } : t
      ),
    };
  }
  // Old saves have no season goals yet: add them once the rosters exist
  if (finalSnap.players.length > 0) finalSnap = ensureSeasonGoals(finalSnap);
  return finalSnap;
}

export default function App() {
  const [snapshot, setSnapshot] = useState<LeagueSnapshot | null>(null);
  const [cloudOffline, setCloudOffline] = useState(false);
  const catchingUpRef = useRef(false);
  const busyRef = useRef(false);
  const storageAlertedRef = useRef(false);
  // Persist queue: saves and cloud pushes run one at a time, newest wins.
  const persistChainRef = useRef<Promise<void>>(Promise.resolve());
  const persistSeqRef = useRef(0);
  const cloudRevRef = useRef<number | undefined>(undefined);
  const latestSnapshotRef = useRef<LeagueSnapshot | null>(null);
  // The snapshot data the cloud copy is known to match (last push or pull).
  const lastCloudSyncedRef = useRef<LeagueSnapshot | null>(null);
  const localOnlyPushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const snapshotRef = useRef<LeagueSnapshot | null>(null);
  const boxScoresRef = useRef<Record<string, GameSimulationResult>>({});
  const [playerId, setPlayerId] = useState<string | null>(null);
  const [boxScores, setBoxScores] = useState<Record<string, GameSimulationResult>>({});
  // Latest values for event handlers that should not re-subscribe on every change.
  snapshotRef.current = snapshot;
  boxScoresRef.current = boxScores;
  // Ids of every box score in local storage (full history isn't held in
  // memory — individual games are fetched on demand via handleLoadBoxScore)
  const [boxScoreIds, setBoxScoreIds] = useState<ReadonlySet<string>>(new Set());
  const [serverTime, setServerTime] = useState<ServerTimeResult>({
    iso: new Date().toISOString(),
    ms: Date.now(),
    source: 'local-clock',
  });
  const [activeTab, setActiveTab] = useState<TabKey>('hub');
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
  const [teamQuality, setTeamQuality] = useState<
    'random' | 'contender' | 'average' | 'rebuilding'
  >('random');
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [themeMode, setThemeModeState] = useState<ThemeMode>('dark');

  const setThemeMode = useCallback((m: ThemeMode) => {
    setThemeModeState(m);
    void AsyncStorage.setItem(THEME_STORAGE_KEY, m);
  }, []);

  // Accent colors follow the user's franchise
  const userLogo = snapshot?.teams.find((t) => t.id === snapshot.userTeamId)?.logo;
  const theme = useMemo(() => buildTheme(themeMode, userLogo), [themeMode, userLogo]);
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

  // Shows the sync-conflict choice (Keep Mine / Load Latest) for a snapshot
  // that lost the cloud compare-and-swap.
  const promptSyncConflict = useCallback((effective: LeagueSnapshot, seq: number) => {
    setCloudOffline(false);
    Alert.alert(
      'Sync Conflict',
      'This league was changed on another device. Keep your change (overwrites the cloud league) or load the latest cloud state (your last change is lost)?',
      [
        {
          text: 'Load Latest',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              const pulled = await pullLeagueFromCloud(
                effective.league.id,
                effective.userTeamId
              );
              if (pulled.snapshot) {
                latestSnapshotRef.current = pulled.snapshot;
                lastCloudSyncedRef.current = pulled.snapshot;
                cloudRevRef.current = pulled.snapshot.cloudRev;
                setSnapshot(pulled.snapshot);
                void listStoredBoxScoreIds().then((ids) => setBoxScoreIds(new Set(ids)));
                if (pulled.saveFailed) alertSaveFailed(pulled.saveError);
              } else {
                setCloudOffline(true);
                Alert.alert(
                  'Sync Failed',
                  pulled.error ?? 'Could not load the latest league state.'
                );
              }
            })();
          },
        },
        {
          text: 'Keep Mine',
          onPress: () => {
            void (async () => {
              // If a newer change arrived after the conflict prompt, push the
              // newest snapshot instead of overwriting the cloud with old data.
              const latest = latestSnapshotRef.current;
              const latestSeq = persistSeqRef.current;
              const base =
                latest && latest.league.id === effective.league.id ? latest : effective;
              const toPush =
                base.cloudRev !== effective.cloudRev
                  ? { ...base, cloudRev: effective.cloudRev }
                  : base;
              const forced = await forcePushSnapshotToCloud(toPush);
              if (!forced.synced) {
                setCloudOffline(true);
                Alert.alert(
                  'Sync Failed',
                  `${forced.error ?? 'Could not overwrite the cloud league.'} Your change is saved on this device.`
                );
                return;
              }
              setCloudOffline(false);
              if (forced.rev !== undefined) {
                cloudRevRef.current = forced.rev;
                const withRev = { ...toPush, cloudRev: forced.rev };
                lastCloudSyncedRef.current = withRev;
                const stillCurrent =
                  latestSeq === persistSeqRef.current &&
                  (latestSnapshotRef.current === null ||
                    latestSnapshotRef.current === base);
                if (stillCurrent) {
                  latestSnapshotRef.current = withRev;
                  setSnapshot((cur) => (cur === base ? withRev : cur));
                  await saveLocalSnapshot(withRev);
                }
              }
            })();
          },
        },
      ],
      { cancelable: false }
    );
  }, []);

  // Watchlist / read-marker changes go to the cloud on a short delay so rapid
  // taps do not upload the full snapshot once per tap.
  const scheduleLocalOnlyCloudPush = useCallback(() => {
    if (localOnlyPushTimerRef.current) clearTimeout(localOnlyPushTimerRef.current);
    localOnlyPushTimerRef.current = setTimeout(() => {
      localOnlyPushTimerRef.current = null;
      const job = persistChainRef.current.then(async () => {
        const snap = latestSnapshotRef.current;
        if (!snap || lastCloudSyncedRef.current === snap) return;
        const effective: LeagueSnapshot =
          cloudRevRef.current !== undefined && cloudRevRef.current !== snap.cloudRev
            ? { ...snap, cloudRev: cloudRevRef.current }
            : snap;
        const push = await pushSnapshotToCloud(effective);
        if (!isSupabaseConfigured) return;
        if (push.conflict) {
          promptSyncConflict(effective, persistSeqRef.current);
          return;
        }
        setCloudOffline(!push.synced);
        if (push.synced) {
          const syncedSnap =
            push.rev !== undefined ? { ...effective, cloudRev: push.rev } : effective;
          lastCloudSyncedRef.current = syncedSnap;
          if (push.rev !== undefined) {
            cloudRevRef.current = push.rev;
            if (latestSnapshotRef.current === snap && snap.cloudRev !== push.rev) {
              latestSnapshotRef.current = syncedSnap;
              setSnapshot((cur) => (cur === snap ? syncedSnap : cur));
              await saveLocalSnapshot(syncedSnap);
            }
          }
        }
      });
      persistChainRef.current = job.catch((err) => {
        console.warn('[app] cloud push failed:', err);
      });
    }, 1200);
  }, [promptSyncConflict]);

  useEffect(
    () => () => {
      if (localOnlyPushTimerRef.current) clearTimeout(localOnlyPushTimerRef.current);
    },
    []
  );

  const persist = useCallback(
    async (next: LeagueSnapshot, nextBoxes?: Record<string, GameSimulationResult>) => {
      const seq = ++persistSeqRef.current;
      latestSnapshotRef.current = next;
      setSnapshot(next);
      // Serialize local saves and cloud pushes. Two quick actions then never race
      // on the same cloud revision (false conflict, or an older result winning).
      const job = persistChainRef.current
        .then(async () => {
          // A newer persist already queued the newest state: skip the stale
          // local save and cloud push (the newer job writes the newest data).
          const stale = seq !== persistSeqRef.current;
          let effective: LeagueSnapshot | undefined;
          if (!stale) {
            // A queued change may already have advanced the cloud rev: use the newest one.
            effective =
              cloudRevRef.current !== undefined && cloudRevRef.current !== next.cloudRev
                ? { ...next, cloudRev: cloudRevRef.current }
                : next;
            const saved = await saveLocalSnapshot(effective);
            if (!storageAlertedRef.current && (!saved.ok || saved.warning)) {
              storageAlertedRef.current = true;
              if (!saved.ok) {
                Alert.alert(
                  'Save Failed',
                  'This league could not be saved on this device — storage may be full. Your progress stays open, but it may be lost if you close the app.'
                );
              } else {
                Alert.alert(
                  'Storage Nearly Full',
                  `${saved.warning} Free up device space or start a new league to keep saving.`
                );
              }
            }
          }
          // Box scores have their own merge index, so save them even from a
          // superseded job: the newest job may not carry any box scores.
          if (nextBoxes) {
            const pruned = pruneBoxScores(nextBoxes);
            setBoxScores(pruned);
            const storedIds = await saveLocalBoxScores(pruned);
            // Keep the known-id set in step with the stored index (old games drop at the cap).
            if (storedIds) setBoxScoreIds(new Set(storedIds));
          }
          if (!effective) return;
          // A newer change arrived while saving: let it do the cloud push.
          if (seq !== persistSeqRef.current) return;
          // Watchlist / read-marker changes: push after a short delay instead
          // of uploading the full snapshot for every tap.
          const lastSynced = lastCloudSyncedRef.current;
          if (
            isSupabaseConfigured &&
            (cloudRevRef.current ?? effective.cloudRev) !== undefined &&
            lastSynced !== null &&
            lastSynced.league.id === effective.league.id &&
            onlyLocalPrefsDiffer(lastSynced, effective)
          ) {
            scheduleLocalOnlyCloudPush();
            return;
          }
          const push = await pushSnapshotToCloud(effective);
          if (!isSupabaseConfigured) return;
          if (push.conflict) {
            // Cloud state is newer: let the GM choose between keeping this change
            // (overwrite the cloud copy) and loading the latest cloud state.
            promptSyncConflict(effective, seq);
            return;
          }
          setCloudOffline(!push.synced);
          // Record the new cloud rev so the next push CASes correctly
          if (push.synced) {
            const syncedSnap =
              push.rev !== undefined ? { ...effective, cloudRev: push.rev } : effective;
            lastCloudSyncedRef.current = syncedSnap;
            if (push.rev !== undefined) {
              cloudRevRef.current = push.rev;
              if (seq === persistSeqRef.current && effective.cloudRev !== push.rev) {
                latestSnapshotRef.current = syncedSnap;
                setSnapshot(syncedSnap);
                await saveLocalSnapshot(syncedSnap);
              }
            }
          }
        })
        .catch((err) => {
          console.warn('[app] persist failed:', err);
        });
      persistChainRef.current = job;
      await job;
    },
    [promptSyncConflict, scheduleLocalOnlyCloudPush]
  );

  // Marks the news wire as read up to the newest item (drives the badge)
  const handleNewsViewed = useCallback(() => {
    const newest = snapshot?.news?.[0];
    if (!snapshot || !newest) return;
    const key = newsItemKey(newest);
    if (snapshot.newsSeenKey === key) return;
    void persist({ ...snapshot, newsSeenKey: key });
  }, [snapshot, persist]);

  // Merge newly-produced box score ids into the known-id set
  const rememberBoxIds = useCallback(
    (record: Record<string, GameSimulationResult>) => {
      setBoxScoreIds((prev) => {
        const next = new Set(prev);
        for (const id of Object.keys(record)) next.add(id);
        return next.size === prev.size ? prev : next;
      });
    },
    []
  );

  // Fetch a single game's box score from local storage on demand
  const handleLoadBoxScore = useCallback(
    async (gameId: string) => {
      const cached = boxScores[gameId];
      if (cached) return cached;
      const box = await loadLocalBoxScore(gameId);
      if (box) {
        setBoxScores((prev) => ({ ...prev, [gameId]: box }));
      }
      return box;
    },
    [boxScores]
  );

  // Server-day catch-up can span many 5-day batches when the app hasn't
  // been opened in a while. Loops until the league is current (or a sane
  // cap), yielding between batches so the UI stays responsive.
  const catchUpServerDays = useCallback(
    async (
      snap: LeagueSnapshot,
      boxes: Record<string, GameSimulationResult>,
      onProgress?: (label: string) => void
    ) => {
      let cur = snap;
      let curBoxes = boxes;
      let daysSimulated = 0;
      let saveFailed = false;
      let saveError: string | undefined;
      let serverTime = await fetchServerTime();
      // 15 iterations x 5 days = 75 days max per call
      for (let i = 0; i < 15; i++) {
        onProgress?.(
          daysSimulated > 0
            ? `Catching up — ${daysSimulated} day${daysSimulated === 1 ? '' : 's'} simulated...`
            : 'Catching up...'
        );
        await new Promise((r) => setTimeout(r, 0));
        const res = await checkAndAdvanceServerDays(
          cur,
          curBoxes,
          async (label) => {
            onProgress?.(label);
            await new Promise((r) => setTimeout(r, 0));
          },
          serverTime
        );
        serverTime = res.serverTime;
        daysSimulated += res.daysSimulated;
        cur = res.snapshot;
        curBoxes = res.boxScores;
        if (res.saveFailed) {
          saveFailed = true;
          saveError = res.saveError ?? saveError;
        }
        if (isSupabaseConfigured) {
          if (res.conflict) setCloudOffline(false);
          else if (res.cloudSynced !== undefined) setCloudOffline(!res.cloudSynced);
        }
        // Keep the cloud revision and synced snapshot in step with catch-up
        // (push, pull-on-conflict, or an unchanged local mode snapshot).
        if (cur.cloudRev !== undefined) cloudRevRef.current = cur.cloudRev;
        if (res.cloudSynced === true || res.conflict) {
          lastCloudSyncedRef.current = cur;
        }
        if (res.daysSimulated === 0) break;
        await new Promise((r) => setTimeout(r, 30));
      }
      if (daysSimulated > 0) {
        // Use the stored index so box-score ids dropped at the cap leave the set.
        const storedIds = await listStoredBoxScoreIds();
        setBoxScoreIds(new Set(storedIds));
      } else {
        rememberBoxIds(curBoxes);
      }
      return { snapshot: cur, boxScores: curBoxes, daysSimulated, serverTime, saveFailed, saveError };
    },
    [rememberBoxIds]
  );

  useEffect(() => {
    let mounted = true;
    (async () => {
      const [loadResult, storedBoxIds, pid, storedTheme] = await Promise.all([
        loadLocalSnapshot(),
        listStoredBoxScoreIds(),
        getOrCreatePlayerId(),
        AsyncStorage.getItem(THEME_STORAGE_KEY),
      ]);
      if (!mounted) return;
      const storedSnap = loadResult.snapshot;
      const needsResave = Boolean(loadResult.needsResave);
      if (storedTheme === 'light' || storedTheme === 'dark') {
        setThemeModeState(storedTheme);
      }
      setBoxScoreIds(new Set(storedBoxIds));
      setPlayerId(pid);
      if (loadResult.warning) {
        Alert.alert('Save Data Damaged', loadResult.warning);
      }
      const initial = storedSnap ?? createLeagueShellSnapshot();
      if (!storedSnap || initial.players.length === 0) {
        setShowOnboarding(true);
        if (!storedSnap) await saveLocalSnapshot(initial);
      }
      // An undealt shell (players: []) can't sim — show it and skip server
      // catch-up until the GM picks a franchise and rosters are dealt.
      if (initial.players.length === 0) {
        if (!mounted) return;
        const shell = applyStartupState(initial, pid);
        latestSnapshotRef.current = shell;
        if (shell.cloudRev !== undefined) cloudRevRef.current = shell.cloudRev;
        setSnapshot(shell);
        setLoading(false);
        if (shell !== initial) await saveLocalSnapshot(shell);
        else if (needsResave && storedSnap) await saveLocalSnapshot(initial);
        void fetchServerTime().then((time) => {
          if (mounted) setServerTime(time);
        });
        return;
      }
      // Show the loaded league first; network catch-up must not hold the splash.
      latestSnapshotRef.current = initial;
      setSnapshot(initial);
      setLoading(false);
      catchingUpRef.current = true;
      try {
        if (!mounted) return;
        await runWithBusy('Catching up on game days...', async () => {
          const checked = await catchUpServerDays(initial, {}, (label) => setBusyLabel(label));
          if (!mounted) return;
          // Auto-claim your franchise + add missing season goals.
          const finalSnap = applyStartupState(checked.snapshot, pid);
          latestSnapshotRef.current = finalSnap;
          if (finalSnap.cloudRev !== undefined) cloudRevRef.current = finalSnap.cloudRev;
          setSnapshot(finalSnap);
          setBoxScores(checked.boxScores);
          setServerTime(checked.serverTime);
          if (checked.saveFailed) alertSaveFailed(checked.saveError);
          if (finalSnap !== checked.snapshot) {
            // Never push an undealt shell to the cloud — deal first, then sync
            if (finalSnap.players.length > 0) {
              await persist(finalSnap);
            } else {
              await saveLocalSnapshot(finalSnap);
            }
          } else {
            // lastCloudSyncedRef/cloudRevRef are updated inside catchUpServerDays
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
  }, [catchUpServerDays, persist, runWithBusy]);

  const handleSimDays = useCallback(
    async (days: number) => {
      if (!snapshot || snapshot.players.length === 0 || simulating) return;
      setSimulating(true);
      setBusyLabel(`Simulating ${days === 1 ? 'game day' : `${days} game days`}...`);
      await new Promise((r) => setTimeout(r, 80));
      try {
        let current = snapshot;
        let mergedBoxes = { ...boxScores };
        for (let i = 0; i < days; i++) {
          const step = simulateLeagueDay(current, true);
          if (!step.simulated) {
            current = step.snapshot;
            break;
          }
          current = step.snapshot;
          mergedBoxes = { ...mergedBoxes, ...step.results };
          // Yield to the UI thread between game days so long sims stay responsive.
          if (i < days - 1) {
            setBusyLabel(`Simulating game day ${i + 2} of ${days}...`);
            await new Promise((r) => setTimeout(r, 0));
          }
        }
        rememberBoxIds(mergedBoxes);
        await persist(current, mergedBoxes);
      } finally {
        setSimulating(false);
        setBusyLabel(null);
      }
    },
    [snapshot, boxScores, simulating, persist, rememberBoxIds]
  );

  const handleSimPlayoffs = useCallback(
    async (mode: PlayoffSimMode) => {
      if (!snapshot || snapshot.players.length === 0 || simulating) return;
      setSimulating(true);
      setBusyLabel('Simulating playoffs...');
      await new Promise((r) => setTimeout(r, 80));
      try {
        let current = snapshot;
        let mergedBoxes = { ...boxScores };
        const startRound = current.playoffs?.round ?? 0;
        for (let i = 0; i < 400; i++) {
          const phase = getSeasonPhase(current);
          if (mode === 'round' && (phase !== 'playoffs' || current.playoffs?.round !== startRound)) break;
          if (mode === 'end' && phase === 'finished') break;
          const step = simulateLeagueDay(current, true);
          if (!step.simulated) {
            current = step.snapshot;
            break;
          }
          current = step.snapshot;
          mergedBoxes = { ...mergedBoxes, ...step.results };
          if (mode === 'day' || getSeasonPhase(current) === 'finished') break;
          // Yield to the UI thread between playoff days so long sims stay responsive.
          setBusyLabel(`Simulating playoffs — day ${i + 2}...`);
          await new Promise((r) => setTimeout(r, 0));
        }
        rememberBoxIds(mergedBoxes);
        await persist(current, mergedBoxes);
      } finally {
        setSimulating(false);
        setBusyLabel(null);
      }
    },
    [snapshot, boxScores, simulating, persist, rememberBoxIds]
  );

  const handleSyncServer = useCallback(async () => {
    if (!snapshot || snapshot.players.length === 0 || catchingUpRef.current) return;
    catchingUpRef.current = true;
    try {
      await runWithBusy('Syncing with server...', async () => {
      const checked = await catchUpServerDays(snapshot, boxScores, (label) => setBusyLabel(label));
      latestSnapshotRef.current = checked.snapshot;
      setSnapshot(checked.snapshot);
      setBoxScores(checked.boxScores);
      setServerTime(checked.serverTime);
      if (checked.saveFailed) alertSaveFailed(checked.saveError);
      if (checked.serverTime.source === 'local-clock' && isSupabaseConfigured) {
        Alert.alert(
          'Offline',
          'Server unreachable — the sim advanced on your local clock and progress is saved on this device. Cloud sync resumes automatically when you\u2019re back online.'
        );
      } else if (checked.daysSimulated > 0) {
        Alert.alert(
          'Server Sync',
          `Advanced ${checked.daysSimulated} game day${checked.daysSimulated === 1 ? '' : 's'}.`
        );
      }
      });
    } finally {
      catchingUpRef.current = false;
    }
  }, [snapshot, boxScores, runWithBusy, catchUpServerDays]);

  // Auto catch-up when the app returns to the foreground — the league
  // keeps simulating on the clock while you're away.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      const snap = snapshotRef.current;
      const boxes = boxScoresRef.current;
      if (
        state !== 'active' ||
        !snap ||
        snap.players.length === 0 ||
        catchingUpRef.current ||
        busyRef.current
      )
        return;
      catchingUpRef.current = true;
      void (async () => {
        try {
          await runWithBusy('Catching up on game days...', async () => {
            const checked = await catchUpServerDays(snap, boxes, (label) => setBusyLabel(label));
            latestSnapshotRef.current = checked.snapshot;
            setSnapshot(checked.snapshot);
            setBoxScores(checked.boxScores);
            setServerTime(checked.serverTime);
            if (checked.saveFailed) alertSaveFailed(checked.saveError);
            if (checked.daysSimulated > 0) {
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
    });
    return () => sub.remove();
  }, [catchUpServerDays, runWithBusy]);

  const handleJoinCloudLeague = useCallback(
    async (leagueId: string) => {
      if (!leagueId) return;
      await runWithBusy('Joining league...', async () => {
        // Cancel queued saves/debounce and wait for in-flight jobs so they
        // cannot write old league data after the join clears storage.
        if (localOnlyPushTimerRef.current) {
          clearTimeout(localOnlyPushTimerRef.current);
          localOnlyPushTimerRef.current = null;
        }
        persistSeqRef.current += 1;
        await persistChainRef.current.catch(() => {});
        const res = await pullLeagueFromCloud(leagueId, snapshot?.userTeamId ?? '');
        if (res.error || !res.snapshot) {
          Alert.alert('Join League Failed', res.error ?? 'Could not load league.');
          return;
        }
        if (res.saveFailed) alertSaveFailed(res.saveError);
        // Game ids aren't league-scoped — drop the old league's box scores
        // so they can't collide with the joined league's games.
        await clearLocalBoxScores();
        setBoxScores({});
        setBoxScoreIds(new Set());
        let joined = res.snapshot;
        cloudRevRef.current = res.snapshot.cloudRev;
        lastCloudSyncedRef.current = res.snapshot;
        // If our previous team doesn't exist in this league, land on the
        // first unclaimed franchise
        if (!joined.teams.some((t) => t.id === joined.userTeamId)) {
          const free =
            joined.teams.find((t) => !t.ownerUserId) ?? joined.teams[0];
          joined = { ...joined, userTeamId: free.id };
        }
        // If our team is claimed by another GM, move to a free franchise
        let joinedTeam = joined.teams.find((t) => t.id === joined.userTeamId);
        if (
          joinedTeam?.ownerUserId &&
          playerId &&
          joinedTeam.ownerUserId !== playerId
        ) {
          const free =
            joined.teams.find((t) => !t.ownerUserId || t.ownerUserId === playerId) ??
            joined.teams[0];
          joined = { ...joined, userTeamId: free.id };
          joinedTeam = free;
        }
        // Claim the franchise if it's unclaimed (or already ours)
        if (
          playerId &&
          joinedTeam &&
          (joinedTeam.ownerUserId === null || joinedTeam.ownerUserId === playerId)
        ) {
          joined = {
            ...joined,
            teams: joined.teams.map((t) =>
              t.id === joinedTeam.id ? { ...t, ownerUserId: playerId } : t
            ),
          };
        }
        if (localOnlyPushTimerRef.current) {
          clearTimeout(localOnlyPushTimerRef.current);
          localOnlyPushTimerRef.current = null;
        }
        latestSnapshotRef.current = joined;
        setSnapshot(joined);
        await persist(joined);
        const time = await fetchServerTime();
        setServerTime(time);
        setActiveTab('hub');
      });
    },
    [snapshot, runWithBusy, persist, playerId]
  );

  const handleResetLeague = useCallback(async () => {
    await runWithBusy('Creating new league...', async () => {
      // Shell only — rosters are dealt when the GM picks a franchise in onboarding
      const fresh = createLeagueShellSnapshot();
      // Invalidate queued saves and wait for in-flight jobs before clearing.
      if (localOnlyPushTimerRef.current) {
        clearTimeout(localOnlyPushTimerRef.current);
        localOnlyPushTimerRef.current = null;
      }
      persistSeqRef.current += 1;
      await persistChainRef.current.catch(() => {});
      await clearLocalData();
      cloudRevRef.current = undefined;
      lastCloudSyncedRef.current = null;
      latestSnapshotRef.current = fresh;
      setSnapshot(fresh);
      await saveLocalSnapshot(fresh);
      setBoxScoreIds(new Set());
      setBoxScores({});
      setShowOnboarding(true);
      setActiveTab('hub');
    });
  }, [runWithBusy]);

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
      const base =
        snapshot.players.length === 0 ? dealLeagueSnapshot(snapshot) : snapshot;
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
      // Claim the selected team (releasing any previous claim) so CPU
      // teams and other GMs leave it alone in shared leagues.
      const teams = base.teams.map((t) => {
        if (t.id === teamId) {
          return playerId ? { ...t, ownerUserId: playerId } : t;
        }
        return playerId && t.ownerUserId === playerId
          ? { ...t, ownerUserId: null }
          : t;
      });
      await persist(ensureSeasonGoals({ ...base, teams, userTeamId: teamId }));
    },
    [snapshot, persist, playerId]
  );

  // Onboarding team pick. The league starts as an undealt shell (players: [])
  // — the first pick deals rosters once, honoring the quality preference.
  // On a day-1 dealt league a non-random pick re-deals targeted; 'random'
  // just switches franchises on the existing draw.
  const handlePickTeamWithQuality = useCallback(
    async (teamId: string) => {
      if (!snapshot) return;
      const teamIndex = snapshot.teams.findIndex((t) => t.id === teamId);
      if (teamIndex < 0) return;
      const undealt = snapshot.players.length === 0;
      const dayOne = snapshot.league.currentGameDay <= 1;
      const wantsDeal = undealt || (teamQuality !== 'random' && dayOne);
      if (!wantsDeal) {
        await handleSelectUserTeam(teamId);
        return;
      }
      const dealt = dealLeagueSnapshot(
        snapshot,
        teamQuality !== 'random'
          ? { teamIndex, quality: teamQuality }
          : undefined
      );
      // Release any prior claim, claim the picked franchise
      const teams = dealt.teams.map((t) => {
        if (t.id === teamId) {
          return playerId ? { ...t, ownerUserId: playerId } : t;
        }
        return playerId && t.ownerUserId === playerId
          ? { ...t, ownerUserId: null }
          : t;
      });
      await clearLocalBoxScores();
      await persist(ensureSeasonGoals({ ...dealt, teams, userTeamId: teamId }), {});
      setBoxScoreIds(new Set());
      setBoxScores({});
    },
    [snapshot, teamQuality, playerId, handleSelectUserTeam, persist]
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

      // Outside the offseason free-agency phase, free agents cannot be signed
      // at once (the re-sign phase is only for the user's own expiring players).
      if (snapshot.offseason && snapshot.offseason.phase !== 'freeAgency') {
        return {
          ok: false,
          error: 'Free agency opens during the free-agency phase of the offseason.',
        };
      }

      // Offseason free agency uses offers: the player decides when the next
      // free-agency day is simulated (see submitFreeAgentOffer).
      if (snapshot.offseason?.phase === 'freeAgency' && target) {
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

      const attempt = (offerSalary?: number) => {
        let res = signFreeAgent(
          playerId,
          snapshot.userTeamId,
          snapshot.players,
          snapshot.teams,
          snapshot.league.salaryCap,
          years,
          false,
          offerSalary
        );
        let usedMle = false;
        if (!res.ok) {
          // Retry once through the mid-level exception (one over-cap signing per season)
          const retry = signFreeAgent(
            playerId,
            snapshot.userTeamId,
            snapshot.players,
            snapshot.teams,
            snapshot.league.salaryCap,
            years,
            true,
            offerSalary
          );
          if (retry.ok) {
            res = retry;
            usedMle = true;
          }
        }
        if (res.ok && res.data) {
          const normalSalary = target
            ? estimateFreeAgentSalary(target, capScaleFor(snapshot.league.salaryCap))
            : 0;
          const outbid = offerSalary !== undefined && offerSalary > normalSalary;
          persist(
            withNews(
              {
                ...snapshot,
                players: res.data.players,
                teams: res.data.teams,
              },
              [
                `You sign ${name}${usedMle ? ' (mid-level exception)' : ''}${outbid ? ` — outbid a rival at $${((offerSalary ?? 0) / 1e6).toFixed(1)}M/yr` : ''}`,
              ]
            )
          );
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
                  attempt(winSalary);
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
    [snapshot, persist, withNews, playerName]
  );

  const handleOfferFreeAgent = useCallback(
    (playerId: string, salary: number, years: number) => {
      if (!snapshot) return { ok: false, error: 'League not loaded.' };
      const res = submitFreeAgentOffer(snapshot, playerId, salary, years);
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
        persist(
          withNews(res.data, [
            `You waive ${playerName(snapshot.players, playerId)} (waivers)`,
          ])
        );
      }
      return { ok: res.ok, error: res.error };
    },
    [snapshot, persist, withNews, playerName]
  );

  const handleClaimWaiver = useCallback(
    (playerId: string) => {
      if (!snapshot) return { ok: false, error: 'League not loaded.' };
      const res = claimWaiverPlayer(snapshot, playerId);
      if (res.ok && res.data) persist(res.data);
      // RosterScreen shows the single error Alert for failed claims.
      return { ok: res.ok, error: res.error };
    },
    [snapshot, persist]
  );

  const handleUpdateMinutes = useCallback(
    (playerId: string, minutes: number) => {
      if (!snapshot) return;
      const updated = updatePlayerMinutes(playerId, minutes, snapshot.players);
      persist({ ...snapshot, players: updated });
    },
    [snapshot, persist]
  );

  const handleToggleWatchlist = useCallback(
    (playerId: string) => {
      if (!snapshot) return;
      const current = snapshot.watchlistIds ?? [];
      const next = current.includes(playerId)
        ? current.filter((id) => id !== playerId)
        : [...current, playerId];
      persist({ ...snapshot, watchlistIds: next });
    },
    [snapshot, persist]
  );

  const handleToggleStarter = useCallback(
    (playerId: string) => {
      if (!snapshot) return { ok: false, error: 'League not loaded.' };
      const res = toggleStarter(playerId, snapshot.userTeamId, snapshot.teams);
      if (res.ok && res.data) {
        persist({ ...snapshot, teams: res.data });
      }
      return { ok: res.ok, error: res.error };
    },
    [snapshot, persist]
  );

  const handleDismissOnboarding = useCallback(() => {
    // Closing without a pick still needs a dealt league — deal a random draw
    // for the default franchise.
    if (snapshot && snapshot.players.length === 0) {
      void persist(ensureSeasonGoals(dealLeagueSnapshot(snapshot)), {});
    }
    setShowOnboarding(false);
  }, [snapshot, persist]);

  const handleAutoLineup = useCallback(() => {
    if (!snapshot) return;
    const userTeam = snapshot.teams.find((t) => t.id === snapshot.userTeamId);
    if (!userTeam) return;
    const optimized = optimizeTeamLineupAndRotation(userTeam, snapshot.players);
    persist({
      ...snapshot,
      teams: snapshot.teams.map((t) =>
        t.id === optimized.team.id ? optimized.team : t
      ),
      players: optimized.players,
    });
  }, [snapshot, persist]);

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

  const handleExtendPlayer = useCallback(
    (playerId: string, years: number, salary: number) => {
      if (!snapshot) return { ok: false, error: 'League not loaded.' };
      const res = extendPlayerContract(
        playerId,
        snapshot.userTeamId,
        snapshot.players,
        snapshot.league.salaryCap,
        snapshot.teams,
        { years, salary }
      );
      if (res.ok && res.data) {
        persist(
          withNews(
            { ...snapshot, players: res.data },
            [
              `You extend ${playerName(snapshot.players, playerId)} (+${years}y, $${(salary / 1_000_000).toFixed(1)}M/yr)`,
            ]
          )
        );
      }
      return { ok: res.ok, error: res.error };
    },
    [snapshot, persist, withNews, playerName]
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
      if (isPastTradeDeadline(snapshot.league, snapshot.schedule)) {
        return { ok: false, error: 'The trade deadline has passed.' };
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
        pickSwaps
      );
      if (res.ok && res.data) {
        const partner = snapshot.teams.find((t) => t.id === partnerTeamId);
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
        persist(
          withNews(
            {
              ...snapshot,
              players: res.data.players,
              teams: res.data.teams,
              futurePicks: res.data.futurePicks,
            },
            [
              `Trade: ${userTeam?.abbreviation ?? 'You'} send ${outgoingNames.join(', ') || 'picks'}${pickNote} to ${partner?.abbreviation ?? partnerTeamId} for ${incomingNames.join(', ') || 'picks'}`,
            ]
          )
        );
      }
      return { ok: res.ok, error: res.error };
    },
    [snapshot, persist, withNews, playerName]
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
      if (isPastTradeDeadline(snapshot.league, snapshot.schedule)) {
        return { ok: false, error: 'The trade deadline has passed.' };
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
        snapshot.userTeamId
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
        persist(
          withNews(
            {
              ...snapshot,
              players: res.data.players,
              teams: res.data.teams,
              futurePicks: res.data.futurePicks,
            },
            [`Three-team trade: ${summary}`]
          )
        );
      }
      return { ok: res.ok, error: res.error };
    },
    [snapshot, persist, withNews, playerName]
  );

  const handleRespondToTradeOffer = useCallback(
    (accept: boolean) => {
      if (!snapshot?.pendingTradeOffer) {
        return { ok: false, error: 'No pending trade offer.' };
      }
      const offer = snapshot.pendingTradeOffer;
      if (offer.toTeamId !== snapshot.userTeamId) {
        return { ok: false, error: 'That offer is for another team.' };
      }
      const cpuTeam = snapshot.teams.find((t) => t.id === offer.fromTeamId);
      const cpuName = cpuTeam ? `${cpuTeam.city} ${cpuTeam.name}` : 'A CPU team';

      if (!accept) {
        persist(
          withNews(
            { ...snapshot, pendingTradeOffer: null },
            [`You decline ${cpuName}'s trade offer`]
          )
        );
        return { ok: true };
      }

      if (
        accept &&
        isPastTradeDeadline(snapshot.league, snapshot.schedule)
      ) {
        return { ok: false, error: 'The trade deadline has passed.' };
      }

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
        offer.pickSwaps ?? {}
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
        persist(
          withNews(
            {
              ...snapshot,
              players: res.data.players,
              teams: res.data.teams,
              futurePicks: res.data.futurePicks,
              pendingTradeOffer: null,
            },
            [
              `You accept ${cpuName}'s offer: send ${outgoingNames.join(', ') || 'picks'}${pickNote} for ${incomingNames.join(', ') || 'picks'}`,
            ]
          )
        );
      }
      return { ok: res.ok, error: res.error };
    },
    [snapshot, persist, withNews, playerName]
  );

  const themeCtx = useMemo(
    () => ({ mode: themeMode, setMode: setThemeMode, theme }),
    [themeMode, setThemeMode, theme]
  );

  if (loading || !snapshot) {
    return (
      <ThemeContext.Provider value={themeCtx}>
        <SafeAreaProvider>
          <View style={styles.loadingScreen}>
            <ActivityIndicator size="large" color={theme.brand} />
            <Text style={styles.loadingText}>Loading Dynasty Hoops GM...</Text>
          </View>
        </SafeAreaProvider>
      </ThemeContext.Provider>
    );
  }

  const phase = getSeasonPhase(snapshot);
  const unreadNews = unreadNewsCount(snapshot.news, snapshot.newsSeenKey);

  return (
    <ThemeContext.Provider value={themeCtx}>
    <SafeAreaProvider>
      <SafeAreaView style={styles.safeArea}>
        <StatusBar style={themeMode === 'dark' ? 'light' : 'dark'} />
        <View style={styles.header}>
          <Text style={styles.brand}>DYNASTY HOOPS GM</Text>
          <Text style={styles.leagueBadge} numberOfLines={1}>
            Season {snapshot.league.seasonYear}
          </Text>
        </View>

        <View style={styles.body}>
          {activeTab === 'hub' && phase === 'offseason' && snapshot.offseason ? (
            <OffseasonScreen
              snapshot={snapshot}
              isBusy={simulating}
              onResign={(playerId, years, salary) => {
                const res = resignPlayer(snapshot, playerId, years, salary);
                if (res.ok && res.data) {
                  persist(res.data);
                  return true;
                }
                if (res.error) Alert.alert('Re-sign', res.error);
                return false;
              }}
              onLetGo={(playerId) => {
                const res = releaseExpiringPlayer(snapshot, playerId);
                if (res.ok && res.data) persist(res.data);
                else if (res.error) Alert.alert('Offseason', res.error);
              }}
              onExerciseTeamOption={(playerId) => {
                const res = exerciseTeamOption(snapshot, playerId);
                if (res.ok && res.data) persist(res.data);
                else if (res.error) Alert.alert('Team option', res.error);
              }}
              onDeclineTeamOption={(playerId) => {
                const res = declineTeamOption(snapshot, playerId);
                if (res.ok && res.data) persist(res.data);
                else if (res.error) Alert.alert('Team option', res.error);
              }}
              onAdvanceToDraft={() => {
                void runWithBusy('Advancing to the draft...', async () => {
                  const gen = advanceToDraftSteps(snapshot);
                  let current: LeagueSnapshot | undefined;
                  for (;;) {
                    const next = gen.next();
                    if (next.done) {
                      if (next.value.ok && next.value.data) current = next.value.data;
                      else if (next.value.error) Alert.alert('Offseason', next.value.error);
                      break;
                    }
                    setBusyLabel(next.value.label);
                    await new Promise((r) => setTimeout(r, 0));
                  }
                  if (current) await persist(current);
                });
              }}
              onDraftPlayer={(prospectId) => {
                const res = draftProspect(snapshot, prospectId);
                if (res.ok && res.data) persist(res.data);
                else if (res.error) Alert.alert('Draft', res.error);
              }}
              onSimDraft={(mode) => {
                void runWithBusy('Running the draft...', async () => {
                  let current = snapshot;
                  let picks = 0;
                  for (;;) {
                    const step = simulateDraftStep(current, mode === 'to-user');
                    if (!step.progress) break;
                    current = step.snapshot;
                    picks++;
                    if (picks % 5 === 0) {
                      setBusyLabel(`Running the draft... pick ${picks}`);
                      await new Promise((r) => setTimeout(r, 0));
                    }
                  }
                  await persist(current);
                });
              }}
              onAdvanceToFreeAgency={() => {
                const res = advanceToFreeAgency(snapshot);
                if (res.ok && res.data) persist(res.data);
                else if (res.error) Alert.alert('Draft', res.error);
              }}
              onSimFreeAgency={(days) => {
                void runWithBusy('Simulating free agency...', async () => {
                  let current = snapshot;
                  for (let i = 0; i < days; i++) {
                    const off = current.offseason;
                    if (!off || off.phase !== 'freeAgency' || off.freeAgencyDay >= off.freeAgencyDays) break;
                    setBusyLabel(
                      `Simulating free agency — day ${off.freeAgencyDay + 1} of ${off.freeAgencyDays}...`
                    );
                    await new Promise((r) => setTimeout(r, 0));
                    current = simulateFreeAgencyDay(current);
                  }
                  await persist(current);
                });
              }}
              onOfferFreeAgent={handleOfferFreeAgent}
              onWithdrawOffer={handleWithdrawOffer}
              onStartSeason={() => {
                void runWithBusy('Starting the new season...', async () => {
                  const gen = startNextSeasonSteps(snapshot);
                  for (;;) {
                    const next = gen.next();
                    if (next.done) {
                      if (next.value.ok && next.value.data) await persist(next.value.data);
                      else if (next.value.error) Alert.alert('Cannot Start Season', next.value.error);
                      break;
                    }
                    setBusyLabel(next.value.label);
                    await new Promise((r) => setTimeout(r, 0));
                  }
                });
              }}
              onAutoOffseason={() => {
                void runWithBusy('Running the full offseason...', async () => {
                  const gen = autoCompleteOffseasonSteps(snapshot);
                  let current = snapshot;
                  for (;;) {
                    const next = gen.next();
                    if (next.done) {
                      current = next.value;
                      break;
                    }
                    setBusyLabel(next.value.label);
                    await new Promise((r) => setTimeout(r, 30));
                  }
                  await persist(current);
                });
              }}
            />
          ) : activeTab === 'hub' ? (
            <DashboardScreen
              snapshot={snapshot}
              serverTimeSource={serverTime.source}
              serverOffsetMs={serverTime.ms - Date.now()}
              isCloudConfigured={isSupabaseConfigured}
              cloudOffline={cloudOffline}
              isSyncing={simulating}
              onSimulateDays={handleSimDays}
              onSimulatePlayoffs={handleSimPlayoffs}
              onBeginOffseason={() => {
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
                  await persist(finalized);
                });
              }}
              onOpenOffseason={() => setActiveTab('hub')}
              onSyncServerTime={handleSyncServer}
              onSelectUserTeam={handleSelectUserTeam}
              playerId={playerId}
              onJoinCloudLeague={handleJoinCloudLeague}
              onResetLeague={handleResetLeague}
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
              onUpdateMinutes={handleUpdateMinutes}
              onToggleStarter={handleToggleStarter}
              onExtendPlayer={handleExtendPlayer}
              onAutoOptimizeTeam={handleAutoLineup}
              onUpdateStrategy={handleUpdateTeamStrategy}
              onTradeForPlayer={handleTradeForPlayer}
              futurePicks={snapshot.futurePicks ?? EMPTY_FUTURE_PICKS}
              seasonYear={snapshot.league.seasonYear}
              onUseTradePackage={handleUseTradePackage}
              onExecuteThreeTeamTrade={handleExecuteThreeTeamTrade}
              onUseThreeTeamTradePackage={handleUseThreeTeamTradePackage}
              onRunBusy={runWithBusy}
              watchlistIds={snapshot.watchlistIds ?? EMPTY_IDS}
              onToggleWatchlist={handleToggleWatchlist}
            />
          )}

          {activeTab === 'league' && (
            <LeagueScreen
              snapshot={snapshot}
              boxScores={boxScores}
              boxScoreIds={boxScoreIds}
              onLoadBoxScore={handleLoadBoxScore}
              unreadNews={unreadNews}
              onNewsViewed={handleNewsViewed}
            />
          )}

          {activeTab === 'trade' && (
            <TradeScreen
              teams={snapshot.teams}
              players={snapshot.players}
              futurePicks={snapshot.futurePicks}
              userTeamId={snapshot.userTeamId}
              salaryCap={snapshot.league.salaryCap}
              seasonYear={snapshot.league.seasonYear}
              tradeDeadlinePassed={isPastTradeDeadline(
                snapshot.league,
                snapshot.schedule
              )}
              pendingOffer={snapshot.pendingTradeOffer ?? null}
              onRespondToOffer={handleRespondToTradeOffer}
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
            />
          )}
        </View>

        <View style={styles.tabBar}>
          {(
            [
              { key: 'hub', label: phase === 'offseason' ? 'Offseason' : 'Hub' },
              { key: 'roster', label: 'Roster' },
              { key: 'trade', label: 'Trade' },
              { key: 'league', label: 'League' },
            ] as { key: TabKey; label: string }[]
          ).map((tab) => {
            const active = activeTab === tab.key;
            return (
              <Pressable
                key={tab.key}
                style={styles.tabItem}
                onPress={() => {
                  if (tab.key !== 'trade') setTradeTarget(null);
                  setActiveTab(tab.key);
                }}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                accessibilityLabel={
                  tab.key === 'league' && unreadNews > 0
                    ? `${tab.label}, ${unreadNews} unread news`
                    : tab.label
                }
              >
                <View style={styles.tabLabelWrap}>
                  <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>
                    {tab.label}
                  </Text>
                  {tab.key === 'league' && unreadNews > 0 && (
                    <View style={styles.tabBadge}>
                      <Text style={styles.tabBadgeText}>
                        {unreadNews > 9 ? '9+' : unreadNews}
                      </Text>
                    </View>
                  )}
                </View>
              </Pressable>
            );
          })}
        </View>

        {/* Global busy overlay — covers the whole app (incl. tab bar) while
            CPU-heavy work runs, so users know the app isn't frozen */}
        <Modal
          visible={busyLabel !== null}
          transparent
          animationType="fade"
          onRequestClose={() => {}}
        >
          <View style={styles.busyOverlay}>
            <ActivityIndicator size="large" color={theme.brand} />
            <Text style={styles.busyText}>{busyLabel}</Text>
          </View>
        </Modal>

        <Modal
          visible={showOnboarding}
          animationType="fade"
          transparent
          onRequestClose={handleDismissOnboarding}
        >
          <Pressable
            style={styles.onboardingOverlay}
            onPress={handleDismissOnboarding}
          >
            <Pressable style={styles.onboardingCard} onPress={() => {}}>
              <Text style={styles.onboardingTitle}>Welcome to Dynasty Hoops GM</Text>
              <Text style={styles.onboardingSub}>
                You are the GM of a 30-team league. Build your dynasty one game day at a time.
              </Text>
              {[
                'Hub — sim game days (1, 7, 30, or the rest of the season) and watch the countdown to the next sim.',
                'Roster — set rotation minutes and starters (Edit Lineup), set a style that fits your roster, star trade targets on your Watchlist.',
                'Trade — deals close at the deadline (~75% through the season). Salaries must match within 125% + $100K.',
                'League — standings, schedule, playoff bracket, news (watch for CPU trade offers), and the Hall of Fame.',
                'Offseason — re-sign expiring contracts, survive the draft lottery, and work the free-agent market.',
                'Tap ? up top anytime for the full How to Play guide.',
              ].map((line, i) => (
                <Text key={i} style={styles.onboardingLine}>
                  • {line}
                </Text>
              ))}
              <Text style={styles.pickerLabel}>TEAM QUALITY</Text>
              <View style={styles.qualityRow}>
                {(
                  [
                    ['random', 'Random'],
                    ['contender', 'Contender'],
                    ['average', 'Average'],
                    ['rebuilding', 'Rebuilding'],
                  ] as const
                ).map(([value, label]) => (
                  <Pressable
                    key={value}
                    style={[
                      styles.qualityChip,
                      teamQuality === value && styles.qualityChipActive,
                    ]}
                    onPress={() => setTeamQuality(value)}
                  >
                    <Text
                      style={[
                        styles.qualityChipText,
                        teamQuality === value && styles.qualityChipTextActive,
                      ]}
                    >
                      {label}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <Text style={styles.pickerLabel}>CHOOSE YOUR FRANCHISE</Text>
              <ScrollView style={styles.teamPicker} nestedScrollEnabled>
                <View style={styles.teamGrid}>
                  {snapshot.teams.map((t) => {
                    const selected = t.id === snapshot.userTeamId;
                    return (
                      <Pressable
                        key={t.id}
                        style={[styles.teamChip, selected && styles.teamChipActive]}
                        onPress={() => void handlePickTeamWithQuality(t.id)}
                      >
                        <Text
                          style={[styles.teamChipText, selected && styles.teamChipTextActive]}
                          numberOfLines={1}
                        >
                          {t.city} {t.name}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </ScrollView>
              <Pressable
                style={styles.onboardingBtn}
                onPress={handleDismissOnboarding}
              >
                <Text style={styles.onboardingBtnText}>Start Managing</Text>
              </Pressable>
            </Pressable>
          </Pressable>
        </Modal>
      </SafeAreaView>
    </SafeAreaProvider>
    </ThemeContext.Provider>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: t.bgDeep,
  },
  loadingScreen: {
    flex: 1,
    backgroundColor: t.bgDeep,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 12,
  },
  loadingText: {
    color: t.textMuted,
    fontSize: 14,
    fontWeight: '700',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: t.borderSoft,
  },
  brand: {
    color: t.brand,
    fontSize: 16,
    fontWeight: '900',
    letterSpacing: 1.2,
  },
  leagueBadge: {
    color: t.textMuted,
    fontSize: 13,
    fontWeight: '700',
    maxWidth: '68%',
  },
  body: {
    flex: 1,
  },
  tabBar: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderTopColor: t.borderSoft,
    backgroundColor: t.bg,
    paddingVertical: 8,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 4,
  },
  tabLabelWrap: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  tabBadge: {
    backgroundColor: t.danger,
    borderRadius: 8,
    minWidth: 15,
    height: 15,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  tabBadgeText: { color: '#FFFFFF', fontSize: 10, fontWeight: '800' },
  tabLabel: {
    color: t.textDim,
    fontSize: 12,
    fontWeight: '800',
  },
  tabLabelActive: {
    color: t.accentText,
  },
  busyOverlay: {
    flex: 1,
    backgroundColor: t.overlay,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 14,
  },
  busyText: {
    color: t.text,
    fontSize: 14,
    fontWeight: '800',
  },
  onboardingOverlay: {
    flex: 1,
    backgroundColor: t.overlayHeavy,
    justifyContent: 'center',
    padding: 20,
  },
  onboardingCard: {
    backgroundColor: t.card,
    borderRadius: 14,
    padding: 18,
    borderWidth: 1,
    borderColor: t.border,
  },
  onboardingTitle: {
    color: t.text,
    fontSize: 20,
    fontWeight: '900',
    marginBottom: 6,
  },
  onboardingSub: {
    color: t.textMuted,
    fontSize: 14,
    marginBottom: 12,
  },
  onboardingLine: {
    color: t.textBody,
    fontSize: 14,
    lineHeight: 19,
    marginBottom: 8,
  },
  onboardingBtn: {
    backgroundColor: t.accent,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 6,
  },
  onboardingBtnText: {
    color: t.onAccent,
    fontSize: 14,
    fontWeight: '900',
  },
  pickerLabel: {
    color: t.brand,
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.6,
    marginTop: 10,
    marginBottom: 8,
  },
  qualityRow: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 4,
  },
  qualityChip: {
    flex: 1,
    alignItems: 'center',
    backgroundColor: t.inset,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: t.border,
    paddingVertical: 7,
  },
  qualityChipActive: {
    borderColor: t.accentBorder,
    backgroundColor: t.accentSoft,
  },
  qualityChipText: {
    color: t.textBody,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  qualityChipTextActive: {
    color: t.accentText,
  },
  teamPicker: {
    maxHeight: 180,
    marginBottom: 8,
  },
  teamGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  teamChip: {
    backgroundColor: t.inset,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: t.border,
    paddingHorizontal: 9,
    paddingVertical: 7,
    maxWidth: '48%',
  },
  teamChipActive: {
    borderColor: t.accentBorder,
    backgroundColor: t.accentSoft,
  },
  teamChipText: {
    color: t.textBody,
    fontSize: 12,
    fontWeight: '700',
  },
  teamChipTextActive: {
    color: t.accentText,
  },
});
