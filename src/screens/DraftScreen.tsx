import React, { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text } from '../components/AppText';
import { PlayerQuickView } from '../components/PlayerQuickView';
import { PlayerPortrait } from '../components/PlayerPortrait';
import { getPlayerArchetype } from '../engine/archetype';
import { prospectValue } from '../engine/draft';
import { prospectCeilingRange } from '../engine/scouting';
import { scoutedRatings, scoutingConfidence, canScoutProspect } from '../engine/prospectScouting';
import { LeagueSnapshot, Player, Position } from '../engine/types';
import { Theme, useTheme } from '../theme';
import { ratingValueColor } from '../utils/grades';

interface DraftScreenProps {
  snapshot: LeagueSnapshot;
  onScout?: (id: string) => void;
}

const POSITIONS: (Position | 'ALL')[] = ['ALL', 'PG', 'SG', 'SF', 'PF', 'C'];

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

/**
 * League > Draft: previews and scouts the upcoming rookie class. During the
 * draft itself it lists the prospects still available; otherwise it shows the
 * class preview saved on the snapshot. Tap a prospect for his scouting report.
 */
export function DraftScreen({ snapshot, onScout }: DraftScreenProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [pos, setPos] = useState<Position | 'ALL'>('ALL');
  const [scouted, setScouted] = useState<Player | null>(null);

  const off = snapshot.offseason;
  const draftYear = snapshot.league.seasonYear + 1;
  const liveDraft = off?.phase === 'draft';
  const lotteryPhase = off?.phase === 'lottery';
  const draftDone = off?.phase === 'freeAgency';
  const preview =
    snapshot.draftPreview && snapshot.draftPreview.draftYear === draftYear
      ? snapshot.draftPreview
      : null;

  const available = useMemo(() => {
    if ((liveDraft || lotteryPhase) && off) return off.prospects;
    if (draftDone) return [];
    return preview?.prospects ?? [];
  }, [liveDraft, lotteryPhase, off, draftDone, preview]);
  const ranked = useMemo(
    () => [...available].sort((a, b) =>
      prospectValue({ ...b, ratings: scoutedRatings(b, scoutingConfidence(snapshot, b.id)) }) -
      prospectValue({ ...a, ratings: scoutedRatings(a, scoutingConfidence(snapshot, a.id)) })),
    [available, snapshot]
  );
  const rankById = useMemo(() => {
    const map = new Map<string, number>();
    ranked.forEach((p, i) => map.set(p.id, i + 1));
    return map;
  }, [ranked]);
  const shown = useMemo(
    () => ranked.filter((p) => pos === 'ALL' || p.position === pos),
    [ranked, pos]
  );

  const picksMade = off?.draftOrder.filter((p) => p.playerId).length ?? 0;
  const totalPicks = off?.draftOrder.length ?? 0;

  return (
    <View style={styles.screen}>
      <View style={styles.card}>
        <Text style={styles.cardTitle}>
          {draftDone ? `${draftYear} DRAFT COMPLETE` : `${draftYear} DRAFT CLASS`}
        </Text>
        {draftDone ? (
          <Text style={styles.sub}>
            The {draftYear} draft is over. The {draftYear + 1} class will be previewed when the
            new season starts.
          </Text>
        ) : liveDraft ? (
          <Text style={styles.sub}>
            {totalPicks > 0 && picksMade >= totalPicks
              ? `The ${draftYear} draft is complete. Continue to free agency on the Hub tab. Tap a prospect for his scouting report.`
              : `Draft in progress (${picksMade}/${totalPicks} picks made). Make your picks on the Hub tab. These are the ${ranked.length} prospects still on the board.`}
          </Text>
        ) : lotteryPhase ? (
          <Text style={styles.sub}>
            The {draftYear} lottery is set — see the draft order on the Hub tab. These are the{' '}
            {ranked.length} prospects in this class. Tap a prospect to open his scouting report.
          </Text>
        ) : ranked.length > 0 ? (
          <Text style={styles.sub}>
            {ranked.length} prospects. The draft order is set after the playoffs, with a lottery
            for the teams that miss them. Tap a prospect to open his scouting report.
          </Text>
        ) : (
          <Text style={styles.sub}>No draft class preview is available yet.</Text>
        )}
      </View>

      {!draftDone && ranked.length > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.filterBar}
          contentContainerStyle={styles.filterContent}
        >
          {POSITIONS.map((p) => (
            <TouchableOpacity
              key={p}
              style={[styles.chip, pos === p && styles.chipActive]}
              onPress={() => setPos(p)}
            >
              <Text style={[styles.chipText, pos === p && styles.chipTextActive]}>
                {p === 'ALL' ? 'All' : p}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      )}

      <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
        {shown.map((p) => {
          const rank = rankById.get(p.id) ?? 0;
          const confidence = scoutingConfidence(snapshot, p.id);
          const estimate = { ...p, ratings: scoutedRatings(p, confidence) };
          const gen = isGenerational(estimate);
          return (
            <TouchableOpacity
              key={p.id}
              style={[styles.row, gen && styles.rowGen]}
              onPress={() => setScouted(p)}
            >
              <Text style={styles.rank}>{rank}</Text>
              <PlayerPortrait player={p} size={38} />
              <View style={styles.who}>
                <Text style={styles.name} numberOfLines={1}>
                  {p.firstName} {p.lastName}
                </Text>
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
          );
        })}
        {!draftDone && ranked.length > 0 && shown.length === 0 && (
          <Text style={styles.empty}>No prospects at this position in the class.</Text>
        )}
      </ScrollView>

      <PlayerQuickView
        scoutingConfidence={scouted ? scoutingConfidence(snapshot, scouted.id) : 0.4}
        canScout={!!scouted && canScoutProspect(snapshot, scouted.id)}
        onScout={onScout}
        player={scouted}
        teams={snapshot.teams}
        uncontractedLabel="Draft Prospect"
        onClose={() => setScouted(null)}
      />
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.bg },
  card: {
    backgroundColor: t.card,
    borderRadius: 10,
    padding: 12,
    marginHorizontal: 12,
    marginTop: 8,
    borderWidth: 1,
    borderColor: t.borderSoft,
  },
  cardTitle: { color: t.text, fontSize: 13, fontWeight: '800', letterSpacing: 0.5 },
  sub: { color: t.textMuted, fontSize: 12, lineHeight: 16, marginTop: 4 },
  filterBar: { maxHeight: 44, marginTop: 8 },
  filterContent: { paddingHorizontal: 12, gap: 6 },
  chip: {
    backgroundColor: t.card,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: t.border,
  },
  chipActive: { backgroundColor: t.accentSoft, borderColor: t.accentBorder },
  chipText: { color: t.textBody, fontSize: 13, fontWeight: '700' },
  chipTextActive: { color: t.accentText },
  list: { flex: 1 },
  listContent: { padding: 12, paddingTop: 8, gap: 6 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: t.card,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: t.borderSoft,
    gap: 10,
  },
  rowGen: { borderColor: t.goldLight },
  rank: { color: t.textDim, fontSize: 12, fontWeight: '800', width: 24, textAlign: 'center' },
  who: { flex: 1 },
  name: { color: t.text, fontSize: 13, fontWeight: '700' },
  meta: { color: t.textMuted, fontSize: 11, marginTop: 2 },
  rightCol: { alignItems: 'flex-end' },
  ovrPot: { fontSize: 13, fontWeight: '800' },
  potText: { color: t.textDim, fontWeight: '700' },
  proj: { color: t.textDim, fontSize: 10, fontWeight: '700', marginTop: 2 },
  projGen: { color: t.goldLight },
  empty: { color: t.textMuted, textAlign: 'center', padding: 20, fontSize: 13 },
});
