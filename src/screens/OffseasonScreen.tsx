import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { DisplayText, Text } from '../components/AppText';
import {
  Button,
  EmptyState,
  Icon,
  IconButton,
  ModalShell,
} from '../components/ui';
import { hapticSelection, hapticSuccess } from '../app/haptics';
import { PlayerQuickView } from '../components/PlayerQuickView';
import { scoutingConfidence, canScoutProspect, scoutedRatings } from '../engine/prospectScouting';
import { TeamLogo } from '../components/TeamLogo';
import { bestAvailableProspect, getOnTheClock, prospectValue } from '../engine/draft';
import { projectMockDraft } from '../engine/mockDraft';
import {
  capScaleFor,
  getContractAsk,
  getContractCapHit,
  getContractLengthPreference,
  getTeamPayroll,
  isBlockedFromTeam,
  MIN_ROSTER_SIZE,
  OFFSEASON_MAX_ROSTER_SIZE,
} from '../engine/gmActions';
import { refusesContract } from '../engine/morale';
import { motivationWantsOutReason } from '../engine/motivation';
import { getUserExpiringPlayers, getUserTeamOptionPlayers } from '../engine/offseason';
import { countTwoWayPlayers } from '../engine/twoWay';
import { standardRosterCount } from '../engine/twoWayRules';
import { LeagueSnapshot, Player, Position } from '../engine/types';
import { useTheme } from '../theme';
import { EmptyRow, confirmAction } from './offseason/offseasonParts';
import {
  PHASES,
  HELP,
  type HelpTopic,
  type LotteryRevealState,
  fmtM,
  fmtYears,
  escapeRegExp,
} from './offseason/offseasonModel';
import { makeStyles } from './offseason/offseasonStyles';
import { ReSignPhase, ResignDecisions } from './offseason/ReSignPhase';
import { LotteryPhase, LotteryRevealModal } from './offseason/LotteryPhase';
import { DraftPhase, DraftRevealModal } from './offseason/DraftPhase';
import { FreeAgencyPhase } from './offseason/FreeAgencyPhase';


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
  const [lotteryReveal, setLotteryReveal] = useState<LotteryRevealState | null>(null);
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
      {off.phase === 'resign' && (
        <ReSignPhase
          off={off}
          userTeamId={userTeamId}
          teamMap={teamMap}
          showReport={showReport}
          onToggle={() => setShowReport((v) => !v)}
          teamOptions={teamOptions}
          expiring={expiring}
          resignEligible={resignEligible}
          isBusy={isBusy}
          userTeam={userTeam}
          league={league}
          askingLine={askingLine}
          resignAsks={resignAsks}
          resignFor={resignFor}
          setResignFor={setResignFor}
          resignSalary={resignSalary}
          setResignSalary={setResignSalary}
          resignYears={resignYears}
          setResignYears={setResignYears}
          resignNoTrade={resignNoTrade}
          setResignNoTrade={setResignNoTrade}
          onExerciseTeamOption={onExerciseTeamOption}
          onDeclineTeamOption={onDeclineTeamOption}
          onLetGo={onLetGo}
          onResign={onResign}
          onResignAll={onResignAll}
          onHelp={setHelpTopic}
          onQuickView={(p, label) => setQuickView({ p, label })}
          timeAdvanceLocked={timeAdvanceLocked}
          onAdvanceToLottery={onAdvanceToLottery}
        />
      )}
      {off.phase === 'lottery' && (
        <LotteryPhase
          off={off}
          nextYear={nextYear}
          teamMap={teamMap}
          userTeamId={userTeamId}
          timeAdvanceLocked={timeAdvanceLocked}
          isBusy={isBusy}
          onAdvanceToDraft={onAdvanceToDraft}
          setLotteryReveal={setLotteryReveal}
        />
      )}
      {off.phase === 'draft' && (
        <DraftPhase
          off={off}
          nextYear={nextYear}
          teamMap={teamMap}
          userTeamId={userTeamId}
          clock={clock}
          userOnClock={userOnClock}
          userPick={userPick}
          picksMade={picksMade}
          secondsLeft={secondsLeft}
          liveDraft={liveDraft}
          isBusy={isBusy}
          timeAdvanceLocked={timeAdvanceLocked}
          draftView={draftView}
          setDraftView={setDraftView}
          draftProspects={draftProspects}
          selectedProspectId={selectedProspectId}
          setSelectedProspectId={setSelectedProspectId}
          setQuickView={setQuickView}
          mockDraft={mockDraft}
          playerById={playerById}
          scoutConf={scoutConf}
          draftWatchlist={draftWatchlist}
          onToggleDraftWatchlist={onToggleDraftWatchlist}
          bestProspect={bestProspect}
          standardCount={standardCount}
          onOpenTrade={onOpenTrade}
          onSimDraft={onSimDraft}
          onDraftPlayer={onDraftPlayer}
          setDraftReveal={setDraftReveal}
          onAdvanceToFreeAgency={onAdvanceToFreeAgency}
        />
      )}
      {off.phase !== 'resign' && (expiring.length > 0 || teamOptions.length > 0) && (
        <ResignDecisions
          teamOptions={teamOptions}
          expiring={expiring}
          resignEligible={resignEligible}
          isBusy={isBusy}
          userTeam={userTeam}
          league={league}
          askingLine={askingLine}
          resignAsks={resignAsks}
          resignFor={resignFor}
          setResignFor={setResignFor}
          resignSalary={resignSalary}
          setResignSalary={setResignSalary}
          resignYears={resignYears}
          setResignYears={setResignYears}
          resignNoTrade={resignNoTrade}
          setResignNoTrade={setResignNoTrade}
          onExerciseTeamOption={onExerciseTeamOption}
          onDeclineTeamOption={onDeclineTeamOption}
          onLetGo={onLetGo}
          onResign={onResign}
          onResignAll={onResignAll}
          onHelp={setHelpTopic}
          onQuickView={(p, label) => setQuickView({ p, label })}
        />
      )}
      {off.phase === 'freeAgency' && (
        <FreeAgencyPhase
          off={off}
          isBusy={isBusy}
          timeAdvanceLocked={timeAdvanceLocked}
          posFilter={posFilter}
          setPosFilter={setPosFilter}
          freeAgents={freeAgents}
          league={league}
          userTeam={userTeam}
          userRoster={userRoster}
          pendingOffers={pendingOffers}
          faPreferredAsks={faPreferredAsks}
          faOfferAsks={faOfferAsks}
          offerFor={offerFor}
          setOfferFor={setOfferFor}
          offerSalary={offerSalary}
          setOfferSalary={setOfferSalary}
          offerYears={offerYears}
          setOfferYears={setOfferYears}
          offerNoTrade={offerNoTrade}
          setOfferNoTrade={setOfferNoTrade}
          twoWayCount={twoWayCount}
          askingLine={askingLine}
          onWithdrawOffer={onWithdrawOffer}
          onSignTwoWay={onSignTwoWay}
          onOfferFreeAgent={onOfferFreeAgent}
          onSimFreeAgency={onSimFreeAgency}
          onHelp={setHelpTopic}
          onQuickView={(p, label) => setQuickView({ p, label })}
        />
      )}

      {!timeAdvanceLocked && (
      <View style={styles.actionRow}>
        {off.phase === 'freeAgency' && (
          <Button
            label="Start Season"
            style={styles.actionBtn}
            disabled={isBusy}
            onPress={() => {
              hapticSelection();
              confirmAction(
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
            confirmAction(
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
          <EmptyRow icon="info" text="Nothing yet." />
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

      <LotteryRevealModal
        lotteryReveal={lotteryReveal}
        setLotteryReveal={setLotteryReveal}
        nextYear={nextYear}
        teamMap={teamMap}
        userTeamId={userTeamId}
      />

      <DraftRevealModal
        draftReveal={draftReveal}
        setDraftReveal={setDraftReveal}
        nextYear={nextYear}
        userTeam={userTeam}
        scoutConf={scoutConf}
      />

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
