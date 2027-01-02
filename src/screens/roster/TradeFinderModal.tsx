import React, { useMemo, useState } from 'react';
import { ScrollView, TouchableOpacity, View } from 'react-native';
import { Text } from '../../components/AppText';
import { Chip, ModalShell } from '../../components/ui';
import type { TradeFinderPackage } from '../../engine/gmActions';
import type { ThreeTeamTradeFinderPackage } from '../../engine/threeTeamTrades';
import type { PickProtection, Player, Team } from '../../engine/types';
import { hapticSelection } from '../../app/haptics';
import { ratingValueColor } from '../../utils/grades';
import { useTheme } from '../../theme';
import { makeStyles } from './rosterStyles';

type FinderPreset = 'best' | 'win-now' | 'save-cap' | 'young';

const PRESETS: { id: FinderPreset; label: string }[] = [
  { id: 'best', label: 'Best fit' },
  { id: 'win-now', label: 'Win now' },
  { id: 'save-cap', label: 'Save cap space' },
  { id: 'young', label: 'Young core' },
];

interface PackageMetrics {
  topIncomingOvr: number;
  /** Incoming salary minus outgoing salary. Negative means cap savings. */
  capDelta: number;
  youngCount: number;
  hasYoung: boolean;
}

function metricsForAssets(
  incomingIds: string[],
  outgoingIds: string[],
  incomingPickCount: number,
  playerById: Map<string, Player>
): PackageMetrics {
  const incoming = incomingIds
    .map((id) => playerById.get(id))
    .filter(Boolean) as Player[];
  const outgoing = outgoingIds
    .map((id) => playerById.get(id))
    .filter(Boolean) as Player[];
  const topIncomingOvr = incoming.reduce(
    (best, p) => Math.max(best, p.ratings.overall),
    0
  );
  const incomingSalary = incoming.reduce((sum, p) => sum + p.contract.annualSalary, 0);
  const outgoingSalary = outgoing.reduce((sum, p) => sum + p.contract.annualSalary, 0);
  return {
    topIncomingOvr,
    capDelta: incomingSalary - outgoingSalary,
    youngCount:
      incoming.filter((p) => p.age <= 25).length + (incomingPickCount > 0 ? 1 : 0),
    hasYoung: incoming.some((p) => p.age <= 25) || incomingPickCount > 0,
  };
}

function applyPreset<T>(
  items: T[],
  getMetrics: (item: T) => PackageMetrics,
  preset: FinderPreset
): T[] {
  if (preset === 'best') return items;
  const filtered = items.filter((item) => {
    const m = getMetrics(item);
    if (preset === 'win-now') return m.topIncomingOvr >= 70;
    if (preset === 'save-cap') return m.capDelta < -100_000;
    return m.hasYoung;
  });
  return [...filtered].sort((a, b) => {
    const ma = getMetrics(a);
    const mb = getMetrics(b);
    if (preset === 'win-now') {
      return mb.topIncomingOvr - ma.topIncomingOvr || ma.capDelta - mb.capDelta;
    }
    if (preset === 'save-cap') return ma.capDelta - mb.capDelta;
    return mb.youngCount - ma.youngCount || ma.capDelta - mb.capDelta;
  });
}

interface TradeFinderModalProps {
  player?: Player | null;
  /** Custom package label shown in the header when there is no single player. */
  packageLabel?: string;
  teams: Team[];
  players?: Player[];
  userTeamId: string;
  packages: TradeFinderPackage[];
  threeTeamPackages: ThreeTeamTradeFinderPackage[];
  onClose: () => void;
  onOpenPackage?: (pkg: TradeFinderPackage) => void;
  onOpenThreeTeamPackage?: (pkg: ThreeTeamTradeFinderPackage) => void;
  onExecuteThreeTeamPackage?: (pkg: ThreeTeamTradeFinderPackage) => void;
  assetLabel: (
    playerIds: string[],
    pickIds: string[],
    protections?: Record<string, PickProtection>
  ) => string;
  swapLabel: (pkg: { pickSwaps?: Record<string, string> }) => string;
}

/** Trade Finder results: two-team packages and three-team fallback deals. */
export function TradeFinderModal({
  player,
  packageLabel,
  teams,
  players = [],
  userTeamId,
  packages,
  threeTeamPackages,
  onClose,
  onOpenPackage,
  onOpenThreeTeamPackage,
  onExecuteThreeTeamPackage,
  assetLabel,
  swapLabel,
}: TradeFinderModalProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [preset, setPreset] = useState<FinderPreset>('best');

  const playerById = useMemo(
    () => new Map(players.map((p) => [p.id, p])),
    [players]
  );
  const twoMetrics = (pkg: TradeFinderPackage) =>
    metricsForAssets(
      pkg.partnerPlayerIds,
      pkg.userPlayerIds,
      pkg.partnerPickIds.length,
      playerById
    );
  const threeMetrics = (pkg: ThreeTeamTradeFinderPackage) => {
    const incomingIds: string[] = [];
    const outgoingIds: string[] = [];
    let incomingPicks = 0;
    for (const leg of pkg.legs) {
      if (leg.toTeamId === userTeamId) {
        incomingIds.push(...leg.playerIds);
        incomingPicks += leg.pickIds.length;
      }
      if (leg.fromTeamId === userTeamId) {
        outgoingIds.push(...leg.playerIds);
      }
    }
    return metricsForAssets(incomingIds, outgoingIds, incomingPicks, playerById);
  };

  const shownPackages = useMemo(
    () => applyPreset(packages, twoMetrics, preset),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [packages, preset, playerById]
  );
  const shownThreePackages = useMemo(
    () => applyPreset(threeTeamPackages, threeMetrics, preset),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [threeTeamPackages, preset, playerById, userTeamId]
  );
  const noMatches =
    preset !== 'best' &&
    packages.length + threeTeamPackages.length > 0 &&
    shownPackages.length === 0 &&
    shownThreePackages.length === 0;

  return (
    <ModalShell
      visible
      onClose={onClose}
      closeLabel="Close Trade Finder"
      cardStyle={styles.finderModalCard}
      title={
        <View>
          <Text style={styles.modalTitle}>Trade Finder</Text>
          <Text style={styles.modalSub}>
            {player ? (
              <>
                {player.firstName} {player.lastName} • {player.position} • OVR{' '}
                <Text
                  style={{
                    color: ratingValueColor(player.ratings.overall),
                    fontWeight: '800',
                  }}
                >
                  {player.ratings.overall}
                </Text>
              </>
            ) : (
              packageLabel ?? 'Your trade package'
            )}
          </Text>
        </View>
      }
    >
      <View style={styles.finderPresetRow}>
        {PRESETS.map((item) => (
          <Chip
            key={item.id}
            label={item.label}
            active={preset === item.id}
            onPress={() => {
              hapticSelection();
              setPreset(item.id);
            }}
            accessibilityLabel={`Trade Finder preset: ${item.label}`}
            style={styles.finderPresetChip}
          />
        ))}
      </View>
      <ScrollView style={styles.finderScroll} contentContainerStyle={styles.finderResults}>
        {preset === 'best' && packages.length === 0 && threeTeamPackages.length === 0 ? (
          <Text style={styles.finderHint}>
            {player
              ? `No realistic trade packages found for ${player.firstName} ${player.lastName} right now.`
              : 'No realistic trade packages found for this package right now.'}
          </Text>
        ) : null}
        {noMatches ? (
          <Text style={styles.finderHint}>
            No packages match {PRESETS.find((p) => p.id === preset)?.label}. Try another
            preset or Best fit.
          </Text>
        ) : null}
        {shownPackages.length > 0 && (
          <>
            <Text style={styles.finderHint}>
              Pick a package to open it in the Trade screen. You can still change it there
              before you propose it.
            </Text>
            {shownPackages.map((pkg, idx) => {
              const partner = teams.find((t) => t.id === pkg.partnerTeamId);
              return (
                <View key={idx} style={styles.finderCard}>
                  <Text style={styles.finderPartner}>
                    {partner ? `${partner.city} ${partner.name}` : pkg.partnerTeamId}
                  </Text>
                  <Text style={styles.finderLine}>
                    You send: {assetLabel(pkg.userPlayerIds, pkg.userPickIds)}
                  </Text>
                  <Text style={styles.finderLine}>
                    You get: {assetLabel(pkg.partnerPlayerIds, pkg.partnerPickIds, pkg.pickProtections)}
                  </Text>
                  {pkg.pickSwaps && Object.keys(pkg.pickSwaps).length > 0 && (
                    <Text style={styles.finderLine}>Swap: {swapLabel(pkg)}</Text>
                  )}
                  {onOpenPackage && (
                    <TouchableOpacity
                      style={styles.finderAcceptBtn}
                      onPress={() => onOpenPackage(pkg)}
                    >
                      <Text style={styles.finderAcceptText}>Open in Trade Screen</Text>
                    </TouchableOpacity>
                  )}
                </View>
              );
            })}
          </>
        )}
        {shownThreePackages.length > 0 && (
          <>
            <Text style={styles.finderHint}>
              Three-team deals: both CPU teams accept these as-is.
            </Text>
            {shownThreePackages.map((pkg, idx) => (
              <View key={`three-${idx}`} style={styles.finderCard}>
                <Text style={styles.finderPartner}>
                  Three-team deal ·{' '}
                  {pkg.partnerTeamIds
                    .map((id) => {
                      const t = teams.find((x) => x.id === id);
                      return t ? t.abbreviation : id;
                    })
                    .join(' + ')}
                </Text>
                {pkg.legs.map((leg, legIdx) => {
                  const from = teams.find((t) => t.id === leg.fromTeamId);
                  const to = teams.find((t) => t.id === leg.toTeamId);
                  const fromLabel =
                    leg.fromTeamId === userTeamId
                      ? 'You'
                      : (from?.abbreviation ?? leg.fromTeamId);
                  const toLabel =
                    leg.toTeamId === userTeamId ? 'you' : (to?.abbreviation ?? leg.toTeamId);
                  return (
                    <Text key={legIdx} style={styles.finderLine}>
                      {fromLabel} send to {toLabel}:{' '}
                      {assetLabel(leg.playerIds, leg.pickIds, pkg.pickProtections)}
                    </Text>
                  );
                })}
                {pkg.pickSwaps && Object.keys(pkg.pickSwaps).length > 0 && (
                  <Text style={styles.finderLine}>Swap: {swapLabel(pkg)}</Text>
                )}
                <View style={styles.finderBtnRow}>
                  {onOpenThreeTeamPackage && (
                    <TouchableOpacity
                      style={[styles.finderAcceptBtn, styles.finderBtnFlex]}
                      onPress={() => onOpenThreeTeamPackage(pkg)}
                    >
                      <Text style={styles.finderAcceptText}>Open in Trade Screen</Text>
                    </TouchableOpacity>
                  )}
                  {onExecuteThreeTeamPackage && (
                    <TouchableOpacity
                      style={[styles.finderAcceptBtn, styles.finderBtnFlex]}
                      onPress={() => onExecuteThreeTeamPackage(pkg)}
                    >
                      <Text style={styles.finderAcceptText}>Execute Now</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            ))}
          </>
        )}
      </ScrollView>
    </ModalShell>
  );
}
