/**
 * All-time records derived from completed season history. Pure and read-only:
 * no snapshot field is needed, so old saves show records right away.
 */
import { buildFinalsHistoryEntry } from './playoffs';
import type { LeagueSnapshot, SeasonHistoryEntry } from './types';

export interface NameCount {
  name: string;
  count: number;
}

export interface BestUserSeason {
  seasonYear: number;
  record: string;
  wins: number;
  losses: number;
}

export interface HistoryRecords {
  teamTitles: NameCount[];
  finalsAppearances: NameCount[];
  mvpAwards: NameCount[];
  bestUserSeasons: BestUserSeason[];
}

const USER_RECORD_PATTERN = /^(\d+)\s*-\s*(\d+)$/;

/**
 * Completed season history plus the provisional Finals entry for a season whose
 * Finals just ended but whose full history record is not written yet.
 */
export function collectSeasonHistory(snapshot: LeagueSnapshot): SeasonHistoryEntry[] {
  const entries = [...(snapshot.history ?? [])];
  const playoffs = snapshot.playoffs;
  if (
    playoffs?.championId &&
    !entries.some((h) => h.seasonYear === playoffs.seasonYear)
  ) {
    const provisional = buildFinalsHistoryEntry(
      playoffs,
      snapshot.teams,
      snapshot.userTeamId
    );
    if (provisional) entries.push(provisional);
  }
  return entries;
}

/**
 * The season record for a team. Newer history entries store every team's
 * record, so shared leagues resolve the viewer's own team; older single-player
 * entries fall back to the stored `userRecord`.
 */
export function historyRecordForTeam(entry: SeasonHistoryEntry, teamId: string): string {
  const map = entry.teamRecords;
  if (teamId && map && typeof map[teamId] === 'string') return map[teamId];
  return entry.userRecord;
}

/** The playoff result for a team, with the same fallback as the record. */
export function historyPlayoffResultForTeam(
  entry: SeasonHistoryEntry,
  teamId: string
): string | undefined {
  const map = entry.teamPlayoffResults;
  if (teamId && map && typeof map[teamId] === 'string') return map[teamId];
  return entry.userPlayoffResult;
}

function cleanText(value: string | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  // Placeholder values written when a season has no Finals runner-up.
  if (trimmed.length === 0 || trimmed === 'N/A' || trimmed === '-') return null;
  return trimmed;
}

interface GroupedCount {
  count: number;
  name: string;
  nameYear: number;
}

/**
 * Adds one count under a stable key. `displayName` is the latest non-empty name
 * for the key by season year, so a renamed team keeps its old results but shows
 * its newest name.
 */
function addGrouped(
  map: Map<string, GroupedCount>,
  key: string,
  displayName: string,
  seasonYear: number
): void {
  const current = map.get(key);
  if (!current) {
    map.set(key, { count: 1, name: displayName, nameYear: seasonYear });
    return;
  }
  current.count += 1;
  if (seasonYear >= current.nameYear) {
    current.name = displayName;
    current.nameYear = seasonYear;
  }
}

function addNameCount(map: Map<string, number>, rawName: string | undefined): void {
  const name = cleanText(rawName);
  if (!name) return;
  map.set(name, (map.get(name) ?? 0) + 1);
}

/** Code-unit compare so ties sort the same on every device (no locale rules). */
function compareNames(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** Count desc, then name A-Z so ties are stable across renders and devices. */
function sortCounts(entries: Iterable<[string, number | GroupedCount]>): NameCount[] {
  const rows: NameCount[] = [];
  for (const [key, value] of entries) {
    if (typeof value === 'number') rows.push({ name: key, count: value });
    else rows.push({ name: value.name, count: value.count });
  }
  return rows.sort((a, b) => b.count - a.count || compareNames(a.name, b.name));
}

export function computeHistoryRecords(
  history: SeasonHistoryEntry[],
  userTeamId = ''
): HistoryRecords {
  const titleGroups = new Map<string, GroupedCount>();
  const finalsMap = new Map<string, number>();
  const mvpGroups = new Map<string, GroupedCount>();
  const userSeasons: (BestUserSeason & { winPct: number })[] = [];

  for (const entry of history) {
    const champion = cleanText(entry.championName);
    const runnerUp = cleanText(entry.runnerUpName);
    const mvp = cleanText(entry.mvpName);
    const championId = cleanText(entry.championTeamId);
    const mvpId = cleanText(entry.mvpPlayerId);

    if (champion) {
      // Prefer the stable team id; fall back to the name for legacy/blank ids.
      const titleKey = championId ? `id:${championId}` : `name:${champion}`;
      addGrouped(titleGroups, titleKey, champion, entry.seasonYear);
    }
    if (champion) addNameCount(finalsMap, champion);
    // Runner-up has no id field; count a team once per Finals even on bad data.
    if (runnerUp && runnerUp !== champion) addNameCount(finalsMap, runnerUp);

    if (mvp) {
      const mvpKey = mvpId ? `id:${mvpId}` : `name:${mvp}`;
      addGrouped(mvpGroups, mvpKey, mvp, entry.seasonYear);
    }

    const recordValue = userTeamId
      ? historyRecordForTeam(entry, userTeamId)
      : entry.userRecord;
    if (typeof recordValue !== 'string') continue;
    const record = recordValue.trim();
    const match = USER_RECORD_PATTERN.exec(record);
    if (!match) continue;
    const wins = Number(match[1]);
    const losses = Number(match[2]);
    const games = wins + losses;
    if (!Number.isFinite(wins) || !Number.isFinite(losses) || games <= 0) continue;
    userSeasons.push({
      seasonYear: entry.seasonYear,
      record,
      wins,
      losses,
      winPct: wins / games,
    });
  }

  userSeasons.sort(
    (a, b) =>
      b.winPct - a.winPct ||
      b.wins - a.wins ||
      b.seasonYear - a.seasonYear
  );

  return {
    teamTitles: sortCounts(titleGroups),
    finalsAppearances: sortCounts(finalsMap),
    mvpAwards: sortCounts(mvpGroups),
    bestUserSeasons: userSeasons
      .slice(0, 5)
      .map(({ seasonYear, record, wins, losses }) => ({
        seasonYear,
        record,
        wins,
        losses,
      })),
  };
}
