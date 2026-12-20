import React, { useMemo, useState } from 'react';
import {
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { PlayerQuickView } from '../components/PlayerQuickView';
import { TeamLogo } from '../components/TeamLogo';
import { bestAvailableProspect, getOnTheClock, prospectValue } from '../engine/draft';
import { bestRivalOffer } from '../engine/freeAgency';
import {
  capScaleFor,
  estimateFreeAgentSalary,
  getContractAsk,
  getTeamPayroll,
  MAX_ROSTER_SIZE,
  MIN_ROSTER_SIZE,
  MIN_VETERAN_SALARY,
} from '../engine/gmActions';
import { getUserExpiringPlayers, getUserPlayerOptionPlayers } from '../engine/offseason';
import {
  LeagueSnapshot,
  OffseasonPhase,
  OffseasonProgressionEntry,
  Player,
  Position,
} from '../engine/types';
import { Theme, useTheme } from '../theme';

interface OffseasonScreenProps {
  snapshot: LeagueSnapshot;
  isBusy: boolean;
  onResign: (playerId: string, years: number) => void;
  onLetGo: (playerId: string) => void;
  onExerciseOption: (playerId: string) => void;
  onDeclineOption: (playerId: string) => void;
  onAdvanceToDraft: () => void;
  onDraftPlayer: (playerId: string) => void;
  onSimDraft: (mode: 'to-user' | 'all') => void;
  onAdvanceToFreeAgency: () => void;
  onSimFreeAgency: (days: number) => void;
  onSignFreeAgent: (playerId: string, years: number) => void;
  onStartSeason: () => void;
  onAutoOffseason: () => void;
}

const PHASES: { id: OffseasonPhase; label: string }[] = [
  { id: 'resign', label: 'Re-sign' },
  { id: 'draft', label: 'Draft' },
  { id: 'freeAgency', label: 'Free Agency' },
];

const POSITIONS: (Position | 'ALL')[] = ['ALL', 'PG', 'SG', 'SF', 'PF', 'C'];

const fmtM = (n: number) => `$${(n / 1_000_000).toFixed(1)}M`;
const fmtHeight = (inches: number) => `${Math.floor(inches / 12)}'${inches % 12}"`;

function ratingColor(val: number, t: Theme): string {
  if (val >= 88) return t.success;
  if (val >= 80) return t.accentText;
  if (val >= 70) return t.text;
  if (val >= 60) return t.goldLight;
  return t.danger;
}

function Chip({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  return (
    <TouchableOpacity style={[styles.chip, active && styles.chipActive]} onPress={onPress}>
      <Text style={styles.chipText}>{label}</Text>
    </TouchableOpacity>
  );
}

function ProgressionLine({ e }: { e: OffseasonProgressionEntry }) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const d = e.after - e.before;
  return (
    <View style={styles.progRow}>
      <Text style={styles.progName} numberOfLines={1}>
        {e.name} <Text style={styles.progAge}>({e.age})</Text>
      </Text>
      <Text style={styles.progVals}>
        {e.before} → <Text style={{ color: ratingColor(e.after, theme) }}>{e.after}</Text>
      </Text>
      <Text style={[styles.progDelta, d > 0 ? styles.up : d < 0 ? styles.down : styles.flat]}>
        {d > 0 ? `+${d}` : d === 0 ? '0' : `${d}`}
      </Text>
    </View>
  );
}

export function OffseasonScreen({
  snapshot,
  isBusy,
  onResign,
  onLetGo,
  onExerciseOption,
  onDeclineOption,
  onAdvanceToDraft,
  onDraftPlayer,
  onSimDraft,
  onAdvanceToFreeAgency,
  onSimFreeAgency,
  onSignFreeAgent,
  onStartSeason,
  onAutoOffseason,
}: OffseasonScreenProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const off = snapshot.offseason;
  const { teams, players, userTeamId, league } = snapshot;

  const [years, setYears] = useState(3);
  const [draftView, setDraftView] = useState<'prospects' | 'board'>('prospects');
  const [selectedProspectId, setSelectedProspectId] = useState<string | null>(null);
  const [posFilter, setPosFilter] = useState<Position | 'ALL'>('ALL');
  const [showReport, setShowReport] = useState(true);
  const [quickView, setQuickView] = useState<{ p: Player; label: string } | null>(null);

  const teamMap = useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams]);
  const userTeam = teams.find((t) => t.id === userTeamId) ?? teams[0];

  const expiring = useMemo(() => getUserExpiringPlayers(snapshot), [snapshot]);
  const playerOptions = useMemo(() => getUserPlayerOptionPlayers(snapshot), [snapshot]);

  const userRoster = useMemo(
    () => players.filter((p) => p.teamId === userTeamId),
    [players, userTeamId]
  );
  const expiringIds = useMemo(() => new Set(expiring.map((p) => p.id)), [expiring]);
  const committedPayroll = useMemo(
    () =>
      userRoster
        .filter((p) => !expiringIds.has(p.id))
        .reduce((s, p) => s + p.contract.annualSalary, 0),
    [userRoster, expiringIds]
  );
  const payroll = useMemo(
    () => getTeamPayroll(userTeamId, players),
    [userTeamId, players]
  );

  // Just-finished season recap (recorded by beginOffseason into history[0])
  const recap = snapshot.history?.[0];
  const userAwardNames = useMemo(
    () => new Set(userRoster.map((p) => `${p.firstName} ${p.lastName}`)),
    [userRoster]
  );

  const nameChips = (names: string[] | undefined) =>
    (names ?? []).map((n) => {
      const name = n.replace(/\s*\([^)]*\)\s*$/, '');
      return (
        <View key={n} style={styles.nameChip}>
          <Text style={styles.nameChipText} numberOfLines={1}>
            {n}
            {userAwardNames.has(name) ? ' 🏅' : ''}
          </Text>
        </View>
      );
    });

  const freeAgents = useMemo(
    () =>
      players
        .filter((p) => p.teamId === null)
        .filter((p) => posFilter === 'ALL' || p.position === posFilter)
        .sort((a, b) => b.ratings.overall - a.ratings.overall)
        .slice(0, 50),
    [players, posFilter]
  );

  // Rival offers are deterministic for a snapshot/day: compute once per FA list
  // instead of calling bestRivalOffer for every row on every render.
  const rivalOffers = useMemo(() => {
    const map = new Map<string, ReturnType<typeof bestRivalOffer>>();
    for (const p of freeAgents) map.set(p.id, bestRivalOffer(snapshot, p.id));
    return map;
  }, [snapshot, freeAgents]);

  if (!off) {
    return (
      <View style={styles.screen}>
        <Text style={styles.emptyText}>The offseason has not started yet.</Text>
      </View>
    );
  }

  const phaseIndex = PHASES.findIndex((p) => p.id === off.phase);
  const clock = getOnTheClock(off);
  const userOnClock = Boolean(clock && clock.teamId === userTeamId);
  const userPick = off.draftOrder.find((p) => p.teamId === userTeamId);
  const picksMade = off.draftOrder.filter((p) => p.playerId).length;
  const playerById = (id: string | null): Player | undefined =>
    id ? players.find((p) => p.id === id) : undefined;
  const bestProspect = bestAvailableProspect(off.prospects);
  const nextYear = league.seasonYear + 1;

  const confirm = (title: string, message: string, action: () => void, okLabel = 'Continue') =>
    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel' },
      { text: okLabel, onPress: action },
    ]);

  // -------------------------------------------------------------------------
  // Phase bodies
  // -------------------------------------------------------------------------

  const renderReport = () => (
    <View style={styles.card}>
      <TouchableOpacity style={styles.cardHeaderRow} onPress={() => setShowReport((v) => !v)}>
        <Text style={styles.cardTitle}>{off.seasonYear} OFFSEASON REPORT</Text>
        <Text style={styles.linkText}>{showReport ? 'Hide' : 'Show'}</Text>
      </TouchableOpacity>
      {showReport && (
        <>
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
          {off.report.userTeam.map((e) => (
            <ProgressionLine key={e.playerId} e={e} />
          ))}

          <Text style={styles.subTitle}>Biggest risers around the league</Text>
          {off.report.risers.slice(0, 3).map((e) => (
            <ProgressionLine key={e.playerId} e={e} />
          ))}
          <Text style={styles.subTitle}>Biggest decliners</Text>
          {off.report.fallers.slice(0, 3).map((e) => (
            <ProgressionLine key={e.playerId} e={e} />
          ))}
        </>
      )}
    </View>
  );

  const renderResign = () => (
    <>
      {renderReport()}

      {playerOptions.length > 0 && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>PLAYER OPTIONS ({playerOptions.length})</Text>
          <Text style={styles.mutedText}>
            These players control their final season. Exercise keeps them at their current
            salary; declining sends them to free agency.
          </Text>
          {playerOptions.map((p) => (
            <View key={p.id} style={styles.playerRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.pName} numberOfLines={1}>
                  {p.firstName} {p.lastName}
                </Text>
                <Text style={styles.pMeta}>
                  {p.position} • age {p.age} •{' '}
                  <Text style={{ color: ratingColor(p.ratings.overall, theme) }}>
                    {p.ratings.overall}
                  </Text>
                  /{p.ratings.potential} • {fmtM(p.contract.annualSalary)} player option
                </Text>
                <Text style={styles.askText}>
                  Market ask {fmtM(getContractAsk(p, capScaleFor(league.salaryCap)))} / yr
                </Text>
              </View>
              <View style={styles.btnCol}>
                <TouchableOpacity
                  style={[styles.smallBtn, isBusy && styles.disabled]}
                  disabled={isBusy}
                  onPress={() => onExerciseOption(p.id)}
                >
                  <Text style={styles.smallBtnText}>Exercise</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.smallBtn, styles.smallBtnGhost, isBusy && styles.disabled]}
                  disabled={isBusy}
                  onPress={() => onDeclineOption(p.id)}
                >
                  <Text style={styles.smallBtnText}>Decline</Text>
                </TouchableOpacity>
              </View>
            </View>
          ))}
        </View>
      )}

      <View style={styles.card}>
        <Text style={styles.cardTitle}>EXPIRING CONTRACTS ({expiring.length})</Text>
        <Text style={styles.mutedText}>
          Re-signing can take you over the cap. Players you don&apos;t re-sign become free agents
          and compete on the open market.
        </Text>
        <View style={styles.chipRow}>
          <Text style={styles.chipLabel}>Length</Text>
          {[1, 2, 3, 4].map((y) => (
            <Chip key={y} label={`${y}y`} active={years === y} onPress={() => setYears(y)} />
          ))}
        </View>

        {expiring.length === 0 ? (
          <Text style={styles.emptyText}>No players on your roster have expiring contracts.</Text>
        ) : (
          expiring.map((p) => (
            <View key={p.id} style={styles.playerRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.pName} numberOfLines={1}>
                  {p.firstName} {p.lastName}
                </Text>
                <Text style={styles.pMeta}>
                  {p.position} • age {p.age} •{' '}
                  <Text style={{ color: ratingColor(p.ratings.overall, theme) }}>
                    {p.ratings.overall}
                  </Text>
                  /{p.ratings.potential} • was {fmtM(p.contract.annualSalary)}
                </Text>
                <Text style={styles.askText}>Asking {fmtM(getContractAsk(p, capScaleFor(league.salaryCap)))} / yr</Text>
              </View>
              <View style={styles.btnCol}>
                <TouchableOpacity
                  style={[styles.smallBtn, isBusy && styles.disabled]}
                  disabled={isBusy}
                  onPress={() => onResign(p.id, years)}
                >
                  <Text style={styles.smallBtnText}>Re-sign</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.smallBtn, styles.smallBtnGhost, isBusy && styles.disabled]}
                  disabled={isBusy}
                  onPress={() => onLetGo(p.id)}
                >
                  <Text style={styles.smallBtnText}>Let go</Text>
                </TouchableOpacity>
              </View>
            </View>
          ))
        )}
      </View>

      <TouchableOpacity
        style={[styles.primaryBtn, isBusy && styles.disabled]}
        disabled={isBusy}
        onPress={() =>
          expiring.length > 0
            ? confirm(
                'Undecided players',
                `${expiring.length} expiring player${expiring.length === 1 ? '' : 's'} will leave for free agency. CPU teams will also decide on their own expiring players.`,
                onAdvanceToDraft,
                'Go to Draft'
              )
            : onAdvanceToDraft()
        }
      >
        <Text style={styles.primaryBtnText}>Continue to the Draft</Text>
      </TouchableOpacity>
    </>
  );

  const renderDraft = () => {
    const prospects = [...off.prospects].sort((a, b) => prospectValue(b) - prospectValue(a));
    const selected = prospects.find((p) => p.id === selectedProspectId);
    const clockTeam = clock ? teamMap.get(clock.teamId) : undefined;

    return (
      <>
        <View style={styles.card}>
          <Text style={styles.cardTitle}>{nextYear} DRAFT</Text>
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
                      : 'Waiting on the CPU'}
                </Text>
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

          <View style={styles.btnRow}>
            <TouchableOpacity
              style={[styles.secondaryBtn, (isBusy || !clock || userOnClock) && styles.disabled]}
              disabled={isBusy || !clock || userOnClock}
              onPress={() => onSimDraft('to-user')}
            >
              <Text style={styles.secondaryBtnText}>Sim to My Pick</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.secondaryBtn, (isBusy || !userOnClock || !bestProspect) && styles.disabled]}
              disabled={isBusy || !userOnClock || !bestProspect}
              onPress={() => bestProspect && onDraftPlayer(bestProspect.id)}
            >
              <Text style={styles.secondaryBtnText}>Auto-Pick Me</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.secondaryBtn, (isBusy || !clock) && styles.disabled]}
              disabled={isBusy || !clock}
              onPress={() => onSimDraft('all')}
            >
              <Text style={styles.secondaryBtnText}>Sim Draft</Text>
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.chipRow}>
          <Chip label="Prospects" active={draftView === 'prospects'} onPress={() => setDraftView('prospects')} />
          <Chip label="Draft Board" active={draftView === 'board'} onPress={() => setDraftView('board')} />
        </View>

        {draftView === 'prospects' ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>BEST AVAILABLE ({prospects.length})</Text>
            {prospects.length === 0 && <Text style={styles.emptyText}>No prospects left.</Text>}
            {prospects.map((p, i) => {
              const isSel = p.id === selectedProspectId;
              return (
                <TouchableOpacity
                  key={p.id}
                  style={[styles.playerRow, isSel && styles.selectedRow]}
                  onPress={() => setSelectedProspectId(isSel ? null : p.id)}
                  onLongPress={() => setQuickView({ p, label: 'Draft Prospect' })}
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
                    <Text style={{ color: ratingColor(p.ratings.overall, theme) }}>{p.ratings.overall}</Text>
                    <Text style={styles.potText}> / </Text>
                    <Text style={{ color: ratingColor(p.ratings.potential, theme) }}>{p.ratings.potential}</Text>
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        ) : (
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
        )}

        {draftView === 'prospects' && (
          <TouchableOpacity
            style={[styles.primaryBtn, (isBusy || !selected || !userOnClock) && styles.disabled]}
            disabled={isBusy || !selected || !userOnClock}
            onPress={() => {
              if (!selected) return;
              if (userRoster.length >= MAX_ROSTER_SIZE) {
                confirm(
                  'Roster is full',
                  `You already have ${userRoster.length} players. You'll need to waive someone before the season starts. Draft ${selected.firstName} ${selected.lastName} anyway?`,
                  () => {
                    setSelectedProspectId(null);
                    onDraftPlayer(selected.id);
                  },
                  'Draft'
                );
              } else {
                setSelectedProspectId(null);
                onDraftPlayer(selected.id);
              }
            }}
          >
            <Text style={styles.primaryBtnText}>
              {selected
                ? `Draft ${selected.firstName} ${selected.lastName}`
                : userOnClock
                  ? 'Select a prospect to draft'
                  : 'Waiting for your pick'}
            </Text>
          </TouchableOpacity>
        )}

        <TouchableOpacity
          style={[styles.secondaryBtnWide, isBusy && styles.disabled]}
          disabled={isBusy}
          onPress={() =>
            clock
              ? confirm(
                  'Draft not finished',
                  'Remaining picks (including yours, if you have not picked yet) will be made automatically.',
                  onAdvanceToFreeAgency,
                  'Auto-draft & Continue'
                )
              : onAdvanceToFreeAgency()
          }
        >
          <Text style={styles.secondaryBtnText}>Continue to Free Agency</Text>
        </TouchableOpacity>
      </>
    );
  };

  const renderFreeAgency = () => {
    const daysLeft = off.freeAgencyDays - off.freeAgencyDay;
    return (
      <>
        <View style={styles.card}>
          <Text style={styles.cardTitle}>
            FREE AGENCY • DAY {off.freeAgencyDay}/{off.freeAgencyDays}
          </Text>
          <Text style={styles.mutedText}>
            You act before the CPU each day. Star free agents draw rival offers — you must outbid
            the best offer to sign them. Over the cap you can only sign minimum-salary players (up
            to 115% of the cap for others).
          </Text>
          <View style={styles.btnRow}>
            <TouchableOpacity
              style={[styles.secondaryBtn, (isBusy || daysLeft <= 0) && styles.disabled]}
              disabled={isBusy || daysLeft <= 0}
              onPress={() => onSimFreeAgency(1)}
            >
              <Text style={styles.secondaryBtnText}>Sim 1 Day</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.secondaryBtn, (isBusy || daysLeft <= 0) && styles.disabled]}
              disabled={isBusy || daysLeft <= 0}
              onPress={() => onSimFreeAgency(daysLeft)}
            >
              <Text style={styles.secondaryBtnText}>Finish Free Agency</Text>
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>AVAILABLE FREE AGENTS</Text>
          <View style={styles.chipRow}>
            <Text style={styles.chipLabel}>Length</Text>
            {[1, 2, 3, 4].map((y) => (
              <Chip key={y} label={`${y}y`} active={years === y} onPress={() => setYears(y)} />
            ))}
          </View>
          <View style={styles.chipRow}>
            {POSITIONS.map((p) => (
              <Chip key={p} label={p} active={posFilter === p} onPress={() => setPosFilter(p)} />
            ))}
          </View>

          {freeAgents.length === 0 && <Text style={styles.emptyText}>No free agents found.</Text>}
          {freeAgents.map((p) => {
            const ask = estimateFreeAgentSalary(p, capScaleFor(league.salaryCap));
            const needsCap = ask > MIN_VETERAN_SALARY;
            const overCap = needsCap && payroll + ask > league.salaryCap * 1.15;
            const rival = rivalOffers.get(p.id) ?? null;
            return (
              <TouchableOpacity
                key={p.id}
                style={styles.playerRow}
                onLongPress={() => setQuickView({ p, label: 'Free Agent' })}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.pName} numberOfLines={1}>
                    {p.firstName} {p.lastName}
                  </Text>
                  <Text style={styles.pMeta}>
                    {p.position} • age {p.age} •{' '}
                    <Text style={{ color: ratingColor(p.ratings.overall, theme) }}>{p.ratings.overall}</Text>
                    /{p.ratings.potential}
                  </Text>
                </View>
                <View style={styles.btnCol}>
                  <TouchableOpacity
                    style={[styles.smallBtn, overCap && styles.smallBtnGhost, isBusy && styles.disabled]}
                    disabled={isBusy}
                    onPress={() => onSignFreeAgent(p.id, years)}
                  >
                    <Text style={styles.smallBtnText}>Sign {fmtM(ask)}</Text>
                  </TouchableOpacity>
                  {overCap && <Text style={styles.overCap}>Over cap</Text>}
                  {rival && (
                    <Text style={styles.overCap}>Rival: {fmtM(rival.salary)}</Text>
                  )}
                </View>
              </TouchableOpacity>
            );
          })}
        </View>

        <TouchableOpacity
          style={[styles.primaryBtn, isBusy && styles.disabled]}
          disabled={isBusy}
          onPress={() =>
            confirm(
              `Start the ${nextYear} season?`,
              daysLeft > 0
                ? `Free agency will be wrapped up (${daysLeft} day${daysLeft === 1 ? '' : 's'} left) and the new schedule begins.`
                : 'The new schedule begins.',
              onStartSeason,
              'Start Season'
            )
          }
        >
          <Text style={styles.primaryBtnText}>Start {nextYear} Season</Text>
        </TouchableOpacity>
      </>
    );
  };

  // -------------------------------------------------------------------------
  // Layout
  // -------------------------------------------------------------------------

  const rosterOk = userRoster.length >= MIN_ROSTER_SIZE && userRoster.length <= MAX_ROSTER_SIZE;

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.stepper}>
        {PHASES.map((p, i) => (
          <View
            key={p.id}
            style={[styles.step, i === phaseIndex && styles.stepActive, i < phaseIndex && styles.stepDone]}
          >
            <Text style={[styles.stepText, i === phaseIndex && styles.stepTextActive]}>
              {i < phaseIndex ? '✓ ' : `${i + 1}. `}
              {p.label}
            </Text>
          </View>
        ))}
      </View>

      <View style={styles.summaryCard}>
        <TeamLogo logo={userTeam.logo} size={34} />
        <View style={{ flex: 1 }}>
          <Text style={styles.summaryTitle}>
            {userTeam.city} {userTeam.name}
          </Text>
          <Text style={styles.mutedText}>
            Roster{' '}
            <Text style={rosterOk ? styles.okText : styles.badText}>
              {userRoster.length}/{MAX_ROSTER_SIZE}
            </Text>{' '}
            • Payroll {fmtM(payroll)}
            {off.phase === 'resign' && expiring.length > 0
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
      </View>

      {recap && recap.seasonYear === league.seasonYear && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>SEASON {recap.seasonYear} RECAP</Text>

          <View style={styles.recapSection}>
            <Text style={styles.recapSectionLabel}>CHAMPION</Text>
            <Text style={styles.recapChampion}>🏆 {recap.championName}</Text>
            <Text style={styles.recapSub}>
              def. {recap.runnerUpName} • Finals {recap.finalsScore}
            </Text>
          </View>

          <View style={styles.recapSection}>
            <Text style={styles.recapSectionLabel}>AWARDS</Text>
            <View style={styles.awardGrid}>
              {[
                { emoji: '⭐', label: 'MVP', name: recap.mvpName, stats: recap.mvpStatsLine },
                { emoji: '🎖️', label: 'FINALS MVP', name: recap.finalsMvpName, stats: recap.finalsMvpStatsLine },
                { emoji: '🥇', label: 'ROY', name: recap.royName, stats: recap.royStatsLine },
                { emoji: '🛡️', label: 'DPOY', name: recap.dpoyName, stats: recap.dpoyStatsLine },
              ]
                .filter((a) => a.name)
                .map((a) => (
                  <View key={a.label} style={styles.awardTile}>
                    <Text style={styles.awardLabel}>
                      {a.emoji} {a.label}
                    </Text>
                    <Text style={styles.awardName} numberOfLines={1}>
                      {a.name}
                      {userAwardNames.has(a.name!) ? ' 🏅' : ''}
                    </Text>
                    {a.stats ? (
                      <Text style={styles.awardStats} numberOfLines={2}>
                        {a.stats}
                      </Text>
                    ) : null}
                  </View>
                ))}
            </View>
          </View>

          {recap.allNbaFirstTeam ? (
            <View style={styles.recapSection}>
              <Text style={styles.recapSectionLabel}>ALL-LEAGUE</Text>
              {(
                [
                  ['FIRST TEAM', recap.allNbaFirstTeam],
                  ['SECOND TEAM', recap.allNbaSecondTeam],
                  ['THIRD TEAM', recap.allNbaThirdTeam],
                ] as const
              ).map(([teamLabel, names]) => (
                <View key={teamLabel} style={styles.nameGroup}>
                  <Text style={styles.nameGroupLabel}>{teamLabel}</Text>
                  <View style={styles.nameChipRow}>{nameChips(names)}</View>
                </View>
              ))}
            </View>
          ) : recap.allNbaNames && recap.allNbaNames.length > 0 ? (
            <View style={styles.recapSection}>
              <Text style={styles.recapSectionLabel}>ALL-LEAGUE</Text>
              <View style={styles.nameChipRow}>{nameChips(recap.allNbaNames)}</View>
            </View>
          ) : null}

          {recap.allStarEast ? (
            <View style={styles.recapSection}>
              <Text style={styles.recapSectionLabel}>ALL-STAR GAME</Text>
              <View style={styles.confRow}>
                <View style={styles.confCol}>
                  <Text style={styles.nameGroupLabel}>EAST</Text>
                  <View style={styles.nameChipRow}>{nameChips(recap.allStarEast)}</View>
                </View>
                <View style={styles.confCol}>
                  <Text style={styles.nameGroupLabel}>WEST</Text>
                  <View style={styles.nameChipRow}>{nameChips(recap.allStarWest)}</View>
                </View>
              </View>
            </View>
          ) : recap.allStarNames && recap.allStarNames.length > 0 ? (
            <View style={styles.recapSection}>
              <Text style={styles.recapSectionLabel}>ALL-STAR GAME</Text>
              <View style={styles.nameChipRow}>{nameChips(recap.allStarNames)}</View>
            </View>
          ) : null}

          <View style={styles.recapFooter}>
            <Text style={styles.recapSectionLabel}>YOUR SEASON</Text>
            <Text style={styles.recapNames}>
              {recap.userRecord}
              {recap.userPlayoffResult ? ` — ${recap.userPlayoffResult}` : ''}
            </Text>
          </View>
        </View>
      )}

      {off.phase === 'resign' && renderResign()}
      {off.phase === 'draft' && renderDraft()}
      {off.phase === 'freeAgency' && renderFreeAgency()}

      <View style={styles.card}>
        <Text style={styles.cardTitle}>OFFSEASON NEWS</Text>
        {off.news.length === 0 ? (
          <Text style={styles.mutedText}>Nothing yet.</Text>
        ) : (
          off.news.slice(0, 15).map((line, i) => (
            <Text key={`${i}-${line}`} style={styles.newsLine}>
              • {line}
            </Text>
          ))
        )}
      </View>

      <PlayerQuickView
        player={quickView?.p ?? null}
        teams={teams}
        uncontractedLabel={quickView?.label ?? 'Free Agent'}
        onClose={() => setQuickView(null)}
      />

      <TouchableOpacity
        style={[styles.ghostBtn, isBusy && styles.disabled]}
        disabled={isBusy}
        onPress={() =>
          confirm(
            'Skip the offseason?',
            'The CPU will make every remaining decision for you: it keeps your useful expiring players, auto-drafts, fills your roster and starts the next season.',
            onAutoOffseason,
            'Skip'
          )
        }
      >
        <Text style={styles.ghostBtnText}>Skip offseason (auto-pilot)</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.bg },
  content: { padding: 10, gap: 10, paddingBottom: 30 },
  emptyText: { color: t.textMuted, padding: 14, textAlign: 'center', fontSize: 12 },

  stepper: { flexDirection: 'row', gap: 6 },
  step: {
    flex: 1,
    backgroundColor: t.card,
    borderRadius: 8,
    paddingVertical: 8,
    alignItems: 'center',
  },
  stepActive: { backgroundColor: t.accentSoft },
  stepDone: { backgroundColor: t.successSoft },
  stepText: { color: t.textMuted, fontSize: 11, fontWeight: '700' },
  stepTextActive: { color: t.accentText },

  summaryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: t.card,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: t.border,
    padding: 10,
  },
  summaryTitle: { color: t.text, fontSize: 14, fontWeight: '800' },
  okText: { color: t.success, fontWeight: '800' },
  badText: { color: t.danger, fontWeight: '800' },

  card: {
    backgroundColor: t.card,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: t.border,
    padding: 10,
    gap: 6,
  },
  cardHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  cardTitle: { color: t.textMuted, fontSize: 11, fontWeight: '800', letterSpacing: 0.6 },
  subTitle: { color: t.goldLight, fontSize: 11, fontWeight: '800', marginTop: 6 },
  mutedText: { color: t.textMuted, fontSize: 11 },
  linkText: { color: t.accentText, fontSize: 12, fontWeight: '700' },

  progRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 2 },
  progName: { color: t.text, fontSize: 12, fontWeight: '600', flex: 1 },
  progAge: { color: t.textDim, fontWeight: '400' },
  progVals: { color: t.textBody, fontSize: 12, width: 70, textAlign: 'right' },
  progDelta: { fontSize: 12, fontWeight: '800', width: 28, textAlign: 'right' },
  up: { color: t.success },
  down: { color: t.danger },
  flat: { color: t.textDim },

  chipRow: { flexDirection: 'row', gap: 6, alignItems: 'center', flexWrap: 'wrap' },
  chipLabel: { color: t.textMuted, fontSize: 11, fontWeight: '700', marginRight: 2 },
  chip: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 6,
    backgroundColor: t.inset,
  },
  chipActive: { backgroundColor: t.accentSoft },
  chipText: { color: t.textBody, fontSize: 11, fontWeight: '700' },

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
  rank: { color: t.textDim, fontSize: 12, fontWeight: '700', width: 22, textAlign: 'center' },
  pName: { color: t.text, fontSize: 13, fontWeight: '700' },
  pMeta: { color: t.textMuted, fontSize: 11, marginTop: 1 },
  askText: { color: t.goldLight, fontSize: 11, fontWeight: '700', marginTop: 2 },
  ovrPot: { fontSize: 14, fontWeight: '800' },
  potText: { color: t.textDim },
  btnCol: { gap: 4, alignItems: 'stretch' },
  overCap: { color: t.brand, fontSize: 10, textAlign: 'center' },

  smallBtn: {
    backgroundColor: t.accent,
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 6,
    alignItems: 'center',
  },
  smallBtnGhost: { backgroundColor: t.border },
  smallBtnText: { color: t.onAccent, fontSize: 11, fontWeight: '800' },

  btnRow: { flexDirection: 'row', gap: 6, marginTop: 4 },
  primaryBtn: {
    backgroundColor: t.accent,
    paddingVertical: 13,
    borderRadius: 10,
    alignItems: 'center',
  },
  primaryBtnText: { color: t.onAccent, fontSize: 14, fontWeight: '800' },
  secondaryBtn: {
    flex: 1,
    backgroundColor: t.border,
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  secondaryBtnWide: {
    backgroundColor: t.border,
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  secondaryBtnText: { color: t.text, fontSize: 12, fontWeight: '700' },
  ghostBtn: { paddingVertical: 10, alignItems: 'center' },
  ghostBtnText: { color: t.textDim, fontSize: 12, fontWeight: '700' },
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
  clockTitle: { color: t.text, fontSize: 13, fontWeight: '800' },
  clockCount: { color: t.textMuted, fontSize: 12, fontWeight: '700' },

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
  boardTeam: { color: t.textBody, fontSize: 12, fontWeight: '800', width: 38 },
  boardPlayer: { color: t.text, fontSize: 12, flex: 1 },
  boardMeta: { color: t.textMuted, fontSize: 11 },

  newsLine: { color: t.textBody, fontSize: 11, lineHeight: 16 },

  recapSection: { gap: 4, marginTop: 2 },
  recapSectionLabel: { color: t.textDim, fontSize: 10, fontWeight: '800', letterSpacing: 0.8 },
  recapChampion: { color: t.text, fontSize: 14, fontWeight: '800' },
  recapSub: { color: t.textMuted, fontSize: 11 },
  recapNames: { color: t.textBody, fontSize: 11, lineHeight: 16 },
  recapFooter: {
    gap: 4,
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: t.border,
  },
  awardGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  awardTile: {
    flexBasis: '47%',
    flexGrow: 1,
    backgroundColor: t.inset,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: t.borderSoft,
    padding: 8,
    gap: 2,
  },
  awardLabel: { color: t.textMuted, fontSize: 10, fontWeight: '800', letterSpacing: 0.5 },
  awardName: { color: t.text, fontSize: 12, fontWeight: '700' },
  awardStats: { color: t.textMuted, fontSize: 10, lineHeight: 13 },
  nameChipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  nameChip: {
    backgroundColor: t.inset,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: t.borderSoft,
    paddingVertical: 4,
    paddingHorizontal: 8,
  },
  nameChipText: { color: t.textBody, fontSize: 11, fontWeight: '600' },
  nameGroup: { gap: 4 },
  nameGroupLabel: { color: t.textMuted, fontSize: 10, fontWeight: '700', letterSpacing: 0.5 },
  confRow: { flexDirection: 'row', gap: 10 },
  confCol: { flex: 1, gap: 4 },
});
