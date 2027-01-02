import React from 'react';
import { Pressable, View } from 'react-native';
import { DisplayText, Text } from '../../components/AppText';
import { Button, Icon } from '../../components/ui';
import { hapticSelection, hapticSuccess } from '../../app/haptics';
import type { TradeState } from './useTradeState';

export const TradeOfferCards: React.FC<{ ts: TradeState }> = ({ ts }) => {
  const {
    theme, styles, setFeedback, myPendingTrades, incomingUserTrades, outgoingUserTrades,
    visibleOffer, offerTeam, offerPlayerName, offerPickDesc, teams, userTeamId,
    onRespondToOffer, onWithdrawPendingTrade, pendingThreeTeamTrades, onThreeTeamResponse, onRespondUserTrade, onWithdrawUserTrade,
  } = ts;

  return (
    <>
        {visibleOffer && (
          <View style={styles.offerCard}>
            <View style={styles.offerTitleRow}>
              <Icon name="bolt" size={16} color={theme.brand} />
              <DisplayText style={styles.offerTitle}>TRADE OFFER</DisplayText>
            </View>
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
                style={({ pressed }) => [styles.offerBtn, styles.offerAccept, pressed && styles.pressed]}
                accessibilityRole="button"
                accessibilityLabel="Accept trade offer"
                onPress={() => {
                  hapticSelection();
                  const res = onRespondToOffer?.(true);
                  if (res && !res.ok && res.error) {
                    setFeedback({ type: 'err', text: res.error });
                  } else {
                    hapticSuccess();
                  }
                }}
              >
                <Text style={styles.offerBtnText}>Accept</Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [styles.offerBtn, styles.offerDecline, pressed && styles.pressed]}
                accessibilityRole="button"
                accessibilityLabel="Decline trade offer"
                onPress={() => {
                  hapticSelection();
                  onRespondToOffer?.(false);
                }}
              >
                <Text style={styles.offerBtnText}>Decline</Text>
              </Pressable>
            </View>
          </View>
        )}

        {pendingThreeTeamTrades.filter((p) => p.teamIds.includes(userTeamId)).map((offer) => {
          const proposer = teams.find((t) => t.id === offer.proposerTeamId);
          const isProposer = offer.proposerTeamId === userTeamId;
          const approved = offer.approvedTeamIds.includes(userTeamId);
          const respond = (response: boolean | 'withdraw') => {
            const result = onThreeTeamResponse?.(offer.id, response);
            if (result && !result.ok) setFeedback({ type: 'err', text: result.error ?? 'Could not update proposal.' });
          };
          const teamLabel = (id: string) => teams.find((t) => t.id === id)?.abbreviation ?? id;
          return (
            <View key={offer.id} style={styles.offerCard}>
              <DisplayText style={styles.offerTitle}>THREE-TEAM PROPOSAL</DisplayText>
              <Text style={styles.offerTeam}>From {proposer?.abbreviation ?? offer.proposerTeamId}</Text>
              {offer.legs.map((leg, index) => (
                <Text key={index} style={styles.offerLine}>
                  {teamLabel(leg.fromTeamId)} → {teamLabel(leg.toTeamId)} · {leg.playerIds.map(offerPlayerName).join(', ')}
                  {leg.pickIds.length ? ` · ${offerPickDesc(leg.pickIds, offer.pickProtections, offer.pickSwaps)}` : ''}
                </Text>
              ))}
              <Text style={styles.offerLine}>{approved ? 'Approved · awaiting league tick or other GMs' : 'Your response is needed'}</Text>
              <View style={styles.offerBtnRow}>
                {isProposer ? (
                  <Button label="Withdraw" variant="secondary" onPress={() => respond('withdraw')} />
                ) : !approved ? (
                  <>
                    <Button label="Accept" onPress={() => respond(true)} />
                    <Button label="Decline" variant="secondary" onPress={() => respond(false)} />
                  </>
                ) : null}
              </View>
            </View>
          );
        })}

        {incomingUserTrades.length > 0 && (
          <View style={styles.offerCard}>
            <View style={styles.offerTitleRow}>
              <Icon name="bolt" size={16} color={theme.brand} />
              <DisplayText style={styles.offerTitle}>GM TRADE OFFERS</DisplayText>
            </View>
            {incomingUserTrades.map((offer) => {
              const from = teams.find((t) => t.id === offer.fromTeamId);
              return (
                <View key={offer.id} style={styles.pendingTradeRow}>
                  <Text style={styles.offerTeam}>
                    {from ? `${from.city} ${from.name}` : offer.fromTeamId} propose:
                  </Text>
                  <Text style={styles.offerLine}>
                    You receive: {offer.fromPlayerIds.map(offerPlayerName).join(', ') || '—'}
                    {offer.fromPickIds.length > 0
                      ? ` + ${offerPickDesc(offer.fromPickIds, offer.pickProtections, offer.pickSwaps)}`
                      : ''}
                  </Text>
                  <Text style={styles.offerLine}>
                    You send: {offer.toPlayerIds.map(offerPlayerName).join(', ') || '—'}
                    {offer.toPickIds.length > 0 ? ` + ${offerPickDesc(offer.toPickIds)}` : ''}
                  </Text>
                  <View style={styles.offerBtnRow}>
                    <Pressable
                      style={({ pressed }) => [styles.offerBtn, styles.offerAccept, pressed && styles.pressed]}
                      accessibilityRole="button"
                      accessibilityLabel={`Accept trade offer from ${from?.abbreviation ?? offer.fromTeamId}`}
                      onPress={() => {
                        hapticSelection();
                        const res = onRespondUserTrade?.(offer.id, true);
                        if (res && !res.ok && res.error) {
                          setFeedback({ type: 'err', text: res.error });
                        } else {
                          hapticSuccess();
                        }
                      }}
                    >
                      <Text style={styles.offerBtnText}>Accept</Text>
                    </Pressable>
                    <Pressable
                      style={({ pressed }) => [styles.offerBtn, styles.offerDecline, pressed && styles.pressed]}
                      accessibilityRole="button"
                      accessibilityLabel={`Decline trade offer from ${from?.abbreviation ?? offer.fromTeamId}`}
                      onPress={() => {
                        hapticSelection();
                        onRespondUserTrade?.(offer.id, false);
                      }}
                    >
                      <Text style={styles.offerBtnText}>Decline</Text>
                    </Pressable>
                  </View>
                </View>
              );
            })}
          </View>
        )}

        {myPendingTrades.length > 0 && (
          <View style={styles.offerCard}>
            <View style={styles.offerTitleRow}>
              <Icon name="info" size={16} color={theme.brand} />
              <DisplayText style={styles.offerTitle}>PENDING CPU TRADES</DisplayText>
            </View>
            <Text style={styles.offerLine}>
              Resolves at the start of the next day. Best offer wins when two offers want the same asset.
            </Text>
            {myPendingTrades.map((offer) => {
              const target = teams.find((t) => t.id === offer.toTeamId);
              return (
                <View key={offer.id} style={styles.pendingTradeRow}>
                  <Text style={styles.offerLine}>
                    To {target ? `${target.city} ${target.name}` : offer.toTeamId}: you send{' '}
                    {offer.fromPlayerIds.map(offerPlayerName).join(', ') || '—'}
                    {offer.fromPickIds.length > 0
                      ? ` + ${offerPickDesc(offer.fromPickIds, offer.pickProtections, offer.pickSwaps)}`
                      : ''}
                  </Text>
                  <Text style={styles.offerLine}>
                    You receive: {offer.toPlayerIds.map(offerPlayerName).join(', ') || '—'}
                    {offer.toPickIds.length > 0
                      ? ` + ${offerPickDesc(offer.toPickIds, offer.pickProtections, offer.pickSwaps)}`
                      : ''}
                  </Text>
                  {onWithdrawPendingTrade && (
                    <Pressable
                      style={({ pressed }) => [
                        styles.offerBtn,
                        styles.offerDecline,
                        styles.pendingWithdraw,
                        pressed && styles.pressed,
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel={`Withdraw trade offer to ${target?.abbreviation ?? offer.toTeamId}`}
                      onPress={() => {
                        hapticSelection();
                        onWithdrawPendingTrade(offer.id);
                      }}
                    >
                      <Text style={styles.offerBtnText}>Withdraw</Text>
                    </Pressable>
                  )}
                </View>
              );
            })}
          </View>
        )}

        {outgoingUserTrades.length > 0 && (
          <View style={styles.offerCard}>
            <View style={styles.offerTitleRow}>
              <Icon name="info" size={16} color={theme.brand} />
              <DisplayText style={styles.offerTitle}>PENDING GM TRADES</DisplayText>
            </View>
            {outgoingUserTrades.map((offer) => {
              const target = teams.find((t) => t.id === offer.toTeamId);
              return (
                <View key={offer.id} style={styles.pendingTradeRow}>
                  <Text style={styles.offerLine}>
                    To {target ? `${target.city} ${target.name}` : offer.toTeamId}: you send{' '}
                    {offer.fromPlayerIds.map(offerPlayerName).join(', ') || '—'}
                    {offer.fromPickIds.length > 0
                      ? ` + ${offerPickDesc(offer.fromPickIds, offer.pickProtections, offer.pickSwaps)}`
                      : ''}
                  </Text>
                  <Text style={styles.offerLine}>
                    You receive: {offer.toPlayerIds.map(offerPlayerName).join(', ') || '—'}
                    {offer.toPickIds.length > 0
                      ? ` + ${offerPickDesc(offer.toPickIds, offer.pickProtections, offer.pickSwaps)}`
                      : ''}
                  </Text>
                  {onWithdrawUserTrade && (
                    <Pressable
                      style={({ pressed }) => [
                        styles.offerBtn,
                        styles.offerDecline,
                        styles.pendingWithdraw,
                        pressed && styles.pressed,
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel={`Withdraw GM trade offer to ${target?.abbreviation ?? offer.toTeamId}`}
                      onPress={() => {
                        hapticSelection();
                        onWithdrawUserTrade(offer.id);
                      }}
                    >
                      <Text style={styles.offerBtnText}>Withdraw</Text>
                    </Pressable>
                  )}
                </View>
              );
            })}
          </View>
        )}
    </>
  );
};
