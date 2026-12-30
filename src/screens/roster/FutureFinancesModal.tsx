import React, { useMemo } from 'react';
import { ScrollView, TouchableOpacity, View } from 'react-native';
import { Text } from '../../components/AppText';
import { ModalShell } from '../../components/ui';
import { projectTeamFinances } from '../../engine/finances';
import { apronTierLabel } from '../../engine/gmActions';
import type { Team } from '../../engine/types';
import { hapticSelection } from '../../app/haptics';
import { useTheme } from '../../theme';
import { makeStyles } from './rosterStyles';

interface FutureFinancesModalProps {
  visible: boolean;
  onClose: () => void;
  selectedTeam: Team;
  financeSeasons: ReturnType<typeof projectTeamFinances>;
  financeSelected: ReturnType<typeof projectTeamFinances>[number];
  safeFinanceIdx: number;
  onSelectYear: (idx: number) => void;
}

/** Multi-season salary cap outlook: contracts, dead money and projections. */
export function FutureFinancesModal({
  visible,
  onClose,
  selectedTeam,
  financeSeasons,
  financeSelected,
  safeFinanceIdx,
  onSelectYear,
}: FutureFinancesModalProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  return (
    <ModalShell
      visible={visible}
      onClose={onClose}
      closeLabel="Close future finances"
      cardStyle={styles.financeModalCard}
      title={
        <View>
          <Text style={styles.modalTitle}>Future Finances</Text>
          <Text style={styles.modalSub}>
            {selectedTeam.city} {selectedTeam.name} • {financeSeasons.length}-season outlook
          </Text>
        </View>
      }
    >
      <ScrollView style={styles.financeScroll} contentContainerStyle={styles.financeContent}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.financeYearsRow}
        >
          {financeSeasons.map((season, idx) => {
            const active = idx === safeFinanceIdx;
            return (
              <TouchableOpacity
                key={season.seasonYear}
                style={[styles.financeYearChip, active && styles.financeYearChipActive]}
                onPress={() => {
                  hapticSelection();
                  onSelectYear(idx);
                }}
                accessibilityRole="button"
                accessibilityLabel={`View ${season.seasonYear} finances`}
                accessibilityState={{ selected: active }}
              >
                <Text
                  style={[
                    styles.financeYearChipText,
                    active && styles.financeYearChipTextActive,
                  ]}
                >
                  {season.seasonYear}
                  {idx === 0 ? ' now' : ''}
                </Text>
                <Text
                  style={[
                    styles.financeYearChipSub,
                    active && styles.financeYearChipTextActive,
                  ]}
                >
                  ${(season.payroll / 1_000_000).toFixed(1)}M
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        <View style={styles.financeSummary}>
          <Text style={styles.financeSeasonTitle}>
            {financeSelected.seasonYear} salary cap $
            {(financeSelected.salaryCap / 1_000_000).toFixed(1)}M
          </Text>
          <View style={styles.financeSummaryRow}>
            <Text style={styles.financeSummaryLabel}>Payroll</Text>
            <Text style={styles.financeSummaryValue}>
              ${(financeSelected.payroll / 1_000_000).toFixed(1)}M
            </Text>
          </View>
          <View style={styles.financeSummaryRow}>
            <Text style={styles.financeSummaryLabel}>
              {financeSelected.capSpace >= 0 ? 'Cap space' : 'Over the cap'}
            </Text>
            <Text
              style={[
                styles.financeSummaryValue,
                financeSelected.capSpace < 0 && { color: theme.danger },
              ]}
            >
              ${(Math.abs(financeSelected.capSpace) / 1_000_000).toFixed(1)}M
            </Text>
          </View>
          <View style={styles.financeSummaryRow}>
            <Text style={styles.financeSummaryLabel}>Salary floor</Text>
            <Text style={styles.financeSummaryValue}>
              ${(financeSelected.salaryFloor / 1_000_000).toFixed(1)}M
            </Text>
          </View>
          <View style={styles.financeSummaryRow}>
            <Text style={styles.financeSummaryLabel}>Apron lines</Text>
            <Text style={styles.financeSummaryValue}>
              ${(financeSelected.firstApron / 1_000_000).toFixed(1)}M / $
              {(financeSelected.secondApron / 1_000_000).toFixed(1)}M
            </Text>
          </View>
          <Text style={styles.financeTier}>
            {financeSelected.tier === 'under-cap'
              ? 'Under the cap'
              : financeSelected.tier === 'over-cap'
                ? 'Over the cap'
                : apronTierLabel(financeSelected.payroll, financeSelected.salaryCap)}
            {' · '}
            {financeSelected.expiringCount} contract
            {financeSelected.expiringCount === 1 ? '' : 's'} expiring after this season
          </Text>
        </View>

        <Text style={styles.modalSection}>
          CONTRACTS ({financeSelected.contracts.length})
        </Text>
        {financeSelected.contracts.length === 0 ? (
          <Text style={styles.finderHint}>
            No contracts on the books for {financeSelected.seasonYear}.
          </Text>
        ) : (
          financeSelected.contracts.map((c) => (
            <View key={c.playerId} style={styles.financeRow}>
              <View style={styles.financeRowMain}>
                <Text style={styles.financeRowName} numberOfLines={1}>
                  {c.name}
                </Text>
                <Text style={styles.financeRowSub} numberOfLines={1}>
                  {c.position} · {c.age}y · {c.yearsRemaining}y left
                  {c.playerOption ? ' · player option' : ''}
                  {c.teamOption ? ' · team option' : ''}
                  {c.twoWay ? ' · two-way' : ''}
                  {c.over36 ? ' · over-36' : ''}
                  {c.expiring ? ' · expiring' : ''}
                </Text>
              </View>
              <Text style={styles.financeRowValue}>
                ${(c.capHit / 1_000_000).toFixed(1)}M
              </Text>
            </View>
          ))
        )}

        {financeSelected.deadMoneyRows.length > 0 && (
          <>
            <Text style={styles.modalSection}>DEAD MONEY</Text>
            {financeSelected.deadMoneyRows.map((d) => (
              <View key={`dead-${d.playerId}`} style={styles.financeRow}>
                <View style={styles.financeRowMain}>
                  <Text style={styles.financeRowName} numberOfLines={1}>
                    {d.name}
                  </Text>
                  <Text style={styles.financeRowSub}>{d.yearsRemaining}y left</Text>
                </View>
                <Text style={styles.financeRowValue}>
                  ${(d.capHit / 1_000_000).toFixed(1)}M
                </Text>
              </View>
            ))}
          </>
        )}

        <Text style={styles.financeFootnote}>
          Projection assumes no new signings, trades, waiver claims or retirements. The
          salary cap and standard contracts rise 3% per year; minimum deals stay flat.
        </Text>
      </ScrollView>
    </ModalShell>
  );
}
