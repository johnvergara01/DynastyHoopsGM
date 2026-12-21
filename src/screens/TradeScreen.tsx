import React, { useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { PlayerQuickView } from '../components/PlayerQuickView';
import { Theme, useTheme } from '../theme';
import { TeamLogo } from '../components/TeamLogo';
import {
  evaluateDraftPickTradeValue,
  evaluateTradeAcceptance,
  getTeamPayroll,
  playerTradeValue,
  validateTrade,
} from '../engine/gmActions';
import {
  scoutTeam,
  teamModeOf,
  TeamMode,
  TEAM_MODE_INFO,
} from '../engine/scouting';
import {
  FutureDraftPick,
  PendingTradeOffer,
  Player,
  Team,
} from '../engine/types';

interface TradeScreenProps {
  teams: Team[];
  players: Player[];
  futurePicks?: FutureDraftPick[];
  userTeamId: string;
  salaryCap: number;
  seasonYear?: number;
  /** True once the trade deadline has passed — proposing is disabled */
  tradeDeadlinePassed?: boolean;
  pendingOffer?: PendingTradeOffer | null;
  onRespondToOffer?: (accept: boolean) => { ok: boolean; error?: string };
  /** Pre-select a trade target on mount (e.g. "Trade for him" from roster) */
  initialPartnerId?: string;
  initialPartnerPlayerIds?: string[];
  onExecuteTrade: (
    partnerTeamId: string,
    userOutgoingPlayerIds: string[],
    partnerOutgoingPlayerIds: string[],
    userOutgoingPickIds?: string[],
    partnerOutgoingPickIds?: string[]
  ) => { ok: boolean; error?: string };
}

function fmtMoney(amount: number): string {
  return `$${(amount / 1_000_000).toFixed(1)}M`;
}

const MODE_DOT: Record<TeamMode, (t: Theme) => string> = {
  contender: (t) => t.success,
  bubble: (t) => t.brand,
  rebuilding: (t) => t.danger,
};

export const TradeScreen: React.FC<TradeScreenProps> = ({
  teams,
  players,
  futurePicks = [],
  userTeamId,
  salaryCap,
  seasonYear = 2026,
  tradeDeadlinePassed = false,
  pendingOffer = null,
  onRespondToOffer,
  initialPartnerId,
  initialPartnerPlayerIds,
  onExecuteTrade,
}) => {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const otherTeams = useMemo(
    () => teams.filter((t) => t.id !== userTeamId),
    [teams, userTeamId]
  );

  const [partnerId, setPartnerId] = useState<string>(
    initialPartnerId && otherTeams.some((t) => t.id === initialPartnerId)
      ? initialPartnerId
      : otherTeams[0]?.id ?? ''
  );
  const [userSelected, setUserSelected] = useState<string[]>([]);
  const [partnerSelected, setPartnerSelected] = useState<string[]>(
    initialPartnerPlayerIds ?? []
  );
  const [userSelectedPicks, setUserSelectedPicks] = useState<string[]>([]);
  const [partnerSelectedPicks, setPartnerSelectedPicks] = useState<string[]>([]);
  const [partnerPickerOpen, setPartnerPickerOpen] = useState(false);
  const [quickViewPlayer, setQuickViewPlayer] = useState<Player | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const activePartnerId = otherTeams.some((t) => t.id === partnerId)
    ? partnerId
    : otherTeams[0]?.id ?? '';

  const userTeam = teams.find((t) => t.id === userTeamId);
  const partnerTeam = teams.find((t) => t.id === activePartnerId);
  const scout = useMemo(
    () => scoutTeam(activePartnerId, teams, players),
    [activePartnerId, teams, players]
  );

  const userRoster = useMemo(
    () =>
      players
        .filter((p) => p.teamId === userTeamId)
        .sort((a, b) => b.ratings.overall - a.ratings.overall),
    [players, userTeamId]
  );

  const partnerRoster = useMemo(
    () =>
      players
        .filter((p) => p.teamId === activePartnerId)
        .sort((a, b) => b.ratings.overall - a.ratings.overall),
    [players, activePartnerId]
  );

  const userOwnedPicks = useMemo(
    () =>
      futurePicks
        .filter((fp) => fp.ownerTeamId === userTeamId)
        .sort((a, b) => a.seasonYear - b.seasonYear || a.round - b.round),
    [futurePicks, userTeamId]
  );

  const partnerOwnedPicks = useMemo(
    () =>
      futurePicks
        .filter((fp) => fp.ownerTeamId === activePartnerId)
        .sort((a, b) => a.seasonYear - b.seasonYear || a.round - b.round),
    [futurePicks, activePartnerId]
  );

  const teamAbbr = (id: string) => teams.find((t) => t.id === id)?.abbreviation ?? '???';

  const formatPickLabel = (fp: FutureDraftPick) => {
    const via = fp.originalTeamId !== fp.ownerTeamId ? ` (via ${teamAbbr(fp.originalTeamId)})` : '';
    return `${fp.seasonYear} R${fp.round}${via}`;
  };

  const userOutgoingSalary = userRoster
    .filter((p) => userSelected.includes(p.id))
    .reduce((sum, p) => sum + p.contract.annualSalary, 0);

  const partnerOutgoingSalary = partnerRoster
    .filter((p) => partnerSelected.includes(p.id))
    .reduce((sum, p) => sum + p.contract.annualSalary, 0);

  const toggleUserPlayer = (id: string) => {
    setFeedback(null);
    setUserSelected((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const togglePartnerPlayer = (id: string) => {
    setFeedback(null);
    setPartnerSelected((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleUserPick = (id: string) => {
    setFeedback(null);
    setUserSelectedPicks((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const togglePartnerPick = (id: string) => {
    setFeedback(null);
    setPartnerSelectedPicks((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleSelectPartner = (id: string) => {
    setPartnerId(id);
    setPartnerSelected([]);
    setPartnerSelectedPicks([]);
    setFeedback(null);
  };

  const handleSubmitTrade = () => {
    const res = onExecuteTrade(
      activePartnerId,
      userSelected,
      partnerSelected,
      userSelectedPicks,
      partnerSelectedPicks
    );
    if (res.ok) {
      setUserSelected([]);
      setPartnerSelected([]);
      setUserSelectedPicks([]);
      setPartnerSelectedPicks([]);
      setFeedback({ type: 'ok', text: 'Trade completed! Rosters and draft picks updated.' });
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Trade rejected.' });
    }
  };

  const userPayroll = getTeamPayroll(userTeamId, players, teams);
  const partnerPayroll = getTeamPayroll(activePartnerId, players, teams);

  // Estimated package values using the same math as the CPU acceptance check
  const pickValue = (fp: FutureDraftPick) =>
    evaluateDraftPickTradeValue(fp, teams, seasonYear);
  const userValue =
    userRoster
      .filter((p) => userSelected.includes(p.id))
      .reduce((s, p) => s + playerTradeValue(p), 0) +
    userOwnedPicks
      .filter((fp) => userSelectedPicks.includes(fp.id))
      .reduce((s, fp) => s + pickValue(fp), 0);
  const partnerValue =
    partnerRoster
      .filter((p) => partnerSelected.includes(p.id))
      .reduce((s, p) => s + playerTradeValue(p), 0) +
    partnerOwnedPicks
      .filter((fp) => partnerSelectedPicks.includes(fp.id))
      .reduce((s, fp) => s + pickValue(fp), 0);
  const hasOffer = userValue > 0 && partnerValue > 0;
  // Same acceptance function executeTrade uses (shared engine rule): value
  // in/out from the partner's perspective, core/star protection, contracts,
  // age/injury risk, pick timing and team direction.
  const acceptance = useMemo(
    () =>
      evaluateTradeAcceptance(
        activePartnerId,
        userSelected,
        userSelectedPicks,
        partnerSelected,
        partnerSelectedPicks,
        players,
        teams,
        futurePicks,
        seasonYear,
        salaryCap
      ),
    [
      activePartnerId,
      userSelected,
      userSelectedPicks,
      partnerSelected,
      partnerSelectedPicks,
      players,
      teams,
      futurePicks,
      seasonYear,
      salaryCap,
    ]
  );
  const partnerReceives = acceptance.incoming;
  const partnerGives = acceptance.outgoing;
  const likelyAccepted = hasOffer && acceptance.accepted;
  const anySelection =
    userSelected.length +
      userSelectedPicks.length +
      partnerSelected.length +
      partnerSelectedPicks.length >
    0;
  // Same hard rules executeTrade enforces — surfaced as a warning pre-proposal
  const tradeError = useMemo(
    () =>
      validateTrade(
        userTeamId,
        activePartnerId,
        userSelected,
        partnerSelected,
        players,
        teams,
        futurePicks,
        userSelectedPicks,
        partnerSelectedPicks,
        salaryCap
      ),
    [
      userTeamId,
      activePartnerId,
      userSelected,
      partnerSelected,
      players,
      teams,
      futurePicks,
      userSelectedPicks,
      partnerSelectedPicks,
      salaryCap,
    ]
  );
  const canPropose =
    !tradeDeadlinePassed &&
    userSelected.length + userSelectedPicks.length > 0 &&
    partnerSelected.length + partnerSelectedPicks.length > 0 &&
    !tradeError;

  // Only surface offers addressed to THIS device's team — in shared
  // leagues the offer may target another GM's franchise
  const visibleOffer =
    pendingOffer && pendingOffer.toTeamId === userTeamId ? pendingOffer : null;
  const offerTeam = visibleOffer
    ? teams.find((t) => t.id === visibleOffer.fromTeamId)
    : undefined;
  const offerPlayerName = (id: string) => {
    const p = players.find((x) => x.id === id);
    return p ? `${p.firstName} ${p.lastName}` : 'Unknown';
  };
  const offerPickDesc = (ids: string[]) =>
    ids
      .map((id) => {
        const fp = futurePicks.find((x) => x.id === id);
        return fp ? `R${fp.round} '${String(fp.seasonYear).slice(2)}` : 'pick';
      })
      .join(', ');

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {tradeDeadlinePassed && (
        <View style={styles.deadlineBanner}>
          <Text style={styles.deadlineBannerText}>
            🔒 Trade deadline has passed — roster moves are closed until the next season.
          </Text>
        </View>
      )}
      {visibleOffer && (
        <View style={styles.offerCard}>
          <Text style={styles.offerTitle}>⚡ TRADE OFFER</Text>
          <Text style={styles.offerTeam}>
            {offerTeam ? `${offerTeam.city} ${offerTeam.name}` : 'A CPU team'} proposes:
          </Text>
          <Text style={styles.offerLine}>
            You receive: {visibleOffer.cpuPlayerIds.map(offerPlayerName).join(', ') || '—'}
            {visibleOffer.cpuPickIds.length > 0 ? ` + ${offerPickDesc(visibleOffer.cpuPickIds)}` : ''}
          </Text>
          <Text style={styles.offerLine}>
            You send: {visibleOffer.userPlayerIds.map(offerPlayerName).join(', ') || '—'}
            {visibleOffer.userPickIds.length > 0 ? ` + ${offerPickDesc(visibleOffer.userPickIds)}` : ''}
          </Text>
          <View style={styles.offerBtnRow}>
            <Pressable
              style={[styles.offerBtn, styles.offerAccept]}
              onPress={() => {
                const res = onRespondToOffer?.(true);
                if (res && !res.ok && res.error) {
                  setFeedback({ type: 'err', text: res.error });
                }
              }}
            >
              <Text style={styles.offerBtnText}>Accept</Text>
            </Pressable>
            <Pressable
              style={[styles.offerBtn, styles.offerDecline]}
              onPress={() => onRespondToOffer?.(false)}
            >
              <Text style={styles.offerBtnText}>Decline</Text>
            </Pressable>
          </View>
        </View>
      )}

      <Text style={styles.sectionTitle}>SELECT TRADE PARTNER</Text>
      <Pressable style={styles.partnerSelector} onPress={() => setPartnerPickerOpen(true)}>
        {partnerTeam && <TeamLogo logo={partnerTeam.logo} size={30} />}
        <View style={styles.partnerSelectorInfo}>
          <Text style={styles.partnerSelectorName} numberOfLines={1}>
            {partnerTeam ? `${partnerTeam.city} ${partnerTeam.name}` : 'Select a team'}
          </Text>
          {partnerTeam && (
            <Text style={styles.partnerSelectorSub}>
              {partnerTeam.wins}-{partnerTeam.losses} ·{' '}
              {TEAM_MODE_INFO[teamModeOf(partnerTeam, players)].label}
            </Text>
          )}
        </View>
        <Text style={styles.partnerSelectorChevron}>▾</Text>
      </Pressable>

      {scout && (
        <View style={styles.scoutCard}>
          <View style={styles.scoutHeader}>
            <Text style={styles.scoutTitle}>
              SCOUT REPORT — {scout.team.city} {scout.team.name}
            </Text>
            <View
              style={[
                styles.scoutModeBadge,
                scout.mode === 'contender' && styles.scoutModeContender,
                scout.mode === 'bubble' && styles.scoutModeBubble,
                scout.mode === 'rebuilding' && styles.scoutModeRebuilding,
              ]}
            >
              <Text style={styles.scoutModeText}>{scout.modeLabel}</Text>
            </View>
          </View>
          <Text style={styles.scoutSummary}>{scout.summary}</Text>

          {scout.tradeBlock.length > 0 && (
            <>
              <Text style={styles.scoutSection}>ON THE TRADE BLOCK</Text>
              {scout.tradeBlock.map(({ player, reason }) => (
                <View key={player.id} style={styles.scoutRow}>
                  <Text style={styles.scoutName} numberOfLines={1}>
                    {player.firstName} {player.lastName}
                  </Text>
                  <Text style={styles.scoutMeta}>
                    {player.position} · {player.ratings.overall} OVR · {reason}
                  </Text>
                </View>
              ))}
            </>
          )}

          {scout.targets.length > 0 && (
            <>
              <Text style={styles.scoutSection}>LIKELY TARGETS</Text>
              {scout.targets.map(({ player, fromTeamAbbr, reason }) => (
                <View key={player.id} style={styles.scoutRow}>
                  <Text style={styles.scoutName} numberOfLines={1}>
                    {player.firstName} {player.lastName}
                  </Text>
                  <Text style={styles.scoutMeta}>
                    {player.position} · {player.ratings.overall} OVR · from {fromTeamAbbr} · {reason}
                  </Text>
                </View>
              ))}
            </>
          )}
        </View>
      )}

      {/* Trade Summary Banner */}
      <View style={styles.summaryCard}>
        <View style={styles.summaryCol}>
          <Text style={styles.summaryLabel}>{userTeam?.abbreviation} SENDS</Text>
          <Text style={styles.summaryValue}>{fmtMoney(userOutgoingSalary)}</Text>
          <Text style={styles.summarySub}>
            {userSelected.length} player{userSelected.length === 1 ? '' : 's'} ·{' '}
            {userSelectedPicks.length} pick{userSelectedPicks.length === 1 ? '' : 's'}
          </Text>
          <Text style={styles.summarySub}>
            Payroll: {fmtMoney(userPayroll)} / {fmtMoney(salaryCap)}
          </Text>
        </View>
        <View style={styles.summaryDivider} />
        <View style={styles.summaryCol}>
          <Text style={styles.summaryLabel}>{partnerTeam?.abbreviation} SENDS</Text>
          <Text style={styles.summaryValue}>{fmtMoney(partnerOutgoingSalary)}</Text>
          <Text style={styles.summarySub}>
            {partnerSelected.length} player{partnerSelected.length === 1 ? '' : 's'} ·{' '}
            {partnerSelectedPicks.length} pick{partnerSelectedPicks.length === 1 ? '' : 's'}
          </Text>
          <Text style={styles.summarySub}>
            Payroll: {fmtMoney(partnerPayroll)} / {fmtMoney(salaryCap)}
          </Text>
        </View>
      </View>

      {tradeError && anySelection && (
        <View style={[styles.verdictBanner, styles.verdictWarn]}>
          <Text style={styles.verdictText}>⚠ {tradeError}</Text>
        </View>
      )}

      {!tradeError && hasOffer && (
        <View
          style={[
            styles.verdictBanner,
            likelyAccepted ? styles.verdictOk : styles.verdictWarn,
          ]}
        >
          <Text style={styles.verdictText}>
            {likelyAccepted
              ? `${partnerTeam?.abbreviation ?? 'CPU'} likely accepts this deal (they'd get ~${Math.round(partnerReceives)}, give ~${Math.round(partnerGives)})`
              : `${partnerTeam?.abbreviation ?? 'CPU'} likely declines — ${
                  acceptance.reasons[0] ?? "they're asking for more than you're offering"
                } (they'd get ~${Math.round(partnerReceives)}, give ~${Math.round(partnerGives)})`}
          </Text>
        </View>
      )}

      {feedback && (
        <View
          style={[
            styles.feedbackBanner,
            feedback.type === 'ok' ? styles.feedbackOk : styles.feedbackErr,
          ]}
        >
          <Text style={styles.feedbackText}>{feedback.text}</Text>
        </View>
      )}

      <Pressable
        style={[styles.proposeBtn, !canPropose && styles.proposeBtnDisabled]}
        onPress={handleSubmitTrade}
        disabled={!canPropose}
      >
        <Text style={[styles.proposeBtnText, !canPropose && styles.proposeBtnTextDisabled]}>
          {tradeDeadlinePassed ? 'Trade Deadline Passed' : 'Propose & Execute Trade'}
        </Text>
      </Pressable>

      {/* Two-column Asset Picker */}
      <View style={styles.columns}>
        <View style={styles.column}>
          <Text style={styles.colHeader}>{userTeam?.abbreviation} ASSETS</Text>
          <ScrollView
            nestedScrollEnabled
            style={styles.columnScroll}
            showsVerticalScrollIndicator={false}
          >
            {userOwnedPicks.map((fp) => {
            const selected = userSelectedPicks.includes(fp.id);
            return (
              <Pressable
                key={fp.id}
                style={[styles.pickCard, selected && styles.pickCardSelected]}
                onPress={() => toggleUserPick(fp.id)}
              >
                <Text style={styles.pickName}>{formatPickLabel(fp)}</Text>
                <Text style={styles.pickMeta}>
                  {fp.round === 1 ? '1st Round' : '2nd Round'} · ~{Math.round(pickValue(fp))}
                </Text>
              </Pressable>
            );
          })}
          {userRoster.map((p) => {
            const selected = userSelected.includes(p.id);
            return (
              <Pressable
                key={p.id}
                style={[styles.playerCard, selected && styles.playerCardSelected]}
                onPress={() => toggleUserPlayer(p.id)}
                onLongPress={() => setQuickViewPlayer(p)}
              >
                <View style={styles.playerRowTop}>
                  <Text style={styles.playerName} numberOfLines={1}>
                    {p.firstName.charAt(0)}. {p.lastName}
                  </Text>
                  <Text style={styles.playerOvr}>{p.ratings.overall}</Text>
                </View>
                <Text style={styles.playerMeta}>
                  {p.position} · {fmtMoney(p.contract.annualSalary)} ({p.contract.yearsRemaining}y) · ~{Math.round(playerTradeValue(p))}
                </Text>
              </Pressable>
            );
          })}
          </ScrollView>
        </View>

        <View style={styles.column}>
          <Text style={styles.colHeader}>{partnerTeam?.abbreviation} ASSETS</Text>
          <ScrollView
            nestedScrollEnabled
            style={styles.columnScroll}
            showsVerticalScrollIndicator={false}
          >
            {partnerOwnedPicks.map((fp) => {
            const selected = partnerSelectedPicks.includes(fp.id);
            return (
              <Pressable
                key={fp.id}
                style={[styles.pickCard, selected && styles.pickCardSelected]}
                onPress={() => togglePartnerPick(fp.id)}
              >
                <Text style={styles.pickName}>{formatPickLabel(fp)}</Text>
                <Text style={styles.pickMeta}>
                  {fp.round === 1 ? '1st Round' : '2nd Round'} · ~{Math.round(pickValue(fp))}
                </Text>
              </Pressable>
            );
          })}
          {partnerRoster.map((p) => {
            const selected = partnerSelected.includes(p.id);
            return (
              <Pressable
                key={p.id}
                style={[styles.playerCard, selected && styles.playerCardSelected]}
                onPress={() => togglePartnerPlayer(p.id)}
                onLongPress={() => setQuickViewPlayer(p)}
              >
                <View style={styles.playerRowTop}>
                  <Text style={styles.playerName} numberOfLines={1}>
                    {p.firstName.charAt(0)}. {p.lastName}
                  </Text>
                  <Text style={styles.playerOvr}>{p.ratings.overall}</Text>
                </View>
                <Text style={styles.playerMeta}>
                  {p.position} · {fmtMoney(p.contract.annualSalary)} ({p.contract.yearsRemaining}y) · ~{Math.round(playerTradeValue(p))}
                </Text>
              </Pressable>
            );
          })}
          </ScrollView>
        </View>
      </View>

      {/* Trade partner picker — jump straight to any franchise */}
      <Modal
        visible={partnerPickerOpen}
        animationType="slide"
        transparent
        onRequestClose={() => setPartnerPickerOpen(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Choose Trade Partner</Text>
              <Pressable onPress={() => setPartnerPickerOpen(false)}>
                <Text style={styles.closeText}>Close</Text>
              </Pressable>
            </View>
            <ScrollView style={styles.teamPickerScroll}>
              <View style={styles.teamPickerGrid}>
                {otherTeams.map((t) => {
                  const active = t.id === activePartnerId;
                  const mode = teamModeOf(t, players);
                  return (
                    <Pressable
                      key={t.id}
                      style={[styles.teamPickChip, active && styles.teamPickChipActive]}
                      onPress={() => {
                        handleSelectPartner(t.id);
                        setPartnerPickerOpen(false);
                      }}
                    >
                      <TeamLogo logo={t.logo} size={22} />
                      <View style={styles.teamPickInfo}>
                        <Text
                          style={[
                            styles.teamPickText,
                            active && styles.teamPickTextActive,
                          ]}
                          numberOfLines={1}
                        >
                          {t.city} {t.name}
                        </Text>
                        <Text style={styles.teamPickSub} numberOfLines={1}>
                          <Text style={{ color: MODE_DOT[mode](theme) }}>●</Text>{' '}
                          {t.wins}-{t.losses} · {TEAM_MODE_INFO[mode].label}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Player quick view — long-press any asset card */}
      <PlayerQuickView
        player={quickViewPlayer}
        teams={teams}
        onClose={() => setQuickViewPlayer(null)}
      />
    </ScrollView>
  );
};

const makeStyles = (t: Theme) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: t.bgDeep,
  },
  content: {
    padding: 14,
    paddingBottom: 32,
  },
  sectionTitle: {
    color: t.textMuted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
    marginBottom: 8,
  },
  partnerSelector: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.border,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    marginBottom: 12,
  },
  partnerSelectorInfo: {
    flex: 1,
  },
  partnerSelectorName: {
    color: t.text,
    fontSize: 13,
    fontWeight: '800',
  },
  partnerSelectorSub: {
    color: t.textMuted,
    fontSize: 10,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  partnerSelectorChevron: {
    color: t.textDim,
    fontSize: 14,
    fontWeight: '900',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: t.overlayHeavy,
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: t.inset,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderWidth: 1,
    borderColor: t.borderSoft,
    maxHeight: '80%',
    paddingBottom: 16,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 14,
    borderBottomWidth: 1,
    borderBottomColor: t.borderSoft,
  },
  modalTitle: {
    color: t.text,
    fontSize: 15,
    fontWeight: '900',
  },
  closeText: {
    color: t.accentText,
    fontSize: 13,
    fontWeight: '800',
  },
  teamPickerScroll: {
    paddingHorizontal: 12,
  },
  teamPickerGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingTop: 12,
  },
  teamPickChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.borderSoft,
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
    width: '48%',
  },
  teamPickChipActive: {
    borderColor: t.brand,
    backgroundColor: t.card,
  },
  teamPickInfo: {
    flex: 1,
  },
  teamPickText: {
    color: t.textBody,
    fontSize: 12,
    fontWeight: '800',
  },
  teamPickTextActive: {
    color: t.text,
  },
  teamPickSub: {
    color: t.textDim,
    fontSize: 9,
    marginTop: 2,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  summaryCard: {
    flexDirection: 'row',
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.borderSoft,
    borderRadius: 12,
    padding: 12,
    marginBottom: 10,
  },
  summaryCol: {
    flex: 1,
    alignItems: 'center',
  },
  summaryDivider: {
    width: 1,
    backgroundColor: t.card,
    marginHorizontal: 8,
  },
  summaryLabel: {
    color: t.textMuted,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  summaryValue: {
    color: t.text,
    fontSize: 18,
    fontWeight: '900',
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  summarySub: {
    color: t.textDim,
    fontSize: 11,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  deadlineBanner: {
    backgroundColor:t.dangerSoft,
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: t.danger,
    marginBottom: 12,
  },
  deadlineBannerText: { color: t.danger, fontSize: 12, fontWeight: '700', textAlign: 'center' },
  offerCard: {
    backgroundColor: t.card,
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: t.brand,
    marginBottom: 12,
  },
  offerTitle: {
    color: t.brand,
    fontSize: 13,
    fontWeight: '900',
    marginBottom: 4,
  },
  offerTeam: { color: t.text, fontSize: 13, fontWeight: '700', marginBottom: 6 },
  offerLine: { color: t.textBody, fontSize: 12, marginBottom: 3 },
  offerBtnRow: { flexDirection: 'row', gap: 10, marginTop: 10 },
  offerBtn: {
    flex: 1,
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
  },
  offerAccept: { backgroundColor: t.success },
  offerDecline: { backgroundColor: t.border },
  offerBtnText: { color: t.text, fontSize: 13, fontWeight: '800' },
  verdictBanner: {
    borderRadius: 8,
    padding: 10,
    marginBottom: 10,
    borderWidth: 1,
  },
  verdictOk: {
    backgroundColor: t.successSoft,
    borderColor: t.success,
  },
  verdictWarn: {
    backgroundColor:t.warningSoft,
    borderColor: t.brand,
  },
  verdictText: {
    color: t.text,
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center',
  },
  feedbackBanner: {
    borderRadius: 8,
    padding: 10,
    marginBottom: 10,
    borderWidth: 1,
  },
  feedbackOk: {
    backgroundColor: t.successSoft,
    borderColor: t.success,
  },
  feedbackErr: {
    backgroundColor: t.dangerSoft,
    borderColor: t.danger,
  },
  feedbackText: {
    color: t.text,
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center',
  },
  proposeBtn: {
    backgroundColor:t.accent,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    marginBottom: 14,
  },
  proposeBtnText: {
    color:t.onAccent,
    fontSize: 14,
    fontWeight: '900',
  },
  proposeBtnDisabled: {
    backgroundColor: t.border,
  },
  proposeBtnTextDisabled: {
    color: t.textMuted,
  },
  columns: {
    flexDirection: 'row',
    gap: 10,
  },
  column: {
    flex: 1,
  },
  columnScroll: {
    maxHeight: 420,
  },
  colHeader: {
    color: t.textMuted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
    marginBottom: 8,
    textAlign: 'center',
  },
  pickCard: {
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.border,
    borderStyle: 'dashed',
    borderRadius: 8,
    padding: 9,
    marginBottom: 6,
  },
  pickCardSelected: {
    backgroundColor: t.accentSoft,
    borderColor:t.accentBorder,
    borderStyle: 'solid',
  },
  pickName: {
    color: t.accentText,
    fontSize: 12,
    fontWeight: '800',
  },
  pickMeta: {
    color: t.textMuted,
    fontSize: 10,
    marginTop: 2,
  },
  playerCard: {
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.borderSoft,
    borderRadius: 8,
    padding: 9,
    marginBottom: 6,
  },
  playerCardSelected: {
    backgroundColor: t.card,
    borderColor: t.brand,
  },
  playerRowTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  playerName: {
    color: t.text,
    fontSize: 12,
    fontWeight: '800',
    flex: 1,
    marginRight: 4,
  },
  playerOvr: {
    color: t.accentText,
    fontSize: 12,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  playerMeta: {
    color: t.textMuted,
    fontSize: 10,
    marginTop: 3,
    fontVariant: ['tabular-nums'],
  },
  scoutCard: {
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.borderSoft,
    borderRadius: 10,
    padding: 12,
    marginBottom: 12,
  },
  scoutHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  scoutTitle: {
    color: t.textBody,
    fontSize: 12,
    fontWeight: '900',
    flex: 1,
    marginRight: 8,
  },
  scoutModeBadge: {
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  scoutModeContender: { backgroundColor: t.successSoft },
  scoutModeBubble: { backgroundColor:t.warningSoft },
  scoutModeRebuilding: { backgroundColor: t.dangerSoft },
  scoutModeText: {
    color: t.text,
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
  scoutSummary: {
    color: t.textMuted,
    fontSize: 11,
    lineHeight: 15,
    marginBottom: 8,
  },
  scoutSection: {
    color: t.textDim,
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 1,
    marginTop: 6,
    marginBottom: 4,
  },
  scoutRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 3,
  },
  scoutName: {
    color: t.textBody,
    fontSize: 12,
    fontWeight: '700',
    flex: 1,
    marginRight: 8,
  },
  scoutMeta: {
    color: t.textMuted,
    fontSize: 10,
    fontVariant: ['tabular-nums'],
  },
});
