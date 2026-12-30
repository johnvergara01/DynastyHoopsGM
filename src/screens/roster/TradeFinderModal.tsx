import React, { useMemo } from 'react';
import { ScrollView, TouchableOpacity, View } from 'react-native';
import { Text } from '../../components/AppText';
import { ModalShell } from '../../components/ui';
import type { TradeFinderPackage } from '../../engine/gmActions';
import type { ThreeTeamTradeFinderPackage } from '../../engine/threeTeamTrades';
import type { PickProtection, Player, Team } from '../../engine/types';
import { ratingValueColor } from '../../utils/grades';
import { useTheme } from '../../theme';
import { makeStyles } from './rosterStyles';

interface TradeFinderModalProps {
  player: Player;
  teams: Team[];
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
  teams,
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
            {player.firstName} {player.lastName} • {player.position} • OVR{' '}
            <Text
              style={{
                color: ratingValueColor(player.ratings.overall),
                fontWeight: '800',
              }}
            >
              {player.ratings.overall}
            </Text>
          </Text>
        </View>
      }
    >
      <ScrollView style={styles.finderScroll} contentContainerStyle={styles.finderResults}>
        {packages.length === 0 ? (
          <Text style={styles.finderHint}>
            No realistic trade packages found for {player.firstName} {player.lastName} right
            now.
          </Text>
        ) : (
          <>
            <Text style={styles.finderHint}>
              Pick a package to open it in the Trade screen. You can still change it there
              before you propose it.
            </Text>
            {packages.map((pkg, idx) => {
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
        {threeTeamPackages.length > 0 && (
          <>
            <Text style={styles.finderHint}>
              Three-team deals: both CPU teams accept these as-is.
            </Text>
            {threeTeamPackages.map((pkg, idx) => (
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
