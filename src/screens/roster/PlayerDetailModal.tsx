import React, { useMemo, useState } from 'react';
import { Alert, ScrollView, TouchableOpacity, View } from 'react-native';
import { DisplayText, Text } from '../../components/AppText';
import { PlayerGameLog, type LogGame } from '../../components/PlayerGameLog';
import { BoxScoreModal } from '../../components/BoxScoreModal';
import { PlayerPortrait } from '../../components/PlayerPortrait';
import { PlayerRatingsBreakdown } from '../../components/PlayerRatingsBreakdown';
import { Icon, ModalShell } from '../../components/ui';
import { getPlayerArchetype } from '../../engine/archetype';
import { buyoutDeadMoneyTerms } from '../../engine/buyouts';
import {
  capScaleFor,
  estimateFreeAgentSalary,
  getCareerHorizonYears,
  getContractAsk,
  getContractLengthPreference,
  getExtensionAsk,
  getExtensionMaxYearsToAdd,
  getExtensionOffer,
  maxSalaryFor,
  minimumSalaryFor,
  playerTradeValue,
} from '../../engine/gmActions';
import { getMorale } from '../../engine/morale';
import {
  getMotivation,
  MOTIVATION_DESCRIPTIONS,
  MOTIVATION_LABELS,
} from '../../engine/motivation';
import { ntcAdjustedSalary, NTC_SALARY_PREMIUM } from '../../engine/noTradeClause';
import type { GameSimulationResult } from '../../engine/simulateGame';
import { isOnTradeBlock } from '../../engine/tradeBlock';
import type { Player, PlayoffState, ScheduledGame, Team } from '../../engine/types';
import { hapticSelection, hapticSuccess } from '../../app/haptics';
import { clampRotationMinutes, GAME_TEAM_MINUTES } from '../../app/lineupRules';
import { textOn, useTheme } from '../../theme';
import { ratingValueColor } from '../../utils/grades';
import {
  growthAccessibilityLabel,
  growthText,
  playerGrowth,
} from '../../utils/playerGrowth';
import { formatHeight, statPerGame } from './rosterTable';
import { makeStyles } from './rosterStyles';

interface PlayerDetailModalProps {
  inspectedPlayer: Player;
  teams: Team[];
  players: Player[];
  userTeamId: string;
  salaryCap: number;
  totalRotationMinutes: number;
  playoffs?: PlayoffState | null;
  schedule?: ScheduledGame[];
  /** Offseason: the stats shown are from the season that just ended. */
  isOffseason?: boolean;
  /** Offseason free agency is open (after the draft). */
  freeAgencyOpen?: boolean;
  waiverRank: number | null;
  watchlistIds: string[];
  compareIds: string[];
  onClose: () => void;
  onOpenCompare: () => void;
  toggleCompare: (playerId: string) => void;
  onToggleWatchlist?: (playerId: string) => void;
  onLoadBoxScore?: (gameId: string) => Promise<GameSimulationResult | null>;
  onSignFreeAgent?: (
    playerId: string
  ) => { ok: boolean; error?: string; handled?: boolean } | void;
  onOfferFreeAgent?: (
    playerId: string,
    salary: number,
    years: number,
    noTrade?: boolean
  ) => { ok: boolean; error?: string } | void;
  onWaivePlayer?: (playerId: string) => { ok: boolean; error?: string } | void;
  onClaimWaiver?: (playerId: string) => { ok: boolean; error?: string } | void;
  onBuyoutPlayer?: (playerId: string) => { ok: boolean; error?: string } | void;
  onToggleTradeBlock?: (playerId: string) => void;
  onExtendPlayer?: (
    playerId: string,
    years: number,
    salary: number,
    noTrade?: boolean
  ) => { ok: boolean; error?: string };
  onToggleStarter?: (playerId: string) => { ok: boolean; error?: string } | void;
  onUpdateMinutes?: (playerId: string, minutes: number) => void;
  onTradeForPlayer?: (player: Player) => void;
  runTradeFinder: (player: Player) => void;
}

/** Player card with overview, game log and GM actions. */
export function PlayerDetailModal({
  inspectedPlayer,
  teams,
  players,
  userTeamId,
  salaryCap,
  totalRotationMinutes,
  playoffs,
  schedule,
  isOffseason = false,
  freeAgencyOpen = true,
  waiverRank,
  watchlistIds,
  compareIds,
  onClose,
  onOpenCompare,
  toggleCompare,
  onToggleWatchlist,
  onLoadBoxScore,
  onSignFreeAgent,
  onOfferFreeAgent,
  onWaivePlayer,
  onClaimWaiver,
  onBuyoutPlayer,
  onToggleTradeBlock,
  onExtendPlayer,
  onToggleStarter,
  onUpdateMinutes,
  onTradeForPlayer,
  runTradeFinder,
}: PlayerDetailModalProps) {
  const { theme, showIds, showValuations, showPlayerNumbers } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const inspectedMotivation = getMotivation(inspectedPlayer);
  const [inspectedTab, setInspectedTab] = useState<'overview' | 'games' | 'actions'>('overview');
  const [gameLogBox, setGameLogBox] = useState<{
    game: LogGame;
    box: GameSimulationResult;
  } | null>(null);
  const [prevGameLogPlayerId, setPrevGameLogPlayerId] = useState(inspectedPlayer.id);
  const [extendOpen, setExtendOpen] = useState(false);
  const [extendYears, setExtendYears] = useState(1);
  const [extendSalary, setExtendSalary] = useState(0);
  const [extendNoTrade, setExtendNoTrade] = useState(false);
  const [faOfferOpen, setFaOfferOpen] = useState(false);
  const [faOfferYears, setFaOfferYears] = useState(2);
  const [faOfferSalary, setFaOfferSalary] = useState(0);
  const [faOfferNoTrade, setFaOfferNoTrade] = useState(false);
  if (prevGameLogPlayerId !== inspectedPlayer.id) {
    setPrevGameLogPlayerId(inspectedPlayer.id);
    setGameLogBox(null);
    setFaOfferOpen(false);
  }
  const selectInspectedTab = (tab: 'overview' | 'games' | 'actions') => {
    hapticSelection();
    setInspectedTab(tab);
  };
  const inspectedMinusMinutes = clampRotationMinutes(inspectedPlayer.rotationMinutes - 2);
  const inspectedPlusMinutes = clampRotationMinutes(inspectedPlayer.rotationMinutes + 2);
  const canDecreaseInspected =
    inspectedPlayer.teamId === userTeamId &&
    inspectedMinusMinutes !== inspectedPlayer.rotationMinutes;
  const canIncreaseInspected =
    inspectedPlayer.teamId === userTeamId &&
    inspectedPlusMinutes > inspectedPlayer.rotationMinutes &&
    totalRotationMinutes + (inspectedPlusMinutes - inspectedPlayer.rotationMinutes) <=
      GAME_TEAM_MINUTES;
  return (
    <>
    <ModalShell
        visible={Boolean(inspectedPlayer) && !gameLogBox}
        onClose={() => onClose()}
        closeLabel="Close player details"
        cardStyle={styles.playerModalCard}
        title={(() => {
          const modalTeam = teams.find((t) => t.id === inspectedPlayer.teamId);
          const teamColor = modalTeam?.logo.primaryColor ?? theme.accent;
          return (
            <View style={styles.playerModalTitleWrap}>
              <View style={[styles.playerTeamBand, { backgroundColor: teamColor }]} />
              <View style={styles.playerHero}>
                <PlayerPortrait
                  player={inspectedPlayer}
                  team={modalTeam ?? null}
                  size={92}
                />
                <View style={styles.modalHeaderInfo}>
                  <View style={styles.playerHeroNameRow}>
                    <View
                      style={[
                        styles.jerseyBadge,
                        { backgroundColor: teamColor, borderColor: teamColor },
                      ]}
                    >
                      <DisplayText style={[styles.jerseyBadgeText, { color: textOn(teamColor) }]}>
                        #{inspectedPlayer.jerseyNumber}
                      </DisplayText>
                    </View>
                    <Text style={styles.modalTitle} numberOfLines={2}>
                      {inspectedPlayer.firstName} {inspectedPlayer.lastName}
                    </Text>
                  </View>
              <Text style={styles.modalSub}>
                {inspectedPlayer.position}
                {inspectedPlayer.secondaryPosition
                  ? `/${inspectedPlayer.secondaryPosition}`
                  : ''}{' '}
                • {formatHeight(inspectedPlayer.heightInches)} • Age{' '}
                {inspectedPlayer.age}
              </Text>
              <View style={styles.archetypeBadge}>
                <Text style={styles.archetypeBadgeText}>
                  {getPlayerArchetype(inspectedPlayer)}
                </Text>
              </View>
              {compareIds.length >= 2 && (
                <TouchableOpacity
                  style={styles.compareBtn}
                  onPress={() => onOpenCompare()}
                  accessibilityRole="button"
                  accessibilityLabel={`Compare ${compareIds.length} players`}
                >
                  <Text style={styles.compareBtnText}>
                    {compareIds.length > 2 ? `Compare (${compareIds.length}) →` : 'Compare →'}
                  </Text>
                </TouchableOpacity>
              )}
                </View>
              </View>
            </View>
          );
        })()}
      >
        <View style={styles.detailTabs}>
          {(['overview', 'games', 'actions'] as const).map((tab) => {
            const active = inspectedTab === tab;
            return (
              <TouchableOpacity
                key={tab}
                style={[styles.detailTab, active && styles.detailTabActive]}
                activeOpacity={0.75}
                onPress={() => selectInspectedTab(tab)}
                accessibilityRole="button"
                accessibilityLabel={
                  tab === 'overview'
                    ? 'Player overview'
                    : tab === 'games'
                      ? 'Player game log'
                      : 'Player actions'
                }
                accessibilityState={{ selected: active }}
              >
                <Text
                  style={[styles.detailTabText, active && styles.detailTabTextActive]}
                >
                  {tab === 'overview' ? 'Overview' : tab === 'games' ? 'Games' : 'Actions'}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
              <ScrollView
                style={styles.playerModalScroll}
                contentContainerStyle={styles.playerModalScrollContent}
                nestedScrollEnabled
              >
              {inspectedTab === 'overview' && (
                <>
              <View style={styles.detailStatRow}>
                {(() => {
                  const teamColor =
                    teams.find((t) => t.id === inspectedPlayer.teamId)?.logo.primaryColor ??
                    theme.accent;
                  return (
                    <>
                      <View style={[styles.detailStatBox, { borderTopColor: teamColor }]}>
                        <DisplayText
                          style={[
                            styles.detailStatNum,
                            { color: ratingValueColor(inspectedPlayer.ratings.overall) },
                          ]}
                        >
                          {inspectedPlayer.ratings.overall}
                        </DisplayText>
                        <Text style={styles.detailStatLabel}>OVR</Text>
                        {(() => {
                          const growth = playerGrowth(inspectedPlayer);
                          if (!growth) return null;
                          return (
                            <Text
                              style={[
                                styles.detailGrowth,
                                {
                                  color:
                                    growth.delta > 0
                                      ? theme.success
                                      : growth.delta < 0
                                        ? theme.danger
                                        : theme.textDim,
                                },
                              ]}
                              accessibilityLabel={growthAccessibilityLabel(growth.delta)}
                            >
                              {growth.delta === 0
                                ? 'Same as start'
                                : `${growthText(growth.delta)} vs start`}
                            </Text>
                          );
                        })()}
                      </View>
                      <View style={[styles.detailStatBox, { borderTopColor: teamColor }]}>
                        <DisplayText
                          style={[
                            styles.detailStatNum,
                            { color: ratingValueColor(inspectedPlayer.ratings.potential) },
                          ]}
                        >
                          {inspectedPlayer.ratings.potential}
                        </DisplayText>
                        <Text style={styles.detailStatLabel}>POT</Text>
                      </View>
                      {showValuations && (
                        <View style={[styles.detailStatBox, { borderTopColor: teamColor }]}>
                          <DisplayText style={styles.detailStatNum}>
                            ~{Math.round(playerTradeValue(inspectedPlayer))}
                          </DisplayText>
                          <Text style={styles.detailStatLabel}>VALUE</Text>
                        </View>
                      )}
                    </>
                  );
                })()}
              </View>
              <Text style={styles.modalSection}>
                {isOffseason ? 'LAST SEASON AVERAGES' : 'SEASON AVERAGES'}
              </Text>
              {inspectedPlayer.seasonStats.gamesPlayed === 0 ? (
                <View style={styles.infoBox}>
                  <Text style={styles.infoText}>
                    {isOffseason ? 'No games played last season.' : 'No games played yet this season.'}
                  </Text>
                </View>
              ) : (
              <View style={styles.statGrid}>
                {(() => {
                  const s = inspectedPlayer.seasonStats;
                  const gp = Math.max(1, s.gamesPlayed);
                  const fgPct =
                    s.fgAttempted > 0
                      ? ((s.fgMade / s.fgAttempted) * 100).toFixed(1)
                      : '0.0';
                  const tpPct =
                    s.threePtAttempted > 0
                      ? ((s.threePtMade / s.threePtAttempted) * 100).toFixed(1)
                      : '0.0';
                  return [
                    { k: 'GP', v: String(s.gamesPlayed) },
                    { k: 'MIS', v: String(inspectedPlayer.gamesMissed ?? 0) },
                    { k: 'PPG', v: (s.points / gp).toFixed(1) },
                    { k: 'RPG', v: (s.rebounds / gp).toFixed(1) },
                    { k: 'APG', v: (s.assists / gp).toFixed(1) },
                    { k: 'FG%', v: `${fgPct}%` },
                    { k: '3P%', v: `${tpPct}%` },
                  ].map((item, idx) => (
                    <View
                      key={item.k}
                      style={[styles.statBox, idx > 0 && styles.statBoxDivider]}
                    >
                      <Text style={styles.statVal}>{item.v}</Text>
                      <Text style={styles.statLbl}>{item.k}</Text>
                    </View>
                  ));
                })()}
              </View>
              )}

              {inspectedPlayer.injury && inspectedPlayer.injury.daysRemaining > 0 && (
                <Text style={[styles.noteText, { color: theme.danger, fontWeight: '700' }]}>
                  INJURED: {inspectedPlayer.injury.description} (
                  {inspectedPlayer.injury.seasonEnding
                    ? 'out for the season'
                    : `${inspectedPlayer.injury.daysRemaining}d left`}
                  )
                </Text>
              )}

              {inspectedPlayer.injuryHistory && inspectedPlayer.injuryHistory.length > 0 && (
                <Text style={styles.noteText}>
                  Injury history: {inspectedPlayer.injuryHistory.length} recorded
                  {inspectedPlayer.injuryHistory.some((h) => h.daysOut >= 400)
                    ? ' (incl. season-ending)'
                    : ''}
                </Text>
              )}

              {(inspectedPlayer.careerStats || inspectedPlayer.awards) && (
                <>
                  <Text style={styles.modalSection}>CAREER & LEGACY</Text>
                  <View style={styles.infoBox}>
                    <Text style={styles.infoText}>
                      {inspectedPlayer.careerStats
                        ? `${inspectedPlayer.careerStats.gamesPlayed} GP • ${statPerGame(inspectedPlayer.careerStats.points, inspectedPlayer.careerStats.gamesPlayed)} PPG • ${statPerGame(inspectedPlayer.careerStats.rebounds, inspectedPlayer.careerStats.gamesPlayed)} RPG • ${statPerGame(inspectedPlayer.careerStats.assists, inspectedPlayer.careerStats.gamesPlayed)} APG`
                        : 'Rookie / Year 1'}
                    </Text>
                    {inspectedPlayer.awards &&
                      (inspectedPlayer.awards.championships > 0 ||
                        inspectedPlayer.awards.mvps > 0 ||
                        inspectedPlayer.awards.finalsMvps > 0 ||
                        (inspectedPlayer.awards.roy ?? 0) > 0 ||
                        (inspectedPlayer.awards.dpoy ?? 0) > 0 ||
                        (inspectedPlayer.awards.allStar ?? 0) > 0 ||
                        (inspectedPlayer.awards.allNba ?? 0) > 0) && (
                        <View style={styles.awardBadgeRow}>
                          {inspectedPlayer.awards.championships > 0 && (
                            <View style={styles.awardBadge}>
                              <Icon name="trophy" size={12} color={theme.goldLight} />
                              <Text style={styles.awardBadgeText}>
                                {inspectedPlayer.awards.championships}x Champ
                              </Text>
                            </View>
                          )}
                          {inspectedPlayer.awards.mvps > 0 && (
                            <View style={styles.awardBadge}>
                              <Icon name="star-filled" size={12} color={theme.goldLight} />
                              <Text style={styles.awardBadgeText}>
                                {inspectedPlayer.awards.mvps}x MVP
                              </Text>
                            </View>
                          )}
                          {inspectedPlayer.awards.finalsMvps > 0 && (
                            <View style={styles.awardBadge}>
                              <Icon name="star" size={12} color={theme.goldLight} />
                              <Text style={styles.awardBadgeText}>
                                {inspectedPlayer.awards.finalsMvps}x FMVP
                              </Text>
                            </View>
                          )}
                          {(inspectedPlayer.awards.roy ?? 0) > 0 && (
                            <View style={styles.awardBadge}>
                              <Icon name="check" size={12} color={theme.success} />
                              <Text style={styles.awardBadgeText}>
                                {inspectedPlayer.awards.roy}x ROY
                              </Text>
                            </View>
                          )}
                          {(inspectedPlayer.awards.dpoy ?? 0) > 0 && (
                            <View style={styles.awardBadge}>
                              <Icon name="lock" size={12} color={theme.textBody} />
                              <Text style={styles.awardBadgeText}>
                                {inspectedPlayer.awards.dpoy}x DPOY
                              </Text>
                            </View>
                          )}
                          {(inspectedPlayer.awards.allNba ?? 0) > 0 && (
                            <View style={styles.awardBadge}>
                              <Text style={styles.awardBadgeText}>
                                {inspectedPlayer.awards.allNba}x All-NBA
                              </Text>
                            </View>
                          )}
                          {(inspectedPlayer.awards.allStar ?? 0) > 0 && (
                            <View style={styles.awardBadge}>
                              <Text style={styles.awardBadgeText}>
                                {inspectedPlayer.awards.allStar}x All-Star
                              </Text>
                            </View>
                          )}
                        </View>
                      )}
                  </View>
                </>
              )}

              <Text style={styles.modalSection}>ATTRIBUTES</Text>
              <View style={styles.attributesWrap}>
                <PlayerRatingsBreakdown ratings={inspectedPlayer.ratings} />
              </View>

              {showPlayerNumbers && (
                <>
                  <Text style={styles.modalSection}>DEBUG NUMBERS</Text>
                  <View style={styles.infoBox}>
                    <Text style={styles.infoText}>
                      Morale {getMorale(inspectedPlayer)}/100 · Rotation{' '}
                      {inspectedPlayer.rotationMinutes} min · Durability{' '}
                      {inspectedPlayer.ratings.durability} · Games missed{' '}
                      {inspectedPlayer.gamesMissed ?? 0}
                    </Text>
                    <Text style={styles.infoText}>
                      Injury:{' '}
                      {inspectedPlayer.injury
                        ? `${inspectedPlayer.injury.daysRemaining}d remaining`
                        : 'none'}
                      {' · '}OVR {inspectedPlayer.ratings.overall} / POT{' '}
                      {inspectedPlayer.ratings.potential}
                    </Text>
                  </View>
                </>
              )}

              <Text style={styles.modalSection}>CONTRACT</Text>
              <View style={styles.infoBox}>
                <Text style={styles.contractMain}>
                  {inspectedPlayer.teamId
                    ? `$${(inspectedPlayer.contract.annualSalary / 1_000_000).toFixed(1)}M / yr • ${inspectedPlayer.contract.yearsRemaining} yr(s) left`
                    : `Unsigned Free Agent (Est. $${(estimateFreeAgentSalary(inspectedPlayer, capScaleFor(salaryCap)) / 1_000_000).toFixed(1)}M/yr)`}
                </Text>
                {inspectedPlayer.contract.salaryByYear &&
                  inspectedPlayer.contract.salaryByYear.length > 1 && (
                    <Text style={styles.contractNote}>
                      Salary by year (this season first):{' '}
                      {inspectedPlayer.contract.salaryByYear
                        .map((salary) => `$${(salary / 1_000_000).toFixed(1)}M`)
                        .join(' · ')}
                    </Text>
                  )}
                {inspectedPlayer.contract.teamOption && (
                  <Text style={styles.contractNote}>Final season is a team option</Text>
                )}
                {getCareerHorizonYears(inspectedPlayer) <= 1 && (
                  <Text style={styles.contractNote}>
                    Final season — plans to retire after this one
                  </Text>
                )}
                {inspectedPlayer.contract.over36 && (
                  <Text style={styles.contractNote}>
                    Over-36 deal: ${(inspectedPlayer.contract.over36.capHit / 1_000_000).toFixed(1)}M cap
                    hit this season
                  </Text>
                )}
                {inspectedPlayer.contract.twoWay && (
                  <Text style={styles.contractNote}>
                    Two-way contract — cannot play in the playoffs
                  </Text>
                )}
                {inspectedPlayer.contract.noTrade && (
                  <Text style={styles.contractNote}>
                    No-trade clause — he must approve any trade destination
                  </Text>
                )}
                {inspectedPlayer.teamId && (
                  <Text style={styles.contractNote}>Morale: {getMorale(inspectedPlayer)}/100</Text>
                )}
                {inspectedMotivation && (
                  <Text style={styles.contractNote}>
                    Motivation: {MOTIVATION_LABELS[inspectedMotivation]} —{' '}
                    {MOTIVATION_DESCRIPTIONS[inspectedMotivation]}
                  </Text>
                )}
                {showIds && (
                  <Text style={styles.contractNote}>
                    Player ID: {inspectedPlayer.id}
                    {inspectedPlayer.teamId ? ` · Team ID: ${inspectedPlayer.teamId}` : ''}
                  </Text>
                )}
              </View>
                </>
              )}

              {inspectedTab === 'games' && (
                <>
                  <Text style={[styles.modalSection, styles.modalSectionFirst]}>
                    GAME LOG
                  </Text>
                  <PlayerGameLog
                    player={inspectedPlayer}
                    teams={teams}
                    schedule={schedule}
                    playoffs={playoffs}
                    players={players}
                    onLoadBoxScore={onLoadBoxScore}
                    onOpenBoxScore={setGameLogBox}
                  />
                </>
              )}

              {inspectedTab === 'actions' && (
                <>
              {inspectedPlayer.teamId === userTeamId && (
                <View style={styles.gmActions}>
                  <Text style={[styles.modalSection, styles.modalSectionFirst]}>
                    CONTRACT & ROLE
                  </Text>
                  <View style={styles.minutesRow}>
                    <Text style={styles.minutesLabel}>
                      Rotation Target: {inspectedPlayer.rotationMinutes} min
                    </Text>
                    <View style={styles.minBtns}>
                      <TouchableOpacity
                        style={[styles.minBtn, !canDecreaseInspected && styles.btnDisabled]}
                        disabled={!canDecreaseInspected}
                        onPress={() =>
                          onUpdateMinutes?.(inspectedPlayer.id, inspectedMinusMinutes)
                        }
                        accessibilityRole="button"
                        accessibilityLabel="Decrease rotation minutes by 2"
                        accessibilityState={{ disabled: !canDecreaseInspected }}
                      >
                        <Text style={styles.minBtnText}>-2</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.minBtn, !canIncreaseInspected && styles.btnDisabled]}
                        disabled={!canIncreaseInspected}
                        onPress={() =>
                          onUpdateMinutes?.(inspectedPlayer.id, inspectedPlusMinutes)
                        }
                        accessibilityRole="button"
                        accessibilityLabel="Increase rotation minutes by 2"
                        accessibilityState={{ disabled: !canIncreaseInspected }}
                      >
                        <Text style={styles.minBtnText}>+2</Text>
                      </TouchableOpacity>
                    </View>
                  </View>

                  {inspectedPlayer.contract.yearsRemaining <= 2 && onExtendPlayer && (
                    (() => {
                      const capScale = capScaleFor(salaryCap);
                      const maxAdded = getExtensionMaxYearsToAdd(inspectedPlayer);
                      if (maxAdded <= 0) {
                        return (
                          <Text style={styles.noteText}>
                            Not eligible for an extension: he does not plan to play beyond this contract.
                          </Text>
                        );
                      }
                      const offer = getExtensionOffer(inspectedPlayer, capScale);
                      const maxSalary = maxSalaryFor(salaryCap);
                      const defaultSalary = Math.min(maxSalary, offer.annualSalary);
                      if (!extendOpen) {
                        return (
                          <TouchableOpacity
                            style={styles.extendBtn}
                            onPress={() => {
                              setExtendOpen(true);
                              setExtendNoTrade(false);
                              setExtendYears(offer.yearsToAdd);
                              setExtendSalary(defaultSalary);
                            }}
                            accessibilityRole="button"
                            accessibilityLabel={`Negotiate Extension (default +${offer.yearsToAdd}y @ $${(defaultSalary / 1_000_000).toFixed(1)}M/yr)`}
                          >
                            <Text style={styles.extendBtnTitle}>Negotiate Extension</Text>
                            <Text style={styles.extendBtnSub}>
                              Default +{offer.yearsToAdd}y @ ${(defaultSalary / 1_000_000).toFixed(1)}M/yr
                            </Text>
                          </TouchableOpacity>
                        );
                      }
                      const askBase = getExtensionAsk(inspectedPlayer, capScale, extendYears);
                      const ask = Math.min(maxSalary, askBase);
                      const displayAsk = Math.min(
                        maxSalary,
                        extendNoTrade ? ntcAdjustedSalary(askBase) : askBase
                      );
                      const atMaxSalary = extendSalary >= maxSalary;
                      const newTotal = inspectedPlayer.contract.yearsRemaining + extendYears;
                      return (
                        <View style={styles.extBox}>
                          <View style={styles.extRow}>
                            <Text style={styles.extLabel}>Salary</Text>
                            <TouchableOpacity
                              style={styles.extChip}
                              onPress={() =>
                                setExtendSalary((v) => Math.max(minimumSalaryFor(inspectedPlayer), v - 500_000))
                              }
                            >
                              <Text style={styles.extChipText}>−$0.5M</Text>
                            </TouchableOpacity>
                            <Text style={styles.extSalary}>
                              ${(extendSalary / 1_000_000).toFixed(1)}M/yr
                            </Text>
                            <TouchableOpacity
                              style={[styles.extChip, atMaxSalary && { opacity: 0.4 }]}
                              disabled={atMaxSalary}
                              onPress={() => setExtendSalary((v) => Math.min(maxSalary, v + 500_000))}
                            >
                              <Text style={styles.extChipText}>+$0.5M</Text>
                            </TouchableOpacity>
                            {atMaxSalary && <Text style={styles.extChipText}>Max</Text>}
                            {extendSalary !== displayAsk && (
                              <TouchableOpacity
                                style={styles.extChip}
                                onPress={() => setExtendSalary(displayAsk)}
                              >
                                <Text style={styles.extChipText}>
                                  Ask ${(displayAsk / 1_000_000).toFixed(1)}M
                                </Text>
                              </TouchableOpacity>
                            )}
                          </View>
                          <View style={styles.extRow}>
                            <Text style={styles.extLabel}>Add years</Text>
                            {Array.from({ length: maxAdded }, (_, i) => i + 1).map((y) => (
                              <TouchableOpacity
                                key={y}
                                style={[styles.extChip, extendYears === y && styles.extChipActive]}
                                onPress={() => {
                                  setExtendYears(y);
                                  const base = getExtensionAsk(inspectedPlayer, capScale, y);
                                  setExtendSalary(
                                    Math.max(
                                      minimumSalaryFor(inspectedPlayer),
                                      Math.min(
                                        maxSalary,
                                        extendNoTrade ? ntcAdjustedSalary(base) : base
                                      )
                                    )
                                  );
                                }}
                              >
                                <Text
                                  style={[
                                    styles.extChipText,
                                    extendYears === y && styles.extChipTextActive,
                                  ]}
                                >
                                  +{y}y
                                </Text>
                              </TouchableOpacity>
                            ))}
                          </View>
                          <Text style={styles.extAsk}>
                            He asks ${(displayAsk / 1_000_000).toFixed(1)}M/yr to add {extendYears} year
                            {extendYears === 1 ? '' : 's'} ({newTotal} total)
                            {extendNoTrade ? ` — includes a no-trade clause (+${Math.round((NTC_SALARY_PREMIUM - 1) * 100)}%)` : ''}
                          </Text>
                          <Text style={styles.contractNote}>
                            His current ${(inspectedPlayer.contract.annualSalary / 1_000_000).toFixed(1)}M/yr
                            runs {inspectedPlayer.contract.yearsRemaining} more year
                            {inspectedPlayer.contract.yearsRemaining === 1 ? '' : 's'}; the new salary
                            starts after that.
                          </Text>
                          {inspectedPlayer.contract.noTrade && !extendNoTrade && (
                            <Text style={styles.extWarn}>
                              His current no-trade clause is not part of this extension.
                            </Text>
                          )}
                          {extendSalary < displayAsk ? (
                            <Text style={styles.extWarn}>
                              Below his asking price — he will reject this offer.
                            </Text>
                          ) : extendSalary > ask ? (
                            <Text style={styles.extAsk}>Above his asking price — he will sign.</Text>
                          ) : null}
                          <TouchableOpacity
                            style={[styles.extChip, extendNoTrade && styles.extChipActive]}
                            onPress={() => {
                              const next = !extendNoTrade;
                              setExtendNoTrade(next);
                              // Keep the offer at the asking price when the
                              // clause changes the ask (same as re-sign/offers).
                              if (extendSalary === ask || extendSalary === displayAsk) {
                                setExtendSalary(
                                  Math.max(
                                    minimumSalaryFor(inspectedPlayer),
                                    Math.min(
                                      maxSalary,
                                      next ? ntcAdjustedSalary(askBase) : askBase
                                    )
                                  )
                                );
                              }
                            }}
                            accessibilityRole="button"
                            accessibilityLabel="Include a no-trade clause"
                            accessibilityState={{ selected: extendNoTrade }}
                          >
                            <Text
                              style={[
                                styles.extChipText,
                                extendNoTrade && styles.extChipTextActive,
                              ]}
                            >
                              No-trade clause
                            </Text>
                          </TouchableOpacity>
                          <View style={styles.extBtns}>
                            <TouchableOpacity
                              style={styles.extCancelBtn}
                              onPress={() => setExtendOpen(false)}
                            >
                              <Text style={styles.extChipText}>Cancel</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={styles.extSubmitBtn}
                              onPress={() => {
                                const res = onExtendPlayer(
                                  inspectedPlayer.id,
                                  extendYears,
                                  extendSalary,
                                  extendNoTrade
                                );
                                if (res.ok) {
                                  hapticSuccess();
                                  setExtendOpen(false);
                                } else {
                                  Alert.alert('Extension', res.error ?? 'The offer was rejected.');
                                }
                              }}
                            >
                              <Text style={styles.extSubmitText}>Submit Offer</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      );
                    })()
                  )}

                  <View style={styles.gmBtnGrid}>
                    <TouchableOpacity
                      style={styles.gmActionBtn}
                      onPress={() => {
                        const res = onToggleStarter?.(inspectedPlayer.id);
                        if (res && !res.ok) {
                          Alert.alert('Lineup', res.error ?? 'Could not change the starter.');
                        }
                      }}
                    >
                      <Text style={styles.gmActionText}>
                        {teams
                          .find((t) => t.id === userTeamId)
                          ?.startingLineupIds?.includes(inspectedPlayer.id)
                          ? 'Remove Starter'
                          : 'Make Starter'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}

              {inspectedPlayer.teamId !== null && (
                <>
                  <Text
                    style={[
                      styles.modalSection,
                      inspectedPlayer.teamId !== userTeamId && styles.modalSectionFirst,
                    ]}
                  >
                    TRADE
                  </Text>
                  {inspectedPlayer.teamId === userTeamId && onToggleTradeBlock && (
                    <View style={styles.gmBtnGrid}>
                      <TouchableOpacity
                        style={styles.gmActionBtn}
                        onPress={() => onToggleTradeBlock(inspectedPlayer.id)}
                      >
                        <Text style={styles.gmActionText}>
                          {isOnTradeBlock(
                            teams.find((t) => t.id === userTeamId),
                            inspectedPlayer.id
                          )
                            ? 'Remove from Trade Block'
                            : 'Put on Trade Block'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  )}
                  <View style={styles.finderBox}>
                    <TouchableOpacity
                      style={styles.finderBtn}
                      onPress={() => runTradeFinder(inspectedPlayer)}
                    >
                      <Text style={styles.finderBtnText}>Trade Finder</Text>
                    </TouchableOpacity>
                  </View>
                  {inspectedPlayer.teamId !== userTeamId && onTradeForPlayer && (
                    <TouchableOpacity
                      style={[styles.signBtn, styles.signBtnFlat]}
                      onPress={() => {
                        onTradeForPlayer(inspectedPlayer);
                        onClose();
                      }}
                    >
                      <Text style={styles.signBtnText}>
                        Trade for {inspectedPlayer.firstName} {inspectedPlayer.lastName}
                      </Text>
                    </TouchableOpacity>
                  )}
                </>
              )}

              {inspectedPlayer.teamId === null && (
                <>
                  <Text style={[styles.modalSection, styles.modalSectionFirst]}>
                    ACQUIRE
                  </Text>
                  {inspectedPlayer.onWaivers ? (
                    <>
                      <Text style={styles.noteText}>
                        On waivers (priority #{waiverRank ?? '—'}) — claim before it clears or a
                        CPU team with better priority does.
                      </Text>
                      <TouchableOpacity
                        style={[styles.signBtn, styles.signBtnFlat]}
                        onPress={() => {
                          const res = onClaimWaiver?.(inspectedPlayer.id);
                          if (res && !res.ok) {
                            Alert.alert('Waivers', res.error ?? 'Could not claim the player.');
                            return;
                          }
                          hapticSuccess();
                          onClose();
                        }}
                      >
                        <Text style={styles.signBtnText}>Claim off Waivers</Text>
                      </TouchableOpacity>
                    </>
                  ) : freeAgencyOpen ? (
                    <>
                      <TouchableOpacity
                        style={[styles.signBtn, styles.signBtnFlat]}
                        onPress={() => {
                          const res = onSignFreeAgent?.(inspectedPlayer.id);
                          if (res && !res.ok) {
                            // A rival-offer Alert was already shown by App; do not stack another.
                            if (!res.handled) {
                              Alert.alert('Free Agency', res.error ?? 'Could not sign the player.');
                            }
                            return;
                          }
                          hapticSuccess();
                          onClose();
                        }}
                      >
                        <Text style={styles.signBtnText}>Sign to Roster</Text>
                      </TouchableOpacity>
                      {onOfferFreeAgent && (() => {
                        const capScale = capScaleFor(salaryCap);
                        const pref = getContractLengthPreference(inspectedPlayer);
                        const maxSalary = maxSalaryFor(salaryCap);
                        const plainAsk = Math.min(
                          maxSalary,
                          getContractAsk(inspectedPlayer, capScale, faOfferYears)
                        );
                        const displayAsk = Math.min(
                          maxSalary,
                          faOfferNoTrade ? ntcAdjustedSalary(plainAsk) : plainAsk
                        );
                        const atMaxSalary = faOfferSalary >= maxSalary;
                        if (!faOfferOpen) {
                          return (
                            <TouchableOpacity
                              style={styles.extendBtn}
                              onPress={() => {
                                const years = pref.preferredYears;
                                const baseAsk = Math.min(
                                  maxSalary,
                                  getContractAsk(inspectedPlayer, capScale, years)
                                );
                                setFaOfferYears(years);
                                setFaOfferSalary(
                                  Math.max(minimumSalaryFor(inspectedPlayer), baseAsk)
                                );
                                setFaOfferNoTrade(false);
                                setFaOfferOpen(true);
                              }}
                              accessibilityRole="button"
                              accessibilityLabel={`Negotiate Contract (default ${pref.preferredYears}y @ $${(Math.min(maxSalary, getContractAsk(inspectedPlayer, capScale, pref.preferredYears)) / 1_000_000).toFixed(1)}M/yr)`}
                            >
                              <Text style={styles.extendBtnTitle}>Negotiate Contract</Text>
                              <Text style={styles.extendBtnSub}>
                                Default {pref.preferredYears}y @ ${(Math.min(maxSalary, getContractAsk(inspectedPlayer, capScale, pref.preferredYears)) / 1_000_000).toFixed(1)}M/yr
                              </Text>
                            </TouchableOpacity>
                          );
                        }
                        return (
                          <View style={styles.extBox}>
                            <View style={styles.extRow}>
                              <Text style={styles.extLabel}>Salary</Text>
                              <TouchableOpacity
                                style={styles.extChip}
                                onPress={() =>
                                  setFaOfferSalary((v) =>
                                    Math.max(minimumSalaryFor(inspectedPlayer), v - 500_000)
                                  )
                                }
                              >
                                <Text style={styles.extChipText}>−$0.5M</Text>
                              </TouchableOpacity>
                              <Text style={styles.extSalary}>
                                ${(faOfferSalary / 1_000_000).toFixed(1)}M/yr
                              </Text>
                              <TouchableOpacity
                                style={[styles.extChip, atMaxSalary && { opacity: 0.4 }]}
                                disabled={atMaxSalary}
                                onPress={() =>
                                  setFaOfferSalary((v) => Math.min(maxSalary, v + 500_000))
                                }
                              >
                                <Text style={styles.extChipText}>+$0.5M</Text>
                              </TouchableOpacity>
                              {atMaxSalary && <Text style={styles.extChipText}>Max</Text>}
                              {faOfferSalary !== displayAsk && (
                                <TouchableOpacity
                                  style={styles.extChip}
                                  onPress={() => setFaOfferSalary(displayAsk)}
                                >
                                  <Text style={styles.extChipText}>
                                    Ask ${(displayAsk / 1_000_000).toFixed(1)}M
                                  </Text>
                                </TouchableOpacity>
                              )}
                            </View>
                            <View style={styles.extRow}>
                              <Text style={styles.extLabel}>Length</Text>
                              {[1, 2, 3, 4].map((y) => (
                                <TouchableOpacity
                                  key={y}
                                  style={[
                                    styles.extChip,
                                    faOfferYears === y && styles.extChipActive,
                                  ]}
                                  onPress={() => {
                                    setFaOfferYears(y);
                                    const base = getContractAsk(inspectedPlayer, capScale, y);
                                    setFaOfferSalary(
                                      Math.max(
                                        minimumSalaryFor(inspectedPlayer),
                                        Math.min(
                                          maxSalary,
                                          faOfferNoTrade ? ntcAdjustedSalary(base) : base
                                        )
                                      )
                                    );
                                  }}
                                >
                                  <Text
                                    style={[
                                      styles.extChipText,
                                      faOfferYears === y && styles.extChipTextActive,
                                    ]}
                                  >
                                    {y}y
                                  </Text>
                                </TouchableOpacity>
                              ))}
                            </View>
                            <Text style={styles.extAsk}>
                              Asks ${(displayAsk / 1_000_000).toFixed(1)}M/yr for {faOfferYears} year
                              {faOfferYears === 1 ? '' : 's'}
                              {faOfferNoTrade
                                ? ` — includes a no-trade clause (+${Math.round((NTC_SALARY_PREMIUM - 1) * 100)}%)`
                                : ''}
                            </Text>
                            <TouchableOpacity
                              style={[styles.extChip, faOfferNoTrade && styles.extChipActive]}
                              onPress={() => {
                                const next = !faOfferNoTrade;
                                setFaOfferNoTrade(next);
                                if (faOfferSalary === plainAsk || faOfferSalary === displayAsk) {
                                  const base = getContractAsk(
                                    inspectedPlayer,
                                    capScale,
                                    faOfferYears
                                  );
                                  setFaOfferSalary(
                                    Math.max(
                                      minimumSalaryFor(inspectedPlayer),
                                      Math.min(
                                        maxSalary,
                                        next ? ntcAdjustedSalary(base) : base
                                      )
                                    )
                                  );
                                }
                              }}
                              accessibilityRole="button"
                              accessibilityLabel="Include a no-trade clause"
                              accessibilityState={{ selected: faOfferNoTrade }}
                            >
                              <Text
                                style={[
                                  styles.extChipText,
                                  faOfferNoTrade && styles.extChipTextActive,
                                ]}
                              >
                                No-trade clause
                              </Text>
                            </TouchableOpacity>
                            {faOfferSalary < displayAsk && (
                              <Text style={styles.extWarn}>
                                {isOffseason
                                  ? 'Below his asking price — he may reject and wait for a better offer.'
                                  : 'Below his asking price — he will reject this offer.'}
                              </Text>
                            )}
                            <View style={styles.extBtns}>
                              <TouchableOpacity
                                style={styles.extCancelBtn}
                                onPress={() => setFaOfferOpen(false)}
                              >
                                <Text style={styles.extChipText}>Cancel</Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                style={styles.extSubmitBtn}
                                onPress={() => {
                                  const res = onOfferFreeAgent(
                                    inspectedPlayer.id,
                                    faOfferSalary,
                                    faOfferYears,
                                    faOfferNoTrade
                                  );
                                  if (res && !res.ok) return;
                                  hapticSuccess();
                                  setFaOfferOpen(false);
                                  onClose();
                                }}
                              >
                                <Text style={styles.extSubmitText}>Submit Offer</Text>
                              </TouchableOpacity>
                            </View>
                          </View>
                        );
                      })()}
                    </>
                  ) : (
                    <Text style={styles.noteText}>
                      Free agency opens after the draft.
                    </Text>
                  )}
                </>
              )}

              {inspectedPlayer.teamId === userTeamId && (
                <>
                  <Text style={[styles.modalSection, styles.dangerSection]}>RELEASE</Text>
                  <View style={styles.gmBtnGrid}>
                    <TouchableOpacity
                      style={[styles.gmActionBtn, styles.gmDangerBtn]}
                      onPress={() => {
                        Alert.alert(
                          'Waive player?',
                          `Waive ${inspectedPlayer.firstName} ${inspectedPlayer.lastName}? He leaves your roster and his salary stays on your cap. You can tap Undo right after.`,
                          [
                            { text: 'Cancel', style: 'cancel' },
                            {
                              text: 'Waive',
                              style: 'destructive',
                              onPress: () => {
                                const res = onWaivePlayer?.(inspectedPlayer.id);
                                if (res && !res.ok) {
                                  Alert.alert(
                                    'Waivers',
                                    res.error ?? 'Could not waive the player.'
                                  );
                                  return;
                                }
                                onClose();
                              },
                            },
                          ]
                        );
                      }}
                    >
                      <Text style={[styles.gmActionText, styles.gmDangerText]}>
                        Waive Player
                      </Text>
                    </TouchableOpacity>
                    {onBuyoutPlayer && (
                      <TouchableOpacity
                        style={[styles.gmActionBtn, styles.gmDangerBtn]}
                        onPress={() => {
                          const terms = buyoutDeadMoneyTerms(inspectedPlayer.contract);
                          const schedule =
                            terms?.salaryByYear ??
                            Array.from(
                              { length: Math.max(1, terms?.yearsRemaining ?? 1) },
                              () => terms?.annualSalary ?? 0
                            );
                          const amounts = schedule.map(
                            (v) => `$${(v / 1_000_000).toFixed(1)}M`
                          );
                          const same = amounts.every((a) => a === amounts[0]);
                          const payText = same
                            ? `${amounts[0]}/yr for ${schedule.length} year(s)`
                            : `${amounts.join(' / ')} over ${schedule.length} year(s)`;
                          Alert.alert(
                            'Buy out contract?',
                            `Release ${inspectedPlayer.firstName} ${inspectedPlayer.lastName} and pay ${payText} against the cap. He cannot re-sign with you this season.`,
                            [
                              { text: 'Cancel', style: 'cancel' },
                              {
                                text: 'Buy Out',
                                style: 'destructive',
                                onPress: () => {
                                  const res = onBuyoutPlayer(inspectedPlayer.id);
                                  if (res && !res.ok) {
                                    Alert.alert(
                                      'Buyout',
                                      res.error ?? 'Could not buy out the contract.'
                                    );
                                    return;
                                  }
                                  onClose();
                                },
                              },
                            ]
                          );
                        }}
                      >
                        <Text style={[styles.gmActionText, styles.gmDangerText]}>
                          Buy Out
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </>
              )}

              <Text style={styles.modalSection}>TRACK</Text>
              <View style={styles.vsBtnRow}>
                {onToggleWatchlist && (
                  <TouchableOpacity
                    style={[
                      styles.vsBtn,
                      styles.vsBtnHalf,
                      watchlistIds.includes(inspectedPlayer.id) && styles.watchBtnActive,
                    ]}
                    activeOpacity={0.7}
                    accessibilityRole="button"
                    accessibilityLabel={
                      watchlistIds.includes(inspectedPlayer.id)
                        ? `Remove ${inspectedPlayer.firstName} ${inspectedPlayer.lastName} from watchlist`
                        : `Add ${inspectedPlayer.firstName} ${inspectedPlayer.lastName} to watchlist`
                    }
                    accessibilityState={{ selected: watchlistIds.includes(inspectedPlayer.id) }}
                    onPress={() => {
                      hapticSelection();
                      onToggleWatchlist(inspectedPlayer.id);
                    }}
                  >
                    <View style={styles.vsBtnContent}>
                      <Icon
                        name={
                          watchlistIds.includes(inspectedPlayer.id) ? 'star-filled' : 'star'
                        }
                        size={14}
                        color={
                          watchlistIds.includes(inspectedPlayer.id)
                            ? theme.accentText
                            : theme.textBody
                        }
                      />
                      <Text
                        style={[
                          styles.vsBtnText,
                          watchlistIds.includes(inspectedPlayer.id) && styles.vsBtnTextActive,
                        ]}
                      >
                        {watchlistIds.includes(inspectedPlayer.id)
                          ? 'On Watchlist'
                          : 'Add to Watchlist'}
                      </Text>
                    </View>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  style={[
                    styles.vsBtn,
                    styles.vsBtnHalf,
                    compareIds.includes(inspectedPlayer.id) && styles.vsBtnActive,
                  ]}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel={
                    compareIds.includes(inspectedPlayer.id)
                      ? `Remove ${inspectedPlayer.firstName} ${inspectedPlayer.lastName} from compare`
                      : `Add ${inspectedPlayer.firstName} ${inspectedPlayer.lastName} to compare`
                  }
                  accessibilityState={{ selected: compareIds.includes(inspectedPlayer.id) }}
                  onPress={() => {
                    hapticSelection();
                    toggleCompare(inspectedPlayer.id);
                  }}
                >
                  <View style={styles.vsBtnContent}>
                    {compareIds.includes(inspectedPlayer.id) && (
                      <Icon name="check" size={14} color={theme.accentText} />
                    )}
                    <Text
                      style={[
                        styles.vsBtnText,
                        compareIds.includes(inspectedPlayer.id) && styles.vsBtnTextActive,
                      ]}
                    >
                      {compareIds.includes(inspectedPlayer.id)
                        ? 'Added to Compare'
                        : 'Add to Compare'}
                    </Text>
                  </View>
                </TouchableOpacity>
              </View>
                </>
              )}
              </ScrollView>
      </ModalShell>
      {/* Sibling (not nested) modal: iOS cannot present two modals at once. */}
      <BoxScoreModal
        visible={Boolean(gameLogBox)}
        title={`${gameLogBox?.game.label ?? ''} Box Score`}
        awayTeam={
          gameLogBox ? teams.find((t) => t.id === gameLogBox.game.awayTeamId) : undefined
        }
        homeTeam={
          gameLogBox ? teams.find((t) => t.id === gameLogBox.game.homeTeamId) : undefined
        }
        awayScore={gameLogBox?.game.awayScore}
        homeScore={gameLogBox?.game.homeScore}
        overtimes={gameLogBox?.game.overtimes ?? gameLogBox?.box.overtimes}
        box={gameLogBox?.box}
        players={players}
        onClose={() => setGameLogBox(null)}
      />
    </>
  );
}
