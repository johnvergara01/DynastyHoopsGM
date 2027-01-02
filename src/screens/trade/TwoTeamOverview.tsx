import React from 'react';
import { Pressable, View } from 'react-native';
import { DisplayText, Text } from '../../components/AppText';
import { Icon, Reveal } from '../../components/ui';
import { TeamLogo } from '../../components/TeamLogo';
import { hapticSelection } from '../../app/haptics';
import { TEAM_MODE_INFO, teamModeOf } from '../../engine/scouting';
import { fmtMoney } from './tradeModel';
import type { TradeState } from './useTradeState';

export const TwoTeamOverview: React.FC<{ ts: TradeState }> = ({ ts }) => {
  const {
    theme, showValuations, showTradeDetails, styles, userSelected, partnerSelected,
    userSelectedPicks, partnerSelectedPicks, setPartnerPickerOpen, setPickerTarget, scoutOpen, setScoutOpen,
    userTeam, partnerTeam, partnerIsHuman, teamModes, scout, userOutgoingSalary,
    partnerOutgoingSalary, userPayroll, partnerPayroll, hasOffer, acceptance, partnerReceives,
    partnerGives, likelyAccepted, anySelection, tradeError, ntcNotes, counter,
    applyCounter, counterAddLabel, players, futurePicks, salaryCap,
  } = ts;

  return (
    <>
        <Text style={styles.sectionTitle}>SELECT TRADE PARTNER</Text>
        <Pressable
          style={({ pressed }) => [styles.partnerSelector, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel={
            partnerTeam ? `Change trade partner (${partnerTeam.abbreviation})` : 'Select trade partner'
          }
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
                {partnerTeam.wins}-{partnerTeam.losses} ·{' '}
                {TEAM_MODE_INFO[teamModes.get(partnerTeam.id) ?? teamModeOf(partnerTeam, players, { salaryCap, futurePicks })].label}
              </Text>
            )}
          </View>
          <Icon name="chevron-down" size={16} color={theme.textMuted} />
        </Pressable>

        {scout && (
          <View style={styles.scoutCard}>
            <Pressable
              style={({ pressed }) => [
                styles.scoutHeader,
                !scoutOpen && styles.scoutHeaderCollapsed,
                pressed && styles.pressed,
              ]}
              onPress={() => {
                hapticSelection();
                setScoutOpen((o) => !o);
              }}
              accessibilityRole="button"
              accessibilityLabel={scoutOpen ? 'Hide scout report' : 'Show scout report'}
            >
              <Text style={styles.scoutTitle}>
                SCOUT REPORT — {scout.team.city} {scout.team.name}
              </Text>
              <View
                style={[
                  styles.scoutModeBadge,
                  scout.mode === 'contending' && styles.scoutModeContending,
                  scout.mode === 'buying' && styles.scoutModeBuying,
                  scout.mode === 'selling' && styles.scoutModeSelling,
                  scout.mode === 'rebuilding' && styles.scoutModeRebuilding,
                ]}
              >
                <Text style={styles.scoutModeText}>{scout.modeLabel}</Text>
              </View>
              <Icon
                name={scoutOpen ? 'chevron-down' : 'chevron-right'}
                size={16}
                color={theme.textMuted}
              />
            </Pressable>

            {scoutOpen && (
              <Reveal>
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
              </Reveal>
            )}
          </View>
        )}

        {/* Trade Summary Banner */}
        <View style={styles.summaryCard}>
          <View style={styles.summaryCol}>
            <Text style={styles.summaryLabel}>{userTeam?.abbreviation} SENDS</Text>
            <DisplayText style={styles.summaryValue}>{fmtMoney(userOutgoingSalary)}</DisplayText>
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
            <DisplayText style={styles.summaryValue}>{fmtMoney(partnerOutgoingSalary)}</DisplayText>
            <Text style={styles.summarySub}>
              {partnerSelected.length} player{partnerSelected.length === 1 ? '' : 's'} ·{' '}
              {partnerSelectedPicks.length} pick{partnerSelectedPicks.length === 1 ? '' : 's'}
            </Text>
            <Text style={styles.summarySub}>
              Payroll: {fmtMoney(partnerPayroll)} / {fmtMoney(salaryCap)}
            </Text>
          </View>
        </View>

        {ntcNotes.length > 0 && anySelection && (
          <View style={[styles.verdictBanner, styles.verdictWarn]}>
            <View style={styles.verdictHead}>
              <Icon name="lock" size={15} color={theme.brand} />
              <Text style={styles.verdictText}>NO-TRADE CLAUSES</Text>
            </View>
            {ntcNotes.map((n) => (
              <Text
                key={n.name}
                style={[
                  styles.verdictDetail,
                  { color: n.approved ? theme.success : theme.danger },
                ]}
              >
                {n.reason}
              </Text>
            ))}
          </View>
        )}

        {tradeError && anySelection && (
          <View style={[styles.verdictBanner, styles.verdictWarn]}>
            <View style={styles.verdictHead}>
              <Icon name="alert" size={15} color={theme.danger} />
              <Text style={styles.verdictText}>{tradeError}</Text>
            </View>
          </View>
        )}

        {!tradeError && hasOffer && !partnerIsHuman && (
          <View
            style={[
              styles.verdictBanner,
              likelyAccepted ? styles.verdictOk : styles.verdictWarn,
            ]}
          >
            <View style={styles.verdictHead}>
              <Icon
                name={likelyAccepted ? 'check' : 'alert'}
                size={15}
                color={likelyAccepted ? theme.success : theme.brand}
              />
              <Text style={styles.verdictText}>
                {likelyAccepted
                  ? `${partnerTeam?.abbreviation ?? 'CPU'} likely accepts`
                  : `${partnerTeam?.abbreviation ?? 'CPU'} likely declines — ${
                      acceptance.reasons[0] ?? "they're asking for more than you're offering"
                    }`}
              </Text>
            </View>
            {showValuations && (
              <Text style={styles.verdictDetail}>
                They&apos;d get ~{Math.round(partnerReceives)}, give ~{Math.round(partnerGives)}
              </Text>
            )}
          </View>
        )}

        {showTradeDetails && anySelection && (
          <View style={[styles.verdictBanner, styles.verdictWarn]}>
            <View style={styles.verdictHead}>
              <Icon name="info" size={15} color={theme.brand} />
              <Text style={styles.verdictText}>TRADE DEBUG</Text>
            </View>
            <Text style={styles.verdictDetail}>
              Incoming ~{Math.round(partnerReceives)} · Outgoing ~{Math.round(partnerGives)} · Net ~
              {Math.round(partnerReceives - partnerGives)}
            </Text>
            <Text style={styles.verdictDetail}>
              {acceptance.reasons.length > 0
                ? acceptance.reasons.join(' · ')
                : acceptance.accepted
                  ? 'No reasons (accepted)'
                  : 'No reasons listed'}
            </Text>
          </View>
        )}

        {counter && !partnerIsHuman && (
          <View style={[styles.verdictBanner, styles.counterBanner]}>
            <View style={styles.verdictHead}>
              <Icon name="bolt" size={15} color={theme.brand} />
              <Text style={styles.verdictText}>
                {partnerTeam?.abbreviation ?? 'CPU'} counters: add {counterAddLabel || 'more value'} to the offer.
              </Text>
            </View>
            <Pressable
              style={({ pressed }) => [styles.counterBtn, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel="Apply counter offer"
              onPress={applyCounter}
            >
              <Text style={styles.counterBtnText}>Apply Counter</Text>
            </Pressable>
          </View>
        )}
    </>
  );
};
