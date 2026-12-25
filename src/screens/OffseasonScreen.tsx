import React, { useMemo, useState } from 'react';
import {
  Alert,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { Text } from '../components/AppText';
import { PlayerQuickView } from '../components/PlayerQuickView';
import { scoutingConfidence, canScoutProspect, scoutedRatings } from '../engine/prospectScouting';
import { TeamLogo } from '../components/TeamLogo';
import { ratingValueColor } from '../utils/grades';
import { bestAvailableProspect, getOnTheClock, prospectValue } from '../engine/draft';
import { projectMockDraft } from '../engine/mockDraft';
import { freeAgentTeamPreference } from '../engine/freeAgency';
import { prospectCeilingRange } from '../engine/scouting';
import {
  capScaleFor,
  getContractAsk,
  getContractCapHit,
  getContractLengthPreference,
  getTeamPayroll,
  MAX_ROSTER_SIZE,
  MIN_ROSTER_SIZE,
  minimumSalaryFor,
} from '../engine/gmActions';
import { getMorale, MORALE_REFUSAL_THRESHOLD, refusesContract } from '../engine/morale';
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
import { Theme, useTheme } from '../theme';

interface OffseasonScreenProps {
  onScout?: (id: string) => void;
  snapshot: LeagueSnapshot;
  isBusy: boolean;
  onResign: (playerId: string, years: number, salary: number) => boolean;
  onLetGo: (playerId: string) => void;
  onExerciseTeamOption: (playerId: string) => void;
  onDeclineTeamOption: (playerId: string) => void;
  onAdvanceToLottery: () => void;
  /** Opens the draft from the lottery period (or runs the lottery and draft from re-sign). */
  onAdvanceToDraft: () => void;
  onDraftPlayer: (playerId: string) => void;
  onSimDraft: (mode: 'to-user' | 'all') => void;
  onAdvanceToFreeAgency: () => void;
  onSimFreeAgency: (days: number) => void;
  onOfferFreeAgent: (
    playerId: string,
    salary: number,
    years: number
  ) => { ok: boolean; error?: string } | void;
  onWithdrawOffer: (playerId: string) => void;
  onSignTwoWay?: (playerId: string) => { ok: boolean; error?: string } | void;
  onStartSeason: () => void;
  onAutoOffseason: () => void;
  /** Opens the shared settings hub. */
  onOpenSettings?: () => void;
}

const PHASES: { id: OffseasonPhase; label: string }[] = [
  { id: 'resign', label: 'Re-sign' },
  { id: 'lottery', label: 'Lottery' },
  { id: 'draft', label: 'Draft' },
  { id: 'freeAgency', label: 'Free Agency' },
];

const POSITIONS: (Position | 'ALL')[] = ['ALL', 'PG', 'SG', 'SF', 'PF', 'C'];

const fmtM = (n: number) => `$${(n / 1_000_000).toFixed(1)}M`;
const fmtYears = (n: number) => `${n} year${n === 1 ? '' : 's'}`;
const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const fmtHeight = (inches: number) => `${Math.floor(inches / 12)}'${inches % 12}"`;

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
        {e.before} → <Text style={{ color: ratingValueColor(e.after) }}>{e.after}</Text>
      </Text>
      <Text style={[styles.progDelta, d > 0 ? styles.up : d < 0 ? styles.down : styles.flat]}>
        {d > 0 ? `+${d}` : d === 0 ? '0' : `${d}`}
      </Text>
    </View>
  );
}

export function OffseasonScreen({
  onScout,
  snapshot,
  isBusy,
  onResign,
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
}: OffseasonScreenProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const off = snapshot.offseason;
  const { teams, players, userTeamId, league } = snapshot;

  const [resignFor, setResignFor] = useState<string | null>(null);
  const [resignSalary, setResignSalary] = useState(0);
  const [resignYears, setResignYears] = useState(2);
  const [draftView, setDraftView] = useState<'prospects' | 'board' | 'mock'>('prospects');
  const [selectedProspectId, setSelectedProspectId] = useState<string | null>(null);
  const [posFilter, setPosFilter] = useState<Position | 'ALL'>('ALL');
  const [showReport, setShowReport] = useState(true);
  const [quickView, setQuickView] = useState<{ p: Player; label: string } | null>(null);
  const [offerFor, setOfferFor] = useState<string | null>(null);
  const [offerSalary, setOfferSalary] = useState(0);
  const [offerYears, setOfferYears] = useState(2);

  const pendingOffers = useMemo(
    () => new Map((off?.userOffers ?? []).map((o) => [o.playerId, o])),
    [off?.userOffers]
  );

  const teamMap = useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams]);
  const userTeam = useMemo(
    () => teams.find((t) => t.id === userTeamId) ?? teams[0],
    [teams, userTeamId]
  );

  const expiring = useMemo(() => getUserExpiringPlayers(snapshot), [snapshot]);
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
            { ...off, prospects: off.prospects.map((p) => ({ ...p, ratings: scoutedRatings(p, scoutingConfidence(snapshot, p.id)) })) },
            teams,
            players,
            off.draftOrder.filter((slot) => slot.playerId === null).length
          )
        : [],
    [off, teams, players, snapshot]
  );
  const draftProspects = useMemo(
    () => (off ? [...off.prospects].sort((a, b) =>
      prospectValue({ ...b, ratings: scoutedRatings(b, scoutingConfidence(snapshot, b.id)) }) -
      prospectValue({ ...a, ratings: scoutedRatings(a, scoutingConfidence(snapshot, a.id)) })) : []),
    [off, snapshot]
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
      <View style={styles.screen}>
        <Text style={styles.emptyText}>The offseason has not started yet.</Text>
      </View>
    );
  }

  const phaseIndex = PHASES.findIndex((p) => p.id === off.phase);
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

      {teamOptions.length > 0 && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>TEAM OPTIONS ({teamOptions.length})</Text>
          <Text style={styles.mutedText}>
            These players&apos; final season is a team option. Pick it up to keep them at their
            current salary; decline it and they become free agents.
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
                <TouchableOpacity
                  style={[styles.smallBtn, isBusy && styles.disabled]}
                  disabled={isBusy}
                  onPress={() => onExerciseTeamOption(p.id)}
                >
                  <Text style={styles.smallBtnText}>Pick Up</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.smallBtn, styles.smallBtnGhost, isBusy && styles.disabled]}
                  disabled={isBusy}
                  onPress={() => onDeclineTeamOption(p.id)}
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
          Re-signing can take you over the cap. Make an offer: the player signs when the salary
          meets his asking price for that length — the price rises the further the offer is from
          the length he prefers. Unhappy players ask for more money, and at
          {MORALE_REFUSAL_THRESHOLD} morale or below they refuse to re-sign. Players you
          don&apos;t re-sign become free agents and compete on the open market.
        </Text>

        {expiring.length === 0 ? (
          <Text style={styles.emptyText}>No players on your roster have expiring contracts.</Text>
        ) : (
          expiring.map((p) => {
            const pref = getContractLengthPreference(p);
            const capScale = capScaleFor(league.salaryCap);
            const askForYears =
              resignAsks.get(p.id) ?? getContractAsk(p, capScale, resignYears);
            const editing = resignFor === p.id;
            return (
              <React.Fragment key={p.id}>
                <TouchableOpacity
                  style={styles.playerRow}
                  onLongPress={() => setQuickView({ p, label: 'Expiring Contract' })}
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
                  </View>
                  <View style={styles.btnCol}>
                    <TouchableOpacity
                      style={[styles.smallBtn, isBusy && styles.disabled]}
                      disabled={isBusy}
                      onPress={() => {
                        if (editing) {
                          setResignFor(null);
                        } else {
                          setResignFor(p.id);
                          setResignYears(pref.preferredYears);
                          setResignSalary(getContractAsk(p, capScale, pref.preferredYears));
                        }
                      }}
                    >
                      <Text style={styles.smallBtnText}>{editing ? 'Close' : 'Negotiate'}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.smallBtn, styles.smallBtnGhost, isBusy && styles.disabled]}
                      disabled={isBusy}
                      onPress={() => {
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
                      <Chip label="+$0.5M" active={false} onPress={() => setResignSalary((v) => v + 500_000)} />
                      {resignSalary !== askForYears && (
                        <Chip
                          label={`Ask ${fmtM(askForYears)}`}
                          active={false}
                          onPress={() => setResignSalary(askForYears)}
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
                            setResignSalary(getContractAsk(p, capScale, y));
                          }}
                        />
                      ))}
                    </View>
                    <Text style={styles.askText}>
                      Asks {fmtM(askForYears)}/yr for {fmtYears(resignYears)}
                      {resignYears !== pref.preferredYears ? ` · prefers ${pref.preferredYears}y` : ''}
                    </Text>
                    <View style={styles.btnRow}>
                      <TouchableOpacity style={styles.secondaryBtn} onPress={() => setResignFor(null)}>
                        <Text style={styles.secondaryBtnText}>Cancel</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.smallBtn, styles.offerSubmit, isBusy && styles.disabled]}
                        disabled={isBusy}
                        onPress={() => {
                          if (onResign(p.id, resignYears, resignSalary)) setResignFor(null);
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

      <TouchableOpacity
        style={[styles.primaryBtn, isBusy && styles.disabled]}
        disabled={isBusy}
        onPress={() =>
          expiring.length > 0 || teamOptions.length > 0
            ? confirm(
                'Undecided players',
                `${expiring.length > 0 ? `${expiring.length} expiring player${expiring.length === 1 ? '' : 's'} will leave for free agency. ` : ''}${teamOptions.length > 0 ? `${teamOptions.length} team option${teamOptions.length === 1 ? '' : 's'} will be decided automatically. ` : ''}CPU teams will also decide on their own expiring players.`,
                onAdvanceToLottery,
                'Go to Lottery'
              )
            : onAdvanceToLottery()
        }
      >
        <Text style={styles.primaryBtnText}>Continue to the Lottery</Text>
      </TouchableOpacity>
    </>
  );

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
          <Text style={styles.cardTitle}>{nextYear} DRAFT LOTTERY</Text>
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
            The {nextYear} draft order is set. Trades are open during the offseason, so picks
            can still change hands before the draft starts.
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

        <TouchableOpacity
          style={[styles.primaryBtn, isBusy && styles.disabled]}
          disabled={isBusy}
          onPress={onAdvanceToDraft}
        >
          <Text style={styles.primaryBtnText}>Continue to the Draft</Text>
        </TouchableOpacity>
      </>
    );
  };

  const renderDraft = () => {
    const selected = draftProspects.find((p) => p.id === selectedProspectId);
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
          <Chip label="Mock" active={draftView === 'mock'} onPress={() => setDraftView('mock')} />
        </View>

        {draftView === 'prospects' ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>BEST AVAILABLE ({draftProspects.length})</Text>
            {draftProspects.length === 0 && <Text style={styles.emptyText}>No prospects left.</Text>}
            {draftProspects.map((p, i) => {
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
                    <Text style={{ color: ratingValueColor(scoutedRatings(p, scoutingConfidence(snapshot, p.id)).overall) }}>{scoutedRatings(p, scoutingConfidence(snapshot, p.id)).overall}</Text>
                    <Text style={styles.potText}> / </Text>
                    <Text style={{ color: ratingValueColor(p.ratings.potential) }}>{prospectCeilingRange(p, scoutingConfidence(snapshot, p.id))}</Text>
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
              <Text style={styles.emptyText}>
                {clock ? 'No prospects left to project.' : 'The draft is complete.'}
              </Text>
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
          <TouchableOpacity
            style={[styles.primaryBtn, (isBusy || !selected || !userOnClock) && styles.disabled]}
            disabled={isBusy || !selected || !userOnClock}
            onPress={() => {
              if (!selected) return;
              if (standardCount >= MAX_ROSTER_SIZE) {
                confirm(
                  'Roster is full',
                  `You already have ${standardCount} players. You'll need to waive someone before the season starts. Draft ${selected.firstName} ${selected.lastName} anyway?`,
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
            FREE AGENCY • DAY {Math.min(off.freeAgencyDay + 1, off.freeAgencyDays)}/
            {off.freeAgencyDays}
          </Text>
          <Text style={styles.mutedText}>
            Make an offer to a free agent — he decides when the next free-agency day is simulated,
            and weighs salary, role, continuity and contract length against rival offers. Players want a certain
            contract length; the ask rises the further the offer is from it. Unhappy players ask
            for more money, and at {MORALE_REFUSAL_THRESHOLD} morale or below they refuse to
            sign. Over the cap you can only sign minimum-salary players (up to 115% of the cap
            for others).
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
            {POSITIONS.map((p) => (
              <Chip key={p} label={p} active={posFilter === p} onPress={() => setPosFilter(p)} />
            ))}
          </View>

          {freeAgents.length === 0 && <Text style={styles.emptyText}>No free agents found.</Text>}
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
            return (
              <React.Fragment key={p.id}>
                <TouchableOpacity
                  style={styles.playerRow}
                  onLongPress={() => setQuickView({ p, label: 'Free Agent' })}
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
                  </View>
                  <View style={styles.btnCol}>
                    {pending ? (
                      <>
                        <Text style={styles.pendingText}>
                          Pending: {fmtM(pending.salary)}/yr, {pending.years}y
                        </Text>
                        <TouchableOpacity
                          style={[styles.smallBtn, styles.smallBtnGhost, isBusy && styles.disabled]}
                          disabled={isBusy}
                          onPress={() => onWithdrawOffer(p.id)}
                        >
                          <Text style={styles.smallBtnText}>Withdraw</Text>
                        </TouchableOpacity>
                      </>
                    ) : daysLeft > 0 ? (
                      <>
                        <TouchableOpacity
                          style={[styles.smallBtn, isBusy && styles.disabled]}
                          disabled={isBusy}
                          onPress={() => {
                            setOfferFor(editing ? null : p.id);
                            setOfferSalary(ask);
                            setOfferYears(pref.preferredYears);
                          }}
                        >
                          <Text style={styles.smallBtnText}>{editing ? 'Close' : 'Negotiate'}</Text>
                        </TouchableOpacity>
                        {onSignTwoWay &&
                          isTwoWayEligible(p) &&
                          twoWayCount < MAX_TWO_WAY_PLAYERS && (
                            <TouchableOpacity
                              style={[styles.smallBtn, styles.smallBtnGhost, isBusy && styles.disabled]}
                              disabled={isBusy}
                              onPress={() => {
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
                      <Chip label="+$0.5M" active={false} onPress={() => setOfferSalary((v) => v + 500_000)} />
                      {offerSalary !== askForYears && (
                        <Chip
                          label={`Ask ${fmtM(askForYears)}`}
                          active={false}
                          onPress={() => setOfferSalary(askForYears)}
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
                            setOfferSalary(getContractAsk(p, capScale, y));
                          }}
                        />
                      ))}
                    </View>
                    <Text style={styles.askText}>
                      Asks {fmtM(askForYears)}/yr for {fmtYears(offerYears)}
                    </Text>
                    {userTeam && (
                      <Text style={styles.mutedText}>
                        Team fit: {freeAgentTeamPreference(p, userTeam, userRoster, offerYears) > 0.025
                          ? 'favorable' : freeAgentTeamPreference(p, userTeam, userRoster, offerYears) < -0.01
                            ? 'limited opportunity' : 'neutral'}
                      </Text>
                    )}
                    {offerSalary < askForYears && (
                      <Text style={styles.warnText}>
                        Below his asking price — he may reject and wait for a better offer.
                      </Text>
                    )}
                    <View style={styles.btnRow}>
                      <TouchableOpacity style={styles.secondaryBtn} onPress={() => setOfferFor(null)}>
                        <Text style={styles.secondaryBtnText}>Cancel</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.smallBtn, styles.offerSubmit, isBusy && styles.disabled]}
                        disabled={isBusy}
                        onPress={() => {
                          const res = onOfferFreeAgent(p.id, offerSalary, offerYears);
                          if (res && !res.ok) return;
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
    standardCount >= MIN_ROSTER_SIZE && standardCount <= MAX_ROSTER_SIZE;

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
              {standardCount}/{MAX_ROSTER_SIZE}
              {twoWayCount > 0 ? ` (+${twoWayCount} two-way)` : ''}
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
        {onOpenSettings && (
          <TouchableOpacity
            style={styles.settingsGearBtn}
            onPress={onOpenSettings}
            accessibilityRole="button"
            accessibilityLabel="Open settings"
          >
            <Text style={styles.settingsGearText} importantForAccessibility="no">
              {'\u2699\uFE0E'}
            </Text>
          </TouchableOpacity>
        )}
      </View>

      {off.phase === 'resign' && renderResign()}
      {off.phase === 'lottery' && renderLottery()}
      {off.phase === 'draft' && renderDraft()}
      {off.phase === 'freeAgency' && renderFreeAgency()}

      <View style={styles.actionRow}>
        {off.phase === 'freeAgency' && (
          <TouchableOpacity
            style={[styles.primaryBtn, styles.actionBtn, isBusy && styles.disabled]}
            disabled={isBusy}
            onPress={() =>
              confirm(
                `Start the ${nextYear} season?`,
                faDaysLeft > 0
                  ? `Your roster stays as built. Free agency wraps up (${faDaysLeft} day${faDaysLeft === 1 ? '' : 's'} left) and the new schedule begins.`
                  : 'Your roster stays as built and the new schedule begins.',
                onStartSeason,
                'Start Season'
              )
            }
          >
            <Text style={styles.primaryBtnText}>Start Season</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity
          style={[styles.secondaryBtnWide, styles.actionBtn, isBusy && styles.disabled]}
          disabled={isBusy}
          onPress={() =>
            confirm(
              'Auto-pilot the offseason?',
              'The CPU makes every remaining decision for you: it keeps your useful expiring players, drafts for you, fills your roster, then starts the season.',
              onAutoOffseason,
              'Auto-Pilot'
            )
          }
        >
          <Text style={styles.secondaryBtnText}>Auto-Pilot Offseason</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>OFFSEASON NEWS</Text>
        {off.news.length === 0 ? (
          <Text style={styles.mutedText}>Nothing yet.</Text>
        ) : (
          off.news.slice(0, 15).map((line, i) => {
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

      <PlayerQuickView
        scoutingConfidence={quickView?.p ? scoutingConfidence(snapshot, quickView.p.id) : 0.4}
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
  content: { padding: 10, gap: 10, paddingBottom: 30 },
  emptyText: { color: t.textMuted, padding: 14, textAlign: 'center', fontSize: 13 },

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
  stepText: { color: t.textMuted, fontSize: 12, fontWeight: '700' },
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
  settingsGearBtn: {
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.border,
    borderRadius: 8,
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  settingsGearText: {
    color: t.textBody,
    fontSize: 22,
    lineHeight: 26,
    textAlign: 'center',
  },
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
  cardTitle: { color: t.textMuted, fontSize: 12, fontWeight: '800', letterSpacing: 0.6 },
  subTitle: { color: t.goldLight, fontSize: 12, fontWeight: '800', marginTop: 6 },
  mutedText: { color: t.textMuted, fontSize: 12 },
  linkText: { color: t.accentText, fontSize: 13, fontWeight: '700' },

  progRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 2 },
  progName: { color: t.text, fontSize: 13, fontWeight: '600', flex: 1 },
  progAge: { color: t.textDim, fontWeight: '400' },
  progVals: { color: t.textBody, fontSize: 13, width: 70, textAlign: 'right' },
  progDelta: { fontSize: 13, fontWeight: '800', width: 28, textAlign: 'right' },
  up: { color: t.success },
  down: { color: t.danger },
  flat: { color: t.textDim },

  chipRow: { flexDirection: 'row', gap: 6, alignItems: 'center', flexWrap: 'wrap' },
  chipLabel: { color: t.textMuted, fontSize: 12, fontWeight: '700', marginRight: 2 },
  chip: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 6,
    backgroundColor: t.inset,
  },
  chipActive: { backgroundColor: t.accentSoft },
  chipText: { color: t.textBody, fontSize: 12, fontWeight: '700' },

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
  rank: { color: t.textDim, fontSize: 13, fontWeight: '700', width: 22, textAlign: 'center' },
  pName: { color: t.text, fontSize: 14, fontWeight: '700' },
  pMeta: { color: t.textMuted, fontSize: 12, marginTop: 1 },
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
  secondaryBtnText: { color: t.text, fontSize: 13, fontWeight: '700' },
  actionRow: { flexDirection: 'row', gap: 8, alignItems: 'stretch' },
  actionBtn: { flex: 1, justifyContent: 'center' },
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
  clockCount: { color: t.textMuted, fontSize: 13, fontWeight: '700' },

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
    fontSize: 10,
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
