import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Animated,
  Easing,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
  type StyleProp,
  type TextStyle,
} from 'react-native';
import { DisplayText, Text } from '../components/AppText';
import {
  Button,
  Chip,
  EmptyState,
  FlipReveal,
  Icon,
  IconButton,
  ModalShell,
  Reveal,
  SoftGlow,
  type IconName,
} from '../components/ui';
import { useReducedMotion } from '../components/menuBackgroundShared';
import { hapticSelection, hapticSuccess } from '../app/haptics';
import { PlayerQuickView } from '../components/PlayerQuickView';
import { PlayerPortrait } from '../components/PlayerPortrait';
import { ChangeBar } from '../components/charts';
import { getPlayerArchetype } from '../engine/archetype';
import { scoutingConfidence, canScoutProspect, scoutedRatings } from '../engine/prospectScouting';
import { TeamLogo } from '../components/TeamLogo';
import { ratingValueColor } from '../utils/grades';
import { bestAvailableProspect, getOnTheClock, prospectValue } from '../engine/draft';
import { projectMockDraft } from '../engine/mockDraft';
import { freeAgentTeamPreference } from '../engine/freeAgency';
import { ntcAdjustedSalary } from '../engine/noTradeClause';
import { prospectCeilingRange } from '../engine/scouting';
import {
  capScaleFor,
  getContractAsk,
  getContractCapHit,
  getContractLengthPreference,
  getTeamPayroll,
  isBlockedFromTeam,
  MIN_ROSTER_SIZE,
  OFFSEASON_MAX_ROSTER_SIZE,
  maxSalaryFor,
  minimumSalaryFor,
} from '../engine/gmActions';
import { getMorale, MORALE_REFUSAL_THRESHOLD, refusesContract } from '../engine/morale';
import {
  getMotivation,
  MOTIVATION_DESCRIPTIONS,
  MOTIVATION_LABELS,
  motivationWantsOutReason,
} from '../engine/motivation';
import { getUserExpiringPlayers, getUserTeamOptionPlayers } from '../engine/offseason';
import {
  countTwoWayPlayers,
  isTwoWayEligible,
  MAX_TWO_WAY_PLAYERS,
} from '../engine/twoWay';
import { standardRosterCount } from '../engine/twoWayRules';
import {
  DraftPick,
  LeagueSnapshot,
  OffseasonPhase,
  OffseasonProgressionEntry,
  Player,
  Position,
} from '../engine/types';
import { Theme, TYPE, useTheme, withAlpha } from '../theme';

/** Live-draft pick timer; pulses and turns urgent in the last 10 seconds. */
function PickTimer({
  secondsLeft,
  style,
  urgentStyle,
}: {
  secondsLeft: number;
  style: StyleProp<TextStyle>;
  urgentStyle?: StyleProp<TextStyle>;
}) {
  const reduced = useReducedMotion();
  const [pulse] = useState(() => new Animated.Value(0));
  const urgent = secondsLeft <= 10;
  useEffect(() => {
    if (!urgent || reduced) {
      pulse.setValue(0);
      return;
    }
    pulse.setValue(0);
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 450,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0,
          duration: 450,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [urgent, reduced, pulse]);
  const scale = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.08] });
  return (
    <Animated.View style={{ transform: [{ scale }] }}>
      <Text style={[style, urgent && urgentStyle]}>
        Pick timer {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, '0')}
      </Text>
    </Animated.View>
  );
}

interface OffseasonScreenProps {
  onScout?: (id: string) => void;
  liveDraft?: boolean;
  clockManaged?: boolean;
  /** Server clock offset in ms so the live draft countdown ignores device clock skew. */
  serverOffsetMs?: number;
  /** False in shared leagues for non-commissioner GMs: hide time-advance controls. */
  canAdvanceTime?: boolean;
  onToggleDraftWatchlist?: (id: string) => void;
  snapshot: LeagueSnapshot;
  isBusy: boolean;
  onResign: (playerId: string, years: number, salary: number, noTrade?: boolean) => boolean;
  /** Re-signs every willing expiring player at his asking price (preferred years, no NTC). */
  onResignAll: () => boolean;
  onLetGo: (playerId: string) => void;
  onExerciseTeamOption: (playerId: string) => void;
  onDeclineTeamOption: (playerId: string) => void;
  onAdvanceToLottery: () => void;
  /** Opens the draft from the lottery period (or runs the lottery and draft from re-sign). */
  onAdvanceToDraft: () => void;
  /** Returns false (or a promise of false) when the pick was rejected. */
  onDraftPlayer: (playerId: string) => void | boolean | Promise<boolean>;
  onSimDraft: (mode: 'to-user' | 'all') => void;
  onAdvanceToFreeAgency: () => void;
  onSimFreeAgency: (days: number) => void;
  onOfferFreeAgent: (
    playerId: string,
    salary: number,
    years: number,
    noTrade?: boolean
  ) => { ok: boolean; error?: string } | void;
  onWithdrawOffer: (playerId: string) => void;
  onSignTwoWay?: (playerId: string) => { ok: boolean; error?: string } | void;
  onStartSeason: () => void;
  onAutoOffseason: () => void;
  /** Opens the shared settings hub. */
  onOpenSettings?: () => void;
  /** Opens the Trade tab so players and remaining picks can be traded on draft day. */
  onOpenTrade?: () => void;
}

const PHASES: { id: OffseasonPhase; label: string }[] = [
  { id: 'resign', label: 'Re-sign' },
  { id: 'lottery', label: 'Lottery' },
  { id: 'draft', label: 'Draft' },
  { id: 'freeAgency', label: 'Free Agency' },
];

const POSITIONS: (Position | 'ALL')[] = ['ALL', 'PG', 'SG', 'SF', 'PF', 'C'];

type HelpTopic = 'options' | 'resign' | 'freeAgency';

const HELP: Record<HelpTopic, { title: string; lines: string[] }> = {
  options: {
    title: 'Team Options',
    lines: [
      "These players' final season is a team option. Pick it up to keep them at their current salary; decline it and they become free agents.",
    ],
  },
  resign: {
    title: 'Re-signing',
    lines: [
      'Re-signing can take you over the cap. Make an offer: the player signs when the salary meets his asking price for that length — the price rises the further the offer is from the length he prefers.',
      `Unhappy players ask for more money, and at ${MORALE_REFUSAL_THRESHOLD} morale or below they refuse to re-sign. Players you don't re-sign become free agents and compete on the open market.`,
      `Every player also has a motivation: money, winning, stats, loyalty or security. A winning-first player will not re-sign with a losing team; a stats-first player stuck on the bench wants a bigger role.`,
    ],
  },
  freeAgency: {
    title: 'Free Agency',
    lines: [
      'Make an offer to a free agent — he decides when the next free-agency day is simulated, and weighs salary, role, continuity and contract length against rival offers. Players want a certain contract length; the ask rises the further the offer is from it.',
      `Unhappy players ask for more money, and at ${MORALE_REFUSAL_THRESHOLD} morale or below they refuse to sign. Over the cap, a signing must be a minimum deal, use the mid-level exception or a traded-player exception, or keep payroll within 115% of the cap (the first apron).`,
      'Motivation changes what a free agent values: winning-first players lean toward contenders, stats-first players toward a bigger role, loyal players toward their old team, and security-minded players toward longer deals.',
    ],
  },
};

const fmtM = (n: number) => `$${(n / 1_000_000).toFixed(1)}M`;
const fmtYears = (n: number) => `${n} year${n === 1 ? '' : 's'}`;
const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const fmtHeight = (inches: number) => `${Math.floor(inches / 12)}'${inches % 12}"`;
/** Keeps a contract offer between the player's minimum and the league maximum. */
const clampOfferSalary = (salary: number, player: Player, salaryCap: number) =>
  Math.max(
    minimumSalaryFor(player),
    Math.min(maxSalaryFor(salaryCap), Math.round(salary / 100_000) * 100_000)
  );

function ProgressionLine({ e, maxAbs }: { e: OffseasonProgressionEntry; maxAbs?: number }) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const d = e.after - e.before;
  return (
    <View style={styles.progRow}>
      <Text style={styles.progName} numberOfLines={1}>
        {e.name} <Text style={styles.progAge}>({e.age})</Text>
      </Text>
      <Text style={styles.progVals}>
        {e.before} → <Text style={{ color: ratingValueColor(e.after) }}>{e.after}</Text>
      </Text>
      <ChangeBar
        value={d}
        maxAbs={maxAbs}
        style={styles.progBar}
        accessibilityLabel={
          d > 0
            ? `${e.name} improved by ${d} overall`
            : d < 0
              ? `${e.name} dropped by ${Math.abs(d)} overall`
              : `${e.name} unchanged`
        }
      />
      <Text style={[styles.progDelta, d > 0 ? styles.up : d < 0 ? styles.down : styles.flat]}>
        {d > 0 ? `+${d}` : d === 0 ? '0' : `${d}`}
      </Text>
    </View>
  );
}

export function OffseasonScreen({
  onScout,
  liveDraft = false,
  clockManaged = false,
  serverOffsetMs = 0,
  canAdvanceTime = true,
  onToggleDraftWatchlist,
  snapshot,
  isBusy,
  onResign,
  onResignAll,
  onLetGo,
  onExerciseTeamOption,
  onDeclineTeamOption,
  onAdvanceToLottery,
  onAdvanceToDraft,
  onDraftPlayer,
  onSimDraft,
  onAdvanceToFreeAgency,
  onSimFreeAgency,
  onOfferFreeAgent,
  onWithdrawOffer,
  onSignTwoWay,
  onStartSeason,
  onAutoOffseason,
  onOpenSettings,
  onOpenTrade,
}: OffseasonScreenProps) {
  const { theme, revealHiddenInfo } = useTheme();
  const scoutConf = useCallback(
    (id: string) => (revealHiddenInfo ? 1 : scoutingConfidence(snapshot, id)),
    [revealHiddenInfo, snapshot]
  );
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const off = snapshot.offseason;
  const { teams, players, userTeamId, league } = snapshot;
  const [draftNow, setDraftNow] = useState(Date.now);
  const draftDeadline = liveDraft ? off?.draftClock?.deadline : undefined;
  useEffect(() => {
    if (!draftDeadline) return;
    const timer = setInterval(() => setDraftNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [draftDeadline]);
  const timerNow = snapshot.league.clockPausedAt
    ? Date.parse(snapshot.league.clockPausedAt)
    : draftNow + serverOffsetMs;
  const secondsLeft = draftDeadline ? Math.max(0, Math.ceil((Date.parse(draftDeadline) - timerNow) / 1000)) : null;
  const draftWatchlist = teams.find((t) => t.id === userTeamId)?.draftWatchlistIds ?? [];


  const [resignFor, setResignFor] = useState<string | null>(null);
  const [resignSalary, setResignSalary] = useState(0);
  const [resignYears, setResignYears] = useState(2);
  const [resignNoTrade, setResignNoTrade] = useState(false);
  const [draftView, setDraftView] = useState<'prospects' | 'board' | 'mock'>('prospects');
  const [selectedProspectId, setSelectedProspectId] = useState<string | null>(null);
  const [lotteryReveal, setLotteryReveal] = useState<{
    order: { teamId: string; pick: number; seedBefore: number }[];
    revealed: number;
  } | null>(null);
  const [draftReveal, setDraftReveal] = useState<{ player: Player; pickNumber: number } | null>(null);
  useEffect(() => {
    if (draftReveal && draftReveal.pickNumber === 1) hapticSuccess();
  }, [draftReveal]);
  const [posFilter, setPosFilter] = useState<Position | 'ALL'>('ALL');
  const [showReport, setShowReport] = useState(true);
  const [helpTopic, setHelpTopic] = useState<HelpTopic | null>(null);
  const [quickView, setQuickView] = useState<{ p: Player; label: string } | null>(null);
  const [offerFor, setOfferFor] = useState<string | null>(null);
  const [offerSalary, setOfferSalary] = useState(0);
  const [offerYears, setOfferYears] = useState(2);
  const [offerNoTrade, setOfferNoTrade] = useState(false);

  const pendingOffers = useMemo(
    () => new Map((off?.userOffers ?? []).filter((o) => !o.teamId || o.teamId === userTeamId).map((o) => [o.playerId, o])),
    [off?.userOffers, userTeamId]
  );

  const teamMap = useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams]);
  const pendingCpuOffer =
    snapshot.pendingTradeOffers?.find((o) => o.toTeamId === userTeamId) ??
    (snapshot.pendingTradeOffer?.toTeamId === userTeamId
      ? snapshot.pendingTradeOffer
      : null);
  const pendingCpuOfferTeam = pendingCpuOffer
    ? teamMap.get(pendingCpuOffer.fromTeamId)
    : undefined;
  const userTeam = useMemo(
    () => teams.find((t) => t.id === userTeamId) ?? teams[0],
    [teams, userTeamId]
  );

  const expiring = useMemo(() => getUserExpiringPlayers(snapshot), [snapshot]);
  // Players who will accept at asking price (unhappy, unwilling or
  // bought-out players stay undecided).
  const resignEligible = useMemo(
    () =>
      expiring.filter(
        (p) =>
          !refusesContract(p) &&
          !motivationWantsOutReason(p, userTeam) &&
          !isBlockedFromTeam(p, userTeamId, league.seasonYear)
      ).length,
    [expiring, userTeam, userTeamId, league.seasonYear]
  );
  const teamOptions = useMemo(() => getUserTeamOptionPlayers(snapshot), [snapshot]);

  const userRoster = useMemo(
    () => players.filter((p) => p.teamId === userTeamId),
    [players, userTeamId]
  );
  const expiringIds = useMemo(() => new Set(expiring.map((p) => p.id)), [expiring]);
  const committedPayroll = useMemo(
    () =>
      userRoster
        .filter((p) => !expiringIds.has(p.id))
        .reduce((s, p) => s + getContractCapHit(p.contract), 0),
    [userRoster, expiringIds]
  );
  const payroll = useMemo(
    () => getTeamPayroll(userTeamId, players, snapshot.teams),
    [userTeamId, players, snapshot.teams]
  );
  const twoWayCount = useMemo(
    () => countTwoWayPlayers(userTeamId, players),
    [userTeamId, players]
  );
  const standardCount = useMemo(
    () => standardRosterCount(players, userTeamId),
    [userTeamId, players]
  );

  // One-line ask at the player's preferred length: "$21.7M/yr for 3 years".
  const freeAgents = useMemo(
    () =>
      players
        .filter((p) => p.teamId === null)
        .filter((p) => posFilter === 'ALL' || p.position === posFilter)
        .sort((a, b) => b.ratings.overall - a.ratings.overall)
        .slice(0, 50),
    [players, posFilter]
  );

  // Memoized lookups so each render does not rescan all players or reprice rows.
  const askingLines = useMemo(() => {
    const capScale = capScaleFor(league.salaryCap);
    const out = new Map<string, string>();
    const add = (p: Player) => {
      if (out.has(p.id)) return;
      const pref = getContractLengthPreference(p);
      out.set(
        p.id,
        `${fmtM(getContractAsk(p, capScale, pref.preferredYears))}/yr for ${fmtYears(pref.preferredYears)}`
      );
    };
    for (const p of teamOptions) add(p);
    for (const p of expiring) add(p);
    for (const p of freeAgents) add(p);
    return out;
  }, [teamOptions, expiring, freeAgents, league.salaryCap]);
  const askingLine = (p: Player) => {
    const cached = askingLines.get(p.id);
    if (cached !== undefined) return cached;
    const pref = getContractLengthPreference(p);
    return `${fmtM(getContractAsk(p, capScaleFor(league.salaryCap), pref.preferredYears))}/yr for ${fmtYears(pref.preferredYears)}`;
  };
  const resignAsks = useMemo(() => {
    const capScale = capScaleFor(league.salaryCap);
    const out = new Map<string, number>();
    for (const p of expiring) out.set(p.id, getContractAsk(p, capScale, resignYears));
    return out;
  }, [expiring, resignYears, league.salaryCap]);
  const faPreferredAsks = useMemo(() => {
    const capScale = capScaleFor(league.salaryCap);
    const out = new Map<string, number>();
    for (const p of freeAgents) {
      out.set(
        p.id,
        getContractAsk(p, capScale, getContractLengthPreference(p).preferredYears)
      );
    }
    return out;
  }, [freeAgents, league.salaryCap]);
  const faOfferAsks = useMemo(() => {
    const capScale = capScaleFor(league.salaryCap);
    const out = new Map<string, number>();
    for (const p of freeAgents) out.set(p.id, getContractAsk(p, capScale, offerYears));
    return out;
  }, [freeAgents, offerYears, league.salaryCap]);
  const playerMap = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);
  const prospects = off?.prospects;
  const bestProspect = useMemo(
    () => (prospects ? bestAvailableProspect(prospects) : undefined),
    [prospects]
  );
  const mockDraft = useMemo(
    () =>
      off && off.phase === 'draft'
        ? projectMockDraft(
            { ...off, prospects: off.prospects.map((p) => ({ ...p, ratings: scoutedRatings(p, scoutConf(p.id)) })) },
            teams,
            players,
            off.draftOrder.filter((slot) => slot.playerId === null).length
          )
        : [],
    [off, teams, players, scoutConf]
  );
  const draftProspects = useMemo(
    () => (off ? [...off.prospects].sort((a, b) =>
      prospectValue({ ...b, ratings: scoutedRatings(b, scoutConf(b.id)) }) -
      prospectValue({ ...a, ratings: scoutedRatings(a, scoutConf(a.id)) })) : []),
    [off, scoutConf]
  );
  // News lines about the user's team (or the user's own actions) get highlighted.
  const userNewsPattern = useMemo(
    () =>
      new RegExp(
        `\\b(You|you|Your|your)\\b|\\bGoal (met|missed)\\b|\\b${escapeRegExp(
          userTeam.abbreviation
        )}\\b|${escapeRegExp(`${userTeam.city} ${userTeam.name}`)}`
      ),
    [userTeam]
  );

  if (!off) {
    return (
      <View style={[styles.screen, styles.emptyScreen]}>
        <EmptyState icon="info" title="The offseason has not started yet." />
      </View>
    );
  }

  const phaseIndex = PHASES.findIndex((p) => p.id === off.phase);
  // Time-advance controls hide for the server clock and for non-commissioner
  // GMs in shared leagues; roster moves and offers stay available to everyone.
  const timeAdvanceLocked = clockManaged || !canAdvanceTime;
  const clock = getOnTheClock(off);
  const userOnClock = Boolean(clock && clock.teamId === userTeamId);
  // Prefer the user's highest remaining pick; fall back to any pick of his
  // when all of his picks are already used.
  const userPick =
    off.draftOrder.find((p) => p.teamId === userTeamId && !p.playerId) ??
    off.draftOrder.find((p) => p.teamId === userTeamId);
  const picksMade = off.draftOrder.filter((p) => p.playerId).length;
  const playerById = (id: string | null): Player | undefined =>
    id ? playerMap.get(id) : undefined;
  const nextYear = league.seasonYear + 1;
  const faDaysLeft = off.freeAgencyDays - off.freeAgencyDay;
  const lotteryCurrent = lotteryReveal
    ? lotteryReveal.order[Math.min(lotteryReveal.revealed, lotteryReveal.order.length) - 1]
    : undefined;
  const draftRevealConfidence = draftReveal
    ? scoutConf(draftReveal.player.id)
    : 0.4;
  const draftRevealEstimate = draftReveal
    ? scoutedRatings(draftReveal.player, draftRevealConfidence)
    : undefined;

  const confirm = (title: string, message: string, action: () => void, okLabel = 'Continue') =>
    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel' },
      { text: okLabel, onPress: action },
    ]);

  const emptyRow = (icon: IconName, text: string) => (
    <EmptyState icon={icon} title={text} style={styles.emptyCompact} />
  );

  // -------------------------------------------------------------------------
  // Phase bodies
  // -------------------------------------------------------------------------

  const renderReport = () => {
    const maxAbsFor = (entries: OffseasonProgressionEntry[]) =>
      Math.max(1, ...entries.map((e) => Math.abs(e.after - e.before)));
    // Shared leagues store every team's progression; show the viewer's team.
    const userProgression =
      off.report.teamProgression?.[snapshot.userTeamId] ?? off.report.userTeam;
    const userSpan = maxAbsFor(userProgression);
    const riserSpan = maxAbsFor(off.report.risers.slice(0, 3));
    const fallerSpan = maxAbsFor(off.report.fallers.slice(0, 3));
    return (
    <View style={styles.card}>
      <TouchableOpacity
        activeOpacity={0.7}
        style={styles.cardHeaderRow}
        onPress={() => {
          hapticSelection();
          setShowReport((v) => !v);
        }}
      >
        <Text style={styles.cardTitle}>{off.seasonYear} OFFSEASON REPORT</Text>
        <Text style={styles.linkText}>{showReport ? 'Hide' : 'Show'}</Text>
      </TouchableOpacity>
      {showReport && (
        <Reveal>
          <Text style={styles.subTitle}>
            Retirements ({off.report.retiredCount})
          </Text>
          {off.report.retired.length === 0 ? (
            <Text style={styles.mutedText}>No notable retirements.</Text>
          ) : (
            off.report.retired.slice(0, 5).map((r) => (
              <Text key={r.name + r.age} style={styles.mutedText}>
                {r.name} (age {r.age}, {r.overall} OVR)
                {r.teamId ? ` - ${teamMap.get(r.teamId)?.abbreviation}` : ''}
              </Text>
            ))
          )}

          <Text style={styles.subTitle}>Your team&apos;s progression</Text>
          {userProgression.map((e) => (
            <ProgressionLine key={e.playerId} e={e} maxAbs={userSpan} />
          ))}

          <Text style={styles.subTitle}>Biggest risers around the league</Text>
          {off.report.risers.slice(0, 3).map((e) => (
            <ProgressionLine key={e.playerId} e={e} maxAbs={riserSpan} />
          ))}
          <Text style={styles.subTitle}>Biggest decliners</Text>
          {off.report.fallers.slice(0, 3).map((e) => (
            <ProgressionLine key={e.playerId} e={e} maxAbs={fallerSpan} />
          ))}
        </Reveal>
      )}
    </View>
    );
  };

  const renderResignDecisions = () => (
    <>
      {teamOptions.length > 0 && (
        <View style={styles.card}>
          <View style={styles.helpHeaderRow}>
            <Text style={styles.cardTitle}>TEAM OPTIONS ({teamOptions.length})</Text>
            <TouchableOpacity activeOpacity={0.7}
              style={styles.helpBtn}
              onPress={() => {
                hapticSelection();
                setHelpTopic('options');
              }}
              accessibilityRole="button"
              accessibilityLabel="Team options rules"
            >
              <Icon name="help" size={14} color={theme.accentText} />
              <Text style={styles.linkText}>Rules</Text>
            </TouchableOpacity>
          </View>
          <Text style={styles.mutedText}>
            Pick up to keep them at their salary; decline to let them walk.
          </Text>
          {teamOptions.map((p) => (
            <View key={p.id} style={styles.playerRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.pName} numberOfLines={1}>
                  {p.firstName} {p.lastName}
                </Text>
                <Text style={styles.pMeta}>
                  {p.position} • age {p.age} •{' '}
                  <Text style={{ color: ratingValueColor(p.ratings.overall) }}>
                    {p.ratings.overall}
                  </Text>
                  /{p.ratings.potential} • {fmtM(p.contract.annualSalary)} team option
                </Text>
                <Text style={styles.askText}>Market ask {askingLine(p)}</Text>
              </View>
              <View style={styles.btnCol}>
                <TouchableOpacity activeOpacity={0.7}
                  style={[styles.smallBtn, isBusy && styles.disabled]}
                  disabled={isBusy}
                  onPress={() => {
                    hapticSuccess();
                    onExerciseTeamOption(p.id);
                  }}
                >
                  <Text style={styles.smallBtnText}>Pick Up</Text>
                </TouchableOpacity>
                <TouchableOpacity activeOpacity={0.7}
                  style={[styles.smallBtn, styles.smallBtnGhost, isBusy && styles.disabled]}
                  disabled={isBusy}
                  onPress={() => {
                    hapticSuccess();
                    onDeclineTeamOption(p.id);
                  }}
                >
                  <Text style={styles.smallBtnText}>Decline</Text>
                </TouchableOpacity>
              </View>
            </View>
          ))}
        </View>
      )}

      <View style={styles.card}>
        <View style={styles.helpHeaderRow}>
          <Text style={styles.cardTitle}>EXPIRING CONTRACTS ({expiring.length})</Text>
          <TouchableOpacity activeOpacity={0.7}
            style={styles.helpBtn}
            onPress={() => {
              hapticSelection();
              setHelpTopic('resign');
            }}
            accessibilityRole="button"
            accessibilityLabel="Re-signing rules"
          >
            <Icon name="help" size={14} color={theme.accentText} />
            <Text style={styles.linkText}>Rules</Text>
          </TouchableOpacity>
        </View>
        <Text style={styles.mutedText}>
          Offer salary and length; he signs when the salary meets his asking price.
        </Text>

        {expiring.length > 0 && (
          <TouchableOpacity activeOpacity={0.7}
            style={[
              styles.smallBtn,
              styles.resignAllBtn,
              (isBusy || resignEligible === 0) && styles.disabled,
            ]}
            disabled={isBusy || resignEligible === 0}
            onPress={() => {
              hapticSelection();
              const refusing = expiring.length - resignEligible;
              confirm(
                'Re-sign all',
                `${resignEligible} expiring player${resignEligible === 1 ? '' : 's'} will re-sign at his asking price for his preferred length, with no no-trade clause.${
                  refusing > 0
                    ? ` ${refusing} player${refusing === 1 ? '' : 's'} who will not re-sign will stay undecided.`
                    : ''
                }`,
                () => {
                  if (onResignAll()) {
                    hapticSuccess();
                    setResignFor(null);
                  }
                },
                'Re-sign all'
              );
            }}
            accessibilityRole="button"
            accessibilityLabel="Re-sign all expiring players at asking price"
          >
            <Text style={styles.smallBtnText}>
              Re-sign all at asking price ({resignEligible})
            </Text>
          </TouchableOpacity>
        )}

        {expiring.length === 0 ? (
          emptyRow('info', 'No players on your roster have expiring contracts.')
        ) : (
          expiring.map((p) => {
            const pref = getContractLengthPreference(p);
            const capScale = capScaleFor(league.salaryCap);
            const askForYears =
              resignAsks.get(p.id) ?? getContractAsk(p, capScale, resignYears);
            const editing = resignFor === p.id;
            const maxSalary = maxSalaryFor(league.salaryCap);
            const displayAsk = Math.min(
              maxSalary,
              resignNoTrade ? ntcAdjustedSalary(askForYears) : askForYears
            );
            const atMaxSalary = resignSalary >= maxSalary;
            const motivation = getMotivation(p);
            const wantsOut = refusesContract(p) ? null : motivationWantsOutReason(p, userTeam);
            return (
              <React.Fragment key={p.id}>
                <TouchableOpacity activeOpacity={0.7}
                  style={styles.playerRow}
                  onLongPress={() => {
                    hapticSelection();
                    setQuickView({ p, label: 'Expiring Contract' });
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.pName} numberOfLines={1}>
                      {p.firstName} {p.lastName}
                    </Text>
                    <Text style={styles.pMeta}>
                      {p.position} • age {p.age} •{' '}
                      <Text style={{ color: ratingValueColor(p.ratings.overall) }}>
                        {p.ratings.overall}
                      </Text>
                      /{p.ratings.potential} • was {fmtM(p.contract.annualSalary)}
                    </Text>
                    <Text style={styles.askText}>Asking {askingLine(p)}</Text>
                    {refusesContract(p) && (
                      <Text style={styles.warnText}>
                        Refuses to re-sign — morale too low ({getMorale(p)}/{MORALE_REFUSAL_THRESHOLD})
                      </Text>
                    )}
                    {wantsOut && (
                      <Text style={styles.warnText}>Won&apos;t re-sign — {wantsOut}</Text>
                    )}
                    {motivation && (
                      <Text style={styles.mutedText}>
                        Motivation: {MOTIVATION_LABELS[motivation]} —{' '}
                        {MOTIVATION_DESCRIPTIONS[motivation]}
                      </Text>
                    )}
                  </View>
                  <View style={styles.btnCol}>
                    <TouchableOpacity activeOpacity={0.7}
                      style={[styles.smallBtn, isBusy && styles.disabled]}
                      disabled={isBusy}
                      onPress={() => {
                        hapticSelection();
                        if (editing) {
                          setResignFor(null);
                        } else {
                          setResignFor(p.id);
                          setResignNoTrade(false);
                          setResignYears(pref.preferredYears);
                          setResignSalary(
                            clampOfferSalary(
                              getContractAsk(p, capScale, pref.preferredYears),
                              p,
                              league.salaryCap
                            )
                          );
                        }
                      }}
                    >
                      <Text style={styles.smallBtnText}>{editing ? 'Close' : 'Negotiate'}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity activeOpacity={0.7}
                      style={[styles.smallBtn, styles.smallBtnGhost, isBusy && styles.disabled]}
                      disabled={isBusy}
                      onPress={() => {
                        hapticSelection();
                        setResignFor(null);
                        onLetGo(p.id);
                      }}
                    >
                      <Text style={styles.smallBtnText}>Let go</Text>
                    </TouchableOpacity>
                  </View>
                </TouchableOpacity>
                {editing && (
                  <View style={styles.offerBox}>
                    <View style={styles.chipRow}>
                      <Text style={styles.chipLabel}>Salary</Text>
                      <Chip
                        label="−$0.5M"
                        active={false}
                        onPress={() => setResignSalary((v) => Math.max(minimumSalaryFor(p), v - 500_000))}
                      />
                      <Text style={styles.offerSalary}>{fmtM(resignSalary)}/yr</Text>
                      <Chip
                        label="+$0.5M"
                        active={false}
                        disabled={atMaxSalary}
                        onPress={() => setResignSalary((v) => Math.min(maxSalary, v + 500_000))}
                      />
                      {atMaxSalary && <Text style={styles.chipLabel}>Max</Text>}
                      {resignSalary !== displayAsk && (
                        <Chip
                          label={`Ask ${fmtM(displayAsk)}`}
                          active={false}
                          onPress={() => setResignSalary(displayAsk)}
                        />
                      )}
                    </View>
                    <View style={styles.chipRow}>
                      <Text style={styles.chipLabel}>Length</Text>
                      {[1, 2, 3, 4].map((y) => (
                        <Chip
                          key={y}
                          label={`${y}y`}
                          active={resignYears === y}
                          onPress={() => {
                            setResignYears(y);
                            const base = getContractAsk(p, capScale, y);
                            setResignSalary(
                              clampOfferSalary(
                                resignNoTrade ? ntcAdjustedSalary(base) : base,
                                p,
                                league.salaryCap
                              )
                            );
                          }}
                        />
                      ))}
                    </View>
                    <View style={styles.chipRow}>
                      <Chip
                        label="No-trade clause"
                        active={resignNoTrade}
                        onPress={() => {
                          hapticSelection();
                          const next = !resignNoTrade;
                          setResignNoTrade(next);
                          if (
                            resignSalary === Math.min(maxSalary, askForYears) ||
                            resignSalary === displayAsk
                          ) {
                            setResignSalary(
                              clampOfferSalary(
                                next ? ntcAdjustedSalary(askForYears) : askForYears,
                                p,
                                league.salaryCap
                              )
                            );
                          }
                        }}
                      />
                      {resignNoTrade && (
                        <Text style={styles.chipLabel}>He&rsquo;ll demand a premium to accept it</Text>
                      )}
                    </View>
                    <Text style={styles.askText}>
                      Asks {fmtM(displayAsk)}/yr for {fmtYears(resignYears)}
                      {resignYears !== pref.preferredYears ? ` · prefers ${pref.preferredYears}y` : ''}
                      {resignNoTrade ? ' · incl. no-trade clause' : ''}
                    </Text>
                    <View style={styles.btnRow}>
                      <TouchableOpacity activeOpacity={0.7} style={styles.secondaryBtn} onPress={() => { hapticSelection(); setResignFor(null); }}>
                        <Text style={styles.secondaryBtnText}>Cancel</Text>
                      </TouchableOpacity>
                      <TouchableOpacity activeOpacity={0.7}
                        style={[styles.smallBtn, styles.offerSubmit, isBusy && styles.disabled]}
                        disabled={isBusy}
                        onPress={() => {
                          if (onResign(p.id, resignYears, resignSalary, resignNoTrade)) {
                            hapticSuccess();
                            setResignFor(null);
                          }
                        }}
                      >
                        <Text style={styles.smallBtnText}>Submit Offer</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                )}
              </React.Fragment>
            );
          })
        )}
      </View>
    </>
  );

  const renderResign = () => (
    <>
      {renderReport()}
      {renderResignDecisions()}
      {!timeAdvanceLocked && (
      <Button
        label="Continue to the Lottery"
        disabled={isBusy}
        onPress={() => {
          hapticSelection();
          const go = () => {
            hapticSuccess();
            onAdvanceToLottery();
          };
          if (expiring.length > 0 || teamOptions.length > 0) {
            confirm(
              'Undecided players',
              `${expiring.length > 0 ? `${expiring.length} expiring player${expiring.length === 1 ? '' : 's'} stays open for re-signing. ` : ''}${teamOptions.length > 0 ? `${teamOptions.length} team option${teamOptions.length === 1 ? '' : 's'} stays open. ` : ''}You can still decide later in the offseason; unresolved players are settled when the next season starts. CPU teams will decide on their own expiring players.`,
              go,
              'Go to Lottery'
            );
          } else {
            go();
          }
        }}
      />
      )}
    </>
  );

  const makeDraftPick = (prospect: Player) => {
    const pickNumber = clock?.pick ?? userPick?.pick ?? off.draftOrder.length;
    setSelectedProspectId(null);
    // Live-draft picks confirm asynchronously: only reveal the pick-in card
    // once the pick is actually accepted, so a rejected pick doesn't look made.
    const result = onDraftPlayer(prospect.id);
    const reveal = () => setDraftReveal({ player: prospect, pickNumber });
    if (result && typeof (result as Promise<boolean>).then === 'function') {
      void (result as Promise<boolean>).then((ok) => {
        if (ok) reveal();
      });
    } else if (result !== false) {
      reveal();
    }
  };

  const renderLottery = () => {
    const renderSlot = (slot: DraftPick) => {
      const t = teamMap.get(slot.teamId);
      const orig =
        slot.originalTeamId && slot.originalTeamId !== slot.teamId
          ? teamMap.get(slot.originalTeamId)
          : undefined;
      const isUser = slot.teamId === userTeamId;
      return (
        <View key={slot.pick} style={[styles.boardRow, isUser && styles.userRow]}>
          <Text style={styles.rank}>{slot.pick}</Text>
          {t && <TeamLogo logo={t.logo} size={20} />}
          <Text style={styles.boardTeam}>{t?.abbreviation ?? '???'}</Text>
          <Text style={styles.boardPlayer} numberOfLines={1}>
            {t ? `${t.city} ${t.name}` : 'Unknown team'}
          </Text>
          {orig && <Text style={styles.boardMeta}>via {orig.abbreviation}</Text>}
        </View>
      );
    };
    const round1 = off.draftOrder.filter((slot) => slot.round === 1);
    const round2 = off.draftOrder.filter((slot) => slot.round === 2);
    return (
      <>
        <View style={styles.card}>
          <View style={styles.cardHeaderRow}>
            <Text style={styles.cardTitle}>{nextYear} DRAFT LOTTERY</Text>
            {off.lottery.length > 0 && (
              <TouchableOpacity
                activeOpacity={0.7}
                style={styles.helpBtn}
                accessibilityRole="button"
                accessibilityLabel="Reveal draft lottery picks"
                onPress={() => {
                  hapticSelection();
                  setLotteryReveal({
                    order: [...off.lottery].sort((a, b) => b.pick - a.pick),
                    revealed: 1,
                  });
                }}
              >
                <Text style={styles.linkText}>Reveal picks</Text>
                <Icon name="chevron-right" size={13} color={theme.accentText} />
              </TouchableOpacity>
            )}
          </View>
          {off.lottery.length > 0 ? (
            off.lottery.map((l) => {
              const t = teamMap.get(l.teamId);
              const moved = l.seedBefore !== l.pick;
              return (
                <View
                  key={`${l.teamId}-${l.pick}`}
                  style={[styles.boardRow, l.teamId === userTeamId && styles.userRow]}
                >
                  <Text style={styles.rank}>#{l.pick}</Text>
                  {t && <TeamLogo logo={t.logo} size={20} />}
                  <Text style={styles.boardTeam}>{t?.abbreviation ?? '???'}</Text>
                  <Text style={styles.boardPlayer} numberOfLines={1}>
                    {t ? `${t.city} ${t.name}` : 'Unknown team'}
                  </Text>
                  <Text style={styles.boardMeta}>
                    {moved ? `▲ from #${l.seedBefore}` : `seed #${l.seedBefore}`}
                  </Text>
                </View>
              );
            })
          ) : (
            <Text style={styles.mutedText}>
              No lottery teams this year; the order follows the standings.
            </Text>
          )}
          <Text style={styles.mutedText}>
            The {nextYear} draft order is set. Trades are open during the offseason, and
            remaining picks can still change hands on draft day until they are used.
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>DRAFT ORDER • ROUND 1</Text>
          {round1.map(renderSlot)}
          {round2.length > 0 && (
            <>
              <Text style={[styles.cardTitle, styles.roundTitle]}>
                DRAFT ORDER • ROUND 2
              </Text>
              {round2.map(renderSlot)}
            </>
          )}
        </View>

        {!timeAdvanceLocked && <Button
          label="Continue to the Draft"
          disabled={isBusy}
          onPress={() => {
            hapticSelection();
            onAdvanceToDraft();
          }}
        />}
      </>
    );
  };

  const renderDraft = () => {
    const selected = draftProspects.find((p) => p.id === selectedProspectId);
    const clockTeam = clock ? teamMap.get(clock.teamId) : undefined;

    return (
      <>
        <View style={styles.card}>
          <View style={styles.cardHeaderRow}>
            <Text style={styles.cardTitle}>{nextYear} DRAFT</Text>
            {onOpenTrade && (
              <TouchableOpacity
                activeOpacity={0.7}
                style={styles.helpBtn}
                accessibilityRole="button"
                accessibilityLabel="Trade players and remaining draft picks"
                onPress={() => {
                  hapticSelection();
                  if (liveDraft && userOnClock) {
                    confirm(
                      'Pick timer running',
                      'The pick timer keeps running in the Trade tab. If it expires, the CPU picks for you.',
                      () => onOpenTrade?.(),
                      'Open Trade'
                    );
                    return;
                  }
                  onOpenTrade?.();
                }}
              >
                <Text style={styles.linkText}>Trade</Text>
                <Icon name="chevron-right" size={13} color={theme.accentText} />
              </TouchableOpacity>
            )}
          </View>
          {clock && (
            <Text style={styles.mutedText}>
              You can trade players and any pick that has not been used yet during the draft.
            </Text>
          )}
          {clock ? (
            <View style={[styles.clockBox, userOnClock && styles.clockBoxUser]}>
              {clockTeam && <TeamLogo logo={clockTeam.logo} size={30} />}
              <View style={{ flex: 1 }}>
                <Text style={styles.clockTitle}>
                  Pick #{clock.pick} • {clockTeam?.city} {clockTeam?.name}
                </Text>
                <Text style={styles.mutedText}>
                  {userOnClock
                    ? 'You are on the clock!'
                    : userPick && !userPick.playerId
                      ? `Your pick is #${userPick.pick}`
                      : liveDraft ? 'Waiting for the next pick' : 'Waiting on the CPU'}
                </Text>
                {secondsLeft !== null && Number.isFinite(secondsLeft) && (
                  <PickTimer
                    secondsLeft={secondsLeft}
                    style={styles.clockTimer}
                    urgentStyle={styles.clockTimerUrgent}
                  />
                )}
              </View>
              <Text style={styles.clockCount}>
                {picksMade}/{off.draftOrder.length}
              </Text>
            </View>
          ) : (
            <Text style={styles.mutedText}>The draft is complete. Continue to free agency.</Text>
          )}
          {off.lottery.length > 0 && picksMade === 0 && (
            <Text style={styles.mutedText}>
              Lottery: {off.lottery
                .map(
                  (l) =>
                    `${teamMap.get(l.teamId)?.abbreviation} #${l.pick}${l.seedBefore !== l.pick ? ` (from #${l.seedBefore})` : ''}`
                )
                .join(' • ')}
            </Text>
          )}

          {liveDraft && userOnClock && bestProspect && (
            <View style={styles.btnRow}>
              <Button
                label="Auto-Pick Me"
                variant="secondary"
                style={styles.btnFlex}
                disabled={isBusy}
                onPress={() => {
                  const preferred = draftWatchlist
                    .map((id) => off.prospects.find((p) => p.id === id))
                    .find((p) => p !== undefined);
                  hapticSuccess();
                  makeDraftPick(preferred ?? bestProspect);
                }}
              />
              <Button
                label={`Draft ${bestProspect.firstName} ${bestProspect.lastName}`}
                variant="secondary"
                style={styles.btnFlex}
                disabled={isBusy}
                onPress={() => {
                  hapticSuccess();
                  makeDraftPick(bestProspect);
                }}
                accessibilityLabel={`Draft best available prospect ${bestProspect.firstName} ${bestProspect.lastName}`}
              />
            </View>
          )}
          {!liveDraft && <View style={styles.btnRow}>
                                  <Button
                        label="Sim to My Pick"
                        variant="secondary"
                        style={styles.btnFlex}
                        disabled={isBusy || !clock || userOnClock}
                        onPress={() => {
                          hapticSelection();
                          onSimDraft('to-user');
                        }}
                      />
            <Button
              label="Auto-Pick Me"
              variant="secondary"
              style={styles.btnFlex}
              disabled={isBusy || !userOnClock || !bestProspect}
                                      onPress={() => {
                          if (bestProspect) {
                            hapticSuccess();
                            makeDraftPick(bestProspect);
                          }
                        }}
            />
            <Button
              label="Sim Draft"
              variant="secondary"
              style={styles.btnFlex}
              disabled={isBusy || !clock}
              onPress={() => {
              hapticSelection();
              onSimDraft('all');
            }}
            />
          </View>}
        </View>

        <View style={styles.chipRow}>
          <Chip label="Prospects" active={draftView === 'prospects'} onPress={() => { hapticSelection(); setDraftView('prospects'); }} />
          <Chip label="Draft Board" active={draftView === 'board'} onPress={() => { hapticSelection(); setDraftView('board'); }} />
          <Chip label="Mock" active={draftView === 'mock'} onPress={() => { hapticSelection(); setDraftView('mock'); }} />
        </View>

        {draftView === 'prospects' ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>BEST AVAILABLE ({draftProspects.length})</Text>
            {draftProspects.length === 0 && emptyRow('info', 'No prospects left.')}
            {draftProspects.map((p, i) => {
              const isSel = p.id === selectedProspectId;
              return (
                <TouchableOpacity activeOpacity={0.7}
                  key={p.id}
                  style={[styles.playerRow, isSel && styles.selectedRow]}
                  onPress={() => {
                    hapticSelection();
                    setSelectedProspectId(isSel ? null : p.id);
                  }}
                  onLongPress={() => {
                    hapticSelection();
                    setQuickView({ p, label: 'Draft Prospect' });
                  }}
                >
                  <Text style={styles.rank}>{i + 1}</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.pName} numberOfLines={1}>
                      {p.firstName} {p.lastName}
                    </Text>
                    <Text style={styles.pMeta}>
                      {p.position} • age {p.age} • {fmtHeight(p.heightInches)}
                    </Text>
                  </View>
                  <Text style={styles.ovrPot}>
                    <Text style={{ color: ratingValueColor(scoutedRatings(p, scoutConf(p.id)).overall) }}>{scoutedRatings(p, scoutConf(p.id)).overall}</Text>
                    <Text style={styles.potText}> / </Text>
                    <Text style={{ color: ratingValueColor(p.ratings.potential) }}>{prospectCeilingRange(p, scoutConf(p.id))}</Text>
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        ) : draftView === 'board' ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>DRAFT BOARD</Text>
            {off.draftOrder.map((slot) => {
              const t = teamMap.get(slot.teamId);
              const pl = playerById(slot.playerId);
              const isUser = slot.teamId === userTeamId;
              return (
                <View key={slot.pick} style={[styles.boardRow, isUser && styles.userRow]}>
                  <Text style={styles.rank}>{slot.pick}</Text>
                  {t && <TeamLogo logo={t.logo} size={20} />}
                  <Text style={styles.boardTeam}>{t?.abbreviation}</Text>
                  <Text style={styles.boardPlayer} numberOfLines={1}>
                    {pl ? `${pl.firstName} ${pl.lastName}` : clock?.pick === slot.pick ? 'On the clock...' : '—'}
                  </Text>
                  {pl && (
                    <Text style={styles.boardMeta}>
                      {pl.position} {pl.ratings.overall}/{pl.ratings.potential}
                    </Text>
                  )}
                </View>
              );
            })}
          </View>
        ) : (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>MOCK DRAFT</Text>
            {mockDraft.length === 0 ? (
              emptyRow('info', clock ? 'No prospects left to project.' : 'The draft is complete.')
            ) : (
              mockDraft.map((p) => {
                const t = teamMap.get(p.teamId);
                const isUser = p.teamId === userTeamId;
                return (
                  <View key={p.pick} style={[styles.boardRow, isUser && styles.userRow]}>
                    <Text style={styles.rank}>{p.pick}</Text>
                    {t && <TeamLogo logo={t.logo} size={20} />}
                    <Text style={styles.boardTeam}>{t?.abbreviation ?? '???'}</Text>
                    <Text style={styles.boardPlayer} numberOfLines={1}>
                      {p.prospectName}
                    </Text>
                    {p.fillsNeed && <Text style={styles.needTag}>NEED</Text>}
                    <Text style={styles.boardMeta}>
                      {p.position} ~{p.overall}/~{p.potential}
                    </Text>
                  </View>
                );
              })
            )}
            <Text style={styles.mutedText}>
              Estimates reflect your scouting confidence. Projected best available, leaning toward each team&apos;s top position need.
            </Text>
          </View>
        )}

        {draftView === 'prospects' && (
          <>
          {liveDraft && selected && onToggleDraftWatchlist && (
            <Button
              label={draftWatchlist.includes(selected.id)
                ? `Remove from draft watchlist (#${draftWatchlist.indexOf(selected.id) + 1})`
                : 'Add to draft watchlist'}
              variant="secondary"
              disabled={isBusy}
              onPress={() => onToggleDraftWatchlist(selected.id)}
            />
          )}
          <Button
            label={
              selected
                ? `Draft ${selected.firstName} ${selected.lastName}`
                : userOnClock
                  ? 'Select a prospect to draft'
                  : 'Waiting for your pick'
            }
            disabled={isBusy || !selected || !userOnClock}
            onPress={() => {
              if (!selected) return;
              hapticSelection();
              if (standardCount >= OFFSEASON_MAX_ROSTER_SIZE) {
                confirm(
                  'Roster is full',
                  `You already have ${standardCount} players. You'll need to waive someone before the season starts. Draft ${selected.firstName} ${selected.lastName} anyway?`,
                  () => {
                    hapticSuccess();
                    makeDraftPick(selected);
                  },
                  'Draft'
                );
              } else {
                hapticSuccess();
                makeDraftPick(selected);
              }
            }}
          />
          </>
        )}

        {(!liveDraft || !clock) && !timeAdvanceLocked && <Button
          label="Continue to Free Agency"
          variant="secondary"
          disabled={isBusy}
          onPress={() => {
            hapticSelection();
            const go = () => {
              hapticSuccess();
              onAdvanceToFreeAgency();
            };
            if (clock) {
              confirm(
                'Draft not finished',
                'Remaining picks (including yours, if you have not picked yet) will be made automatically.',
                go,
                'Auto-draft & Continue'
              );
            } else {
              go();
            }
          }}
        />}
      </>
    );
  };

  const renderFreeAgency = () => {
    const daysLeft = off.freeAgencyDays - off.freeAgencyDay;
    return (
      <>
        <View style={styles.card}>
          <View style={styles.helpHeaderRow}>
            <Text style={styles.cardTitle}>
              {off.phase === 'freeAgency'
                ? `FREE AGENCY • DAY ${Math.min(off.freeAgencyDay + 1, off.freeAgencyDays)}/${off.freeAgencyDays}`
                : `FREE AGENCY • OPENS AFTER THE DRAFT (DAY ${Math.min(off.freeAgencyDay + 1, off.freeAgencyDays)}/${off.freeAgencyDays})`}
            </Text>
            <TouchableOpacity activeOpacity={0.7}
              style={styles.helpBtn}
              onPress={() => {
                hapticSelection();
                setHelpTopic('freeAgency');
              }}
              accessibilityRole="button"
              accessibilityLabel="Free agency rules"
            >
              <Icon name="help" size={14} color={theme.accentText} />
              <Text style={styles.linkText}>Rules</Text>
            </TouchableOpacity>
          </View>
          <Text style={styles.mutedText}>
            Make an offer; he weighs it against rival offers.
          </Text>
          {off.phase === 'freeAgency' && !timeAdvanceLocked && (
          <View style={styles.btnRow}>
            <Button
              label="Sim 1 Day"
              variant="secondary"
              style={styles.btnFlex}
              disabled={isBusy || daysLeft <= 0}
              onPress={() => {
                hapticSelection();
                onSimFreeAgency(1);
              }}
            />
            <Button
              label="Finish Free Agency"
              variant="secondary"
              style={styles.btnFlex}
              disabled={isBusy || daysLeft <= 0}
              onPress={() => {
                hapticSelection();
                onSimFreeAgency(daysLeft);
              }}
            />
          </View>
          )}
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>AVAILABLE FREE AGENTS</Text>
          <View style={styles.chipRow}>
            {POSITIONS.map((p) => (
              <Chip key={p} label={p} active={posFilter === p} onPress={() => { hapticSelection(); setPosFilter(p); }} />
            ))}
          </View>

          {freeAgents.length === 0 && emptyRow('info', 'No free agents found.')}
          {freeAgents.map((p) => {
            const pref = getContractLengthPreference(p);
            const capScale = capScaleFor(league.salaryCap);
            const ask =
              faPreferredAsks.get(p.id) ??
              getContractAsk(p, capScale, pref.preferredYears);
            const askForYears =
              faOfferAsks.get(p.id) ?? getContractAsk(p, capScale, offerYears);
            const pending = pendingOffers.get(p.id);
            const editing = offerFor === p.id;
            const maxSalary = maxSalaryFor(league.salaryCap);
            const displayAsk = Math.min(
              maxSalary,
              offerNoTrade ? ntcAdjustedSalary(askForYears) : askForYears
            );
            const atMaxSalary = offerSalary >= maxSalary;
            return (
              <React.Fragment key={p.id}>
                <TouchableOpacity activeOpacity={0.7}
                  style={styles.playerRow}
                  onLongPress={() => {
                    hapticSelection();
                    setQuickView({ p, label: 'Free Agent' });
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.pName} numberOfLines={1}>
                      {p.firstName} {p.lastName}
                    </Text>
                    <Text style={styles.pMeta}>
                      {p.position} • age {p.age} •{' '}
                      <Text style={{ color: ratingValueColor(p.ratings.overall) }}>{p.ratings.overall}</Text>
                      /<Text style={{ color: ratingValueColor(p.ratings.potential) }}>{p.ratings.potential}</Text>
                    </Text>
                    <Text style={styles.askText}>
                      Asking {askingLine(p)}
                    </Text>
                    {refusesContract(p) && (
                      <Text style={styles.warnText}>
                        Refuses to sign — morale too low ({getMorale(p)}/{MORALE_REFUSAL_THRESHOLD})
                      </Text>
                    )}
                    {getMotivation(p) && (
                      <Text style={styles.mutedText}>
                        Motivation: {MOTIVATION_LABELS[getMotivation(p)!]} —{' '}
                        {MOTIVATION_DESCRIPTIONS[getMotivation(p)!]}
                      </Text>
                    )}
                  </View>
                  <View style={styles.btnCol}>
                    {pending ? (
                      <>
                        <Text style={styles.pendingText}>
                          Pending: {fmtM(pending.salary)}/yr, {pending.years}y
                        </Text>
                        <TouchableOpacity activeOpacity={0.7}
                          style={[styles.smallBtn, styles.smallBtnGhost, isBusy && styles.disabled]}
                          disabled={isBusy}
                          onPress={() => {
                            hapticSelection();
                            onWithdrawOffer(p.id);
                          }}
                        >
                          <Text style={styles.smallBtnText}>Withdraw</Text>
                        </TouchableOpacity>
                      </>
                    ) : daysLeft > 0 ? (
                      <>
                        <TouchableOpacity activeOpacity={0.7}
                          style={[styles.smallBtn, isBusy && styles.disabled]}
                          disabled={isBusy}
                          onPress={() => {
                            hapticSelection();
                            setOfferFor(editing ? null : p.id);
                            setOfferNoTrade(false);
                            setOfferSalary(clampOfferSalary(ask, p, league.salaryCap));
                            setOfferYears(pref.preferredYears);
                          }}
                        >
                          <Text style={styles.smallBtnText}>{editing ? 'Close' : 'Negotiate'}</Text>
                        </TouchableOpacity>
                        {off.phase === 'freeAgency' &&
                          onSignTwoWay &&
                          isTwoWayEligible(p) &&
                          twoWayCount < MAX_TWO_WAY_PLAYERS && (
                            <TouchableOpacity activeOpacity={0.7}
                              style={[styles.smallBtn, styles.smallBtnGhost, isBusy && styles.disabled]}
                              disabled={isBusy}
                              onPress={() => {
                                hapticSelection();
                                const res = onSignTwoWay(p.id);
                                if (res && !res.ok) {
                                  Alert.alert(
                                    'Two-way contract',
                                    res.error ?? 'Could not sign the player.'
                                  );
                                }
                              }}
                            >
                              <Text style={styles.smallBtnText}>2-Way</Text>
                            </TouchableOpacity>
                          )}
                      </>
                    ) : null}
                  </View>
                </TouchableOpacity>
                {editing && !pending && (
                  <View style={styles.offerBox}>
                    <View style={styles.chipRow}>
                      <Text style={styles.chipLabel}>Salary</Text>
                      <Chip
                        label="−$0.5M"
                        active={false}
                        onPress={() => setOfferSalary((v) => Math.max(minimumSalaryFor(p), v - 500_000))}
                      />
                      <Text style={styles.offerSalary}>{fmtM(offerSalary)}/yr</Text>
                      <Chip
                        label="+$0.5M"
                        active={false}
                        disabled={atMaxSalary}
                        onPress={() => setOfferSalary((v) => Math.min(maxSalary, v + 500_000))}
                      />
                      {atMaxSalary && <Text style={styles.chipLabel}>Max</Text>}
                      {offerSalary !== displayAsk && (
                        <Chip
                          label={`Ask ${fmtM(displayAsk)}`}
                          active={false}
                          onPress={() => setOfferSalary(displayAsk)}
                        />
                      )}
                    </View>
                    <View style={styles.chipRow}>
                      <Text style={styles.chipLabel}>Length</Text>
                      {[1, 2, 3, 4].map((y) => (
                        <Chip
                          key={y}
                          label={`${y}y`}
                          active={offerYears === y}
                          onPress={() => {
                            setOfferYears(y);
                            const base = getContractAsk(p, capScale, y);
                            setOfferSalary(
                              clampOfferSalary(
                                offerNoTrade ? ntcAdjustedSalary(base) : base,
                                p,
                                league.salaryCap
                              )
                            );
                          }}
                        />
                      ))}
                    </View>
                    <View style={styles.chipRow}>
                      <Chip
                        label="No-trade clause"
                        active={offerNoTrade}
                        onPress={() => {
                          hapticSelection();
                          const next = !offerNoTrade;
                          setOfferNoTrade(next);
                          if (
                            offerSalary === Math.min(maxSalary, askForYears) ||
                            offerSalary === displayAsk
                          ) {
                            setOfferSalary(
                              clampOfferSalary(
                                next ? ntcAdjustedSalary(askForYears) : askForYears,
                                p,
                                league.salaryCap
                              )
                            );
                          }
                        }}
                      />
                      {offerNoTrade && (
                        <Text style={styles.chipLabel}>He&rsquo;ll demand a premium to accept it</Text>
                      )}
                    </View>
                    <Text style={styles.askText}>
                      Asks {fmtM(displayAsk)}/yr for {fmtYears(offerYears)}
                      {offerNoTrade ? ' · incl. no-trade clause' : ''}
                    </Text>
                    {userTeam && (
                      <Text style={styles.mutedText}>
                        Team fit: {freeAgentTeamPreference(p, userTeam, userRoster, offerYears) > 0.025
                          ? 'favorable' : freeAgentTeamPreference(p, userTeam, userRoster, offerYears) < -0.01
                            ? 'limited opportunity' : 'neutral'}
                      </Text>
                    )}
                    {offerSalary < displayAsk && (
                      <Text style={styles.warnText}>
                        Below his asking price — he may reject and wait for a better offer.
                      </Text>
                    )}
                    <View style={styles.btnRow}>
                      <TouchableOpacity activeOpacity={0.7} style={styles.secondaryBtn} onPress={() => { hapticSelection(); setOfferFor(null); }}>
                        <Text style={styles.secondaryBtnText}>Cancel</Text>
                      </TouchableOpacity>
                      <TouchableOpacity activeOpacity={0.7}
                        style={[styles.smallBtn, styles.offerSubmit, isBusy && styles.disabled]}
                        disabled={isBusy}
                        onPress={() => {
                          const res = onOfferFreeAgent(p.id, offerSalary, offerYears, offerNoTrade);
                          if (res && !res.ok) return;
                          hapticSuccess();
                          setOfferFor(null);
                        }}
                      >
                        <Text style={styles.smallBtnText}>Submit Offer</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                )}
              </React.Fragment>
            );
          })}
        </View>
      </>
    );
  };

  // -------------------------------------------------------------------------
  // Layout
  // -------------------------------------------------------------------------

  const rosterOk =
    standardCount >= MIN_ROSTER_SIZE && standardCount <= OFFSEASON_MAX_ROSTER_SIZE;

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.stepper}>
        {PHASES.map((p, i) => (
          <View
            key={p.id}
            style={[styles.step, i === phaseIndex && styles.stepActive, i < phaseIndex && styles.stepDone]}
          >
            {i < phaseIndex ? (
              <>
                <Icon name="check" size={12} color={theme.success} />
                <Text style={styles.stepText}>{p.label}</Text>
              </>
            ) : (
              <Text style={[styles.stepText, i === phaseIndex && styles.stepTextActive]}>
                {i + 1}. {p.label}
              </Text>
            )}
          </View>
        ))}
      </View>

      <View style={styles.summaryCard}>
        <TeamLogo logo={userTeam.logo} size={34} />
        <View style={{ flex: 1 }}>
          <DisplayText style={styles.summaryTitle}>
            {userTeam.city} {userTeam.name}
          </DisplayText>
          <Text style={styles.mutedText}>
            Roster{' '}
            <Text style={rosterOk ? styles.okText : styles.badText}>
              {standardCount}/{OFFSEASON_MAX_ROSTER_SIZE}
              {twoWayCount > 0 ? ` (+${twoWayCount} two-way)` : ''}
            </Text>{' '}
            • Payroll {fmtM(payroll)}
            {expiring.length > 0
              ? ` (${fmtM(committedPayroll)} committed)`
              : ''}
          </Text>
          <Text style={styles.mutedText}>
            Cap {fmtM(league.salaryCap)} •{' '}
            {payroll > league.salaryCap
              ? `${fmtM(payroll - league.salaryCap)} over`
              : `${fmtM(league.salaryCap - payroll)} space`}
          </Text>
        </View>
        {onOpenSettings && (
          <IconButton
            icon="settings"
            onPress={onOpenSettings}
            accessibilityLabel="Open settings"
          />
        )}
      </View>

      {snapshot.league.clockPausedAt
        ? <Text style={styles.mutedText}>The league clock is paused.</Text>
        : clockManaged
          ? <Text style={styles.mutedText}>The league clock advances offseason phases automatically.</Text>
          : !canAdvanceTime && <Text style={styles.mutedText}>Only the league commissioner can advance the offseason.</Text>}
      {pendingCpuOffer && onOpenTrade && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>TRADE OFFER</Text>
          <Text style={styles.mutedText}>
            {pendingCpuOfferTeam
              ? `${pendingCpuOfferTeam.city} ${pendingCpuOfferTeam.name}`
              : 'A CPU team'}{' '}
            wants to trade with you.
          </Text>
          <Button
            label="Review Trade Offer"
            disabled={isBusy}
            onPress={() => {
              hapticSelection();
              onOpenTrade();
            }}
          />
        </View>
      )}
      {off.phase === 'resign' && renderResign()}
      {off.phase === 'lottery' && renderLottery()}
      {off.phase === 'draft' && renderDraft()}
      {off.phase !== 'resign' && (expiring.length > 0 || teamOptions.length > 0) && renderResignDecisions()}
      {renderFreeAgency()}

      {!timeAdvanceLocked && (
      <View style={styles.actionRow}>
        {off.phase === 'freeAgency' && (
          <Button
            label="Start Season"
            style={styles.actionBtn}
            disabled={isBusy}
            onPress={() => {
              hapticSelection();
              confirm(
                `Start the ${nextYear} season?`,
                faDaysLeft > 0
                  ? `Your roster stays as built. Free agency wraps up (${faDaysLeft} day${faDaysLeft === 1 ? '' : 's'} left) and the new schedule begins.`
                  : 'Your roster stays as built and the new schedule begins.',
                () => {
                  hapticSuccess();
                  onStartSeason();
                },
                'Start Season'
              );
            }}
          />
        )}
        <Button
          label="Auto-Pilot Offseason"
          variant="secondary"
          style={styles.actionBtn}
          disabled={isBusy}
          onPress={() => {
            hapticSelection();
            confirm(
              'Auto-pilot the offseason?',
              'The CPU makes every remaining decision for you: it keeps your useful expiring players, drafts for you, fills your roster, then starts the season.',
              () => {
                hapticSuccess();
                onAutoOffseason();
              },
              'Auto-Pilot'
            );
          }}
        />
      </View>
      )}

      <View style={styles.card}>
        <Text style={styles.cardTitle}>OFFSEASON NEWS</Text>
        {off.news.length === 0 ? (
          emptyRow('info', 'Nothing yet.')
        ) : (
          off.news.map((line, i) => {
            const isUserNews = userNewsPattern.test(line);
            return (
              <Text
                key={`${i}-${line}`}
                style={[styles.newsLine, isUserNews && styles.newsLineUser]}
              >
                • {line}
              </Text>
            );
          })
        )}
      </View>

      <ModalShell
        visible={helpTopic !== null}
        title={helpTopic ? HELP[helpTopic].title : ''}
        onClose={() => setHelpTopic(null)}
        closeLabel="Close rules"
        maxHeight="80%"
      >
        {helpTopic && (
          <ScrollView style={styles.modalScroll}>
            {HELP[helpTopic].lines.map((line) => (
              <Text key={line} style={styles.helpText}>
                {line}
              </Text>
            ))}
          </ScrollView>
        )}
      </ModalShell>

      <ModalShell
        visible={lotteryReveal !== null}
        title={lotteryReveal ? `${nextYear} Draft Lottery` : 'Draft Lottery'}
        onClose={() => setLotteryReveal(null)}
        closeLabel="Close lottery reveal"
        maxHeight="85%"
      >
        {lotteryReveal && lotteryCurrent && (() => {
          const total = lotteryReveal.order.length;
          const revealed = Math.min(lotteryReveal.revealed, total);
          const done = revealed >= total;
          const t = teamMap.get(lotteryCurrent.teamId);
          const move = lotteryCurrent.seedBefore - lotteryCurrent.pick;
          const movement =
            move > 0
              ? `Moved up ${move} spot${move === 1 ? '' : 's'} (was #${lotteryCurrent.seedBefore})`
              : move < 0
                ? `Slid ${-move} spot${-move === 1 ? '' : 's'} (was #${lotteryCurrent.seedBefore})`
                : `Stayed at #${lotteryCurrent.pick}`;
          const shownRows = lotteryReveal.order.slice(0, revealed);
          return (
            <ScrollView style={styles.modalScroll}>
              <FlipReveal key={`lottery-${revealed}-${lotteryCurrent.teamId}`}>
              <View
                style={styles.revealHero}
                accessible
                accessibilityLiveRegion="polite"
                accessibilityLabel={`Lottery pick ${revealed} of ${total}: pick ${lotteryCurrent.pick}, ${
                  t ? `${t.city} ${t.name}` : 'unknown team'
                }. ${movement}`}
              >
                <Text style={styles.revealKicker}>
                  {done
                    ? `LOTTERY COMPLETE • ${revealed} OF ${total}`
                    : `PICK ${revealed} OF ${total}`}
                </Text>
                <DisplayText style={styles.revealPick}>#{lotteryCurrent.pick}</DisplayText>
                <View style={styles.revealTeamRow}>
                  {t && <TeamLogo logo={t.logo} size={30} />}
                  <Text style={styles.revealTeam}>
                    {t ? `${t.city} ${t.name}` : 'Unknown team'}
                  </Text>
                </View>
                <Text style={styles.revealMove}>{movement}</Text>
              </View>
              </FlipReveal>

              {!done ? (
                <View style={styles.revealBtnCol}>
                  <Button
                    label="Reveal Next Pick"
                    onPress={() => {
                      hapticSelection();
                      setLotteryReveal({ ...lotteryReveal, revealed: revealed + 1 });
                    }}
                  />
                  <Button
                    label="Show All"
                    variant="secondary"
                    onPress={() => {
                      hapticSelection();
                      setLotteryReveal({ ...lotteryReveal, revealed: total });
                    }}
                  />
                </View>
              ) : (
                <>
                  <View style={styles.card}>
                    {shownRows.map((l) => {
                      const rowTeam = teamMap.get(l.teamId);
                      const moved = l.seedBefore !== l.pick;
                      const up = l.seedBefore > l.pick;
                      return (
                        <View
                          key={`${l.teamId}-${l.pick}`}
                          style={[styles.boardRow, l.teamId === userTeamId && styles.userRow]}
                        >
                          <Text style={styles.rank}>#{l.pick}</Text>
                          {rowTeam && <TeamLogo logo={rowTeam.logo} size={20} />}
                          <Text style={styles.boardTeam}>{rowTeam?.abbreviation ?? '???'}</Text>
                          <Text style={styles.boardPlayer} numberOfLines={1}>
                            {rowTeam ? `${rowTeam.city} ${rowTeam.name}` : 'Unknown team'}
                          </Text>
                          <Text style={styles.boardMeta}>
                            {moved
                              ? `${up ? '▲' : '▼'} from #${l.seedBefore}`
                              : `seed #${l.seedBefore}`}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                  <View style={styles.revealBtnCol}>
                    <Button
                      label="Done"
                      onPress={() => {
                        hapticSelection();
                        setLotteryReveal(null);
                      }}
                    />
                  </View>
                </>
              )}
            </ScrollView>
          );
        })()}
      </ModalShell>

      <ModalShell
        visible={draftReveal !== null}
        title={draftReveal ? `${nextYear} Draft Pick` : 'Draft Pick'}
        onClose={() => setDraftReveal(null)}
        closeLabel="Close draft pick reveal"
        maxHeight="85%"
      >
        {draftReveal && draftRevealEstimate && (
          <ScrollView style={styles.modalScroll}>
            <FlipReveal key={`draft-${draftReveal.pickNumber}-${draftReveal.player.id}`}>
            {draftReveal.pickNumber === 1 && (
              <SoftGlow
                color={theme.goldLight}
                size={220}
                opacity={0.5}
                style={styles.draftPickGlow}
              />
            )}
            <View
              style={styles.revealHero}
              accessible
              accessibilityLabel={`Pick ${draftReveal.pickNumber} is in. ${userTeam.city} ${
                userTeam.name
              } select ${draftReveal.player.firstName} ${draftReveal.player.lastName}, ${
                draftReveal.player.position
              }. Scouting overall ${draftRevealEstimate.overall}, ceiling ${prospectCeilingRange(
                draftReveal.player,
                draftRevealConfidence
              )}.`}
            >
              <Text style={styles.revealKicker}>PICK #{draftReveal.pickNumber} IS IN</Text>
              <View style={styles.revealTeamRow}>
                <TeamLogo logo={userTeam.logo} size={28} />
                <Text style={styles.revealTeam}>
                  {userTeam.city} {userTeam.name}
                </Text>
              </View>
              <View style={styles.revealPortrait}>
                <PlayerPortrait player={draftReveal.player} team={userTeam} size={78} />
              </View>
              <DisplayText style={styles.revealName}>
                {draftReveal.player.firstName} {draftReveal.player.lastName}
              </DisplayText>
              <Text style={styles.revealMeta}>
                {draftReveal.player.position}
                {draftReveal.player.secondaryPosition
                  ? `/${draftReveal.player.secondaryPosition}`
                  : ''}{' '}
                • age {draftReveal.player.age} • {fmtHeight(draftReveal.player.heightInches)} •{' '}
                {getPlayerArchetype(draftReveal.player)}
              </Text>
              <Text style={styles.revealLine}>
                Scouting OVR{' '}
                <Text
                  style={{
                    color: ratingValueColor(draftRevealEstimate.overall),
                    fontWeight: '800',
                  }}
                >
                  {draftRevealEstimate.overall}
                </Text>{' '}
                • Ceiling {prospectCeilingRange(draftReveal.player, draftRevealConfidence)}
              </Text>
            </View>
            </FlipReveal>
            <View style={styles.revealBtnCol}>
              <Button
                label="Continue"
                onPress={() => {
                  hapticSelection();
                  setDraftReveal(null);
                }}
              />
            </View>
          </ScrollView>
        )}
      </ModalShell>

      <PlayerQuickView
        scoutingConfidence={quickView?.p ? scoutConf(quickView.p.id) : 0.4}
        canScout={!!quickView?.p && canScoutProspect(snapshot, quickView.p.id)}
        onScout={onScout}
        player={quickView?.p ?? null}
        teams={teams}
        uncontractedLabel={quickView?.label ?? 'Free Agent'}
        onClose={() => setQuickView(null)}
      />

    </ScrollView>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.bg },
  roundTitle: { marginTop: 12 },
  content: {
    padding: 10,
    gap: 10,
    paddingBottom: 30,
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
  },
  emptyScreen: { alignItems: 'center', justifyContent: 'center' },
  emptyCompact: { paddingVertical: 12 },

  stepper: { flexDirection: 'row', gap: 6 },
  step: {
    flex: 1,
    flexDirection: 'row',
    gap: 4,
    backgroundColor: t.card,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'transparent',
    paddingVertical: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepActive: { backgroundColor: t.accentSoft, borderColor: t.accentBorder },
  stepDone: { backgroundColor: t.successSoft },
  stepText: { color: t.textMuted, ...TYPE.meta, fontWeight: '700' },
  stepTextActive: { color: t.accentText },

  summaryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: t.card,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: t.border,
    borderTopColor: t.mode === 'dark' ? withAlpha(t.text, 0.14) : t.border,
    padding: 10,
    shadowColor: t.cardShadow.color,
    shadowOpacity: t.cardShadow.opacity,
    shadowRadius: t.cardShadow.radius,
    shadowOffset: { width: 0, height: t.cardShadow.offsetY },
    elevation: t.cardShadow.elevation,
  },
  summaryTitle: { color: t.text, fontSize: 20, lineHeight: 24 },
  okText: { color: t.success, fontWeight: '800' },
  badText: { color: t.danger, fontWeight: '800' },

  card: {
    backgroundColor: t.card,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: t.border,
    borderTopColor: t.mode === 'dark' ? withAlpha(t.text, 0.14) : t.border,
    padding: 10,
    gap: 6,
    shadowColor: t.cardShadow.color,
    shadowOpacity: t.cardShadow.opacity,
    shadowRadius: t.cardShadow.radius,
    shadowOffset: { width: 0, height: t.cardShadow.offsetY },
    elevation: t.cardShadow.elevation,
  },
  cardHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  helpHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  helpBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 8,
    marginVertical: -6,
  },
  cardTitle: { color: t.textMuted, ...TYPE.cardTitle, flexShrink: 1 },
  modalScroll: { flexGrow: 0, flexShrink: 1, maxHeight: 520 },
  helpText: { color: t.textBody, fontSize: 13, lineHeight: 19, marginBottom: 8 },
  subTitle: { color: t.goldLight, ...TYPE.cardTitle, marginTop: 6 },
  mutedText: { color: t.textMuted, ...TYPE.meta },
  linkText: { color: t.accentText, fontSize: 13, fontWeight: '700' },

  progRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 2 },
  progName: { color: t.text, fontSize: 13, fontWeight: '600', flex: 1 },
  progAge: { color: t.textDim, fontWeight: '400' },
  progVals: { color: t.textBody, fontSize: 13, width: 70, textAlign: 'right' },
  progBar: { width: 54, flexShrink: 0 },
  progDelta: { fontSize: 13, fontWeight: '800', width: 28, textAlign: 'right' },
  up: { color: t.success },
  down: { color: t.danger },
  flat: { color: t.textDim },

  revealHero: { alignItems: 'center', gap: 4, paddingVertical: 6 },
  revealKicker: { color: t.goldLight, ...TYPE.cardTitle, textAlign: 'center' },
  revealPick: { color: t.text, fontSize: 48, lineHeight: 52 },
  revealTeamRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 8,
  },
  revealTeam: { color: t.text, fontSize: 15, fontWeight: '700', flexShrink: 1 },
  revealMove: { color: t.textBody, ...TYPE.meta, textAlign: 'center' },
  revealBtnCol: { gap: 8, marginTop: 10, marginBottom: 6 },
  revealPortrait: { marginTop: 6, marginBottom: 2 },
  revealName: { color: t.text, fontSize: 28, lineHeight: 32, textAlign: 'center' },
  revealMeta: { color: t.textMuted, ...TYPE.meta, textAlign: 'center', lineHeight: 17 },
  revealLine: {
    color: t.textBody,
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
    marginTop: 2,
  },

  chipRow: { flexDirection: 'row', gap: 6, alignItems: 'center', flexWrap: 'wrap' },
  chipLabel: { color: t.textMuted, fontSize: 12, fontWeight: '700', marginRight: 2 },

  playerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: t.inset,
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderRadius: 8,
  },
  selectedRow: { borderWidth: 1, borderColor:t.accentBorder, backgroundColor: t.accentSoft },
  rank: {
    color: t.textDim,
    fontSize: 13,
    fontWeight: '700',
    width: 34,
    flexShrink: 0,
    textAlign: 'center',
  },
  pName: { color: t.text, ...TYPE.body, fontWeight: '700' },
  pMeta: { color: t.textMuted, ...TYPE.meta, marginTop: 1 },
  askText: { color: t.goldLight, fontSize: 12, fontWeight: '700', marginTop: 2 },
  ovrPot: { fontSize: 14, fontWeight: '800' },
  potText: { color: t.textDim },
  btnCol: { gap: 4, alignItems: 'stretch' },
  warnText: { color: t.brand, fontSize: 11, fontWeight: '700', marginTop: 2 },
  pendingText: { color: t.goldLight, fontSize: 11, fontWeight: '700', textAlign: 'center' },
  offerBox: {
    backgroundColor: t.inset,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: t.accentBorder,
    padding: 8,
    gap: 6,
  },
  offerSalary: { color: t.text, fontSize: 13, fontWeight: '800' },
  offerSubmit: { flex: 1, paddingVertical: 10 },

  smallBtn: {
    backgroundColor: t.accent,
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 6,
    alignItems: 'center',
  },
  smallBtnGhost: { backgroundColor: t.border },
  smallBtnText: { color: t.onAccent, fontSize: 12, fontWeight: '800' },
  resignAllBtn: { paddingVertical: 10, marginTop: 2 },

  btnRow: { flexDirection: 'row', gap: 6, marginTop: 4 },
  btnFlex: { flex: 1 },
  secondaryBtn: {
    flex: 1,
    backgroundColor: t.border,
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  secondaryBtnText: { color: t.text, fontSize: 13, fontWeight: '700' },
  actionRow: { flexDirection: 'row', gap: 8, alignItems: 'stretch' },
  actionBtn: { flex: 1 },
  disabled: { opacity: 0.4 },

  clockBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: t.inset,
    borderRadius: 8,
    padding: 10,
  },
  clockBoxUser: { borderWidth: 1, borderColor:t.goldLight, backgroundColor: t.warningSoft },
  clockTitle: { color: t.text, fontSize: 14, fontWeight: '800' },
  clockCount: { color: t.textMuted, fontSize: 13, fontWeight: '700', fontVariant: ['tabular-nums'] },
  clockTimer: {
    color: t.textBody,
    fontSize: 12,
    fontWeight: '800',
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  clockTimerUrgent: { color: t.danger },
  draftPickGlow: { top: -46, left: '50%', marginLeft: -110 },

  boardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 6,
    paddingHorizontal: 6,
    borderBottomWidth: 1,
    borderBottomColor: t.borderSoft,
  },
  userRow: { backgroundColor: t.accentSoft, borderRadius: 6 },
  boardTeam: { color: t.textBody, fontSize: 13, fontWeight: '800', width: 38 },
  boardPlayer: { color: t.text, fontSize: 13, flex: 1 },
  boardMeta: { color: t.textMuted, fontSize: 12 },
  needTag: {
    color: t.goldLight,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.5,
    backgroundColor: t.inset,
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
    overflow: 'hidden',
  },

  newsLine: { color: t.textBody, fontSize: 12, lineHeight: 16 },
  newsLineUser: { color: t.accentText, fontWeight: '700' },
});
