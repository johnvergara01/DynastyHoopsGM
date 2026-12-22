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
  buildTradeCounterOffer,
  encumberedPickKeys,
  evaluateDraftPickTradeValue,
  evaluatePickSwapValue,
  evaluateTradeAcceptance,
  getTeamPayroll,
  pickKey,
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
  PickProtection,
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
  /** Pre-select assets on mount (e.g. "Trade for him" or Trade Finder from roster) */
  initialPartnerId?: string;
  initialPartnerPlayerIds?: string[];
  initialUserPlayerIds?: string[];
  initialUserPickIds?: string[];
  initialPartnerPickIds?: string[];
  /** Pick ids that already carry a swap right for the partner (user grants) */
  initialUserPickSwapIds?: string[];
  /** Pick ids that already carry a swap right for the user (partner grants) */
  initialPartnerPickSwapIds?: string[];
  onExecuteTrade: (
    partnerTeamId: string,
    userOutgoingPlayerIds: string[],
    partnerOutgoingPlayerIds: string[],
    userOutgoingPickIds?: string[],
    partnerOutgoingPickIds?: string[],
    pickProtections?: Record<string, PickProtection>,
    pickSwaps?: Record<string, string>
  ) => { ok: boolean; error?: string };
}

/** Draft-time protection choices for an eligible user first-round pick. */
interface PickProtectionDraft {
  range: number | 'lottery' | null;
  /** Protected drafts, 1 to 3 (from the pick's own year). */
  years: number;
  fallback: 'unprotected' | 'second';
}

const PROTECTION_OPTIONS: { label: string; range: PickProtectionDraft['range'] }[] = [
  { label: 'None', range: null },
  { label: 'Top 4', range: 4 },
  { label: 'Top 8', range: 8 },
  { label: 'Top 12', range: 12 },
  { label: 'Lottery', range: 'lottery' },
];
const PROTECTION_YEARS = [1, 2, 3];
const PROTECTION_FALLBACKS: { label: string; value: PickProtectionDraft['fallback'] }[] = [
  { label: 'Then 1st', value: 'unprotected' },
  { label: 'Then 2nd', value: 'second' },
];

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
  initialUserPlayerIds,
  initialUserPickIds,
  initialPartnerPickIds,
  initialUserPickSwapIds,
  initialPartnerPickSwapIds,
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
  const [userSelected, setUserSelected] = useState<string[]>(initialUserPlayerIds ?? []);
  const [partnerSelected, setPartnerSelected] = useState<string[]>(
    initialPartnerPlayerIds ?? []
  );
  const [userSelectedPicks, setUserSelectedPicks] = useState<string[]>(initialUserPickIds ?? []);
  const [partnerSelectedPicks, setPartnerSelectedPicks] = useState<string[]>(
    initialPartnerPickIds ?? []
  );
  // Protection chosen for the user's own selected first-round picks.
  const [userPickProtections, setUserPickProtections] = useState<
    Record<string, PickProtectionDraft>
  >({});
  // User picks whose swap rights go to the partner (the pick stays with the user).
  const [userPickSwaps, setUserPickSwaps] = useState<string[]>(initialUserPickSwapIds ?? []);
  // Partner picks whose swap rights go to the user (the pick stays with the partner).
  const [partnerPickSwaps, setPartnerPickSwaps] = useState<string[]>(
    initialPartnerPickSwapIds ?? []
  );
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

  const formatProtection = (p: PickProtection) => {
    const range = p.lottery ? 'Lottery' : `Top ${p.topN}`;
    const then = p.fallback === 'second' ? '2nd' : 'unprotected';
    return ` (${range} protected thru ${p.throughYear}, then ${then})`;
  };

  const formatPickLabel = (fp: FutureDraftPick) => {
    const via = fp.originalTeamId !== fp.ownerTeamId ? ` (via ${teamAbbr(fp.originalTeamId)})` : '';
    const prot = fp.protection ? formatProtection(fp.protection) : '';
    const sw = fp.swap
      ? ` (swap with ${teamAbbr(fp.swap.holderTeamId)} ${fp.seasonYear} 1st)`
      : '';
    return `${fp.seasonYear} R${fp.round}${via}${prot}${sw}`;
  };

  // A protection can be attached only to the user's own unprotected
  // first-round pick. validateTrade checks the rollover chain and encumbrance.
  const canProtectPick = (fp: FutureDraftPick) =>
    fp.round === 1 &&
    fp.originalTeamId === userTeamId &&
    fp.ownerTeamId === userTeamId &&
    fp.protection === undefined &&
    fp.swap === undefined;

  // Any first-round pick the user owns (own or acquired) can carry swap rights
  // when the partner still owns its own unprotected first in the same draft.
  // Swap rights on a partner pick go the other way: the partner grants, the
  // user holds (the user must still own its own unprotected first).
  const encumbered = useMemo(() => encumberedPickKeys(futurePicks), [futurePicks]);
  const eligibleOwnFirst = (fp: FutureDraftPick, teamId: string) =>
    fp.round === 1 &&
    fp.originalTeamId === teamId &&
    fp.ownerTeamId === teamId &&
    fp.protection === undefined &&
    fp.swap === undefined &&
    !encumbered.has(pickKey(fp.seasonYear, 1, teamId));
  const canSwapPick = (fp: FutureDraftPick) =>
    fp.round === 1 &&
    fp.ownerTeamId === userTeamId &&
    fp.protection === undefined &&
    fp.swap === undefined &&
    !encumbered.has(pickKey(fp.seasonYear, 1, fp.originalTeamId)) &&
    fp.originalTeamId !== activePartnerId &&
    futurePicks.some(
      (p) => p.seasonYear === fp.seasonYear && eligibleOwnFirst(p, activePartnerId)
    );
  const canPartnerSwapPick = (fp: FutureDraftPick) =>
    eligibleOwnFirst(fp, activePartnerId) &&
    futurePicks.some((p) => p.seasonYear === fp.seasonYear && eligibleOwnFirst(p, userTeamId));

  const activeProtections = useMemo(() => {
    const out: Record<string, PickProtection> = {};
    for (const id of userSelectedPicks) {
      const draft = userPickProtections[id];
      if (!draft || draft.range === null) continue;
      const fp = futurePicks.find((p) => p.id === id);
      if (!fp) continue;
      out[id] = {
        ...(draft.range === 'lottery' ? { lottery: true } : { topN: draft.range }),
        throughYear: fp.seasonYear + draft.years - 1,
        fallback: draft.fallback,
      };
    }
    return out;
  }, [userSelectedPicks, userPickProtections, futurePicks]);

  const activeSwaps = useMemo(() => {
    const out: Record<string, string> = {};
    for (const id of userSelectedPicks) {
      if (userPickSwaps.includes(id) && !activeProtections[id]) {
        out[id] = activePartnerId;
      }
    }
    return out;
  }, [userSelectedPicks, userPickSwaps, activeProtections, activePartnerId]);

  const outgoingUserPicks = useMemo(
    () => userSelectedPicks.filter((id) => activeSwaps[id] === undefined),
    [userSelectedPicks, activeSwaps]
  );
  const activePartnerSwaps = useMemo(() => {
    const out: Record<string, string> = {};
    for (const id of partnerSelectedPicks) {
      if (partnerPickSwaps.includes(id)) out[id] = userTeamId;
    }
    return out;
  }, [partnerSelectedPicks, partnerPickSwaps, userTeamId]);
  const outgoingPartnerPicks = useMemo(
    () => partnerSelectedPicks.filter((id) => activePartnerSwaps[id] === undefined),
    [partnerSelectedPicks, activePartnerSwaps]
  );
  const allSwaps = useMemo(
    () => ({ ...activeSwaps, ...activePartnerSwaps }),
    [activeSwaps, activePartnerSwaps]
  );

  const previewPicks = useMemo(
    () =>
      futurePicks.map((fp) => {
        const protection = activeProtections[fp.id];
        if (protection) return { ...fp, protection };
        const swapHolder = activeSwaps[fp.id];
        if (swapHolder) return { ...fp, swap: { holderTeamId: swapHolder } };
        const partnerSwapHolder = activePartnerSwaps[fp.id];
        if (partnerSwapHolder) return { ...fp, swap: { holderTeamId: partnerSwapHolder } };
        return fp;
      }),
    [futurePicks, activeProtections, activeSwaps, activePartnerSwaps]
  );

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

  const setPickProtection = (id: string, patch: Partial<PickProtectionDraft>) => {
    setFeedback(null);
    if (patch.range !== undefined && patch.range !== null) {
      setUserPickSwaps((prev) => prev.filter((item) => item !== id));
    }
    setUserPickProtections((prev) => {
      const current = prev[id] ?? {
        range: null,
        years: 1,
        fallback: 'unprotected' as const,
      };
      const next = { ...current, ...patch };
      const out = { ...prev };
      if (next.range === null) delete out[id];
      else out[id] = next;
      return out;
    });
  };

  const togglePickSwap = (id: string) => {
    setFeedback(null);
    setUserPickSwaps((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
    // A pick cannot carry both a protection and a swap right.
    setUserPickProtections((prev) => {
      const out = { ...prev };
      delete out[id];
      return out;
    });
  };

  const applyCounter = () => {
    if (!counter) return;
    setFeedback(null);
    setUserSelected(counter.userPlayerIds);
    setUserSelectedPicks(counter.userPickIds);
  };

  const togglePartnerPick = (id: string) => {
    setFeedback(null);
    setPartnerSelectedPicks((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const togglePartnerSwap = (id: string) => {
    setFeedback(null);
    setPartnerPickSwaps((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleSelectPartner = (id: string) => {
    setPartnerId(id);
    setPartnerSelected([]);
    setPartnerSelectedPicks([]);
    setUserPickSwaps([]);
    setPartnerPickSwaps([]);
    setFeedback(null);
  };

  const handleSubmitTrade = () => {
    const res = onExecuteTrade(
      activePartnerId,
      userSelected,
      partnerSelected,
      outgoingUserPicks,
      outgoingPartnerPicks,
      activeProtections,
      allSwaps
    );
    if (res.ok) {
      setUserSelected([]);
      setPartnerSelected([]);
      setUserSelectedPicks([]);
      setPartnerSelectedPicks([]);
      setUserPickProtections({});
      setUserPickSwaps([]);
      setPartnerPickSwaps([]);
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
      .filter((fp) => outgoingUserPicks.includes(fp.id))
      .reduce((s, fp) => s + pickValue(fp), 0) +
    Object.keys(activeSwaps).reduce((s, pickId) => {
      const fp = futurePicks.find((x) => x.id === pickId);
      return (
        s +
        (fp ? evaluatePickSwapValue(fp, activePartnerId, previewPicks, teams, seasonYear) : 0)
      );
    }, 0) +
    Object.keys(activePartnerSwaps).reduce((s, pickId) => {
      const fp = futurePicks.find((x) => x.id === pickId);
      return s + (fp ? evaluatePickSwapValue(fp, userTeamId, previewPicks, teams, seasonYear) : 0);
    }, 0);
  const partnerValue =
    partnerRoster
      .filter((p) => partnerSelected.includes(p.id))
      .reduce((s, p) => s + playerTradeValue(p), 0) +
    partnerOwnedPicks
      .filter((fp) => outgoingPartnerPicks.includes(fp.id))
      .reduce((s, fp) => s + pickValue(fp), 0) +
    Object.keys(activePartnerSwaps).reduce((s, pickId) => {
      const fp = futurePicks.find((x) => x.id === pickId);
      return s + (fp ? evaluatePickSwapValue(fp, userTeamId, previewPicks, teams, seasonYear) : 0);
    }, 0);
  const hasOffer = userValue > 0 && partnerValue > 0;
  // Same acceptance function executeTrade uses (shared engine rule): value
  // in/out from the partner's perspective, core/star protection, contracts,
  // age/injury risk, pick timing and team direction.
  const acceptance = useMemo(
    () =>
      evaluateTradeAcceptance(
        activePartnerId,
        userSelected,
        outgoingUserPicks,
        partnerSelected,
        outgoingPartnerPicks,
        players,
        teams,
        previewPicks,
        seasonYear,
        salaryCap,
        undefined,
        allSwaps
      ),
    [
      activePartnerId,
      userSelected,
      outgoingUserPicks,
      partnerSelected,
      outgoingPartnerPicks,
      players,
      teams,
      previewPicks,
      seasonYear,
      salaryCap,
      allSwaps,
    ]
  );
  const partnerReceives = acceptance.incoming;
  const partnerGives = acceptance.outgoing;
  const likelyAccepted = hasOffer && acceptance.accepted;
  const anySelection =
    userSelected.length +
      outgoingUserPicks.length +
      Object.keys(activeSwaps).length +
      Object.keys(activePartnerSwaps).length +
      partnerSelected.length +
      outgoingPartnerPicks.length >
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
        outgoingUserPicks,
        outgoingPartnerPicks,
        salaryCap,
        activeProtections,
        allSwaps
      ),
    [
      userTeamId,
      activePartnerId,
      userSelected,
      partnerSelected,
      players,
      teams,
      futurePicks,
      outgoingUserPicks,
      outgoingPartnerPicks,
      salaryCap,
      activeProtections,
      allSwaps,
    ]
  );
  // A declined offer gets a counter: the cheapest user add-ons that make the
  // partner accept. Null when no simple add-on works (e.g. a core piece ask).
  const counter =
    tradeError || !hasOffer || likelyAccepted
      ? null
      : buildTradeCounterOffer(
          userTeamId,
          activePartnerId,
          userSelected,
          partnerSelected,
          outgoingUserPicks,
          outgoingPartnerPicks,
          players,
          teams,
          previewPicks,
          seasonYear,
          salaryCap
        );
  const canPropose =
    !tradeDeadlinePassed &&
    userSelected.length + outgoingUserPicks.length + Object.keys(activeSwaps).length > 0 &&
    partnerSelected.length +
      outgoingPartnerPicks.length +
      Object.keys(activePartnerSwaps).length >
      0 &&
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
  const offerPickDesc = (
    ids: string[],
    protections?: Record<string, PickProtection>,
    swaps?: Record<string, string>
  ) =>
    ids
      .map((id) => {
        const fp = futurePicks.find((x) => x.id === id);
        if (!fp) return 'pick';
        const prot = protections?.[id] ?? fp.protection;
        return `R${fp.round} '${String(fp.seasonYear).slice(2)}${prot ? formatProtection(prot) : ''}${
          swaps?.[id] ? ' (swap right)' : ''
        }`;
      })
      .join(', ');
  const counterAddLabel = counter
    ? [
        ...counter.addedPlayerIds.map((id) => {
          const p = players.find((x) => x.id === id);
          return p ? `${p.firstName} ${p.lastName}` : 'player';
        }),
        ...counter.addedPickIds.map((id) => {
          const fp = futurePicks.find((x) => x.id === id);
          return fp ? `${fp.seasonYear} R${fp.round}` : 'pick';
        }),
      ].join(' + ')
    : '';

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
            {visibleOffer.cpuPickIds.length > 0
              ? ` + ${offerPickDesc(
                  visibleOffer.cpuPickIds,
                  visibleOffer.pickProtections,
                  visibleOffer.pickSwaps
                )}`
              : ''}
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

      {counter && (
        <View style={[styles.verdictBanner, styles.counterBanner]}>
          <Text style={styles.verdictText}>
            {partnerTeam?.abbreviation ?? 'CPU'} counters: add {counterAddLabel || 'more value'} to the offer.
          </Text>
          <Pressable style={styles.counterBtn} onPress={applyCounter}>
            <Text style={styles.counterBtnText}>Apply Counter</Text>
          </Pressable>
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
            {userOwnedPicks.map((fp) => {
            const selected = userSelectedPicks.includes(fp.id);
            const protectable = canProtectPick(fp);
            const swapOn = userPickSwaps.includes(fp.id);
            const swapable = canSwapPick(fp);
            const protectDraft = userPickProtections[fp.id];
            const chosenRange = protectDraft?.range ?? null;
            const chosenYears = protectDraft?.years ?? 1;
            const chosenFallback = protectDraft?.fallback ?? 'unprotected';
            const displayPick = swapOn
              ? { ...fp, swap: { holderTeamId: activePartnerId } }
              : fp;
            return (
              <View key={fp.id}>
                <Pressable
                  style={[styles.pickCard, selected && styles.pickCardSelected]}
                  onPress={() => toggleUserPick(fp.id)}
                >
                  <Text style={styles.pickName}>{formatPickLabel(displayPick)}</Text>
                  <Text style={styles.pickMeta}>
                    {fp.round === 1 ? '1st Round' : '2nd Round'} · ~{Math.round(pickValue(fp))}
                  </Text>
                </Pressable>
                {selected && (protectable || swapable) && (
                  <View>
                    <View style={styles.protectionRow}>
                      {protectable &&
                        PROTECTION_OPTIONS.filter(
                          (opt) => !(opt.range === 12 && fp.seasonYear >= 2027)
                        ).map((opt) => {
                          const active = chosenRange === opt.range;
                          return (
                            <Pressable
                              key={opt.label}
                              style={[styles.protectionChip, active && styles.protectionChipActive]}
                              onPress={() => setPickProtection(fp.id, { range: opt.range })}
                            >
                              <Text
                                style={[
                                  styles.protectionChipText,
                                  active && styles.protectionChipTextActive,
                                ]}
                              >
                                {opt.label}
                              </Text>
                            </Pressable>
                          );
                        })}
                      {swapable && (
                        <Pressable
                          style={[styles.protectionChip, swapOn && styles.protectionChipActive]}
                          onPress={() => togglePickSwap(fp.id)}
                        >
                          <Text
                            style={[
                              styles.protectionChipText,
                              swapOn && styles.protectionChipTextActive,
                            ]}
                          >
                            Swap rights
                          </Text>
                        </Pressable>
                      )}
                    </View>
                    {chosenRange !== null && (
                      <View style={styles.protectionRow}>
                        {PROTECTION_YEARS.map((years) => {
                          const active = chosenYears === years;
                          return (
                            <Pressable
                              key={years}
                              style={[styles.protectionChip, active && styles.protectionChipActive]}
                              onPress={() => setPickProtection(fp.id, { years })}
                            >
                              <Text
                                style={[
                                  styles.protectionChipText,
                                  active && styles.protectionChipTextActive,
                                ]}
                              >
                                thru {fp.seasonYear + years - 1}
                              </Text>
                            </Pressable>
                          );
                        })}
                        {PROTECTION_FALLBACKS.map((fb) => {
                          const active = chosenFallback === fb.value;
                          return (
                            <Pressable
                              key={fb.value}
                              style={[styles.protectionChip, active && styles.protectionChipActive]}
                              onPress={() => setPickProtection(fp.id, { fallback: fb.value })}
                            >
                              <Text
                                style={[
                                  styles.protectionChipText,
                                  active && styles.protectionChipTextActive,
                                ]}
                              >
                                {fb.label}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    )}
                  </View>
                )}
              </View>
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
            {partnerOwnedPicks.map((fp) => {
            const selected = partnerSelectedPicks.includes(fp.id);
            const partnerSwapOn = partnerPickSwaps.includes(fp.id);
            const partnerSwapable = canPartnerSwapPick(fp);
            const displayPick = partnerSwapOn
              ? { ...fp, swap: { holderTeamId: userTeamId } }
              : fp;
            return (
              <View key={fp.id}>
                <Pressable
                  style={[styles.pickCard, selected && styles.pickCardSelected]}
                  onPress={() => togglePartnerPick(fp.id)}
                >
                  <Text style={styles.pickName}>{formatPickLabel(displayPick)}</Text>
                  <Text style={styles.pickMeta}>
                    {fp.round === 1 ? '1st Round' : '2nd Round'} · ~{Math.round(pickValue(fp))}
                  </Text>
                </Pressable>
                {selected && partnerSwapable && (
                  <View style={styles.protectionRow}>
                    <Pressable
                      style={[styles.protectionChip, partnerSwapOn && styles.protectionChipActive]}
                      onPress={() => togglePartnerSwap(fp.id)}
                    >
                      <Text
                        style={[
                          styles.protectionChipText,
                          partnerSwapOn && styles.protectionChipTextActive,
                        ]}
                      >
                        Ask for swap rights
                      </Text>
                    </Pressable>
                  </View>
                )}
              </View>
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
        <Pressable style={styles.modalOverlay} onPress={() => setPartnerPickerOpen(false)}>
          <Pressable style={styles.modalCard} onPress={() => {}}>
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
          </Pressable>
        </Pressable>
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
    fontSize: 12,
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
    fontSize: 14,
    fontWeight: '800',
  },
  partnerSelectorSub: {
    color: t.textMuted,
    fontSize: 11,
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
    fontSize: 14,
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
    fontSize: 13,
    fontWeight: '800',
  },
  teamPickTextActive: {
    color: t.text,
  },
  teamPickSub: {
    color: t.textDim,
    fontSize: 10,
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
    fontSize: 11,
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
    fontSize: 12,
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
  deadlineBannerText: { color: t.danger, fontSize: 13, fontWeight: '700', textAlign: 'center' },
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
    fontSize: 14,
    fontWeight: '900',
    marginBottom: 4,
  },
  offerTeam: { color: t.text, fontSize: 14, fontWeight: '700', marginBottom: 6 },
  offerLine: { color: t.textBody, fontSize: 13, marginBottom: 3 },
  offerBtnRow: { flexDirection: 'row', gap: 10, marginTop: 10 },
  offerBtn: {
    flex: 1,
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
  },
  offerAccept: { backgroundColor: t.success },
  offerDecline: { backgroundColor: t.border },
  offerBtnText: { color: t.text, fontSize: 14, fontWeight: '800' },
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
  counterBanner: {
    backgroundColor: t.card,
    borderColor: t.brand,
  },
  counterBtn: {
    marginTop: 8,
    backgroundColor: t.brand,
    borderRadius: 8,
    paddingVertical: 8,
    alignItems: 'center',
  },
  counterBtnText: {
    color: t.text,
    fontSize: 13,
    fontWeight: '900',
  },
  protectionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
    marginTop: -2,
    marginBottom: 8,
    paddingHorizontal: 2,
  },
  protectionChip: {
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.border,
    borderRadius: 6,
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  protectionChipActive: {
    backgroundColor: t.accentSoft,
    borderColor: t.accentBorder,
  },
  protectionChipText: {
    color: t.textMuted,
    fontSize: 10,
    fontWeight: '800',
  },
  protectionChipTextActive: {
    color: t.accentText,
  },
  verdictText: {
    color: t.text,
    fontSize: 13,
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
    fontSize: 13,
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
    fontSize: 12,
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
    fontSize: 13,
    fontWeight: '800',
  },
  pickMeta: {
    color: t.textMuted,
    fontSize: 11,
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
    fontSize: 13,
    fontWeight: '800',
    flex: 1,
    marginRight: 4,
  },
  playerOvr: {
    color: t.accentText,
    fontSize: 13,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  playerMeta: {
    color: t.textMuted,
    fontSize: 11,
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
    fontSize: 13,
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
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
  scoutSummary: {
    color: t.textMuted,
    fontSize: 12,
    lineHeight: 15,
    marginBottom: 8,
  },
  scoutSection: {
    color: t.textDim,
    fontSize: 10,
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
    fontSize: 13,
    fontWeight: '700',
    flex: 1,
    marginRight: 8,
  },
  scoutMeta: {
    color: t.textMuted,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
});
