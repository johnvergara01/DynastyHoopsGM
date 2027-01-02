import React from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Text } from '../../components/AppText';
import { Chip } from '../../components/ui';
import { hapticSelection } from '../../app/haptics';
import { ratingValueColor } from '../../utils/grades';
import { evaluatePickSwapValue, playerTradeValue } from '../../engine/gmActions';
import { fmtMoney, isSwapRightFor, PROTECTION_FALLBACKS, PROTECTION_OPTIONS, PROTECTION_YEARS } from './tradeModel';
import type { FutureDraftPick, Player } from '../../engine/types';
import type { TradeState } from './useTradeState';

export const ThreeTeamAssets: React.FC<{ ts: TradeState }> = ({ ts }) => {
  const {
    showValuations, styles, userSelected, partnerSelected, userSelectedPicks, partnerSelectedPicks,
    thirdSelected, thirdSelectedPicks, threeAssetTeam, setThreeAssetTeam, threePickProtections, setQuickViewPlayer,
    activePartnerId, userTeam, partnerTeam, activeThirdId, thirdTeam, thirdRoster,
    thirdOwnedPicks, userRoster, partnerRoster, userOwnedPicks, partnerOwnedPicks, teamAbbr,
    formatPickLabel, formatSwapRightLabel, eligibleOwnFirst, toggleUserPlayer, togglePartnerPlayer, toggleUserPick,
    togglePartnerPick, pickValue, threeDestinations, destFor, setDest, threeSwapHoldersFor,
    threeActiveSwaps, threePreviewPicks, toggleThirdPlayer, toggleThirdPick, setThreePickProtection, toggleThreePickSwap,
    threeActiveSelectionCount, teams, userTeamId, seasonYear, draftMarket,
  } = ts;

  const renderDestChips = (assetId: string, fromTeamId: string) => {
    const current = destFor(assetId, fromTeamId);
    return (
      <View style={styles.protectionRow}>
        {threeDestinations(fromTeamId).map((id) => {
          const active = current === id;
          return (
            <Pressable
              key={id}
              style={({ pressed }) => [
                        styles.protectionChip,
                        active && styles.protectionChipActive,
                        pressed && styles.pressed,
                      ]}
              onPress={() => setDest(assetId, id)}
            >
              <Text
                style={[styles.protectionChipText, active && styles.protectionChipTextActive]}
              >
                To {id === userTeamId ? 'You' : teamAbbr(id)}
              </Text>
            </Pressable>
          );
        })}
      </View>
    );
  };
  const renderThreePlayer = (
    p: Player,
    fromTeamId: string,
    selected: boolean,
    onToggle: () => void
  ) => (
    <View key={p.id}>
      <Pressable
        style={({ pressed }) => [
          styles.playerCard,
          selected && styles.playerCardSelected,
          pressed && styles.pressed,
        ]}
        onPress={onToggle}
        onLongPress={() => setQuickViewPlayer(p)}
      >
        <View style={styles.playerRowTop}>
          <Text style={styles.playerName} numberOfLines={1}>
            {p.firstName.charAt(0)}. {p.lastName}
          </Text>
          <Text style={[styles.playerOvr, { color: ratingValueColor(p.ratings.overall) }]}>
            {p.ratings.overall}
          </Text>
        </View>
        <Text style={styles.playerMeta}>
          {p.position} · {p.contract.noTrade ? 'NTC · ' : ''}{p.contract.twoWay ? '2W · ' : ''}{fmtMoney(p.contract.annualSalary)} (
          {p.contract.yearsRemaining}y)
          {showValuations ? ` · ~${Math.round(playerTradeValue(p))}` : ''}
        </Text>
      </Pressable>
      {selected && renderDestChips(p.id, fromTeamId)}
    </View>
  );
  const renderThreePick = (
    fp: FutureDraftPick,
    fromTeamId: string,
    selected: boolean,
    onToggle: () => void
  ) => {
    const previewPick = threePreviewPicks.find((x) => x.id === fp.id) ?? fp;
    const heldSwap = isSwapRightFor(fp, fromTeamId);
    const swapHolder = threeActiveSwaps[fp.id];
    const swapOn = swapHolder !== undefined && !heldSwap;
    const protectable = eligibleOwnFirst(fp, fromTeamId);
    const swapHolders = threeSwapHoldersFor(fp, fromTeamId);
    const draft = threePickProtections[fp.id];
    const chosenRange = draft?.range ?? null;
    const chosenYears = draft?.years ?? 1;
    const chosenFallback = draft?.fallback ?? 'unprotected';
    return (
      <View key={fp.id}>
        <Pressable
          style={({ pressed }) => [
            styles.pickCard,
            selected && styles.pickCardSelected,
            pressed && styles.pressed,
          ]}
          onPress={onToggle}
        >
          <Text style={styles.pickName}>
            {heldSwap ? formatSwapRightLabel(previewPick) : formatPickLabel(previewPick)}
          </Text>
          <Text style={styles.pickMeta}>
            {fp.round === 1 ? '1st Round' : '2nd Round'}
            {heldSwap ? ' · Swap right' : ''}
            {showValuations
              ? ` · ~${Math.round(
                  heldSwap
                    ? evaluatePickSwapValue(fp, fromTeamId, threePreviewPicks, teams, seasonYear, undefined, draftMarket)
                    : pickValue(previewPick)
                )}`
              : ''}
          </Text>
        </Pressable>
        {selected && !swapOn && renderDestChips(fp.id, fromTeamId)}
        {selected && !swapOn && (protectable || swapHolders.length > 0) && (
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
                      onPress={() => setThreePickProtection(fp.id, { range: opt.range })}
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
              {swapHolders.map((holderId) => (
                <Pressable
                  key={`swap-${holderId}`}
                  style={({ pressed }) => [styles.protectionChip, pressed && styles.pressed]}
                  onPress={() => toggleThreePickSwap(fp.id, holderId)}
                >
                  <Text style={styles.protectionChipText}>
                    Swap to {holderId === userTeamId ? 'You' : teamAbbr(holderId)}
                  </Text>
                </Pressable>
              ))}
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
                      onPress={() => setThreePickProtection(fp.id, { years })}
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
                      onPress={() => setThreePickProtection(fp.id, { fallback: fb.value })}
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
        {selected && swapOn && (
          <View style={styles.protectionRow}>
            {[
              swapHolder,
              ...swapHolders.filter((holderId) => holderId !== swapHolder),
            ].map((holderId) => {
              const active = swapHolder === holderId;
              return (
                <Pressable
                  key={`swap-${holderId}`}
                  style={({ pressed }) => [
                        styles.protectionChip,
                        active && styles.protectionChipActive,
                        pressed && styles.pressed,
                      ]}
                  onPress={() => toggleThreePickSwap(fp.id, holderId)}
                >
                  <Text
                    style={[
                      styles.protectionChipText,
                      active && styles.protectionChipTextActive,
                    ]}
                  >
                    Swap to {holderId === userTeamId ? 'You' : teamAbbr(holderId)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        )}
      </View>
    );
  };

  return (
    <>
            <View style={styles.modeRow}>
              {(
                [
                  { key: 'user', label: userTeam?.abbreviation ?? 'YOU' },
                  { key: 'partner', label: partnerTeam?.abbreviation ?? '—' },
                  { key: 'third', label: thirdTeam?.abbreviation ?? '—' },
                ] as { key: 'user' | 'partner' | 'third'; label: string }[]
              ).map((slot) => {
                const active = threeAssetTeam === slot.key;
                const count = threeActiveSelectionCount(slot.key);
                return (
                  <Chip
                    key={slot.key}
                    label={`${slot.label}${count > 0 ? ` (${count})` : ''}`}
                    active={active}
                    onPress={() => {
                      hapticSelection();
                      setThreeAssetTeam(slot.key);
                    }}
                    style={styles.modeChip}
                  />
                );
              })}
            </View>
            <ScrollView
              nestedScrollEnabled
              style={styles.columnScroll}
              showsVerticalScrollIndicator={false}
            >
              {threeAssetTeam === 'user' && (
                <>
                  {userRoster.map((p) =>
                    renderThreePlayer(p, userTeamId, userSelected.includes(p.id), () =>
                      toggleUserPlayer(p.id)
                    )
                  )}
                  {userOwnedPicks.map((fp) =>
                    renderThreePick(
                      fp,
                      userTeamId,
                      userSelectedPicks.includes(fp.id),
                      () => toggleUserPick(fp.id)
                    )
                  )}
                </>
              )}
              {threeAssetTeam === 'partner' && (
                <>
                  {partnerRoster.map((p) =>
                    renderThreePlayer(p, activePartnerId, partnerSelected.includes(p.id), () =>
                      togglePartnerPlayer(p.id)
                    )
                  )}
                  {partnerOwnedPicks.map((fp) =>
                    renderThreePick(
                      fp,
                      activePartnerId,
                      partnerSelectedPicks.includes(fp.id),
                      () => togglePartnerPick(fp.id)
                    )
                  )}
                </>
              )}
              {threeAssetTeam === 'third' && (
                <>
                  {thirdRoster.map((p) =>
                    renderThreePlayer(p, activeThirdId, thirdSelected.includes(p.id), () =>
                      toggleThirdPlayer(p.id)
                    )
                  )}
                  {thirdOwnedPicks.map((fp) =>
                    renderThreePick(
                      fp,
                      activeThirdId,
                      thirdSelectedPicks.includes(fp.id),
                      () => toggleThirdPick(fp.id)
                    )
                  )}
                </>
              )}
            </ScrollView>
    </>
  );
};
