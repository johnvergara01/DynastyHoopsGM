/**
 * Offseason free-agency phase: day header, sim controls, available free agents
 * and the offer box. Split from OffseasonScreen.tsx.
 */
import React, { useMemo } from 'react';
import { Alert, TouchableOpacity, View } from 'react-native';
import { Text } from '../../components/AppText';
import { Button, Chip, Icon } from '../../components/ui';
import { hapticSelection, hapticSuccess } from '../../app/haptics';
import { freeAgentTeamPreference } from '../../engine/freeAgency';
import {
  capScaleFor,
  getContractAsk,
  getContractLengthPreference,
  maxSalaryFor,
  minimumSalaryFor,
} from '../../engine/gmActions';
import { getMorale, MORALE_REFUSAL_THRESHOLD, refusesContract } from '../../engine/morale';
import { getMotivation, MOTIVATION_DESCRIPTIONS, MOTIVATION_LABELS } from '../../engine/motivation';
import { ntcAdjustedSalary } from '../../engine/noTradeClause';
import { isTwoWayEligible, MAX_TWO_WAY_PLAYERS } from '../../engine/twoWay';
import type { FreeAgentOffer, OffseasonState, Player, Position, Team } from '../../engine/types';
import { ratingValueColor } from '../../utils/grades';
import { useTheme } from '../../theme';
import { clampOfferSalary, fmtM, fmtYears, POSITIONS, type HelpTopic } from './offseasonModel';
import { EmptyRow } from './offseasonParts';
import { makeStyles } from './offseasonStyles';

interface FreeAgencyPhaseProps {
  off: OffseasonState;
  isBusy: boolean;
  timeAdvanceLocked: boolean;
  posFilter: Position | 'ALL';
  setPosFilter: React.Dispatch<React.SetStateAction<Position | 'ALL'>>;
  freeAgents: Player[];
  league: { salaryCap: number };
  userTeam: Team;
  userRoster: Player[];
  pendingOffers: Map<string, FreeAgentOffer>;
  faPreferredAsks: Map<string, number>;
  faOfferAsks: Map<string, number>;
  offerFor: string | null;
  setOfferFor: React.Dispatch<React.SetStateAction<string | null>>;
  offerSalary: number;
  setOfferSalary: React.Dispatch<React.SetStateAction<number>>;
  offerYears: number;
  setOfferYears: React.Dispatch<React.SetStateAction<number>>;
  offerNoTrade: boolean;
  setOfferNoTrade: React.Dispatch<React.SetStateAction<boolean>>;
  twoWayCount: number;
  askingLine: (p: Player) => string;
  onWithdrawOffer: (playerId: string) => void;
  onSignTwoWay?: (playerId: string) => { ok: boolean; error?: string } | void;
  onOfferFreeAgent: (
    playerId: string,
    salary: number,
    years: number,
    noTrade?: boolean
  ) => { ok: boolean; error?: string } | void;
  onSimFreeAgency: (days: number) => void;
  onHelp: (topic: HelpTopic) => void;
  onQuickView: (p: Player, label: string) => void;
}

export function FreeAgencyPhase({
  off,
  isBusy,
  timeAdvanceLocked,
  posFilter,
  setPosFilter,
  freeAgents,
  league,
  userTeam,
  userRoster,
  pendingOffers,
  faPreferredAsks,
  faOfferAsks,
  offerFor,
  setOfferFor,
  offerSalary,
  setOfferSalary,
  offerYears,
  setOfferYears,
  offerNoTrade,
  setOfferNoTrade,
  twoWayCount,
  askingLine,
  onWithdrawOffer,
  onSignTwoWay,
  onOfferFreeAgent,
  onSimFreeAgency,
  onHelp,
  onQuickView,
}: FreeAgencyPhaseProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
    const daysLeft = off.freeAgencyDays - off.freeAgencyDay;
    return (
      <>
        <View style={styles.card}>
          <View style={styles.helpHeaderRow}>
            <Text style={styles.cardTitle}>
              {`FREE AGENCY • DAY ${Math.min(off.freeAgencyDay + 1, off.freeAgencyDays)}/${off.freeAgencyDays}`}
            </Text>
            <TouchableOpacity activeOpacity={0.7}
              style={styles.helpBtn}
              onPress={() => {
                hapticSelection();
                onHelp('freeAgency');
              }}
              accessibilityRole="button"
              accessibilityLabel="Free agency rules"
            >
              <Icon name="help" size={14} color={theme.accentText} />
              <Text style={styles.linkText}>Rules</Text>
            </TouchableOpacity>
          </View>
          <Text style={styles.mutedText}>
            Make an offer; he weighs it against rival offers.
          </Text>
          {!timeAdvanceLocked && (
          <View style={styles.btnRow}>
            <Button
              label="Sim 1 Day"
              variant="secondary"
              style={styles.btnFlex}
              disabled={isBusy || daysLeft <= 0}
              onPress={() => {
                hapticSelection();
                onSimFreeAgency(1);
              }}
            />
            <Button
              label="Finish Free Agency"
              variant="secondary"
              style={styles.btnFlex}
              disabled={isBusy || daysLeft <= 0}
              onPress={() => {
                hapticSelection();
                onSimFreeAgency(daysLeft);
              }}
            />
          </View>
          )}
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>AVAILABLE FREE AGENTS</Text>
          <View style={styles.chipRow}>
            {POSITIONS.map((p) => (
              <Chip key={p} label={p} active={posFilter === p} onPress={() => { hapticSelection(); setPosFilter(p); }} />
            ))}
          </View>

          {freeAgents.length === 0 && <EmptyRow icon="info" text="No free agents found." />}
          {freeAgents.map((p) => {
            const pref = getContractLengthPreference(p);
            const capScale = capScaleFor(league.salaryCap);
            const ask =
              faPreferredAsks.get(p.id) ??
              getContractAsk(p, capScale, pref.preferredYears);
            const askForYears =
              faOfferAsks.get(p.id) ?? getContractAsk(p, capScale, offerYears);
            const pending = pendingOffers.get(p.id);
            const editing = offerFor === p.id;
            const maxSalary = maxSalaryFor(league.salaryCap);
            const displayAsk = Math.min(
              maxSalary,
              offerNoTrade ? ntcAdjustedSalary(askForYears) : askForYears
            );
            const atMaxSalary = offerSalary >= maxSalary;
            return (
              <React.Fragment key={p.id}>
                <TouchableOpacity activeOpacity={0.7}
                  style={styles.playerRow}
                  onLongPress={() => {
                    hapticSelection();
                    onQuickView(p, 'Free Agent');
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.pName} numberOfLines={1}>
                      {p.firstName} {p.lastName}
                    </Text>
                    <Text style={styles.pMeta}>
                      {p.position} • age {p.age} •{' '}
                      <Text style={{ color: ratingValueColor(p.ratings.overall) }}>{p.ratings.overall}</Text>
                      /<Text style={{ color: ratingValueColor(p.ratings.potential) }}>{p.ratings.potential}</Text>
                    </Text>
                    <Text style={styles.askText}>
                      Asking {askingLine(p)}
                    </Text>
                    {refusesContract(p) && (
                      <Text style={styles.warnText}>
                        Refuses to sign — morale too low ({getMorale(p)}/{MORALE_REFUSAL_THRESHOLD})
                      </Text>
                    )}
                    {getMotivation(p) && (
                      <Text style={styles.mutedText}>
                        Motivation: {MOTIVATION_LABELS[getMotivation(p)!]} —{' '}
                        {MOTIVATION_DESCRIPTIONS[getMotivation(p)!]}
                      </Text>
                    )}
                  </View>
                  <View style={styles.btnCol}>
                    {pending ? (
                      <>
                        <Text style={styles.pendingText}>
                          Pending: {fmtM(pending.salary)}/yr, {pending.years}y
                        </Text>
                        <TouchableOpacity activeOpacity={0.7}
                          style={[styles.smallBtn, styles.smallBtnGhost, isBusy && styles.disabled]}
                          disabled={isBusy}
                          onPress={() => {
                            hapticSelection();
                            onWithdrawOffer(p.id);
                          }}
                        >
                          <Text style={styles.smallBtnText}>Withdraw</Text>
                        </TouchableOpacity>
                      </>
                    ) : daysLeft > 0 ? (
                      <>
                        <TouchableOpacity activeOpacity={0.7}
                          style={[styles.smallBtn, isBusy && styles.disabled]}
                          disabled={isBusy}
                          onPress={() => {
                            hapticSelection();
                            setOfferFor(editing ? null : p.id);
                            setOfferNoTrade(false);
                            setOfferSalary(clampOfferSalary(ask, p, league.salaryCap));
                            setOfferYears(pref.preferredYears);
                          }}
                        >
                          <Text style={styles.smallBtnText}>{editing ? 'Close' : 'Negotiate'}</Text>
                        </TouchableOpacity>
                        {onSignTwoWay &&
                          isTwoWayEligible(p) &&
                          !(p.injury && p.injury.daysRemaining > 0) &&
                          twoWayCount < MAX_TWO_WAY_PLAYERS && (
                            <TouchableOpacity activeOpacity={0.7}
                              style={[styles.smallBtn, styles.smallBtnGhost, isBusy && styles.disabled]}
                              disabled={isBusy}
                              onPress={() => {
                                hapticSelection();
                                const res = onSignTwoWay(p.id);
                                if (res && !res.ok) {
                                  Alert.alert(
                                    'Two-way contract',
                                    res.error ?? 'Could not sign the player.'
                                  );
                                }
                              }}
                            >
                              <Text style={styles.smallBtnText}>2-Way</Text>
                            </TouchableOpacity>
                          )}
                      </>
                    ) : null}
                  </View>
                </TouchableOpacity>
                {editing && !pending && (
                  <View style={styles.offerBox}>
                    <View style={styles.chipRow}>
                      <Text style={styles.chipLabel}>Salary</Text>
                      <Chip
                        label="−$0.5M"
                        active={false}
                        onPress={() => setOfferSalary((v) => Math.max(minimumSalaryFor(p), v - 500_000))}
                      />
                      <Text style={styles.offerSalary}>{fmtM(offerSalary)}/yr</Text>
                      <Chip
                        label="+$0.5M"
                        active={false}
                        disabled={atMaxSalary}
                        onPress={() => setOfferSalary((v) => Math.min(maxSalary, v + 500_000))}
                      />
                      {atMaxSalary && <Text style={styles.chipLabel}>Max</Text>}
                      {offerSalary !== displayAsk && (
                        <Chip
                          label={`Ask ${fmtM(displayAsk)}`}
                          active={false}
                          onPress={() => setOfferSalary(displayAsk)}
                        />
                      )}
                    </View>
                    <View style={styles.chipRow}>
                      <Text style={styles.chipLabel}>Length</Text>
                      {[1, 2, 3, 4].map((y) => (
                        <Chip
                          key={y}
                          label={`${y}y`}
                          active={offerYears === y}
                          onPress={() => {
                            setOfferYears(y);
                            const base = getContractAsk(p, capScale, y);
                            setOfferSalary(
                              clampOfferSalary(
                                offerNoTrade ? ntcAdjustedSalary(base) : base,
                                p,
                                league.salaryCap
                              )
                            );
                          }}
                        />
                      ))}
                    </View>
                    <View style={styles.chipRow}>
                      <Chip
                        label="No-trade clause"
                        active={offerNoTrade}
                        onPress={() => {
                          hapticSelection();
                          const next = !offerNoTrade;
                          setOfferNoTrade(next);
                          if (
                            offerSalary === Math.min(maxSalary, askForYears) ||
                            offerSalary === displayAsk
                          ) {
                            setOfferSalary(
                              clampOfferSalary(
                                next ? ntcAdjustedSalary(askForYears) : askForYears,
                                p,
                                league.salaryCap
                              )
                            );
                          }
                        }}
                      />
                      {offerNoTrade && (
                        <Text style={styles.chipLabel}>He&rsquo;ll demand a premium to accept it</Text>
                      )}
                    </View>
                    <Text style={styles.askText}>
                      Asks {fmtM(displayAsk)}/yr for {fmtYears(offerYears)}
                      {offerNoTrade ? ' · incl. no-trade clause' : ''}
                    </Text>
                    {userTeam && (
                      <Text style={styles.mutedText}>
                        Team fit: {freeAgentTeamPreference(p, userTeam, userRoster, offerYears) > 0.025
                          ? 'favorable' : freeAgentTeamPreference(p, userTeam, userRoster, offerYears) < -0.01
                            ? 'limited opportunity' : 'neutral'}
                      </Text>
                    )}
                    {offerSalary < displayAsk && (
                      <Text style={styles.warnText}>
                        Below his asking price — he may reject and wait for a better offer.
                      </Text>
                    )}
                    <View style={styles.btnRow}>
                      <TouchableOpacity activeOpacity={0.7} style={styles.secondaryBtn} onPress={() => { hapticSelection(); setOfferFor(null); }}>
                        <Text style={styles.secondaryBtnText}>Cancel</Text>
                      </TouchableOpacity>
                      <TouchableOpacity activeOpacity={0.7}
                        style={[styles.smallBtn, styles.offerSubmit, isBusy && styles.disabled]}
                        disabled={isBusy}
                        onPress={() => {
                          const res = onOfferFreeAgent(p.id, offerSalary, offerYears, offerNoTrade);
                          if (res && !res.ok) return;
                          hapticSuccess();
                          setOfferFor(null);
                        }}
                      >
                        <Text style={styles.smallBtnText}>Submit Offer</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                )}
              </React.Fragment>
            );
          })}
        </View>
      </>
    );
}
