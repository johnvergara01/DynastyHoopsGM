import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { DisplayText, Text } from '../components/AppText';
import { PlayerQuickView } from '../components/PlayerQuickView';
import { PlayerFilterModal } from '../components/PlayerFilterModal';
import { Chip, EmptyState, Icon, ModalShell } from '../components/ui';
import { RatingBar } from '../components/charts';
import { hapticSelection } from '../app/haptics';
import { PlayerPortrait } from '../components/PlayerPortrait';
import { getPlayerArchetype } from '../engine/archetype';
import { prospectValue } from '../engine/draft';
import { prospectCeilingRange } from '../engine/scouting';
import { scoutedRatings, scoutingConfidence, canScoutProspect } from '../engine/prospectScouting';
import { LeagueSnapshot, Player, PlayerRatings, Position } from '../engine/types';
import { Theme, TYPE, useTheme } from '../theme';
import { ratingValueColor } from '../utils/grades';
import {
  countActiveFilters,
  DEFAULT_PLAYER_FILTERS,
  filterPlayersByFilters,
  type AttributeFilterKey,
  type PlayerFilterState,
} from '../utils/playerFilters';

interface DraftScreenProps {
  snapshot: LeagueSnapshot;
  onScout?: (id: string) => void;
}

type BoardView = 'ALL' | 'SHORTLIST' | 'TARGETS';

const POSITIONS: (Position | 'ALL')[] = ['ALL', 'PG', 'SG', 'SF', 'PF', 'C'];
const BOARD_KEY_PREFIX = 'dynastyhoopsgm-draft-board';
const MAX_COMPARE = 3;

type DraftSortKey = 'rank' | 'overall' | 'potential' | 'age' | 'height' | 'name';

const DRAFT_SORT_OPTIONS: {
  key: DraftSortKey;
  label: string;
  /** Starting order when this sort is picked; otherwise low to high. */
  highFirst?: boolean;
}[] = [
  { key: 'rank', label: 'Board Rank' },
  { key: 'overall', label: 'Overall', highFirst: true },
  { key: 'potential', label: 'Potential', highFirst: true },
  { key: 'age', label: 'Age' },
  { key: 'height', label: 'Height', highFirst: true },
  { key: 'name', label: 'Name' },
];

const DRAFT_ATTRIBUTE_OPTIONS: { key: AttributeFilterKey; label: string }[] = [
  { key: 'finishing', label: 'Finishing' },
  { key: 'closeRange', label: 'Close Range' },
  { key: 'midRange', label: 'Mid Range' },
  { key: 'threePoint', label: '3PT' },
  { key: 'freeThrow', label: 'FT' },
  { key: 'passing', label: 'Passing' },
  { key: 'ballHandling', label: 'Ball Handling' },
  { key: 'offensiveRebounding', label: 'Off Reb' },
  { key: 'offenseIQ', label: 'Off IQ' },
  { key: 'perimeterDefense', label: 'Perimeter D' },
  { key: 'interiorDefense', label: 'Interior D' },
  { key: 'steals', label: 'Steals' },
  { key: 'blocks', label: 'Blocks' },
  { key: 'defensiveRebounding', label: 'Def Reb' },
  { key: 'defenseIQ', label: 'Def IQ' },
  { key: 'speed', label: 'Speed' },
  { key: 'strength', label: 'Strength' },
  { key: 'vertical', label: 'Vertical' },
  { key: 'hustle', label: 'Hustle' },
  { key: 'stamina', label: 'Stamina' },
  { key: 'durability', label: 'Durability' },
];

const fmtHeight = (inches: number) => `${Math.floor(inches / 12)}'${inches % 12}"`;

/** Where a prospect projects to go in the two-round draft, by big-board rank. */
function projectionForRank(rank: number): string {
  if (rank <= 14) return 'Lottery';
  if (rank <= 30) return '1st Round';
  if (rank <= 60) return '2nd Round';
  return 'Undrafted';
}

/** A 19-20 year old who enters at 87+ overall with a 97+ ceiling. */
function isGenerational(p: Player): boolean {
  return p.age <= 20 && p.ratings.overall >= 87 && p.ratings.potential >= 97;
}

interface StoredBoard {
  shortlistIds: string[];
  targetIds: string[];
}

function parseBoard(raw: string | null): StoredBoard {
  if (!raw) return { shortlistIds: [], targetIds: [] };
  try {
    const parsed = JSON.parse(raw) as Partial<StoredBoard> | null;
    if (!parsed || typeof parsed !== 'object') return { shortlistIds: [], targetIds: [] };
    const clean = (value: unknown): string[] =>
      Array.isArray(value)
        ? value.filter((id): id is string => typeof id === 'string').slice(0, 200)
        : [];
    return { shortlistIds: clean(parsed.shortlistIds), targetIds: clean(parsed.targetIds) };
  } catch {
    return { shortlistIds: [], targetIds: [] };
  }
}

/**
 * Loads the saved draft board through a dynamic import so test environments
 * without the native storage module never fail when this screen loads.
 */
async function readStoredBoard(key: string): Promise<StoredBoard> {
  try {
    const storage = await import('@react-native-async-storage/async-storage');
    const raw = await storage.default.getItem(key);
    return parseBoard(raw);
  } catch {
    return { shortlistIds: [], targetIds: [] };
  }
}

async function writeStoredBoard(key: string, board: StoredBoard): Promise<void> {
  try {
    const storage = await import('@react-native-async-storage/async-storage');
    await storage.default.setItem(key, JSON.stringify(board));
  } catch {
    // Local draft board storage is optional; ignore failures.
  }
}

interface CompareEntry {
  player: Player;
  ratings: PlayerRatings;
  ceiling: string;
}

interface CompareRow {
  key: string;
  label: string;
  text: (entry: CompareEntry) => string;
  /** Numeric value used for the rating bar and the top-value highlight. */
  num?: (entry: CompareEntry) => number;
  /** Highlight the highest numeric value in this row. */
  bestHigh?: boolean;
}

const avg = (...values: number[]) =>
  Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);

const COMPARE_ROWS: CompareRow[] = [
  {
    key: 'overall',
    label: 'Overall',
    text: (e) => String(e.ratings.overall),
    num: (e) => e.ratings.overall,
    bestHigh: true,
  },
  {
    key: 'potential',
    label: 'Potential',
    text: (e) => String(e.ratings.potential),
    num: (e) => e.ratings.potential,
    bestHigh: true,
  },
  { key: 'ceiling', label: 'Ceiling', text: (e) => e.ceiling },
  {
    key: 'position',
    label: 'Position',
    text: (e) =>
      `${e.player.position}${e.player.secondaryPosition ? `/${e.player.secondaryPosition}` : ''}`,
  },
  { key: 'age', label: 'Age', text: (e) => String(e.player.age) },
  { key: 'height', label: 'Height', text: (e) => fmtHeight(e.player.heightInches) },
  { key: 'archetype', label: 'Archetype', text: (e) => getPlayerArchetype(e.player) },
  {
    key: 'finishing',
    label: 'Finishing',
    text: (e) => String(e.ratings.finishing),
    num: (e) => e.ratings.finishing,
    bestHigh: true,
  },
  {
    key: 'threePoint',
    label: 'Three-Point',
    text: (e) => String(e.ratings.threePoint),
    num: (e) => e.ratings.threePoint,
    bestHigh: true,
  },
  {
    key: 'playmaking',
    label: 'Playmaking',
    text: (e) => String(avg(e.ratings.passing, e.ratings.ballHandling)),
    num: (e) => avg(e.ratings.passing, e.ratings.ballHandling),
    bestHigh: true,
  },
  {
    key: 'perimeterD',
    label: 'Perimeter D',
    text: (e) => String(e.ratings.perimeterDefense),
    num: (e) => e.ratings.perimeterDefense,
    bestHigh: true,
  },
  {
    key: 'interiorD',
    label: 'Interior D',
    text: (e) => String(e.ratings.interiorDefense),
    num: (e) => e.ratings.interiorDefense,
    bestHigh: true,
  },
  {
    key: 'rebounding',
    label: 'Rebounding',
    text: (e) => String(avg(e.ratings.offensiveRebounding, e.ratings.defensiveRebounding)),
    num: (e) => avg(e.ratings.offensiveRebounding, e.ratings.defensiveRebounding),
    bestHigh: true,
  },
  {
    key: 'athleticism',
    label: 'Athleticism',
    text: (e) => String(avg(e.ratings.speed, e.ratings.vertical, e.ratings.strength)),
    num: (e) => avg(e.ratings.speed, e.ratings.vertical, e.ratings.strength),
    bestHigh: true,
  },
  {
    key: 'iq',
    label: 'Basketball IQ',
    text: (e) => String(avg(e.ratings.offenseIQ, e.ratings.defenseIQ)),
    num: (e) => avg(e.ratings.offenseIQ, e.ratings.defenseIQ),
    bestHigh: true,
  },
];

/**
 * League > Draft: previews and scouts the upcoming rookie class. During the
 * draft itself it lists the prospects still available; otherwise it shows the
 * class preview saved on the snapshot. Tap a prospect for his scouting report.
 * Shortlist and target marks save on this device for each league and draft year.
 */
export function DraftScreen({ snapshot, onScout }: DraftScreenProps) {
  const { theme, revealHiddenInfo } = useTheme();
  const scoutConf = useCallback(
    (id: string) => (revealHiddenInfo ? 1 : scoutingConfidence(snapshot, id)),
    [revealHiddenInfo, snapshot]
  );
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [pos, setPos] = useState<Position | 'ALL'>('ALL');
  const [boardFilter, setBoardFilter] = useState<BoardView>('ALL');
  const [scouted, setScouted] = useState<Player | null>(null);
  const [shortlistIds, setShortlistIds] = useState<string[]>([]);
  const [targetIds, setTargetIds] = useState<string[]>([]);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);
  const [filters, setFilters] = useState<PlayerFilterState>(DEFAULT_PLAYER_FILTERS);
  const [filterOpen, setFilterOpen] = useState(false);
  const [sortKey, setSortKey] = useState<DraftSortKey>('rank');
  const [sortAsc, setSortAsc] = useState(true);
  const [sortOpen, setSortOpen] = useState(false);

  const off = snapshot.offseason;
  const draftYear = snapshot.league.seasonYear + 1;
  const liveDraft = off?.phase === 'draft';
  const lotteryPhase = off?.phase === 'lottery';
  const draftDone = off?.phase === 'freeAgency';
  const preview =
    snapshot.draftPreview && snapshot.draftPreview.draftYear === draftYear
      ? snapshot.draftPreview
      : null;

  const storageKey = `${BOARD_KEY_PREFIX}:${snapshot.league.id}:${draftYear}`;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const stored = await readStoredBoard(storageKey);
      if (cancelled) return;
      // Always replace both lists: switching league or draft year must not
      // carry the previous board's ids into the new storage key.
      setShortlistIds(stored.shortlistIds);
      setTargetIds(stored.targetIds);
    })();
    return () => {
      cancelled = true;
    };
  }, [storageKey]);

  const saveBoard = (nextShortlist: string[], nextTargets: string[]) => {
    void writeStoredBoard(storageKey, {
      shortlistIds: nextShortlist,
      targetIds: nextTargets,
    });
  };

  const available = useMemo(() => {
    if ((liveDraft || lotteryPhase) && off) return off.prospects;
    if (draftDone) return [];
    return preview?.prospects ?? [];
  }, [liveDraft, lotteryPhase, off, draftDone, preview]);
  const ranked = useMemo(
    () =>
      [...available].sort(
        (a, b) =>
          prospectValue({ ...b, ratings: scoutedRatings(b, scoutConf(b.id)) }) -
          prospectValue({ ...a, ratings: scoutedRatings(a, scoutConf(a.id)) })
      ),
    [available, scoutConf]
  );
  const rankById = useMemo(() => {
    const map = new Map<string, number>();
    ranked.forEach((p, i) => map.set(p.id, i + 1));
    return map;
  }, [ranked]);

  const prospectIds = useMemo(() => new Set(ranked.map((p) => p.id)), [ranked]);
  const activeShortlist = useMemo(
    () => shortlistIds.filter((id) => prospectIds.has(id)),
    [shortlistIds, prospectIds]
  );
  const activeTargets = useMemo(
    () => targetIds.filter((id) => prospectIds.has(id)),
    [targetIds, prospectIds]
  );

  // Scouts only know the estimated ratings, so filters and sorts use them too.
  const scoutedPool = useMemo(
    () =>
      available.map((p) => ({
        ...p,
        ratings: scoutedRatings(p, scoutConf(p.id)),
      })),
    [available, scoutConf]
  );
  const activeFilterCount = countActiveFilters(filters);
  const filteredPool = useMemo(
    () => filterPlayersByFilters(scoutedPool, snapshot.teams, filters, false),
    [scoutedPool, snapshot.teams, filters]
  );
  const shown = useMemo(() => {
    const rawById = new Map(available.map((p) => [p.id, p]));
    const list = filteredPool.filter((p) => {
      if (pos !== 'ALL' && p.position !== pos) return false;
      if (boardFilter === 'SHORTLIST') return activeShortlist.includes(p.id);
      if (boardFilter === 'TARGETS') return activeTargets.includes(p.id);
      return true;
    });
    const dir = sortAsc ? 1 : -1;
    const sorted = [...list].sort((a, b) => {
      let diff = 0;
      if (sortKey === 'rank') {
        diff = (rankById.get(a.id) ?? 0) - (rankById.get(b.id) ?? 0);
      } else if (sortKey === 'overall') {
        diff = a.ratings.overall - b.ratings.overall;
      } else if (sortKey === 'potential') {
        diff = a.ratings.potential - b.ratings.potential;
      } else if (sortKey === 'age') {
        diff = a.age - b.age;
      } else if (sortKey === 'height') {
        diff = a.heightInches - b.heightInches;
      } else {
        diff = `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`);
      }
      if (diff !== 0) return diff * dir;
      return (rankById.get(a.id) ?? 0) - (rankById.get(b.id) ?? 0);
    });
    return sorted.map((p) => rawById.get(p.id) ?? p);
  }, [
    filteredPool,
    available,
    pos,
    boardFilter,
    activeShortlist,
    activeTargets,
    sortKey,
    sortAsc,
    rankById,
  ]);
  const activeSortLabel =
    DRAFT_SORT_OPTIONS.find((opt) => opt.key === sortKey)?.label ?? 'Board Rank';

  const compareEntries = useMemo<CompareEntry[]>(
    () =>
      compareIds
        .map((id) => ranked.find((p) => p.id === id))
        .filter((p): p is Player => Boolean(p))
        .map((p) => {
          const confidence = scoutConf(p.id);
          return {
            player: p,
            ratings: scoutedRatings(p, confidence),
            ceiling: prospectCeilingRange(p, confidence),
          };
        }),
    [compareIds, ranked, scoutConf]
  );

  const toggleShortlist = (id: string) => {
    hapticSelection();
    const next = shortlistIds.includes(id)
      ? shortlistIds.filter((x) => x !== id)
      : [...shortlistIds, id];
    setShortlistIds(next);
    saveBoard(next, targetIds);
  };

  const toggleTarget = (id: string) => {
    hapticSelection();
    const next = targetIds.includes(id)
      ? targetIds.filter((x) => x !== id)
      : [...targetIds, id];
    setTargetIds(next);
    saveBoard(shortlistIds, next);
  };

  const toggleCompare = (id: string) => {
    hapticSelection();
    setCompareIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= MAX_COMPARE) return [...prev.slice(1), id];
      return [...prev, id];
    });
  };

  const clearCompare = () => {
    setCompareOpen(false);
    setCompareIds([]);
  };

  const picksMade = off?.draftOrder.filter((p) => p.playerId).length ?? 0;
  const totalPicks = off?.draftOrder.length ?? 0;
  const showBoard = !draftDone && ranked.length > 0;
  const emptyBoardTitle =
    boardFilter === 'SHORTLIST'
      ? 'No shortlisted prospects yet.'
      : boardFilter === 'TARGETS'
        ? 'No draft targets yet.'
        : activeFilterCount > 0
          ? 'No prospects match your filters.'
          : pos === 'ALL'
            ? 'No prospects in this draft class.'
            : 'No prospects at this position in the class.';

  return (
    <View style={styles.screen}>
      <View style={styles.contentWrap}>
        <View style={styles.card}>
          <DisplayText style={styles.cardTitle}>
            {draftDone ? `${draftYear} DRAFT COMPLETE` : `${draftYear} DRAFT CLASS`}
          </DisplayText>
          {draftDone ? (
            <Text style={styles.sub}>
              The {draftYear} draft is over. The {draftYear + 1} class is previewed next season.
            </Text>
          ) : liveDraft ? (
            <Text style={styles.sub}>
              {totalPicks > 0 && picksMade >= totalPicks
                ? `Draft complete. Continue to free agency on the Hub tab.`
                : `Draft in progress (${picksMade}/${totalPicks}). Make your picks on the Hub tab.`}
            </Text>
          ) : lotteryPhase ? (
            <Text style={styles.sub}>
              {ranked.length} prospects in this class. Tap one for his scouting report.
            </Text>
          ) : ranked.length > 0 ? (
            <Text style={styles.sub}>
              {ranked.length} prospects. Tap a prospect for his scouting report.
            </Text>
          ) : (
            <EmptyState
              icon="info"
              title="No draft class preview is available yet."
              style={styles.emptyCompact}
            />
          )}
        </View>

        {showBoard && (
          <>
            <View style={styles.boardBar}>
              <Chip
                label="All"
                active={boardFilter === 'ALL'}
                onPress={() => {
                  hapticSelection();
                  setBoardFilter('ALL');
                }}
                style={styles.positionChip}
              />
              <Chip
                label="Shortlist"
                active={boardFilter === 'SHORTLIST'}
                badge={activeShortlist.length > 0 ? activeShortlist.length : undefined}
                accessibilityLabel={`Show shortlisted prospects${
                  activeShortlist.length > 0 ? `, ${activeShortlist.length} saved` : ''
                }`}
                onPress={() => {
                  hapticSelection();
                  setBoardFilter('SHORTLIST');
                }}
                style={styles.positionChip}
              />
              <Chip
                label="Targets"
                active={boardFilter === 'TARGETS'}
                badge={activeTargets.length > 0 ? activeTargets.length : undefined}
                accessibilityLabel={`Show draft targets${
                  activeTargets.length > 0 ? `, ${activeTargets.length} marked` : ''
                }`}
                onPress={() => {
                  hapticSelection();
                  setBoardFilter('TARGETS');
                }}
                style={styles.positionChip}
              />
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.filterBar}
              contentContainerStyle={styles.filterContent}
            >
              {POSITIONS.map((p) => (
                <Chip
                  key={p}
                  label={p === 'ALL' ? 'All' : p}
                  active={pos === p}
                  onPress={() => {
                    hapticSelection();
                    setPos(p);
                  }}
                  style={styles.positionChip}
                />
              ))}
            </ScrollView>

            <View style={styles.controlsBar}>
              <TouchableOpacity
                style={[styles.controlBtn, sortKey !== 'rank' && styles.controlBtnActive]}
                activeOpacity={0.75}
                onPress={() => {
                  hapticSelection();
                  setSortOpen(true);
                }}
                accessibilityRole="button"
                accessibilityLabel={`Sort prospects by ${activeSortLabel}`}
              >
                <Text
                  style={[
                    styles.controlBtnText,
                    sortKey !== 'rank' && styles.controlBtnTextActive,
                  ]}
                >
                  SORT: {activeSortLabel.toUpperCase()} {sortAsc ? '↑' : '↓'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.controlBtn,
                  activeFilterCount > 0 && styles.controlBtnActive,
                ]}
                activeOpacity={0.75}
                onPress={() => setFilterOpen(true)}
                accessibilityRole="button"
                accessibilityLabel={
                  activeFilterCount > 0 ? `Filters, ${activeFilterCount} active` : 'Filters'
                }
              >
                <Text
                  style={[
                    styles.controlBtnText,
                    activeFilterCount > 0 && styles.controlBtnTextActive,
                  ]}
                >
                  {activeFilterCount > 0 ? `FILTERS (${activeFilterCount})` : 'FILTERS'}
                </Text>
              </TouchableOpacity>
            </View>

            {compareIds.length > 0 && (
              <View style={styles.compareBar}>
                <Text style={styles.compareCount} numberOfLines={1}>
                  {compareEntries.length} of {MAX_COMPARE} selected for comparison
                </Text>
                <Chip
                  label={`Compare (${compareEntries.length})`}
                  icon="bolt"
                  active={compareEntries.length >= 2}
                  disabled={compareEntries.length < 2}
                  accessibilityLabel={`Compare ${compareEntries.length} selected prospects`}
                  onPress={() => {
                    hapticSelection();
                    setCompareOpen(true);
                  }}
                  style={styles.compareChip}
                />
                <Chip
                  label="Clear"
                  onPress={() => {
                    hapticSelection();
                    setCompareOpen(false);
                    setCompareIds([]);
                  }}
                  accessibilityLabel="Clear selected prospects"
                  style={styles.compareChip}
                />
              </View>
            )}
          </>
        )}

        <FlatList
          data={shown}
          keyExtractor={(p) => p.id}
          style={styles.list}
          contentContainerStyle={styles.listContent}
          initialNumToRender={6}
          maxToRenderPerBatch={6}
          windowSize={5}
          removeClippedSubviews
          ListEmptyComponent={
            !draftDone && ranked.length > 0 ? (
              <EmptyState
                icon="info"
                title={emptyBoardTitle}
                hint={
                  activeFilterCount > 0
                    ? 'Try clearing or changing your filters.'
                    : boardFilter === 'SHORTLIST' || boardFilter === 'TARGETS'
                      ? 'Use the buttons on any prospect to build your board.'
                      : undefined
                }
                style={styles.emptyCompact}
              />
            ) : undefined
          }
          renderItem={({ item: p }) => {
            const rank = rankById.get(p.id) ?? 0;
            const confidence = scoutConf(p.id);
            const estimate = { ...p, ratings: scoutedRatings(p, confidence) };
            const gen = isGenerational(estimate);
            const isShortlisted = activeShortlist.includes(p.id);
            const isTarget = activeTargets.includes(p.id);
            const isComparing = compareIds.includes(p.id);
            const fullName = `${p.firstName} ${p.lastName}`;
            return (
              <View style={[styles.row, gen && styles.rowGen]}>
                <TouchableOpacity
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel={`Scout ${fullName}`}
                  style={styles.rowMain}
                  onPress={() => {
                    hapticSelection();
                    setScouted(p);
                  }}
                >
                  <Text style={styles.rank}>{rank}</Text>
                  <PlayerPortrait player={p} size={38} />
                  <View style={styles.who}>
                    <View style={styles.nameLine}>
                      <Text style={styles.name} numberOfLines={1}>
                        {fullName}
                      </Text>
                      {isTarget && (
                        <Icon name="star-filled" size={13} color={theme.goldLight} />
                      )}
                      {isShortlisted && <Icon name="check" size={13} color={theme.accentText} />}
                    </View>
                    <Text style={styles.meta} numberOfLines={1}>
                      {p.position}
                      {p.secondaryPosition ? `/${p.secondaryPosition}` : ''} · age {p.age} ·{' '}
                      {fmtHeight(p.heightInches)} · {getPlayerArchetype(p)}
                    </Text>
                  </View>
                  <View style={styles.rightCol}>
                    <Text style={styles.ovrPot}>
                      <Text style={{ color: ratingValueColor(estimate.ratings.overall) }}>
                        {estimate.ratings.overall}
                      </Text>
                      <Text style={styles.potText}> / </Text>
                      <Text style={{ color: ratingValueColor(estimate.ratings.potential) }}>
                        {prospectCeilingRange(p, confidence)}
                      </Text>
                    </Text>
                    <Text style={[styles.proj, gen && styles.projGen]}>
                      {gen ? 'GENERATIONAL' : projectionForRank(rank)}
                    </Text>
                  </View>
                </TouchableOpacity>

                {showBoard && (
                  <View style={styles.actionRow}>
                    <Chip
                      label={isShortlisted ? 'Shortlisted' : 'Shortlist'}
                      icon={isShortlisted ? 'check' : undefined}
                      active={isShortlisted}
                      accessibilityLabel={
                        isShortlisted
                          ? `Remove ${fullName} from shortlist`
                          : `Add ${fullName} to shortlist`
                      }
                      onPress={() => toggleShortlist(p.id)}
                      style={styles.actionChip}
                    />
                    <Chip
                      label={isTarget ? 'Targeted' : 'Target'}
                      icon={isTarget ? 'star-filled' : 'star'}
                      active={isTarget}
                      accessibilityLabel={
                        isTarget
                          ? `Remove ${fullName} as draft target`
                          : `Mark ${fullName} as draft target`
                      }
                      onPress={() => toggleTarget(p.id)}
                      style={styles.actionChip}
                    />
                    <Chip
                      label={isComparing ? 'Added' : 'Compare'}
                      active={isComparing}
                      accessibilityLabel={
                        isComparing
                          ? `Remove ${fullName} from comparison`
                          : `Add ${fullName} to comparison`
                      }
                      onPress={() => toggleCompare(p.id)}
                      style={styles.actionChip}
                    />
                  </View>
                )}
              </View>
            );
          }}
        />
      </View>

      <PlayerQuickView
        scoutingConfidence={scouted ? scoutConf(scouted.id) : 0.4}
        canScout={!!scouted && canScoutProspect(snapshot, scouted.id)}
        onScout={onScout}
        player={scouted}
        teams={snapshot.teams}
        uncontractedLabel="Draft Prospect"
        onClose={() => setScouted(null)}
      />

      {filterOpen && (
        <PlayerFilterModal
          initial={filters}
          scopePlayers={scoutedPool}
          teams={snapshot.teams}
          allowTeamFilter={false}
          attributeOptions={DRAFT_ATTRIBUTE_OPTIONS}
          prospectMode
          onApply={(next) => {
            setFilters(next);
            setFilterOpen(false);
          }}
        />
      )}

      {sortOpen && (
        <ModalShell
          visible
          onClose={() => setSortOpen(false)}
          closeLabel="Close sort options"
          title="Sort Prospects"
          maxHeight="70%"
          variant="sheet"
        >
          <ScrollView style={styles.sortScroll} nestedScrollEnabled>
          <Text style={styles.sortHint}>Tap the active sort again to reverse the order.</Text>
          <View style={styles.sortList}>
            {DRAFT_SORT_OPTIONS.map((opt) => {
              const active = sortKey === opt.key;
              return (
                <TouchableOpacity
                  key={opt.key}
                  style={[styles.sortOption, active && styles.sortOptionActive]}
                  activeOpacity={0.75}
                  onPress={() => {
                    hapticSelection();
                    if (active) {
                      setSortAsc((v) => !v);
                    } else {
                      setSortKey(opt.key);
                      setSortAsc(!opt.highFirst);
                      setSortOpen(false);
                    }
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`Sort by ${opt.label}${
                    active ? (sortAsc ? ', ascending' : ', descending') : ''
                  }`}
                  accessibilityState={{ selected: active }}
                >
                  <Text
                    style={[styles.sortOptionText, active && styles.sortOptionTextActive]}
                  >
                    {opt.label}
                  </Text>
                  {active && (
                    <Text style={styles.sortOptionOrder}>
                      {sortAsc ? '↑ Low to high' : '↓ High to low'}
                    </Text>
                  )}
                </TouchableOpacity>
              );
            })}
          </View>
          </ScrollView>
        </ModalShell>
      )}

      {compareOpen && compareEntries.length >= 2 && (
        <ModalShell
          visible={compareOpen && compareEntries.length >= 2}
          onClose={() => setCompareOpen(false)}
          closeLabel="Close prospect comparison"
          title="Prospect Comparison"
          maxHeight="88%"
          variant="sheet"
        >
          <View style={styles.cmpTopRow}>
            <Text style={styles.cmpCount}>
              {compareEntries.length} of {MAX_COMPARE} prospects
            </Text>
            <Chip
              label="Clear"
              onPress={clearCompare}
              accessibilityLabel="Clear prospect comparison"
              style={styles.actionChip}
            />
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View>
              <View style={[styles.cmpRow, styles.cmpHeaderRow]}>
                <View style={styles.cmpLabelCell} />
                {compareEntries.map((e) => {
                  const fullName = `${e.player.firstName} ${e.player.lastName}`;
                  const overall = e.ratings.overall;
                  const potential = e.ratings.potential;
                  return (
                    <View
                      key={e.player.id}
                      style={styles.cmpCell}
                      accessible
                      accessibilityLabel={`${fullName}, ${e.player.position}, age ${
                        e.player.age
                      }, overall ${overall}, potential ${potential}, ceiling ${e.ceiling}`}
                    >
                      <Text style={styles.cmpName} numberOfLines={2}>
                        {fullName}
                      </Text>
                      <Text style={styles.cmpMeta} numberOfLines={1}>
                        {e.player.position}
                        {e.player.secondaryPosition ? `/${e.player.secondaryPosition}` : ''} •{' '}
                        {fmtHeight(e.player.heightInches)}
                      </Text>
                      <Text style={styles.cmpHeaderStat}>
                        OVR {overall} • POT {potential}
                      </Text>
                      <RatingBar
                        value={overall}
                        color={ratingValueColor(overall)}
                        height={4}
                        style={styles.cmpBar}
                      />
                      <RatingBar
                        value={potential}
                        color={ratingValueColor(potential)}
                        height={4}
                        style={styles.cmpBar}
                      />
                    </View>
                  );
                })}
              </View>

              {COMPARE_ROWS.map((row) => {
                const numeric = row.num ? compareEntries.map((e) => row.num!(e)) : [];
                const best = row.bestHigh && numeric.length > 0 ? Math.max(...numeric) : null;
                return (
                  <View key={row.key} style={styles.cmpRow}>
                    <View style={styles.cmpLabelCell}>
                      <Text style={styles.cmpRowLabel}>{row.label}</Text>
                    </View>
                    {compareEntries.map((e, i) => {
                      const value = row.num?.(e);
                      const isBest = best !== null && value !== undefined && value === best;
                      const fullName = `${e.player.firstName} ${e.player.lastName}`;
                      return (
                        <View
                          key={e.player.id}
                          style={styles.cmpCell}
                          accessible
                          accessibilityLabel={`${fullName}: ${row.label} ${row.text(e)}${
                            isBest ? ', best' : ''
                          }`}
                        >
                          <Text style={[styles.cmpVal, isBest && styles.cmpValBest]}>
                            {row.text(e)}
                          </Text>
                          {value !== undefined && (
                            <RatingBar
                              value={numeric[i] ?? value}
                              color={ratingValueColor(numeric[i] ?? value)}
                              height={4}
                              style={styles.cmpBar}
                            />
                          )}
                        </View>
                      );
                    })}
                  </View>
                );
              })}
            </View>
          </ScrollView>
          <Text style={styles.cmpHint}>
            Ratings use your current scouting confidence. Gold marks show the top value in each row.
          </Text>
        </ModalShell>
      )}
    </View>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: t.bg },
    contentWrap: {
      flex: 1,
      width: '100%',
      maxWidth: 760,
      alignSelf: 'center',
    },
    card: {
      backgroundColor: t.card,
      borderRadius: 10,
      padding: 12,
      marginHorizontal: 12,
      marginTop: 8,
      borderWidth: 1,
      borderColor: t.borderSoft,
    },
    cardTitle: { color: t.text, fontSize: 18, lineHeight: 22 },
    sub: { ...TYPE.meta, color: t.textMuted, lineHeight: 16, marginTop: 4 },
    boardBar: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
      paddingHorizontal: 12,
      marginTop: 8,
    },
    filterBar: { maxHeight: 44, marginTop: 6 },
    filterContent: { paddingHorizontal: 12, gap: 6 },
    positionChip: {
      minHeight: 34,
      paddingVertical: 6,
    },
    compareBar: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 6,
      marginHorizontal: 12,
      marginTop: 8,
      paddingHorizontal: 10,
      paddingVertical: 8,
      backgroundColor: t.inset,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: t.borderSoft,
    },
    controlsBar: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 12,
      marginTop: 8,
    },
    controlBtn: {
      flex: 1,
      minHeight: 34,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: t.border,
      backgroundColor: t.card,
    },
    controlBtnActive: {
      borderColor: t.accentBorder,
      backgroundColor: t.accentSoft,
    },
    controlBtnText: {
      color: t.textMuted,
      fontSize: 12,
      fontWeight: '800',
      letterSpacing: 0.4,
    },
    controlBtnTextActive: {
      color: t.accentText,
    },
    sortScroll: { flexShrink: 1, maxHeight: 420 },
    sortHint: {
      ...TYPE.small,
      color: t.textMuted,
      marginBottom: 8,
    },
    sortList: { gap: 6 },
    sortOption: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 12,
      paddingVertical: 11,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: t.borderSoft,
      backgroundColor: t.inset,
    },
    sortOptionActive: {
      borderColor: t.accentBorder,
      backgroundColor: t.accentSoft,
    },
    sortOptionText: {
      color: t.textBody,
      fontSize: 14,
      fontWeight: '700',
    },
    sortOptionTextActive: {
      color: t.accentText,
      fontWeight: '800',
    },
    sortOptionOrder: {
      color: t.textMuted,
      fontSize: 12,
      fontWeight: '700',
    },
    compareCount: { ...TYPE.small, color: t.textMuted, flexGrow: 1, minWidth: 120 },
    compareChip: { minHeight: 34, paddingVertical: 5, paddingHorizontal: 10 },
    list: { flex: 1 },
    listContent: { padding: 12, paddingTop: 8, gap: 6 },
    row: {
      backgroundColor: t.card,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: t.borderSoft,
      shadowColor: t.cardShadow.color,
      shadowOpacity: t.cardShadow.opacity,
      shadowRadius: t.cardShadow.radius,
      shadowOffset: { width: 0, height: t.cardShadow.offsetY },
      elevation: t.cardShadow.elevation,
    },
    rowGen: { borderColor: t.goldLight },
    rowMain: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 10,
      paddingTop: 8,
      paddingBottom: 6,
      gap: 10,
    },
    actionRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
      paddingHorizontal: 10,
      paddingBottom: 8,
      borderTopWidth: 1,
      borderTopColor: t.borderSoft,
      paddingTop: 6,
    },
    actionChip: {
      minHeight: 32,
      paddingVertical: 4,
      paddingHorizontal: 10,
    },
    rank: {
      color: t.textDim,
      fontSize: 12,
      fontWeight: '800',
      width: 24,
      textAlign: 'center',
      fontVariant: ['tabular-nums'],
    },
    who: { flex: 1 },
    nameLine: { flexDirection: 'row', alignItems: 'center', gap: 5 },
    name: { color: t.text, fontSize: 13, fontWeight: '700', flexShrink: 1 },
    meta: { color: t.textMuted, fontSize: 11, marginTop: 2 },
    rightCol: { alignItems: 'flex-end' },
    ovrPot: { fontSize: 13, fontWeight: '800', fontVariant: ['tabular-nums'] },
    potText: { color: t.textDim, fontWeight: '700' },
    proj: { color: t.textDim, fontSize: 11, fontWeight: '700', marginTop: 2 },
    projGen: { color: t.goldLight },
    emptyCompact: { paddingVertical: 12 },
    cmpTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      marginBottom: 8,
    },
    cmpCount: { ...TYPE.small, color: t.textMuted, flexShrink: 1 },
    cmpRow: {
      flexDirection: 'row',
      alignItems: 'stretch',
      borderBottomWidth: 1,
      borderBottomColor: t.borderSoft,
    },
    cmpHeaderRow: { borderBottomColor: t.border },
    cmpLabelCell: { width: 104, paddingVertical: 7, paddingRight: 6, justifyContent: 'center' },
    cmpRowLabel: { color: t.textMuted, fontSize: 12, fontWeight: '700' },
    cmpCell: { width: 128, paddingVertical: 7, paddingHorizontal: 6 },
    cmpName: { color: t.text, fontSize: 13, fontWeight: '800' },
    cmpMeta: { color: t.textDim, fontSize: 11, marginTop: 2 },
    cmpHeaderStat: { ...TYPE.small, color: t.textBody, marginTop: 5 },
    cmpBar: { marginTop: 4, alignSelf: 'stretch' },
    cmpVal: { color: t.textBody, fontSize: 13, fontWeight: '700' },
    cmpValBest: { color: t.goldLight, fontWeight: '800' },
    cmpHint: { ...TYPE.small, color: t.textDim, marginTop: 10, lineHeight: 15 },
  });
