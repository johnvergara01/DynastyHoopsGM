import React from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Text } from '../components/AppText';
import { Button, Chip, Icon } from '../components/ui';
import { PlayerQuickView } from '../components/PlayerQuickView';
import { hapticSelection } from '../app/haptics';
import { TradeHistoryModal } from './trade/TradeHistoryModal';
import { TradePartnerPickerModal } from './trade/TradePartnerPickerModal';
import { ThreeTeamAssets } from './trade/ThreeTeamAssets';
import { ThreeTeamOverview } from './trade/ThreeTeamOverview';
import { TradeDeadlineBanners } from './trade/TradeDeadlineBanners';
import { TradeOfferCards } from './trade/TradeOfferCards';
import { TwoTeamAssets } from './trade/TwoTeamAssets';
import { TwoTeamOverview } from './trade/TwoTeamOverview';
import type { TradeScreenProps } from './trade/tradeModel';
import { useTradeState } from './trade/useTradeState';

export type { TradeScreenProps } from './trade/tradeModel';

/** Two-team and three-team trade builder. State lives in `useTradeState`; JSX panels live in `./trade/`. */
export const TradeScreen: React.FC<TradeScreenProps> = (props) => {
  const ts = useTradeState(props);
  const {
    theme, styles, sortedOtherTeams, partnerPickerOpen, setPartnerPickerOpen, pickerTarget,
    tradeMode, historyOpen, setHistoryOpen, sortedHistory, quickViewPlayer, setQuickViewPlayer,
    feedback, activePartnerId, activeThirdId, teamModes, handleSelectPartner, handleSubmitTrade,
    handleSelectThirdPartner, switchTradeMode, handleSubmitThreeTeamTrade, canSubmitTrade, teams, players,
    futurePicks, salaryCap, tradeDeadlinePassed,
  } = ts;

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <TradeDeadlineBanners ts={ts} />
      <TradeOfferCards ts={ts} />
        {/* Trade mode toggle: two-team or three-team deal */}
        <View style={styles.modeRow}>
          {(['two', 'three'] as const).map((mode) => (
            <Chip
              key={mode}
              label={mode === 'two' ? '2-Team Trade' : '3-Team Trade'}
              active={tradeMode === mode}
              onPress={() => switchTradeMode(mode)}
              style={styles.modeChip}
            />
          ))}
          <Pressable
            style={({ pressed }) => [styles.historyBtn, pressed && styles.pressed]}
            onPress={() => {
              hapticSelection();
              setHistoryOpen(true);
            }}
            accessibilityRole="button"
            accessibilityLabel="Open trade history"
          >
            <Icon name="trade" size={14} color={theme.textBody} />
            <Text style={styles.historyBtnText}>History</Text>
          </Pressable>
        </View>

      {tradeMode === 'two' && <TwoTeamOverview ts={ts} />}
      {tradeMode === 'three' && <ThreeTeamOverview ts={ts} />}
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

        <Button
          label={
            tradeDeadlinePassed
              ? 'Trade Deadline Passed'
              : tradeMode === 'three'
                ? 'Propose & Execute Three-Team Trade'
                : 'Propose & Execute Trade'
          }
          onPress={tradeMode === 'two' ? handleSubmitTrade : handleSubmitThreeTeamTrade}
          disabled={!canSubmitTrade}
          style={[styles.proposeBtn, !canSubmitTrade && styles.proposeBtnDisabled]}
          textStyle={[styles.proposeBtnText, !canSubmitTrade && styles.proposeBtnTextDisabled]}
        />
      {tradeMode === 'two' && <TwoTeamAssets ts={ts} />}
      {tradeMode === 'three' && <ThreeTeamAssets ts={ts} />}
        {/* Trade partner picker — jump straight to any franchise */}
        <TradePartnerPickerModal
          visible={partnerPickerOpen}
          pickerTarget={pickerTarget}
          onClose={() => setPartnerPickerOpen(false)}
          teams={sortedOtherTeams}
          activePartnerId={activePartnerId}
          activeThirdId={activeThirdId}
          teamModes={teamModes}
          players={players}
          salaryCap={salaryCap}
          futurePicks={futurePicks}
          onSelectTeam={(teamId) => {
            if (pickerTarget === 'third') handleSelectThirdPartner(teamId);
            else handleSelectPartner(teamId);
            setPartnerPickerOpen(false);
          }}
        />

        {/* Trade history log — completed trades involving the user's team */}
        <TradeHistoryModal
          visible={historyOpen}
          onClose={() => setHistoryOpen(false)}
          entries={sortedHistory}
        />

        {/* Player quick view — long-press any asset card */}
        <PlayerQuickView
          player={quickViewPlayer}
          teams={teams}
          onClose={() => setQuickViewPlayer(null)}
        />
    </ScrollView>
  );
};
