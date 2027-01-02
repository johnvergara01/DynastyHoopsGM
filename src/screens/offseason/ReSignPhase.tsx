/**
 * Offseason re-sign phase: offseason report, team options, expiring contracts
 * and the continue-to-lottery action. Split from OffseasonScreen.tsx.
 */
import React, { useMemo } from 'react';
import { TouchableOpacity, View } from 'react-native';
import { Text } from '../../components/AppText';
import { Button, Chip, Icon, Reveal } from '../../components/ui';
import { hapticSelection, hapticSuccess } from '../../app/haptics';
import {
  capScaleFor,
  getContractAsk,
  getContractLengthPreference,
  maxSalaryFor,
  minimumSalaryFor,
} from '../../engine/gmActions';
import { getMorale, MORALE_REFUSAL_THRESHOLD, refusesContract } from '../../engine/morale';
import {
  getMotivation,
  MOTIVATION_DESCRIPTIONS,
  MOTIVATION_LABELS,
  motivationWantsOutReason,
} from '../../engine/motivation';
import { ntcAdjustedSalary } from '../../engine/noTradeClause';
import type { OffseasonProgressionEntry, OffseasonState, Player, Team } from '../../engine/types';
import { ratingValueColor } from '../../utils/grades';
import { useTheme } from '../../theme';
import { clampOfferSalary, fmtM, fmtYears, type HelpTopic } from './offseasonModel';
import { EmptyRow, ProgressionLine, confirmAction } from './offseasonParts';
import { makeStyles } from './offseasonStyles';

interface OffseasonReportProps {
  off: OffseasonState;
  userTeamId: string;
  teamMap: Map<string, Team>;
  showReport: boolean;
  onToggle: () => void;
}

interface ResignDecisionsProps {
  teamOptions: Player[];
  expiring: Player[];
  resignEligible: number;
  isBusy: boolean;
  userTeam: Team;
  league: { salaryCap: number };
  askingLine: (p: Player) => string;
  resignAsks: Map<string, number>;
  resignFor: string | null;
  setResignFor: React.Dispatch<React.SetStateAction<string | null>>;
  resignSalary: number;
  setResignSalary: React.Dispatch<React.SetStateAction<number>>;
  resignYears: number;
  setResignYears: React.Dispatch<React.SetStateAction<number>>;
  resignNoTrade: boolean;
  setResignNoTrade: React.Dispatch<React.SetStateAction<boolean>>;
  onExerciseTeamOption: (playerId: string) => void;
  onDeclineTeamOption: (playerId: string) => void;
  onLetGo: (playerId: string) => void;
  onResign: (playerId: string, years: number, salary: number, noTrade?: boolean) => boolean;
  onResignAll: () => boolean;
  onHelp: (topic: HelpTopic) => void;
  onQuickView: (p: Player, label: string) => void;
}

export function OffseasonReport({ off, userTeamId, teamMap, showReport, onToggle }: OffseasonReportProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
    const maxAbsFor = (entries: OffseasonProgressionEntry[]) =>
      Math.max(1, ...entries.map((e) => Math.abs(e.after - e.before)));
    // Shared leagues store every team's progression; show the viewer's team.
    const userProgression =
      off.report.teamProgression?.[userTeamId] ?? off.report.userTeam;
    const userSpan = maxAbsFor(userProgression);
    const riserSpan = maxAbsFor(off.report.risers.slice(0, 3));
    const fallerSpan = maxAbsFor(off.report.fallers.slice(0, 3));
    return (
    <View style={styles.card}>
      <TouchableOpacity
        activeOpacity={0.7}
        style={styles.cardHeaderRow}
        onPress={() => {
          hapticSelection();
          onToggle();
        }}
      >
        <Text style={styles.cardTitle}>{off.seasonYear} OFFSEASON REPORT</Text>
        <Text style={styles.linkText}>{showReport ? 'Hide' : 'Show'}</Text>
      </TouchableOpacity>
      {showReport && (
        <Reveal>
          <Text style={styles.subTitle}>
            Retirements ({off.report.retiredCount})
          </Text>
          {off.report.retired.length === 0 ? (
            <Text style={styles.mutedText}>No notable retirements.</Text>
          ) : (
            off.report.retired.slice(0, 5).map((r) => (
              <Text key={r.name + r.age} style={styles.mutedText}>
                {r.name} (age {r.age}, {r.overall} OVR)
                {r.teamId ? ` - ${teamMap.get(r.teamId)?.abbreviation}` : ''}
              </Text>
            ))
          )}

          <Text style={styles.subTitle}>Your team&apos;s progression</Text>
          {userProgression.map((e) => (
            <ProgressionLine key={e.playerId} e={e} maxAbs={userSpan} />
          ))}

          <Text style={styles.subTitle}>Biggest risers around the league</Text>
          {off.report.risers.slice(0, 3).map((e) => (
            <ProgressionLine key={e.playerId} e={e} maxAbs={riserSpan} />
          ))}
          <Text style={styles.subTitle}>Biggest decliners</Text>
          {off.report.fallers.slice(0, 3).map((e) => (
            <ProgressionLine key={e.playerId} e={e} maxAbs={fallerSpan} />
          ))}
        </Reveal>
      )}
    </View>
    );
}

export function ResignDecisions({
  teamOptions,
  expiring,
  resignEligible,
  isBusy,
  userTeam,
  league,
  askingLine,
  resignAsks,
  resignFor,
  setResignFor,
  resignSalary,
  setResignSalary,
  resignYears,
  setResignYears,
  resignNoTrade,
  setResignNoTrade,
  onExerciseTeamOption,
  onDeclineTeamOption,
  onLetGo,
  onResign,
  onResignAll,
  onHelp,
  onQuickView,
}: ResignDecisionsProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  return (
    <>
      {teamOptions.length > 0 && (
        <View style={styles.card}>
          <View style={styles.helpHeaderRow}>
            <Text style={styles.cardTitle}>TEAM OPTIONS ({teamOptions.length})</Text>
            <TouchableOpacity activeOpacity={0.7}
              style={styles.helpBtn}
              onPress={() => {
                hapticSelection();
                onHelp('options');
              }}
              accessibilityRole="button"
              accessibilityLabel="Team options rules"
            >
              <Icon name="help" size={14} color={theme.accentText} />
              <Text style={styles.linkText}>Rules</Text>
            </TouchableOpacity>
          </View>
          <Text style={styles.mutedText}>
            Pick up to keep them at their salary; decline to let them walk.
          </Text>
          {teamOptions.map((p) => (
            <View key={p.id} style={styles.playerRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.pName} numberOfLines={1}>
                  {p.firstName} {p.lastName}
                </Text>
                <Text style={styles.pMeta}>
                  {p.position} • age {p.age} •{' '}
                  <Text style={{ color: ratingValueColor(p.ratings.overall) }}>
                    {p.ratings.overall}
                  </Text>
                  /{p.ratings.potential} • {fmtM(p.contract.annualSalary)} team option
                </Text>
                <Text style={styles.askText}>Market ask {askingLine(p)}</Text>
              </View>
              <View style={styles.btnCol}>
                <TouchableOpacity activeOpacity={0.7}
                  style={[styles.smallBtn, isBusy && styles.disabled]}
                  disabled={isBusy}
                  onPress={() => {
                    hapticSuccess();
                    onExerciseTeamOption(p.id);
                  }}
                >
                  <Text style={styles.smallBtnText}>Pick Up</Text>
                </TouchableOpacity>
                <TouchableOpacity activeOpacity={0.7}
                  style={[styles.smallBtn, styles.smallBtnGhost, isBusy && styles.disabled]}
                  disabled={isBusy}
                  onPress={() => {
                    hapticSuccess();
                    onDeclineTeamOption(p.id);
                  }}
                >
                  <Text style={styles.smallBtnText}>Decline</Text>
                </TouchableOpacity>
              </View>
            </View>
          ))}
        </View>
      )}

      <View style={styles.card}>
        <View style={styles.helpHeaderRow}>
          <Text style={styles.cardTitle}>EXPIRING CONTRACTS ({expiring.length})</Text>
          <TouchableOpacity activeOpacity={0.7}
            style={styles.helpBtn}
            onPress={() => {
              hapticSelection();
              onHelp('resign');
            }}
            accessibilityRole="button"
            accessibilityLabel="Re-signing rules"
          >
            <Icon name="help" size={14} color={theme.accentText} />
            <Text style={styles.linkText}>Rules</Text>
          </TouchableOpacity>
        </View>
        <Text style={styles.mutedText}>
          Offer salary and length; he signs when the salary meets his asking price.
        </Text>

        {expiring.length > 0 && (
          <TouchableOpacity activeOpacity={0.7}
            style={[
              styles.smallBtn,
              styles.resignAllBtn,
              (isBusy || resignEligible === 0) && styles.disabled,
            ]}
            disabled={isBusy || resignEligible === 0}
            onPress={() => {
              hapticSelection();
              const refusing = expiring.length - resignEligible;
              confirmAction(
                'Re-sign all',
                `${resignEligible} expiring player${resignEligible === 1 ? '' : 's'} will re-sign at his asking price for his preferred length, with no no-trade clause.${
                  refusing > 0
                    ? ` ${refusing} player${refusing === 1 ? '' : 's'} who will not re-sign will stay undecided.`
                    : ''
                }`,
                () => {
                  if (onResignAll()) {
                    hapticSuccess();
                    setResignFor(null);
                  }
                },
                'Re-sign all'
              );
            }}
            accessibilityRole="button"
            accessibilityLabel="Re-sign all expiring players at asking price"
          >
            <Text style={styles.smallBtnText}>
              Re-sign all at asking price ({resignEligible})
            </Text>
          </TouchableOpacity>
        )}

        {expiring.length === 0 ? (
          <EmptyRow icon="info" text="No players on your roster have expiring contracts." />
        ) : (
          expiring.map((p) => {
            const pref = getContractLengthPreference(p);
            const capScale = capScaleFor(league.salaryCap);
            const askForYears =
              resignAsks.get(p.id) ?? getContractAsk(p, capScale, resignYears);
            const editing = resignFor === p.id;
            const maxSalary = maxSalaryFor(league.salaryCap);
            const displayAsk = Math.min(
              maxSalary,
              resignNoTrade ? ntcAdjustedSalary(askForYears) : askForYears
            );
            const atMaxSalary = resignSalary >= maxSalary;
            const motivation = getMotivation(p);
            const wantsOut = refusesContract(p) ? null : motivationWantsOutReason(p, userTeam);
            return (
              <React.Fragment key={p.id}>
                <TouchableOpacity activeOpacity={0.7}
                  style={styles.playerRow}
                  onLongPress={() => {
                    hapticSelection();
                    onQuickView(p, 'Expiring Contract');
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.pName} numberOfLines={1}>
                      {p.firstName} {p.lastName}
                    </Text>
                    <Text style={styles.pMeta}>
                      {p.position} • age {p.age} •{' '}
                      <Text style={{ color: ratingValueColor(p.ratings.overall) }}>
                        {p.ratings.overall}
                      </Text>
                      /{p.ratings.potential} • was {fmtM(p.contract.annualSalary)}
                    </Text>
                    <Text style={styles.askText}>Asking {askingLine(p)}</Text>
                    {refusesContract(p) && (
                      <Text style={styles.warnText}>
                        Refuses to re-sign — morale too low ({getMorale(p)}/{MORALE_REFUSAL_THRESHOLD})
                      </Text>
                    )}
                    {wantsOut && (
                      <Text style={styles.warnText}>Won&apos;t re-sign — {wantsOut}</Text>
                    )}
                    {motivation && (
                      <Text style={styles.mutedText}>
                        Motivation: {MOTIVATION_LABELS[motivation]} —{' '}
                        {MOTIVATION_DESCRIPTIONS[motivation]}
                      </Text>
                    )}
                  </View>
                  <View style={styles.btnCol}>
                    <TouchableOpacity activeOpacity={0.7}
                      style={[styles.smallBtn, isBusy && styles.disabled]}
                      disabled={isBusy}
                      onPress={() => {
                        hapticSelection();
                        if (editing) {
                          setResignFor(null);
                        } else {
                          setResignFor(p.id);
                          setResignNoTrade(false);
                          setResignYears(pref.preferredYears);
                          setResignSalary(
                            clampOfferSalary(
                              getContractAsk(p, capScale, pref.preferredYears),
                              p,
                              league.salaryCap
                            )
                          );
                        }
                      }}
                    >
                      <Text style={styles.smallBtnText}>{editing ? 'Close' : 'Negotiate'}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity activeOpacity={0.7}
                      style={[styles.smallBtn, styles.smallBtnGhost, isBusy && styles.disabled]}
                      disabled={isBusy}
                      onPress={() => {
                        hapticSelection();
                        setResignFor(null);
                        onLetGo(p.id);
                      }}
                    >
                      <Text style={styles.smallBtnText}>Let go</Text>
                    </TouchableOpacity>
                  </View>
                </TouchableOpacity>
                {editing && (
                  <View style={styles.offerBox}>
                    <View style={styles.chipRow}>
                      <Text style={styles.chipLabel}>Salary</Text>
                      <Chip
                        label="−$0.5M"
                        active={false}
                        onPress={() => setResignSalary((v) => Math.max(minimumSalaryFor(p), v - 500_000))}
                      />
                      <Text style={styles.offerSalary}>{fmtM(resignSalary)}/yr</Text>
                      <Chip
                        label="+$0.5M"
                        active={false}
                        disabled={atMaxSalary}
                        onPress={() => setResignSalary((v) => Math.min(maxSalary, v + 500_000))}
                      />
                      {atMaxSalary && <Text style={styles.chipLabel}>Max</Text>}
                      {resignSalary !== displayAsk && (
                        <Chip
                          label={`Ask ${fmtM(displayAsk)}`}
                          active={false}
                          onPress={() => setResignSalary(displayAsk)}
                        />
                      )}
                    </View>
                    <View style={styles.chipRow}>
                      <Text style={styles.chipLabel}>Length</Text>
                      {[1, 2, 3, 4].map((y) => (
                        <Chip
                          key={y}
                          label={`${y}y`}
                          active={resignYears === y}
                          onPress={() => {
                            setResignYears(y);
                            const base = getContractAsk(p, capScale, y);
                            setResignSalary(
                              clampOfferSalary(
                                resignNoTrade ? ntcAdjustedSalary(base) : base,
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
                        active={resignNoTrade}
                        onPress={() => {
                          hapticSelection();
                          const next = !resignNoTrade;
                          setResignNoTrade(next);
                          if (
                            resignSalary === Math.min(maxSalary, askForYears) ||
                            resignSalary === displayAsk
                          ) {
                            setResignSalary(
                              clampOfferSalary(
                                next ? ntcAdjustedSalary(askForYears) : askForYears,
                                p,
                                league.salaryCap
                              )
                            );
                          }
                        }}
                      />
                      {resignNoTrade && (
                        <Text style={styles.chipLabel}>He&rsquo;ll demand a premium to accept it</Text>
                      )}
                    </View>
                    <Text style={styles.askText}>
                      Asks {fmtM(displayAsk)}/yr for {fmtYears(resignYears)}
                      {resignYears !== pref.preferredYears ? ` · prefers ${pref.preferredYears}y` : ''}
                      {resignNoTrade ? ' · incl. no-trade clause' : ''}
                    </Text>
                    <View style={styles.btnRow}>
                      <TouchableOpacity activeOpacity={0.7} style={styles.secondaryBtn} onPress={() => { hapticSelection(); setResignFor(null); }}>
                        <Text style={styles.secondaryBtnText}>Cancel</Text>
                      </TouchableOpacity>
                      <TouchableOpacity activeOpacity={0.7}
                        style={[styles.smallBtn, styles.offerSubmit, isBusy && styles.disabled]}
                        disabled={isBusy}
                        onPress={() => {
                          if (onResign(p.id, resignYears, resignSalary, resignNoTrade)) {
                            hapticSuccess();
                            setResignFor(null);
                          }
                        }}
                      >
                        <Text style={styles.smallBtnText}>Submit Offer</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                )}
              </React.Fragment>
            );
          })
        )}
      </View>
    </>
  );
}

interface ReSignPhaseProps extends OffseasonReportProps, ResignDecisionsProps {
  timeAdvanceLocked: boolean;
  onAdvanceToLottery: () => void;
}

/** Re-sign phase: report, decisions and the continue-to-lottery button. */
export function ReSignPhase(props: ReSignPhaseProps) {
  const { timeAdvanceLocked, isBusy, expiring, teamOptions, onAdvanceToLottery } = props;
  return (
    <>
      <OffseasonReport
        off={props.off}
        userTeamId={props.userTeamId}
        teamMap={props.teamMap}
        showReport={props.showReport}
        onToggle={props.onToggle}
      />
      <ResignDecisions {...props} />
      {!timeAdvanceLocked && (
      <Button
        label="Continue to the Lottery"
        disabled={isBusy}
        onPress={() => {
          hapticSelection();
          const go = () => {
            hapticSuccess();
            onAdvanceToLottery();
          };
          if (expiring.length > 0 || teamOptions.length > 0) {
            confirmAction(
              'Undecided players',
              `${expiring.length > 0 ? `${expiring.length} expiring player${expiring.length === 1 ? '' : 's'} stays open for re-signing. ` : ''}${teamOptions.length > 0 ? `${teamOptions.length} team option${teamOptions.length === 1 ? '' : 's'} stays open. ` : ''}You can still decide later in the offseason; unresolved players are settled when the next season starts. CPU teams will decide on their own expiring players.`,
              go,
              'Go to Lottery'
            );
          } else {
            go();
          }
        }}
      />
      )}
    </>
  );
}
