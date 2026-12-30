import React, { useMemo, useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Text } from './AppText';
import { Button, Icon, ModalShell } from './ui';
import { hapticSelection, hapticSuccess } from '../app/haptics';
import type { Player, Position, Team } from '../engine/types';
import { Theme, TYPE, useTheme } from '../theme';
import {
  AGE_SLIDER_MAX,
  AGE_SLIDER_MIN,
  ATTR_SLIDER_MIN,
  AttributeFilterKey,
  CONF_FILTER_OPTIONS,
  countActiveFilters,
  DEFAULT_PLAYER_FILTERS,
  filterPlayersByFilters,
  formatHeightInches,
  formatSalaryMillions,
  HEIGHT_SLIDER_MAX,
  HEIGHT_SLIDER_MIN,
  INJURY_FILTER_OPTIONS,
  MAX_ATTRIBUTE_FILTERS,
  OVR_SLIDER_MAX,
  OVR_SLIDER_MIN,
  PlayerFilterState,
  POT_SLIDER_MIN,
  SALARY_SLIDER_MAX,
  SALARY_SLIDER_MIN,
} from '../utils/playerFilters';
import { RangeSlider, StatSlider } from './StatSlider';
import { TeamLogo } from './TeamLogo';

interface PlayerFilterModalProps {
  /** Applied filter values at the time the window opens. */
  initial: PlayerFilterState;
  /** Players in the current scope, before filters (used for the live count). */
  scopePlayers: Player[];
  teams: Team[];
  /** Team and conference filters only apply in the league-wide and watchlist scopes. */
  allowTeamFilter: boolean;
  /** Attributes that can be filtered, with their display labels. */
  attributeOptions: { key: AttributeFilterKey; label: string }[];
  /** Called once with the final values when the user applies or closes the window. */
  onApply: (filters: PlayerFilterState) => void;
  /** Draft prospects: hide salary, contract, injury and team filters. */
  prospectMode?: boolean;
}

/**
 * Roster filter window. It keeps its own draft values, so the roster list
 * behind it does not re-filter while the user edits chips and sliders.
 * The draft is applied when the user taps Apply Filters or closes the window.
 */
export function PlayerFilterModal({
  initial,
  scopePlayers,
  teams,
  allowTeamFilter,
  attributeOptions,
  onApply,
  prospectMode = false,
}: PlayerFilterModalProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [draft, setDraft] = useState<PlayerFilterState>(initial);
  const [view, setView] = useState<'main' | 'team' | 'attr'>('main');
  // True while a finger is on a slider. The ScrollViews are disabled during
  // that time, so the window cannot scroll at the same time as a slider drag.
  const [sliding, setSliding] = useState(false);

  const patch = (p: Partial<PlayerFilterState>) =>
    setDraft((prev) => ({ ...prev, ...p }));

  const togglePosFilter = (pos: Position) => {
    hapticSelection();
    setDraft((prev) => ({
      ...prev,
      posFilters: prev.posFilters.includes(pos)
        ? prev.posFilters.filter((p) => p !== pos)
        : [...prev.posFilters, pos],
    }));
  };

  const toggleAttr = (key: AttributeFilterKey) => {
    hapticSelection();
    setDraft((prev) => {
      if (prev.attrFilters.some((f) => f.key === key)) {
        return { ...prev, attrFilters: prev.attrFilters.filter((f) => f.key !== key) };
      }
      if (prev.attrFilters.length >= MAX_ATTRIBUTE_FILTERS) return prev;
      return { ...prev, attrFilters: [...prev.attrFilters, { key, min: 80 }] };
    });
  };

  const setAttrMin = (key: AttributeFilterKey, min: number) =>
    setDraft((prev) => ({
      ...prev,
      attrFilters: prev.attrFilters.map((x) => (x.key === key ? { ...x, min } : x)),
    }));

  const activeFilterCount = countActiveFilters(draft, allowTeamFilter);
  const matchCount = useMemo(
    () => filterPlayersByFilters(scopePlayers, teams, draft, allowTeamFilter).length,
    [scopePlayers, teams, draft, allowTeamFilter]
  );

  // Every way of closing the window applies the current draft values.
  const applyAndClose = () => {
    hapticSuccess();
    onApply(draft);
  };

  return (
    <ModalShell
      visible
      animationType="slide"
      onClose={applyAndClose}
      closeLabel="Close Filters"
      maxHeight="88%"
      variant="sheet"
      title={
        view !== 'main' ? (
          <TouchableOpacity activeOpacity={0.7}
            onPress={() => {
              hapticSelection();
              setView('main');
            }}
            accessibilityRole="button"
            accessibilityLabel="Back to filters"
            hitSlop={10}
            style={styles.backRow}
          >
            <Icon name="chevron-left" size={16} color={theme.accentText} />
            <Text style={styles.backText}>Back</Text>
          </TouchableOpacity>
        ) : (
          `Filters${activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}`
        )
      }
    >
          {view === 'attr' ? (
            <ScrollView style={styles.filterModalScroll} scrollEnabled={!sliding}>
              <Text style={styles.filterLabel}>
                ATTRIBUTE (UP TO {MAX_ATTRIBUTE_FILTERS} — TAP TO ADD OR REMOVE)
              </Text>
              <View style={styles.teamPickerGrid}>
                {attributeOptions.map((col) => {
                  const active = draft.attrFilters.some((f) => f.key === col.key);
                  const atCap = draft.attrFilters.length >= MAX_ATTRIBUTE_FILTERS;
                  return (
                    <TouchableOpacity activeOpacity={0.7}
                      key={col.key}
                      style={[
                        styles.teamPickChip,
                        active && styles.teamPickChipActive,
                        !active && atCap && styles.chipDisabled,
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel={`${col.label} attribute filter`}
                      accessibilityState={{ selected: active, disabled: !active && atCap }}
                      onPress={() => toggleAttr(col.key)}
                    >
                      <Text
                        style={[
                          styles.teamPickText,
                          active && styles.teamPickTextActive,
                        ]}
                        numberOfLines={1}
                      >
                        {col.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              {draft.attrFilters.length >= MAX_ATTRIBUTE_FILTERS && (
                <Text style={styles.filterHint}>Remove one attribute to add another.</Text>
              )}

              {draft.attrFilters.map((f) => {
                const label =
                  attributeOptions.find((c) => c.key === f.key)?.label ?? f.key;
                return (
                  <View key={f.key} style={styles.attrFilterBlock}>
                    <View style={styles.attrFilterHead}>
                      <Text style={styles.filterLabel}>{label} MINIMUM</Text>
                      <TouchableOpacity
                        activeOpacity={0.7}
                        accessibilityRole="button"
                        accessibilityLabel={`Remove ${label} attribute filter`}
                        onPress={() => toggleAttr(f.key)}
                      >
                        <Text style={styles.attrRemoveText}>Remove</Text>
                      </TouchableOpacity>
                    </View>
                    <StatSlider
                      min={ATTR_SLIDER_MIN}
                      max={99}
                      value={f.min}
                      onChange={(v) => setAttrMin(f.key, v)}
                      label={`${f.min}+`}
                      accessibilityLabel={`${label} minimum rating`}
                      onSlidingChange={setSliding}
                    />
                  </View>
                );
              })}
              {draft.attrFilters.length > 0 && (
                <TouchableOpacity activeOpacity={0.7}
                  style={styles.clearAllBtn}
                  accessibilityRole="button"
                  accessibilityLabel="Clear attribute filters"
                  onPress={() => patch({ attrFilters: [] })}
                >
                  <Text style={styles.clearAllBtnText}>Clear Attribute Filters</Text>
                </TouchableOpacity>
              )}
            </ScrollView>
          ) : view === 'team' ? (
            <ScrollView style={styles.filterModalScroll} scrollEnabled={!sliding}>
              <Text style={styles.filterLabel}>CONFERENCE</Text>
              <View style={styles.filterChipWrap}>
                {CONF_FILTER_OPTIONS.map(([v, label]) => (
                  <TouchableOpacity activeOpacity={0.7}
                    key={v}
                    style={[styles.filterChip, draft.confFilter === v && styles.chipActive]}
                    accessibilityRole="button"
                    accessibilityLabel={`Conference ${label}`}
                    accessibilityState={{ selected: draft.confFilter === v }}
                    onPress={() => {
                        hapticSelection();
                        setDraft((prev) => ({
                          ...prev,
                          confFilter: v,
                          teamFilter:
                          v !== 'ALL' &&
                          prev.teamFilter &&
                          teams.find((t) => t.id === prev.teamFilter)?.conference !== v
                            ? null
                                                        : prev.teamFilter,
                        }));
                      }}
                    >
                    <Text style={styles.chipText}>{label}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <Text style={styles.filterLabel}>TEAM</Text>
              <View style={styles.teamPickerGrid}>
                <TouchableOpacity activeOpacity={0.7}
                  style={[
                    styles.teamPickChip,
                    draft.teamFilter === null && styles.teamPickChipActive,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={
                    draft.confFilter === 'ALL'
                      ? 'All Teams'
                      : `All ${draft.confFilter} teams`
                  }
                  accessibilityState={{ selected: draft.teamFilter === null }}
                  onPress={() => patch({ teamFilter: null })}
                >
                  <Text
                    style={[
                      styles.teamPickText,
                      draft.teamFilter === null && styles.teamPickTextActive,
                    ]}
                  >
                    {draft.confFilter === 'ALL'
                      ? 'All Teams'
                      : `All ${draft.confFilter} teams`}
                  </Text>
                </TouchableOpacity>
                {teams
                  .filter((t) => draft.confFilter === 'ALL' || t.conference === draft.confFilter)
                  .map((t) => {
                    const active = t.id === draft.teamFilter;
                    return (
                      <TouchableOpacity activeOpacity={0.7}
                        key={t.id}
                        style={[styles.teamPickChip, active && styles.teamPickChipActive]}
                        accessibilityRole="button"
                        accessibilityLabel={`${t.city} ${t.name}`}
                        accessibilityState={{ selected: active }}
                        onPress={() => patch({ teamFilter: t.id })}
                      >
                        <TeamLogo logo={t.logo} size={18} />
                        <Text
                          style={[
                            styles.teamPickText,
                            active && styles.teamPickTextActive,
                          ]}
                          numberOfLines={1}
                        >
                          {t.city} {t.name}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
              </View>
            </ScrollView>
          ) : (
            <ScrollView
              style={styles.filterModalScroll}
              keyboardShouldPersistTaps="handled"
              scrollEnabled={!sliding}
            >
              <Text style={styles.filterCount}>
                {matchCount} matching {prospectMode ? 'prospect' : 'player'}
                {matchCount === 1 ? '' : 's'} with these filters
              </Text>

              <Text style={styles.filterLabel}>NAME</Text>
              <View style={styles.searchRow}>
                <TextInput
                  style={[styles.searchInput, styles.searchInputRow]}
                  accessibilityLabel="Search players by name"
                  placeholder="Search by first or last name..."
                  placeholderTextColor={theme.textDim}
                  value={draft.searchText}
                  onChangeText={(searchText) => patch({ searchText })}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                {draft.searchText.length > 0 && (
                  <TouchableOpacity activeOpacity={0.7}
                    style={styles.searchClearBtn}
                    accessibilityRole="button"
                    accessibilityLabel="Clear player search"
                    onPress={() => patch({ searchText: '' })}
                  >
                    <Text style={styles.searchClearText}>Clear</Text>
                  </TouchableOpacity>
                )}
              </View>

              <Text style={styles.filterLabel}>POSITION</Text>
              <View style={styles.filterChipWrap}>
                <TouchableOpacity activeOpacity={0.7}
                  style={[styles.filterChip, draft.posFilters.length === 0 && styles.chipActive]}
                  accessibilityRole="button"
                  accessibilityLabel="Any position"
                  accessibilityState={{ selected: draft.posFilters.length === 0 }}
                  onPress={() => patch({ posFilters: [] })}
                >
                  <Text style={styles.chipText}>Any</Text>
                </TouchableOpacity>
                {(['PG', 'SG', 'SF', 'PF', 'C'] as const).map((pos) => (
                  <TouchableOpacity activeOpacity={0.7}
                    key={pos}
                    style={[
                      styles.filterChip,
                      draft.posFilters.includes(pos) && styles.chipActive,
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel={`Position ${pos}`}
                    accessibilityState={{ selected: draft.posFilters.includes(pos) }}
                    onPress={() => togglePosFilter(pos)}
                  >
                    <Text style={styles.chipText}>{pos}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <View style={[styles.filterChipWrap, styles.filterToggleRow]}>
                <TouchableOpacity activeOpacity={0.7}
                  style={[styles.filterChip, draft.includeSecondaryPos && styles.chipActive]}
                  accessibilityRole="button"
                  accessibilityLabel="Include secondary positions"
                  accessibilityState={{ selected: draft.includeSecondaryPos }}
                  onPress={() => {
                    hapticSelection();
                    patch({ includeSecondaryPos: !draft.includeSecondaryPos });
                  }}
                >
                  <Text style={styles.chipText}>
                    {draft.includeSecondaryPos
                      ? '✓ Primary + secondary'
                      : 'Primary positions only'}
                  </Text>
                </TouchableOpacity>
              </View>

              <Text style={styles.filterLabel}>OVERALL RANGE</Text>
              <RangeSlider
                min={OVR_SLIDER_MIN}
                max={OVR_SLIDER_MAX}
                low={draft.minOvr}
                high={draft.maxOvr}
                onChange={(lo, hi) => patch({ minOvr: lo, maxOvr: hi })}
                label={
                  draft.minOvr <= OVR_SLIDER_MIN && draft.maxOvr >= OVR_SLIDER_MAX
                    ? 'Any'
                    : `${draft.minOvr <= OVR_SLIDER_MIN ? 'Any' : draft.minOvr} – ${
                        draft.maxOvr >= OVR_SLIDER_MAX ? 'Any' : draft.maxOvr
                      }`
                }
                accessibilityLabel="Overall rating range"
                onSlidingChange={setSliding}
              />

              <Text style={styles.filterLabel}>MIN POT</Text>
              <StatSlider
                min={POT_SLIDER_MIN}
                max={99}
                value={draft.minPot}
                onChange={(minPot) => patch({ minPot })}
                label={draft.minPot <= POT_SLIDER_MIN ? 'Any' : `${draft.minPot}+`}
                formatValue={(v) => (v <= POT_SLIDER_MIN ? 'Any' : `${v}+`)}
                accessibilityLabel="Minimum potential"
                onSlidingChange={setSliding}
              />

              <Text style={styles.filterLabel}>AGE RANGE</Text>
              <RangeSlider
                min={AGE_SLIDER_MIN}
                max={AGE_SLIDER_MAX}
                low={draft.minAge}
                high={draft.maxAge}
                onChange={(lo, hi) => patch({ minAge: lo, maxAge: hi })}
                label={
                  draft.minAge <= AGE_SLIDER_MIN && draft.maxAge >= AGE_SLIDER_MAX
                    ? 'Any'
                    : `${draft.minAge <= AGE_SLIDER_MIN ? 'Any' : draft.minAge} – ${
                        draft.maxAge >= AGE_SLIDER_MAX ? 'Any' : draft.maxAge
                      }`
                }
                accessibilityLabel="Age range"
                onSlidingChange={setSliding}
              />

              <Text style={styles.filterLabel}>HEIGHT RANGE</Text>
              <RangeSlider
                min={HEIGHT_SLIDER_MIN}
                max={HEIGHT_SLIDER_MAX}
                low={draft.minHeight}
                high={draft.maxHeight}
                onChange={(lo, hi) => patch({ minHeight: lo, maxHeight: hi })}
                label={
                  draft.minHeight <= HEIGHT_SLIDER_MIN &&
                  draft.maxHeight >= HEIGHT_SLIDER_MAX
                    ? 'Any'
                    : `${
                        draft.minHeight <= HEIGHT_SLIDER_MIN
                          ? 'Any'
                          : formatHeightInches(draft.minHeight)
                      } – ${
                        draft.maxHeight >= HEIGHT_SLIDER_MAX
                          ? 'Any'
                          : formatHeightInches(draft.maxHeight)
                      }`
                }
                formatValue={formatHeightInches}
                accessibilityLabel="Height range"
                onSlidingChange={setSliding}
              />

              {!prospectMode && (
                <>
              <Text style={styles.filterLabel}>SALARY RANGE</Text>
              <RangeSlider
                min={SALARY_SLIDER_MIN}
                max={SALARY_SLIDER_MAX}
                low={draft.minSalary}
                high={draft.maxSalary}
                onChange={(lo, hi) => patch({ minSalary: lo, maxSalary: hi })}
                label={
                  draft.minSalary <= SALARY_SLIDER_MIN &&
                  draft.maxSalary >= SALARY_SLIDER_MAX
                    ? 'Any'
                    : `${
                        draft.minSalary <= SALARY_SLIDER_MIN
                          ? 'Any'
                          : formatSalaryMillions(draft.minSalary)
                      } – ${
                        draft.maxSalary >= SALARY_SLIDER_MAX
                          ? 'Any'
                          : formatSalaryMillions(draft.maxSalary)
                      }`
                }
                formatValue={formatSalaryMillions}
                accessibilityLabel="Salary range"
                onSlidingChange={setSliding}
              />
              <View style={[styles.filterChipWrap, styles.filterToggleRow]}>
                <TouchableOpacity activeOpacity={0.7}
                  style={[styles.filterChip, draft.expiringOnly && styles.chipActive]}
                  accessibilityRole="button"
                  accessibilityLabel="Expiring contracts only"
                  accessibilityState={{ selected: draft.expiringOnly }}
                  onPress={() => {
                    hapticSelection();
                    patch({ expiringOnly: !draft.expiringOnly });
                  }}
                >
                  <Text style={styles.chipText}>
                    {draft.expiringOnly
                      ? '✓ Expiring only'
                      : 'Expiring only (1 year or less)'}
                  </Text>
                </TouchableOpacity>
              </View>
                </>
              )}

              {!prospectMode && (
                <>
              <Text style={styles.filterLabel}>INJURY</Text>
              <View style={styles.filterChipWrap}>
                {INJURY_FILTER_OPTIONS.map(([v, label]) => (
                  <TouchableOpacity activeOpacity={0.7}
                    key={v}
                    style={[styles.filterChip, draft.injuryFilter === v && styles.chipActive]}
                    accessibilityRole="button"
                    accessibilityLabel={`Injury filter ${label}`}
                    accessibilityState={{ selected: draft.injuryFilter === v }}
                    onPress={() => {
                    hapticSelection();
                    patch({ injuryFilter: v });
                  }}
                  >
                    <Text style={styles.chipText}>{label}</Text>
                  </TouchableOpacity>
                ))}
              </View>
                </>
              )}

              <Text style={styles.filterLabel}>ATTRIBUTE</Text>
              <TouchableOpacity activeOpacity={0.7}
                style={[
                  styles.filterRowBtn,
                  draft.attrFilters.length > 0 && styles.filterRowBtnActive,
                ]}
                accessibilityRole="button"
                accessibilityLabel="Attribute filters"
                onPress={() => {
                  hapticSelection();
                  setView('attr');
                }}
              >
                <Text style={styles.filterRowBtnText}>
                  {draft.attrFilters.length === 0
                    ? 'Any Attribute'
                    : draft.attrFilters
                        .map(
                          (f) =>
                            `${
                              attributeOptions.find((c) => c.key === f.key)?.label ?? ''
                            } ${f.min}+`
                        )
                        .join(' · ')}
                </Text>
                <Icon name="chevron-right" size={16} color={theme.textDim} />
              </TouchableOpacity>

              {!prospectMode && allowTeamFilter && (
                <>
                  <Text style={styles.filterLabel}>TEAM</Text>
                  <TouchableOpacity activeOpacity={0.7}
                    style={[
                      styles.filterRowBtn,
                      (draft.teamFilter !== null || draft.confFilter !== 'ALL') &&
                        styles.filterRowBtnActive,
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel="Team filters"
                    onPress={() => {
                      hapticSelection();
                      setView('team');
                    }}
                  >
                    <Text style={styles.filterRowBtnText}>
                      {draft.teamFilter
                        ? `${teams.find((t) => t.id === draft.teamFilter)?.city ?? ''} ${
                            teams.find((t) => t.id === draft.teamFilter)?.name ?? ''
                          }`.trim()
                        : draft.confFilter === 'ALL'
                          ? 'All Teams'
                          : draft.confFilter === 'East'
                            ? 'Eastern Conference'
                            : 'Western Conference'}
                    </Text>
                    <Icon name="chevron-right" size={16} color={theme.textDim} />
                  </TouchableOpacity>
                </>
              )}

              {activeFilterCount > 0 && (
                <TouchableOpacity activeOpacity={0.7}
                  style={styles.clearAllBtn}
                  accessibilityRole="button"
                  accessibilityLabel="Clear all filters"
                  onPress={() => setDraft(DEFAULT_PLAYER_FILTERS)}
                >
                  <Text style={styles.clearAllBtnText}>Clear All Filters</Text>
                </TouchableOpacity>
              )}
            </ScrollView>
          )}
      <View style={styles.footer}>
        <Button
          label={
            activeFilterCount > 0 ? `Apply Filters (${activeFilterCount})` : 'Apply Filters'
          }
          onPress={applyAndClose}
        />
      </View>
    </ModalShell>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    backRow: { flexDirection: 'row', alignItems: 'center', gap: 2 },
    backText: {
      color: t.accentText,
      ...TYPE.body,
      fontWeight: '800',
    },
    filterModalScroll: {
      flexShrink: 1,
      maxHeight: 520,
      paddingHorizontal: 14,
      paddingBottom: 12,
    },
    filterLabel: {
      color: t.textDim,
      ...TYPE.small,
      fontWeight: '900',
      letterSpacing: 0.5,
      marginTop: 12,
      marginBottom: 6,
    },
    filterCount: {
      color: t.textBody,
      ...TYPE.meta,
      fontWeight: '700',
      marginTop: 8,
    },
    searchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    searchInput: {
      backgroundColor: t.card,
      borderWidth: 1,
      borderColor: t.border,
      borderRadius: 8,
      paddingVertical: 9,
      paddingHorizontal: 12,
      color: t.text,
      fontSize: 14,
      marginBottom: 14,
    },
    searchInputRow: {
      flex: 1,
      marginBottom: 0,
    },
    searchClearBtn: {
      paddingVertical: 9,
      paddingHorizontal: 10,
    },
    searchClearText: {
      color: t.accentText,
      fontSize: 13,
      fontWeight: '800',
    },
    filterChipWrap: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
    },
    filterChip: {
      backgroundColor: t.card,
      paddingVertical: 7,
      paddingHorizontal: 12,
      borderRadius: 6,
    },
    chipActive: {
      backgroundColor: t.accentSoft,
    },
    chipText: {
      color: t.text,
      ...TYPE.meta,
      fontSize: 13,
      fontWeight: '700',
    },
    filterToggleRow: {
      marginTop: 6,
    },
    filterRowBtn: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      backgroundColor: t.card,
      borderWidth: 1,
      borderColor: t.border,
      borderRadius: 8,
      paddingVertical: 11,
      paddingHorizontal: 12,
    },
    filterRowBtnActive: {
      borderColor: t.accentBorder,
    },
    filterRowBtnText: {
      color: t.text,
      fontSize: 14,
      fontWeight: '700',
      flexShrink: 1,
    },
    teamPickerGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      paddingVertical: 4,
    },
    teamPickChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: t.inset,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: t.border,
      paddingHorizontal: 10,
      paddingVertical: 8,
      maxWidth: '48%',
    },
    teamPickChipActive: {
      borderColor: t.brand,
      backgroundColor: t.warningSoft,
    },
    teamPickText: {
      color: t.textBody,
      ...TYPE.meta,
      fontSize: 13,
      fontWeight: '700',
      flexShrink: 1,
    },
    teamPickTextActive: {
      color: t.goldPale,
    },
    chipDisabled: {
      opacity: 0.4,
    },
    attrFilterBlock: {
      marginTop: 12,
    },
    attrFilterHead: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
    },
    attrRemoveText: {
      color: t.danger,
      fontSize: 12,
      fontWeight: '800',
    },
    filterHint: {
      color: t.textMuted,
      fontSize: 12,
      marginTop: 6,
    },
    clearAllBtn: {
      backgroundColor: t.dangerSoft,
      borderRadius: 8,
      paddingVertical: 11,
      alignItems: 'center',
      marginTop: 18,
    },
    clearAllBtnText: {
      color: t.danger,
      ...TYPE.meta,
      fontSize: 13,
      fontWeight: '800',
    },
    footer: {
      paddingTop: 10,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: t.border,
    },
  });
