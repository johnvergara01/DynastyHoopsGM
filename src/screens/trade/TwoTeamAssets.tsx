import React from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Text } from '../../components/AppText';
import { TeamLogo } from '../../components/TeamLogo';
import { ratingValueColor } from '../../utils/grades';
import { evaluatePickSwapValue, playerTradeValue } from '../../engine/gmActions';
import { fmtMoney, isSwapRightFor, PROTECTION_FALLBACKS, PROTECTION_OPTIONS, PROTECTION_YEARS } from './tradeModel';
import type { TradeState } from './useTradeState';

export const TwoTeamAssets: React.FC<{ ts: TradeState }> = ({ ts }) => {
  const {
    theme, showValuations, styles, userSelected, partnerSelected, userSelectedPicks,
    partnerSelectedPicks, userPickProtections, userPickSwaps, partnerPickSwaps, partnerPickProtections, setQuickViewPlayer,
    activePartnerId, userTeam, partnerTeam, userRoster, partnerRoster, userOwnedPicks,
    partnerOwnedPicks, formatPickLabel, formatSwapRightLabel, canProtectPick, eligibleOwnFirst, canSwapPick,
    canPartnerSwapPick, previewPicks, toggleUserPlayer, togglePartnerPlayer, toggleUserPick, setPickProtection,
    togglePickSwap, togglePartnerPick, togglePartnerSwap, setPartnerPickProtection, pickValue, teams,
    userTeamId, seasonYear, draftMarket,
  } = ts;

  return (
    <>
        <Text style={styles.assetLegend}>
          Tap player or pick to toggle · ~ = trade value
        </Text>
        {/* Two-column Asset Picker */}
        <View style={styles.columns}>
          <View style={styles.column}>
            <View
              style={[
                styles.colHeaderRow,
                { borderBottomColor: userTeam?.logo.primaryColor ?? theme.accent },
              ]}
            >
              {userTeam && <TeamLogo logo={userTeam.logo} size={16} />}
              <Text style={styles.colHeader}>{userTeam?.abbreviation} ASSETS</Text>
            </View>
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
                    style={({ pressed }) => [
            styles.playerCard,
            selected && styles.playerCardSelected,
            pressed && styles.pressed,
          ]}
                    onPress={() => toggleUserPlayer(p.id)}
                    onLongPress={() => setQuickViewPlayer(p)}
                  >
                    <View style={styles.playerRowTop}>
                      <Text style={styles.playerName} numberOfLines={1}>
                        {p.firstName.charAt(0)}. {p.lastName}
                      </Text>
                      <Text style={[styles.playerOvr, { color: ratingValueColor(p.ratings.overall) }]}>
                        {p.ratings.overall}
                      </Text>
                      <Text style={[styles.cardToggle, selected && styles.cardToggleSelected]}>
                        {selected ? '✓' : '+'}
                      </Text>
                    </View>
                    <Text style={styles.playerMeta}>
                      {p.position} · {p.contract.noTrade ? 'NTC · ' : ''}{p.contract.twoWay ? '2W · ' : ''}{fmtMoney(p.contract.annualSalary)} (
                      {p.contract.yearsRemaining}y)
                      {showValuations ? ` · ~${Math.round(playerTradeValue(p))}` : ''}
                    </Text>
                  </Pressable>
                );
              })}
              {userOwnedPicks.map((fp) => {
              const selected = userSelectedPicks.includes(fp.id);
              const heldSwap = isSwapRightFor(fp, userTeamId);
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
              const assetValue = heldSwap
                ? evaluatePickSwapValue(fp, userTeamId, previewPicks, teams, seasonYear, undefined, draftMarket)
                : pickValue(fp);
              return (
                <View key={fp.id}>
                  <Pressable
                    style={({ pressed }) => [
              styles.pickCard,
              selected && styles.pickCardSelected,
              pressed && styles.pressed,
            ]}
                    onPress={() => toggleUserPick(fp.id)}
                  >
                    <Text style={styles.pickName}>
                      {heldSwap ? formatSwapRightLabel(displayPick) : formatPickLabel(displayPick)}
                    </Text>
                    <Text style={styles.pickMeta}>
                      {fp.round === 1 ? '1st Round' : '2nd Round'}
                      {heldSwap ? ' · Swap right' : ''}
                      {showValuations ? ` · ~${Math.round(assetValue)}` : ''}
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
                                style={({ pressed }) => [
                          styles.protectionChip,
                          active && styles.protectionChipActive,
                          pressed && styles.pressed,
                        ]}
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
                            style={({ pressed }) => [
                            styles.protectionChip,
                            swapOn && styles.protectionChipActive,
                            pressed && styles.pressed,
                          ]}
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
                                style={({ pressed }) => [
                          styles.protectionChip,
                          active && styles.protectionChipActive,
                          pressed && styles.pressed,
                        ]}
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
                                style={({ pressed }) => [
                          styles.protectionChip,
                          active && styles.protectionChipActive,
                          pressed && styles.pressed,
                        ]}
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
            <View
              style={[
                styles.colHeaderRow,
                { borderBottomColor: partnerTeam?.logo.primaryColor ?? theme.accent },
              ]}
            >
              {partnerTeam && <TeamLogo logo={partnerTeam.logo} size={16} />}
              <Text style={styles.colHeader}>{partnerTeam?.abbreviation} ASSETS</Text>
            </View>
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
                    style={({ pressed }) => [
            styles.playerCard,
            selected && styles.playerCardSelected,
            pressed && styles.pressed,
          ]}
                    onPress={() => togglePartnerPlayer(p.id)}
                    onLongPress={() => setQuickViewPlayer(p)}
                  >
                    <View style={styles.playerRowTop}>
                      <Text style={styles.playerName} numberOfLines={1}>
                        {p.firstName.charAt(0)}. {p.lastName}
                      </Text>
                      <Text style={[styles.playerOvr, { color: ratingValueColor(p.ratings.overall) }]}>
                        {p.ratings.overall}
                      </Text>
                      <Text style={[styles.cardToggle, selected && styles.cardToggleSelected]}>
                        {selected ? '✓' : '+'}
                      </Text>
                    </View>
                    <Text style={styles.playerMeta}>
                      {p.position} · {p.contract.noTrade ? 'NTC · ' : ''}{p.contract.twoWay ? '2W · ' : ''}{fmtMoney(p.contract.annualSalary)} (
                      {p.contract.yearsRemaining}y)
                      {showValuations ? ` · ~${Math.round(playerTradeValue(p))}` : ''}
                    </Text>
                  </Pressable>
                );
              })}
              {partnerOwnedPicks.map((fp) => {
              const selected = partnerSelectedPicks.includes(fp.id);
              const partnerHeldSwap = isSwapRightFor(fp, activePartnerId);
              const partnerSwapOn = partnerPickSwaps.includes(fp.id);
              const partnerSwapable = canPartnerSwapPick(fp);
              const partnerProtectable = eligibleOwnFirst(fp, activePartnerId);
              const partnerProtDraft = partnerPickProtections[fp.id];
              const partnerChosenRange = partnerProtDraft?.range ?? null;
              const partnerChosenYears = partnerProtDraft?.years ?? 1;
              const partnerChosenFallback = partnerProtDraft?.fallback ?? 'unprotected';
              const displayPick = partnerSwapOn
                ? { ...fp, swap: { holderTeamId: userTeamId } }
                : partnerChosenRange !== null
                  ? {
                      ...fp,
                      protection: {
                        ...(partnerChosenRange === 'lottery'
                          ? { lottery: true }
                          : { topN: partnerChosenRange }),
                        throughYear: fp.seasonYear + partnerChosenYears - 1,
                        fallback: partnerChosenFallback,
                      },
                    }
                  : fp;
              const assetValue = partnerHeldSwap
                ? evaluatePickSwapValue(fp, activePartnerId, previewPicks, teams, seasonYear, undefined, draftMarket)
                : pickValue(displayPick);
              return (
                <View key={fp.id}>
                  <Pressable
                    style={({ pressed }) => [
              styles.pickCard,
              selected && styles.pickCardSelected,
              pressed && styles.pressed,
            ]}
                    onPress={() => togglePartnerPick(fp.id)}
                  >
                    <Text style={styles.pickName}>
                      {partnerHeldSwap ? formatSwapRightLabel(displayPick) : formatPickLabel(displayPick)}
                    </Text>
                    <Text style={styles.pickMeta}>
                      {fp.round === 1 ? '1st Round' : '2nd Round'}
                      {partnerHeldSwap ? ' · Swap right' : ''}
                      {showValuations ? ` · ~${Math.round(assetValue)}` : ''}
                    </Text>
                  </Pressable>
                  {selected && (partnerProtectable || partnerSwapable) && (
                    <View>
                      <View style={styles.protectionRow}>
                        {partnerProtectable &&
                          PROTECTION_OPTIONS.filter(
                            (opt) => !(opt.range === 12 && fp.seasonYear >= 2027)
                          ).map((opt) => {
                            const active = partnerChosenRange === opt.range;
                            return (
                              <Pressable
                                key={opt.label}
                                style={({ pressed }) => [
                          styles.protectionChip,
                          active && styles.protectionChipActive,
                          pressed && styles.pressed,
                        ]}
                                onPress={() => setPartnerPickProtection(fp.id, { range: opt.range })}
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
                        {partnerSwapable && (
                          <Pressable
                            style={({ pressed }) => [
                            styles.protectionChip,
                            partnerSwapOn && styles.protectionChipActive,
                            pressed && styles.pressed,
                          ]}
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
                        )}
                      </View>
                      {partnerChosenRange !== null && (
                        <View style={styles.protectionRow}>
                          {PROTECTION_YEARS.map((years) => {
                            const active = partnerChosenYears === years;
                            return (
                              <Pressable
                                key={years}
                                style={({ pressed }) => [
                          styles.protectionChip,
                          active && styles.protectionChipActive,
                          pressed && styles.pressed,
                        ]}
                                onPress={() => setPartnerPickProtection(fp.id, { years })}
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
                            const active = partnerChosenFallback === fb.value;
                            return (
                              <Pressable
                                key={fb.value}
                                style={({ pressed }) => [
                          styles.protectionChip,
                          active && styles.protectionChipActive,
                          pressed && styles.pressed,
                        ]}
                                onPress={() => setPartnerPickProtection(fp.id, { fallback: fb.value })}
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
        </View>
    </>
  );
};
