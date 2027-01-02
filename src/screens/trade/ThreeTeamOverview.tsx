import React from 'react';
import { Pressable, View } from 'react-native';
import { Text } from '../../components/AppText';
import { Icon } from '../../components/ui';
import { TeamLogo } from '../../components/TeamLogo';
import { hapticSelection } from '../../app/haptics';
import { pickNumberSuffix } from '../../utils/pickLabels';
import { TEAM_MODE_INFO, teamModeOf } from '../../engine/scouting';
import type { TradeState } from './useTradeState';

export const ThreeTeamOverview: React.FC<{ ts: TradeState }> = ({ ts }) => {
  const {
    theme, showValuations, styles, setPartnerPickerOpen, setPickerTarget, partnerTeam,
    thirdTeam, teamModes, teamAbbr, threeActiveSwaps, threeLegs, threeHasAny,
    threeError, threeVerdicts, threeLegLabel, players, futurePicks,
    userTeamId, salaryCap, draftMarket, onExecuteThreeTeamTrade,
  } = ts;

  return (
    <>
            <Text style={styles.sectionTitle}>SELECT TRADE PARTNERS</Text>
            <Pressable
              style={({ pressed }) => [styles.partnerSelector, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel="Select first trade partner"
              onPress={() => {
                hapticSelection();
                setPickerTarget('partner');
                setPartnerPickerOpen(true);
              }}
            >
              {partnerTeam && <TeamLogo logo={partnerTeam.logo} size={30} />}
              <View style={styles.partnerSelectorInfo}>
                <Text style={styles.partnerSelectorName} numberOfLines={1}>
                  {partnerTeam ? `${partnerTeam.city} ${partnerTeam.name}` : 'Select a team'}
                </Text>
                {partnerTeam && (
                  <Text style={styles.partnerSelectorSub}>
                    Partner 1 · {partnerTeam.wins}-{partnerTeam.losses} ·{' '}
                    {TEAM_MODE_INFO[teamModes.get(partnerTeam.id) ?? teamModeOf(partnerTeam, players)].label}
                  </Text>
                )}
              </View>
              <Icon name="chevron-down" size={16} color={theme.textMuted} />
            </Pressable>
            <Pressable
              style={({ pressed }) => [styles.partnerSelector, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel="Select second trade partner"
              onPress={() => {
                hapticSelection();
                setPickerTarget('third');
                setPartnerPickerOpen(true);
              }}
            >
              {thirdTeam && <TeamLogo logo={thirdTeam.logo} size={30} />}
              <View style={styles.partnerSelectorInfo}>
                <Text style={styles.partnerSelectorName} numberOfLines={1}>
                  {thirdTeam ? `${thirdTeam.city} ${thirdTeam.name}` : 'Select a team'}
                </Text>
                {thirdTeam && (
                  <Text style={styles.partnerSelectorSub}>
                    Partner 2 · {thirdTeam.wins}-{thirdTeam.losses} ·{' '}
                    {TEAM_MODE_INFO[teamModes.get(thirdTeam.id) ?? teamModeOf(thirdTeam, players, { salaryCap, futurePicks })].label}
                  </Text>
                )}
              </View>
              <Icon name="chevron-down" size={16} color={theme.textMuted} />
            </Pressable>

            <View style={styles.threeSummaryCard}>
              <Text style={styles.summaryLabel}>THREE-TEAM TRADE</Text>
              {threeLegs.length === 0 && Object.keys(threeActiveSwaps).length === 0 ? (
                <Text style={styles.threeHint}>
                  Pick assets for at least two teams — each must send and receive one. Tap a
                  selected asset to move it.
                </Text>
              ) : (
                <>
                  {threeLegs.map((leg, idx) => (
                    <Text key={idx} style={styles.threeLegLine}>
                      {leg.fromTeamId === userTeamId ? 'You' : teamAbbr(leg.fromTeamId)} →{' '}
                      {leg.toTeamId === userTeamId ? 'You' : teamAbbr(leg.toTeamId)}:{' '}
                      {threeLegLabel(leg)}
                    </Text>
                  ))}
                  {Object.entries(threeActiveSwaps).map(([pickId, holderId]) => {
                    const fp = futurePicks.find((x) => x.id === pickId);
                    if (!fp) return null;
                    return (
                      <Text key={`swap-${pickId}`} style={styles.threeLegLine}>
                        Swap: {holderId === userTeamId ? 'You' : teamAbbr(holderId)} can swap{' '}
                        {`${teamAbbr(fp.ownerTeamId)}'s ${fp.seasonYear} 1st${pickNumberSuffix(fp, draftMarket)}`}
                      </Text>
                    );
                  })}
                </>
              )}
            </View>

            {threeError && threeHasAny && (
              <View style={[styles.verdictBanner, styles.verdictWarn]}>
                <View style={styles.verdictHead}>
                  <Icon name="alert" size={15} color={theme.danger} />
                  <Text style={styles.verdictText}>{threeError}</Text>
                </View>
              </View>
            )}
            {!threeError &&
              threeVerdicts.map((v) => (
                <View
                  key={v.teamId}
                  style={[styles.verdictBanner, v.accepted ? styles.verdictOk : styles.verdictWarn]}
                >
                  <View style={styles.verdictHead}>
                    <Icon
                      name={v.accepted ? 'check' : 'alert'}
                      size={15}
                      color={v.accepted ? theme.success : theme.brand}
                    />
                    <Text style={styles.verdictText}>
                      {v.accepted
                        ? `${teamAbbr(v.teamId)} likely accepts`
                        : `${teamAbbr(v.teamId)} likely declines — ${
                            v.reasons[0] ?? "they're asking for more than you're offering"
                          }`}
                    </Text>
                  </View>
                  {showValuations && (
                    <Text style={styles.verdictDetail}>
                      They&apos;d get ~{Math.round(v.received)}, give ~{Math.round(v.sent)}
                    </Text>
                  )}
                </View>
              ))}
            {!onExecuteThreeTeamTrade && (
              <View style={[styles.verdictBanner, styles.verdictWarn]}>
                <View style={styles.verdictHead}>
                  <Icon name="info" size={15} color={theme.brand} />
                  <Text style={styles.verdictText}>Three-team trades are not available right now.</Text>
                </View>
              </View>
            )}
    </>
  );
};
