import { useCallback, useMemo, useState } from 'react';
import {
  buildTradeContext,
  buildTradeCounterOffer,
  encumberedPickKeys,
  evaluateDraftPickTradeValue,
  evaluatePickSwapValue,
  evaluateTradeAcceptance,
  getContractCapHit,
  getTeamPayroll,
  pickKey,
  playerTradeValue,
  validateTrade,
} from '../../engine/gmActions';
import { scoutTeam, teamModeOf, type TeamMode } from '../../engine/scouting';
import { evaluateNoTradeConsent } from '../../engine/noTradeClause';
import { isHumanTeam } from '../../engine/teamControl';
import {
  validateThreeTeamTrade,
  type ThreeTeamLeg,
} from '../../engine/threeTeamTrades';
import type { FutureDraftPick, PickProtection, Player } from '../../engine/types';
import { pickNumberSuffix, pickSlotLabel } from '../../utils/pickLabels';
import { useTheme } from '../../theme';
import {
  formatProtection,
  isSwapRightFor,
  protectionDraftFor,
  type PickProtectionDraft,
  type TradeScreenProps,
} from './tradeModel';
import { hapticSelection, hapticSuccess } from '../../app/haptics';
import { makeStyles } from './tradeStyles';
import { buildOfferPrefill, buildThreeTeamPrefill } from './tradePrefill';

/** All Trade screen state, derived values and handlers shared by its JSX panels. */
export function useTradeState({
  teams,
  players,
  futurePicks = [],
  userTeamId,
  salaryCap,
  seasonYear = 2026,
  draftMarket = null,
  lockedPickRightsSeasonYear,
  tradeDeadlinePassed = false,
  isOffseason = false,
  stepienFromYear,
  tradeDeadlineDay,
  currentGameDay,
  pendingOffer = null,
  onRespondToOffer,
  initialPartnerId,
  rememberedPartnerId,
  onRememberPartner,
  initialPartnerPlayerIds,
  initialUserPlayerIds,
  initialUserPickIds,
  initialPartnerPickIds,
  initialUserPickSwapIds,
  initialPartnerPickSwapIds,
  initialPartnerPickProtections,
  initialThreeTeamTrade,
  onExecuteTrade,
  onExecuteThreeTeamTrade,
  pendingCpuTrades = [],
  onWithdrawPendingTrade,
  pendingThreeTeamTrades = [],
  onThreeTeamResponse,
  pendingUserTrades = [],
  onRespondUserTrade,
  onWithdrawUserTrade,
  tradeHistory = [],
}: TradeScreenProps) {
  const { theme, showValuations, showTradeDetails } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const otherTeams = useMemo(
    () => teams.filter((t) => t.id !== userTeamId),
    [teams, userTeamId]
  );
  // Trade partner picker lists franchises alphabetically by city name.
  const sortedOtherTeams = useMemo(
    () =>
      [...otherTeams].sort(
        (a, b) =>
          a.city.toLowerCase().localeCompare(b.city.toLowerCase()) ||
          a.name.toLowerCase().localeCompare(b.name.toLowerCase())
      ),
    [otherTeams]
  );

  // Three-team prefill from a three-team Trade Finder package (built once).
  const [threePrefill] = useState(() =>
    buildThreeTeamPrefill(initialThreeTeamTrade, userTeamId, otherTeams, futurePicks)
  );
  // A pending CPU offer opens in the trade builder with its assets selected.
  const [offerPrefill] = useState(() =>
    buildOfferPrefill(
      pendingOffer,
      userTeamId,
      otherTeams,
      players,
      futurePicks,
      Boolean(initialThreeTeamTrade || initialPartnerId)
    )
  );
  const [partnerId, setPartnerId] = useState<string>(
    threePrefill
      ? initialThreeTeamTrade!.teamIds[1]
      : initialPartnerId && otherTeams.some((t) => t.id === initialPartnerId)
        ? initialPartnerId
        : offerPrefill
          ? offerPrefill.partnerId
          : rememberedPartnerId && otherTeams.some((t) => t.id === rememberedPartnerId)
            ? rememberedPartnerId
            : otherTeams[0]?.id ?? ''
  );
  const [userSelected, setUserSelected] = useState<string[]>(
    threePrefill
      ? threePrefill.userPlayers
      : initialUserPlayerIds ?? offerPrefill?.userPlayers ?? []
  );
  const [partnerSelected, setPartnerSelected] = useState<string[]>(
    threePrefill
      ? threePrefill.partnerPlayers
      : initialPartnerPlayerIds ?? offerPrefill?.partnerPlayers ?? []
  );
  const [userSelectedPicks, setUserSelectedPicks] = useState<string[]>(
    threePrefill
      ? threePrefill.userPicks
      : initialUserPickIds ?? offerPrefill?.userPicks ?? []
  );
  const [partnerSelectedPicks, setPartnerSelectedPicks] = useState<string[]>(
    threePrefill
      ? threePrefill.partnerPicks
      : initialPartnerPickIds ?? offerPrefill?.partnerPicks ?? []
  );
  // Protection chosen for the user's own selected first-round picks.
  const [userPickProtections, setUserPickProtections] = useState<
    Record<string, PickProtectionDraft>
  >(() => offerPrefill?.userProtections ?? {});
  // User picks whose swap rights go to the partner (the pick stays with the user).
  const [userPickSwaps, setUserPickSwaps] = useState<string[]>(
    offerPrefill?.userSwapIds ?? initialUserPickSwapIds ?? []
  );
  // Partner picks whose swap rights go to the user (the pick stays with the partner).
  const [partnerPickSwaps, setPartnerPickSwaps] = useState<string[]>(
    offerPrefill?.partnerSwapIds ?? initialPartnerPickSwapIds ?? []
  );
  // Protection chosen for the partner's own selected first-round picks.
  const [partnerPickProtections, setPartnerPickProtections] = useState<
    Record<string, PickProtectionDraft>
  >(() => {
    if (offerPrefill) return offerPrefill.partnerProtections;
    const out: Record<string, PickProtectionDraft> = {};
    for (const [id, p] of Object.entries(initialPartnerPickProtections ?? {})) {
      const fp = futurePicks.find((x) => x.id === id);
      if (!fp) continue;
      out[id] = protectionDraftFor(p, fp);
    }
    return out;
  });
  const [partnerPickerOpen, setPartnerPickerOpen] = useState(false);
  // Which partner slot the team picker modal is choosing for.
  const [pickerTarget, setPickerTarget] = useState<'partner' | 'third'>('partner');
  // Three-team mode: two partners, a third team's selection, and each selected
  // asset's destination (the other team that receives it).
  const [tradeMode, setTradeMode] = useState<'two' | 'three'>(threePrefill ? 'three' : 'two');
  const [historyOpen, setHistoryOpen] = useState(false);
  const sortedHistory = useMemo(
    () =>
      [...tradeHistory].sort(
        (a, b) => b.seasonYear - a.seasonYear || b.gameDay - a.gameDay
      ),
    [tradeHistory]
  );
  const [thirdPartnerId, setThirdPartnerId] = useState<string>(
    threePrefill ? initialThreeTeamTrade!.teamIds[2] : ''
  );
  const [thirdSelected, setThirdSelected] = useState<string[]>(
    threePrefill ? threePrefill.thirdPlayers : []
  );
  const [thirdSelectedPicks, setThirdSelectedPicks] = useState<string[]>(
    threePrefill ? threePrefill.thirdPicks : []
  );
  const [threeAssetTeam, setThreeAssetTeam] = useState<'user' | 'partner' | 'third'>('user');
  const [threeDest, setThreeDest] = useState<Record<string, string>>(
    threePrefill ? threePrefill.dest : {}
  );
  // Three-team protections (sender's own first-round picks) and swap rights
  // (a selected pick that stays with its owner in exchange for swap rights).
  const [threePickProtections, setThreePickProtections] = useState<
    Record<string, PickProtectionDraft>
  >(threePrefill ? threePrefill.protections : {});
  const [threePickSwaps, setThreePickSwaps] = useState<Record<string, string>>(
    threePrefill ? threePrefill.swaps : {}
  );
  const [scoutOpen, setScoutOpen] = useState(false);
  const [quickViewPlayer, setQuickViewPlayer] = useState<Player | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const activePartnerId = otherTeams.some((t) => t.id === partnerId)
    ? partnerId
    : otherTeams[0]?.id ?? '';

  const userTeam = teams.find((t) => t.id === userTeamId);
  const partnerTeam = teams.find((t) => t.id === activePartnerId);
  // GM-vs-GM offers go to the other player for a yes/no — the CPU acceptance
  // verdict and counter suggestions don't apply, so they're hidden below.
  const partnerIsHuman = isHumanTeam(partnerTeam, userTeamId);

  // Third team for three-team mode: must differ from the user and partner A.
  const thirdCandidates = useMemo(
    () => otherTeams.filter((t) => t.id !== activePartnerId),
    [otherTeams, activePartnerId]
  );
  const activeThirdId = thirdCandidates.some((t) => t.id === thirdPartnerId)
    ? thirdPartnerId
    : thirdCandidates[0]?.id ?? '';
  const thirdTeam = teams.find((t) => t.id === activeThirdId);
  // Team mode is derived from the full roster; compute it once per roster
  // change instead of for every picker row on each render.
  const teamModes = useMemo(() => {
    const modes = new Map<string, TeamMode>();
    for (const t of teams) {
      modes.set(t.id, teamModeOf(t, players, { salaryCap, futurePicks }));
    }
    return modes;
  }, [teams, players, salaryCap, futurePicks]);
  const thirdRoster = useMemo(
    () =>
      players
        .filter((p) => p.teamId === activeThirdId)
        .sort((a, b) => b.ratings.overall - a.ratings.overall),
    [players, activeThirdId]
  );
  // Picks with a swap right cannot be traded by their owner, but the team
  // holding the swap right can trade the right itself.
  const thirdOwnedPicks = useMemo(
    () =>
      futurePicks
        .filter(
          (fp) =>
            (fp.ownerTeamId === activeThirdId && fp.swap === undefined) ||
            isSwapRightFor(fp, activeThirdId)
        )
        .sort((a, b) => a.seasonYear - b.seasonYear || a.round - b.round),
    [futurePicks, activeThirdId]
  );
  const scout = useMemo(
    () => scoutTeam(activePartnerId, teams, players, { salaryCap, futurePicks }),
    [activePartnerId, teams, players, salaryCap, futurePicks]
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
        .filter(
          (fp) =>
            (fp.ownerTeamId === userTeamId && fp.swap === undefined) ||
            isSwapRightFor(fp, userTeamId)
        )
        .sort((a, b) => a.seasonYear - b.seasonYear || a.round - b.round),
    [futurePicks, userTeamId]
  );

  const partnerOwnedPicks = useMemo(
    () =>
      futurePicks
        .filter(
          (fp) =>
            (fp.ownerTeamId === activePartnerId && fp.swap === undefined) ||
            isSwapRightFor(fp, activePartnerId)
        )
        .sort((a, b) => a.seasonYear - b.seasonYear || a.round - b.round),
    [futurePicks, activePartnerId]
  );

  const teamAbbr = (id: string) => teams.find((t) => t.id === id)?.abbreviation ?? '???';

  const formatPickLabel = (fp: FutureDraftPick) => {
    const via = fp.originalTeamId !== fp.ownerTeamId ? ` (via ${teamAbbr(fp.originalTeamId)})` : '';
    const prot = fp.protection ? formatProtection(fp.protection) : '';
    const sw = fp.swap
      ? ` (swap with ${teamAbbr(fp.swap.holderTeamId)} ${fp.seasonYear} 1st)`
      : '';
    return `${pickSlotLabel(fp, draftMarket)}${via}${prot}${sw}`;
  };
  const formatSwapRightLabel = (fp: FutureDraftPick) =>
    `${fp.seasonYear} R1${pickNumberSuffix(fp, draftMarket)} swap right (${teamAbbr(fp.originalTeamId)} pick)`;

  // A protection can be attached only to the user's own unprotected
  // first-round pick. validateTrade checks the rollover chain and encumbrance.
  const canProtectPick = (fp: FutureDraftPick) =>
    fp.seasonYear !== lockedPickRightsSeasonYear &&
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
    fp.seasonYear !== lockedPickRightsSeasonYear &&
    fp.round === 1 &&
    fp.originalTeamId === teamId &&
    fp.ownerTeamId === teamId &&
    fp.protection === undefined &&
    fp.swap === undefined &&
    !encumbered.has(pickKey(fp.seasonYear, 1, teamId));
  const canSwapPick = (fp: FutureDraftPick) =>
    fp.seasonYear !== lockedPickRightsSeasonYear &&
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
      if (!fp || fp.seasonYear === lockedPickRightsSeasonYear) continue;
      out[id] = {
        ...(draft.range === 'lottery' ? { lottery: true } : { topN: draft.range }),
        throughYear: fp.seasonYear + draft.years - 1,
        fallback: draft.fallback,
      };
    }
    // The partner can also protect its own first-round picks it sends.
    for (const id of partnerSelectedPicks) {
      const draft = partnerPickProtections[id];
      if (!draft || draft.range === null) continue;
      const fp = futurePicks.find((p) => p.id === id);
      if (!fp || fp.seasonYear === lockedPickRightsSeasonYear) continue;
      out[id] = {
        ...(draft.range === 'lottery' ? { lottery: true } : { topN: draft.range }),
        throughYear: fp.seasonYear + draft.years - 1,
        fallback: draft.fallback,
      };
    }
    return out;
  }, [
    userSelectedPicks,
    userPickProtections,
    partnerSelectedPicks,
    partnerPickProtections,
    futurePicks,
    lockedPickRightsSeasonYear,
  ]);

  const activeSwaps = useMemo(() => {
    const out: Record<string, string> = {};
    for (const id of userSelectedPicks) {
      const fp = futurePicks.find((p) => p.id === id);
      if (fp?.seasonYear === lockedPickRightsSeasonYear) continue;
      if (userPickSwaps.includes(id) && !activeProtections[id]) {
        out[id] = activePartnerId;
      }
    }
    return out;
  }, [userSelectedPicks, userPickSwaps, activeProtections, activePartnerId, futurePicks, lockedPickRightsSeasonYear]);

  const outgoingUserPicks = useMemo(
    () => userSelectedPicks.filter((id) => activeSwaps[id] === undefined),
    [userSelectedPicks, activeSwaps]
  );
  const activePartnerSwaps = useMemo(() => {
    const out: Record<string, string> = {};
    for (const id of partnerSelectedPicks) {
      const fp = futurePicks.find((p) => p.id === id);
      if (fp?.seasonYear === lockedPickRightsSeasonYear) continue;
      if (partnerPickSwaps.includes(id) && !activeProtections[id]) out[id] = userTeamId;
    }
    return out;
  }, [partnerSelectedPicks, partnerPickSwaps, activeProtections, userTeamId, futurePicks, lockedPickRightsSeasonYear]);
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

  // Shared trade context for the acceptance check below (built once per preview).
  const tradeCtx = useMemo(
    () => buildTradeContext(teams, players, previewPicks, seasonYear, salaryCap, draftMarket),
    [teams, players, previewPicks, seasonYear, salaryCap, draftMarket]
  );

  // Match the trade engine's cap math: over-36 deals count for less than the
  // nominal annual salary.
  const userOutgoingSalary = userRoster
    .filter((p) => userSelected.includes(p.id))
    .reduce((sum, p) => sum + getContractCapHit(p.contract), 0);

  const partnerOutgoingSalary = partnerRoster
    .filter((p) => partnerSelected.includes(p.id))
    .reduce((sum, p) => sum + getContractCapHit(p.contract), 0);

  const toggleUserPlayer = (id: string) => {
    hapticSelection();
    setFeedback(null);
    setUserSelected((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const togglePartnerPlayer = (id: string) => {
    hapticSelection();
    setFeedback(null);
    setPartnerSelected((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleUserPick = (id: string) => {
    hapticSelection();
    setFeedback(null);
    const pick = futurePicks.find((fp) => fp.id === id);
    const heldSwap = pick !== undefined && isSwapRightFor(pick, userTeamId);
    setUserSelectedPicks((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
    // A swap right held by the user is traded as a swap right (the pick stays).
    if (heldSwap) {
      setUserPickSwaps((prev) =>
        prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
      );
    }
  };

  const setPickProtection = (id: string, patch: Partial<PickProtectionDraft>) => {
    hapticSelection();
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
    hapticSelection();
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

  const togglePartnerPick = (id: string) => {
    hapticSelection();
    setFeedback(null);
    const pick = futurePicks.find((fp) => fp.id === id);
    const heldSwap = pick !== undefined && isSwapRightFor(pick, activePartnerId);
    setPartnerSelectedPicks((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
    // A swap right held by the partner is traded as a swap right (the pick stays).
    if (heldSwap) {
      setPartnerPickSwaps((prev) =>
        prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
      );
    }
  };

  const togglePartnerSwap = (id: string) => {
    hapticSelection();
    setFeedback(null);
    setPartnerPickSwaps((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
    // A pick cannot carry both a protection and a swap right.
    setPartnerPickProtections((prev) => {
      const out = { ...prev };
      delete out[id];
      return out;
    });
  };

  const setPartnerPickProtection = (id: string, patch: Partial<PickProtectionDraft>) => {
    hapticSelection();
    setFeedback(null);
    if (patch.range !== undefined && patch.range !== null) {
      setPartnerPickSwaps((prev) => prev.filter((item) => item !== id));
    }
    setPartnerPickProtections((prev) => {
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

  const handleSelectPartner = (id: string) => {
    hapticSelection();
    setPartnerId(id);
    onRememberPartner?.(id);
    // A team cannot be both partners: drop the third team if it collides.
    if (id === thirdPartnerId) setThirdPartnerId('');
    setPartnerSelected([]);
    setPartnerSelectedPicks([]);
    setUserPickSwaps([]);
    setPartnerPickSwaps([]);
    setPartnerPickProtections({});
    setThirdSelected([]);
    setThirdSelectedPicks([]);
    setThreeDest({});
    setThreePickProtections({});
    setThreePickSwaps({});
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
      hapticSuccess();
      setUserSelected([]);
      setPartnerSelected([]);
      setUserSelectedPicks([]);
      setPartnerSelectedPicks([]);
      setUserPickProtections({});
      setUserPickSwaps([]);
      setPartnerPickSwaps([]);
      setPartnerPickProtections({});
      setFeedback({
        type: 'ok',
        text:
          res.message ??
          (res.queued
            ? 'Trade submitted — the CPU answers at the start of the next day.'
            : 'Trade completed! Rosters and draft picks updated.'),
      });
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Trade rejected.' });
    }
  };

  const userPayroll = useMemo(
    () => getTeamPayroll(userTeamId, players, teams),
    [userTeamId, players, teams]
  );
  const partnerPayroll = useMemo(
    () => getTeamPayroll(activePartnerId, players, teams),
    [activePartnerId, players, teams]
  );

  // Estimated package values using the same math as the CPU acceptance check
  const pickValue = useCallback(
    (fp: FutureDraftPick) =>
      evaluateDraftPickTradeValue(fp, teams, seasonYear, undefined, undefined, draftMarket),
    [teams, seasonYear, draftMarket]
  );
  const previewPickById = useMemo(
    () => new Map(previewPicks.map((fp) => [fp.id, fp])),
    [previewPicks]
  );
  const futurePickById = useMemo(
    () => new Map(futurePicks.map((fp) => [fp.id, fp])),
    [futurePicks]
  );
  const userValue = useMemo(() => {
    const selected = new Set(userSelected);
    const pickIds = new Set(outgoingUserPicks);
    return (
      userRoster
        .filter((p) => selected.has(p.id))
        .reduce((s, p) => s + playerTradeValue(p), 0) +
      userOwnedPicks
        .filter((fp) => pickIds.has(fp.id))
        .reduce((s, fp) => s + pickValue(previewPickById.get(fp.id) ?? fp), 0) +
      Object.keys(activeSwaps).reduce((s, pickId) => {
        const fp = futurePickById.get(pickId);
        return (
          s +
          (fp ? evaluatePickSwapValue(fp, activePartnerId, previewPicks, teams, seasonYear, undefined, draftMarket) : 0)
        );
      }, 0) +
      Object.keys(activePartnerSwaps).reduce((s, pickId) => {
        const fp = futurePickById.get(pickId);
        return s + (fp ? evaluatePickSwapValue(fp, userTeamId, previewPicks, teams, seasonYear, undefined, draftMarket) : 0);
      }, 0)
    );
  }, [
    userRoster,
    userSelected,
    userOwnedPicks,
    outgoingUserPicks,
    pickValue,
    previewPickById,
    futurePickById,
    activeSwaps,
    activePartnerSwaps,
    activePartnerId,
    previewPicks,
    teams,
    seasonYear,
    userTeamId,
    draftMarket,
  ]);
  const partnerValue = useMemo(() => {
    const selected = new Set(partnerSelected);
    const pickIds = new Set(outgoingPartnerPicks);
    return (
      partnerRoster
        .filter((p) => selected.has(p.id))
        .reduce((s, p) => s + playerTradeValue(p), 0) +
      partnerOwnedPicks
        .filter((fp) => pickIds.has(fp.id))
        .reduce((s, fp) => s + pickValue(previewPickById.get(fp.id) ?? fp), 0) +
      Object.keys(activePartnerSwaps).reduce((s, pickId) => {
        const fp = futurePickById.get(pickId);
        return s + (fp ? evaluatePickSwapValue(fp, userTeamId, previewPicks, teams, seasonYear, undefined, draftMarket) : 0);
      }, 0)
    );
  }, [
    partnerRoster,
    partnerSelected,
    partnerOwnedPicks,
    outgoingPartnerPicks,
    pickValue,
    previewPickById,
    futurePickById,
    activePartnerSwaps,
    previewPicks,
    teams,
    seasonYear,
    userTeamId,
    draftMarket,
  ]);
  const hasOffer = userValue > 0 && partnerValue > 0;
  // Acceptance valuation keeps the pre-trade swap holders so a traded swap
  // right counts as outgoing value for the team that gives it up.
  const acceptancePicks = useMemo(
    () =>
      futurePicks.map((fp) => {
        const protection = activeProtections[fp.id];
        return protection ? { ...fp, protection } : fp;
      }),
    [futurePicks, activeProtections]
  );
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
        acceptancePicks,
        seasonYear,
        salaryCap,
        tradeCtx,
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
      acceptancePicks,
      seasonYear,
      salaryCap,
      tradeCtx,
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
        allSwaps,
        undefined,
        isOffseason,
        stepienFromYear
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
      isOffseason,
      stepienFromYear,
    ]
  );
  // No-trade clause preview: how each NTC player feels about his destination.
  const ntcNotes = useMemo(() => {
    const notes: { name: string; approved: boolean; reason: string }[] = [];
    for (const id of userSelected) {
      const p = players.find((x) => x.id === id);
      if (!p?.contract.noTrade) continue;
      const c = evaluateNoTradeConsent(p, userTeamId, activePartnerId, teams, players);
      if (c) notes.push({ name: `${p.firstName} ${p.lastName}`, ...c });
    }
    for (const id of partnerSelected) {
      const p = players.find((x) => x.id === id);
      if (!p?.contract.noTrade) continue;
      const c = evaluateNoTradeConsent(p, activePartnerId, userTeamId, teams, players);
      if (c) notes.push({ name: `${p.firstName} ${p.lastName}`, ...c });
    }
    return notes;
  }, [
    userSelected,
    partnerSelected,
    players,
    teams,
    userTeamId,
    activePartnerId,
  ]);
  // A declined offer gets a counter: the cheapest user add-ons that make the
  // partner accept. Null when no simple add-on works (e.g. a core piece ask).
  const counter = useMemo(
    () =>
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
            salaryCap,
            draftMarket,
            isOffseason,
            stepienFromYear
          ),
    [
      tradeError,
      hasOffer,
      likelyAccepted,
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
      salaryCap,
      draftMarket,
      isOffseason,
      stepienFromYear,
    ]
  );
  const applyCounter = () => {
    if (!counter) return;
    hapticSelection();
    setFeedback(null);
    setUserSelected(counter.userPlayerIds);
    setUserSelectedPicks(counter.userPickIds);
  };
  const canPropose =
    !tradeDeadlinePassed &&
    userSelected.length + outgoingUserPicks.length + Object.keys(activeSwaps).length > 0 &&
    partnerSelected.length +
      outgoingPartnerPicks.length +
      Object.keys(activePartnerSwaps).length >
      0 &&
    !tradeError;

  // ---- Three-team mode -----------------------------------------------------
  const threeTeamsValid =
    Boolean(activePartnerId && activeThirdId) &&
    activePartnerId !== activeThirdId &&
    activePartnerId !== userTeamId &&
    activeThirdId !== userTeamId;
  const threeTeamIds = useMemo<[string, string, string]>(
    () => [userTeamId, activePartnerId, activeThirdId],
    [userTeamId, activePartnerId, activeThirdId]
  );
  // The other two teams an asset from `fromTeamId` can go to.
  const threeDestinations = (fromTeamId: string) =>
    threeTeamIds.filter((id) => id !== fromTeamId && id !== '');
  const destFor = (id: string, fromTeamId: string): string => {
    const others = threeDestinations(fromTeamId);
    const chosen = threeDest[id];
    return chosen && others.includes(chosen) ? chosen : others[0] ?? '';
  };
  const setDest = (id: string, toTeamId: string) => {
    hapticSelection();
    setFeedback(null);
    setThreeDest((prev) => ({ ...prev, [id]: toTeamId }));
  };
  // Teams that can receive swap rights on a pick that stays with its owner:
  // both must be in the deal and own an unprotected first in the same draft.
  const threeSwapHoldersFor = (fp: FutureDraftPick, ownerTeamId: string): string[] => {
    if (fp.seasonYear === lockedPickRightsSeasonYear) return [];
    if (fp.round !== 1 || fp.protection !== undefined || fp.swap !== undefined) return [];
    if (fp.ownerTeamId !== ownerTeamId) return [];
    if (encumbered.has(pickKey(fp.seasonYear, 1, fp.originalTeamId))) return [];
    return threeTeamIds.filter(
      (id) =>
        id !== '' &&
        id !== ownerTeamId &&
        futurePicks.some((own) => own.seasonYear === fp.seasonYear && eligibleOwnFirst(own, id))
    );
  };
  const threeSelectedPicksAll = useMemo(
    () => [...userSelectedPicks, ...partnerSelectedPicks, ...thirdSelectedPicks],
    [userSelectedPicks, partnerSelectedPicks, thirdSelectedPicks]
  );
  const threeActiveProtections = useMemo(() => {
    const out: Record<string, PickProtection> = {};
    for (const id of threeSelectedPicksAll) {
      const draft = threePickProtections[id];
      if (!draft || draft.range === null) continue;
      const fp = futurePicks.find((p) => p.id === id);
      if (!fp || fp.seasonYear === lockedPickRightsSeasonYear) continue;
      out[id] = {
        ...(draft.range === 'lottery' ? { lottery: true } : { topN: draft.range }),
        throughYear: fp.seasonYear + draft.years - 1,
        fallback: draft.fallback,
      };
    }
    return out;
  }, [threeSelectedPicksAll, threePickProtections, futurePicks, lockedPickRightsSeasonYear]);
  const threeActiveSwaps = useMemo(() => {
    const out: Record<string, string> = {};
    for (const id of threeSelectedPicksAll) {
      // A swap right held by the selecting team is sent to the chosen team.
      const fp = futurePicks.find((p) => p.id === id);
      if (fp?.seasonYear === lockedPickRightsSeasonYear) continue;
      if (fp?.swap) {
        const sender = fp.swap.holderTeamId;
        const others = threeTeamIds.filter((tid) => tid !== sender && tid !== '');
        const chosen = threeDest[id];
        const dest = chosen && others.includes(chosen) ? chosen : others[0];
        if (dest && threeTeamIds.includes(sender) && dest !== sender) out[id] = dest;
        continue;
      }
      const holder = threePickSwaps[id];
      if (holder && !threeActiveProtections[id]) out[id] = holder;
    }
    return out;
  }, [
    threeSelectedPicksAll,
    threePickSwaps,
    threeActiveProtections,
    futurePicks,
    threeTeamIds,
    threeDest,
    lockedPickRightsSeasonYear,
  ]);
  // Swap picks stay with their owner: they are not sent in the deal.
  const outgoingUserPicksThree = useMemo(
    () => userSelectedPicks.filter((id) => !threeActiveSwaps[id]),
    [userSelectedPicks, threeActiveSwaps]
  );
  const outgoingPartnerPicksThree = useMemo(
    () => partnerSelectedPicks.filter((id) => !threeActiveSwaps[id]),
    [partnerSelectedPicks, threeActiveSwaps]
  );
  const outgoingThirdPicksThree = useMemo(
    () => thirdSelectedPicks.filter((id) => !threeActiveSwaps[id]),
    [thirdSelectedPicks, threeActiveSwaps]
  );
  const threePreviewPicks = useMemo(
    () =>
      futurePicks.map((fp) => {
        const protection = threeActiveProtections[fp.id];
        if (protection) return { ...fp, protection };
        const swapHolder = threeActiveSwaps[fp.id];
        if (swapHolder) return { ...fp, swap: { holderTeamId: swapHolder } };
        return fp;
      }),
    [futurePicks, threeActiveProtections, threeActiveSwaps]
  );
  const threeAcceptancePicks = useMemo(
    () =>
      futurePicks.map((fp) => {
        const protection = threeActiveProtections[fp.id];
        return protection ? { ...fp, protection } : fp;
      }),
    [futurePicks, threeActiveProtections]
  );
  const threeTradeCtx = useMemo(
    () => buildTradeContext(teams, players, threePreviewPicks, seasonYear, salaryCap, draftMarket),
    [teams, players, threePreviewPicks, seasonYear, salaryCap, draftMarket]
  );
  const threeLegs = useMemo<ThreeTeamLeg[]>(() => {
    if (!threeTeamsValid) return [];
    const sources = [
      { teamId: userTeamId, playerIds: userSelected, pickIds: outgoingUserPicksThree },
      { teamId: activePartnerId, playerIds: partnerSelected, pickIds: outgoingPartnerPicksThree },
      { teamId: activeThirdId, playerIds: thirdSelected, pickIds: outgoingThirdPicksThree },
    ];
    const legs = new Map<string, ThreeTeamLeg>();
    for (const src of sources) {
      const others = threeTeamIds.filter((id) => id !== src.teamId);
      const add = (kind: 'player' | 'pick', id: string) => {
        const chosen = threeDest[id];
        const dest = chosen && others.includes(chosen) ? chosen : others[0];
        const key = `${src.teamId}>${dest}`;
        let leg = legs.get(key);
        if (!leg) {
          leg = { fromTeamId: src.teamId, toTeamId: dest, playerIds: [], pickIds: [] };
          legs.set(key, leg);
        }
        if (kind === 'player') leg.playerIds.push(id);
        else leg.pickIds.push(id);
      };
      for (const id of src.playerIds) add('player', id);
      for (const id of src.pickIds) add('pick', id);
    }
    return Array.from(legs.values());
  }, [
    threeTeamsValid,
    threeTeamIds,
    userTeamId,
    activePartnerId,
    activeThirdId,
    userSelected,
    outgoingUserPicksThree,
    partnerSelected,
    outgoingPartnerPicksThree,
    thirdSelected,
    outgoingThirdPicksThree,
    threeDest,
  ]);
  const threeHasAny =
    userSelected.length +
      userSelectedPicks.length +
      partnerSelected.length +
      partnerSelectedPicks.length +
      thirdSelected.length +
      thirdSelectedPicks.length >
    0;
  const threeError = useMemo(() => {
    if (!threeTeamsValid || !threeHasAny) return null;
    return validateThreeTeamTrade(
      {
        teamIds: threeTeamIds,
        legs: threeLegs,
        ...(Object.keys(threeActiveProtections).length > 0
          ? { pickProtections: threeActiveProtections }
          : {}),
        ...(Object.keys(threeActiveSwaps).length > 0 ? { pickSwaps: threeActiveSwaps } : {}),
      },
      players,
      teams,
      futurePicks,
      salaryCap,
      undefined,
      isOffseason,
      stepienFromYear
    );
  }, [
    threeTeamsValid,
    threeHasAny,
    threeTeamIds,
    threeLegs,
    threeActiveProtections,
    threeActiveSwaps,
    players,
    teams,
    futurePicks,
    salaryCap,
    isOffseason,
    stepienFromYear,
  ]);
  // Acceptance verdicts for the two CPU partners (the shared engine rule).
  const threeVerdicts = useMemo(() => {
    if (!threeTeamsValid || !threeHasAny) return [];
    const out: {
      teamId: string;
      accepted: boolean;
      reasons: string[];
      received: number;
      sent: number;
    }[] = [];
    for (const teamId of [activePartnerId, activeThirdId]) {
      const team = teams.find((t) => t.id === teamId);
      if (!team || (team.ownerUserId && !team.cpuAutopilot)) continue;
      const incomingPlayers = threeLegs
        .filter((l) => l.toTeamId === teamId)
        .flatMap((l) => l.playerIds);
      const incomingPicks = threeLegs
        .filter((l) => l.toTeamId === teamId)
        .flatMap((l) => l.pickIds);
      const outgoingPlayers = threeLegs
        .filter((l) => l.fromTeamId === teamId)
        .flatMap((l) => l.playerIds);
      const outgoingPicks = threeLegs
        .filter((l) => l.fromTeamId === teamId)
        .flatMap((l) => l.pickIds);
      const acc = evaluateTradeAcceptance(
        teamId,
        incomingPlayers,
        incomingPicks,
        outgoingPlayers,
        outgoingPicks,
        players,
        teams,
        threeAcceptancePicks,
        seasonYear,
        salaryCap,
        threeTradeCtx,
        threeActiveSwaps
      );
      out.push({
        teamId,
        accepted: acc.accepted,
        reasons: acc.reasons,
        received: acc.incoming,
        sent: acc.outgoing,
      });
    }
    return out;
  }, [
    threeTeamsValid,
    threeHasAny,
    activePartnerId,
    activeThirdId,
    threeLegs,
    teams,
    players,
    threeAcceptancePicks,
    seasonYear,
    salaryCap,
    threeTradeCtx,
    threeActiveSwaps,
  ]);
  const canProposeThree =
    !tradeDeadlinePassed &&
    threeTeamsValid &&
    threeHasAny &&
    !threeError &&
    threeVerdicts.every((v) => v.accepted);

  const toggleThirdPlayer = (id: string) => {
    hapticSelection();
    setFeedback(null);
    setThreeDest((prev) => {
      const out = { ...prev };
      delete out[id];
      return out;
    });
    setThirdSelected((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };
  const toggleThirdPick = (id: string) => {
    hapticSelection();
    setFeedback(null);
    setThreeDest((prev) => {
      const out = { ...prev };
      delete out[id];
      return out;
    });
    setThirdSelectedPicks((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };
  const handleSelectThirdPartner = (id: string) => {
    hapticSelection();
    setThirdPartnerId(id);
    setThirdSelected([]);
    setThirdSelectedPicks([]);
    setThreeDest({});
    setThreePickProtections({});
    setThreePickSwaps({});
    setFeedback(null);
  };
  const setThreePickProtection = (id: string, patch: Partial<PickProtectionDraft>) => {
    hapticSelection();
    setFeedback(null);
    if (patch.range !== undefined && patch.range !== null) {
      setThreePickSwaps((prev) => {
        if (!(id in prev)) return prev;
        const out = { ...prev };
        delete out[id];
        return out;
      });
    }
    setThreePickProtections((prev) => {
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
  const toggleThreePickSwap = (id: string, holderId: string) => {
    hapticSelection();
    setFeedback(null);
    setThreePickSwaps((prev) => {
      const out = { ...prev };
      if (out[id] === holderId) delete out[id];
      else out[id] = holderId;
      return out;
    });
    // A pick cannot carry both a protection and a swap right.
    setThreePickProtections((prev) => {
      if (!(id in prev)) return prev;
      const out = { ...prev };
      delete out[id];
      return out;
    });
  };
  const switchTradeMode = (mode: 'two' | 'three') => {
    if (mode === tradeMode) return;
    hapticSelection();
    setTradeMode(mode);
    setUserSelected([]);
    setPartnerSelected([]);
    setThirdSelected([]);
    setUserSelectedPicks([]);
    setPartnerSelectedPicks([]);
    setThirdSelectedPicks([]);
    setUserPickProtections({});
    setUserPickSwaps([]);
    setPartnerPickSwaps([]);
    setPartnerPickProtections({});
    setThreeDest({});
    setThreePickProtections({});
    setThreePickSwaps({});
    setFeedback(null);
  };
  const handleSubmitThreeTeamTrade = () => {
    if (!onExecuteThreeTeamTrade) return;
    const res = onExecuteThreeTeamTrade({
      teamIds: threeTeamIds,
      legs: threeLegs,
      ...(Object.keys(threeActiveProtections).length > 0
        ? { pickProtections: threeActiveProtections }
        : {}),
      ...(Object.keys(threeActiveSwaps).length > 0 ? { pickSwaps: threeActiveSwaps } : {}),
    });
    if (res.ok) {
      hapticSuccess();
      setUserSelected([]);
      setPartnerSelected([]);
      setThirdSelected([]);
      setUserSelectedPicks([]);
      setPartnerSelectedPicks([]);
      setThirdSelectedPicks([]);
      setThreeDest({});
      setThreePickProtections({});
      setThreePickSwaps({});
      setFeedback({
        type: 'ok',
        text: res.queued ? 'Three-team proposal queued for the next league tick.' : 'Three-team trade completed! Rosters and draft picks updated.',
      });
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Trade rejected.' });
    }
  };
  // Names for one three-team leg line.
  const threeLegLabel = (leg: ThreeTeamLeg): string => {
    const names = [
      ...leg.playerIds.map((id) => {
        const p = players.find((x) => x.id === id);
        return p ? `${p.firstName} ${p.lastName}` : id;
      }),
      ...leg.pickIds.map((id) => {
        const fp = threePreviewPicks.find((x) => x.id === id);
        return fp ? formatPickLabel(fp) : 'pick';
      }),
    ];
    return names.join(', ');
  };
  const threeActiveSelectionCount = (slot: 'user' | 'partner' | 'third'): number => {
    if (slot === 'user') return userSelected.length + userSelectedPicks.length;
    if (slot === 'partner') return partnerSelected.length + partnerSelectedPicks.length;
    return thirdSelected.length + thirdSelectedPicks.length;
  };
  const canSubmitTrade = tradeMode === 'two' ? canPropose : canProposeThree;

  // This GM's queued offers to CPU teams (cloud/multiplayer leagues).
  const myPendingTrades = pendingCpuTrades.filter((t) => t.fromTeamId === userTeamId);
  const incomingUserTrades = pendingUserTrades.filter((t) => t.toTeamId === userTeamId);
  const outgoingUserTrades = pendingUserTrades.filter((t) => t.fromTeamId === userTeamId);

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
        return `R${fp.round} '${String(fp.seasonYear).slice(2)}${pickNumberSuffix(
          fp,
          draftMarket
        )}${prot ? formatProtection(prot) : ''}${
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
          return fp ? pickSlotLabel(fp, draftMarket) : 'pick';
        }),
      ].join(' + ')
    : '';

  const deadlineDaysLeft =
    tradeDeadlineDay !== undefined && currentGameDay !== undefined && !tradeDeadlinePassed
      ? tradeDeadlineDay - currentGameDay
      : null;
  const deadlineSoon = deadlineDaysLeft !== null && deadlineDaysLeft <= 3;
  // Only show the countdown banner inside the final 30 game days.
  const deadlineCountdownVisible =
    deadlineDaysLeft !== null && deadlineDaysLeft <= 30 && !tradeDeadlinePassed;

  return {
    theme,
    showValuations,
    showTradeDetails,
    styles,
    otherTeams,
    sortedOtherTeams,
    threePrefill,
    offerPrefill,
    partnerId,
    setPartnerId,
    userSelected,
    setUserSelected,
    partnerSelected,
    setPartnerSelected,
    userSelectedPicks,
    setUserSelectedPicks,
    partnerSelectedPicks,
    setPartnerSelectedPicks,
    userPickProtections,
    setUserPickProtections,
    userPickSwaps,
    setUserPickSwaps,
    partnerPickSwaps,
    setPartnerPickSwaps,
    partnerPickProtections,
    setPartnerPickProtections,
    partnerPickerOpen,
    setPartnerPickerOpen,
    pickerTarget,
    setPickerTarget,
    tradeMode,
    setTradeMode,
    historyOpen,
    setHistoryOpen,
    sortedHistory,
    thirdPartnerId,
    setThirdPartnerId,
    thirdSelected,
    setThirdSelected,
    thirdSelectedPicks,
    setThirdSelectedPicks,
    threeAssetTeam,
    setThreeAssetTeam,
    threeDest,
    setThreeDest,
    threePickProtections,
    setThreePickProtections,
    threePickSwaps,
    setThreePickSwaps,
    scoutOpen,
    setScoutOpen,
    quickViewPlayer,
    setQuickViewPlayer,
    feedback,
    setFeedback,
    activePartnerId,
    userTeam,
    partnerTeam,
    partnerIsHuman,
    thirdCandidates,
    activeThirdId,
    thirdTeam,
    teamModes,
    thirdRoster,
    thirdOwnedPicks,
    scout,
    userRoster,
    partnerRoster,
    userOwnedPicks,
    partnerOwnedPicks,
    teamAbbr,
    formatPickLabel,
    formatSwapRightLabel,
    canProtectPick,
    encumbered,
    eligibleOwnFirst,
    canSwapPick,
    canPartnerSwapPick,
    activeProtections,
    activeSwaps,
    outgoingUserPicks,
    activePartnerSwaps,
    outgoingPartnerPicks,
    allSwaps,
    previewPicks,
    tradeCtx,
    userOutgoingSalary,
    partnerOutgoingSalary,
    toggleUserPlayer,
    togglePartnerPlayer,
    toggleUserPick,
    setPickProtection,
    togglePickSwap,
    togglePartnerPick,
    togglePartnerSwap,
    setPartnerPickProtection,
    handleSelectPartner,
    handleSubmitTrade,
    userPayroll,
    partnerPayroll,
    pickValue,
    previewPickById,
    futurePickById,
    userValue,
    partnerValue,
    hasOffer,
    acceptancePicks,
    acceptance,
    partnerReceives,
    partnerGives,
    likelyAccepted,
    anySelection,
    tradeError,
    ntcNotes,
    counter,
    applyCounter,
    canPropose,
    threeTeamsValid,
    threeTeamIds,
    threeDestinations,
    destFor,
    setDest,
    threeSwapHoldersFor,
    threeSelectedPicksAll,
    threeActiveProtections,
    threeActiveSwaps,
    outgoingUserPicksThree,
    outgoingPartnerPicksThree,
    outgoingThirdPicksThree,
    threePreviewPicks,
    threeAcceptancePicks,
    threeTradeCtx,
    threeLegs,
    threeHasAny,
    threeError,
    threeVerdicts,
    canProposeThree,
    toggleThirdPlayer,
    toggleThirdPick,
    handleSelectThirdPartner,
    setThreePickProtection,
    toggleThreePickSwap,
    switchTradeMode,
    handleSubmitThreeTeamTrade,
    threeLegLabel,
    threeActiveSelectionCount,
    canSubmitTrade,
    myPendingTrades,
    incomingUserTrades,
    outgoingUserTrades,
    visibleOffer,
    offerTeam,
    offerPlayerName,
    offerPickDesc,
    counterAddLabel,
    deadlineDaysLeft,
    deadlineSoon,
    deadlineCountdownVisible,
    teams,
    players,
    futurePicks,
    userTeamId,
    salaryCap,
    seasonYear,
    draftMarket,
    lockedPickRightsSeasonYear,
    tradeDeadlinePassed,
    isOffseason,
    tradeDeadlineDay,
    currentGameDay,
    pendingOffer,
    onRespondToOffer,
    initialPartnerId,
    rememberedPartnerId,
    onRememberPartner,
    initialPartnerPlayerIds,
    initialUserPlayerIds,
    initialUserPickIds,
    initialPartnerPickIds,
    initialUserPickSwapIds,
    initialPartnerPickSwapIds,
    initialPartnerPickProtections,
    initialThreeTeamTrade,
    onExecuteTrade,
    onExecuteThreeTeamTrade,
    pendingCpuTrades,
    onWithdrawPendingTrade,
    pendingThreeTeamTrades,
    onThreeTeamResponse,
    pendingUserTrades,
    onRespondUserTrade,
    onWithdrawUserTrade,
    tradeHistory,
  };
}

export type TradeState = ReturnType<typeof useTradeState>;
