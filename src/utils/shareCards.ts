import { describeSeasonResult } from '../engine/playoffs';
import {
  collectSeasonHistory,
  computeHistoryRecords,
  historyPlayoffResultForTeam,
  historyRecordForTeam,
} from '../engine/records';
import type { GameSimulationResult } from '../engine/simulateGame';
import type { LeagueSnapshot, Player, SeasonHistoryEntry, Team } from '../engine/types';

export interface ShareCard {
  title: string;
  fileName: string;
  svg: string;
  text: string;
}

const INK = '#F8FAFC';
const MUTED = '#94A3B8';
const GOLD = '#FBBF24';
const BG = '#0B1120';
const FONT = 'Arial, Helvetica, sans-serif';

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function teamLabel(team?: Team): string {
  return team ? `${team.city} ${team.name}` : 'TBD';
}

function svgShell(inner: string, accent: string): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="640" viewBox="0 0 480 640">` +
    `<rect width="480" height="640" rx="28" fill="${BG}"/>` +
    `<rect width="480" height="10" fill="${accent}"/>` +
    `<text x="40" y="58" fill="${GOLD}" font-family="${FONT}" font-size="17" font-weight="800" letter-spacing="2">DYNASTY HOOPS GM</text>` +
    inner +
    `<text x="40" y="616" fill="${MUTED}" font-family="${FONT}" font-size="14" font-weight="600">Built in Dynasty Hoops GM</text>` +
    `</svg>`
  );
}

function scoreCardText(
  title: string,
  awayTeam: Team | undefined,
  homeTeam: Team | undefined,
  awayScore: number | undefined,
  homeScore: number | undefined,
  box: GameSimulationResult | undefined
): string {
  const lines = [
    `Dynasty Hoops GM — ${title}`,
    `${teamLabel(awayTeam)} ${awayScore ?? '-'} — ${homeScore ?? '-'} ${teamLabel(homeTeam)}`,
  ];
  if (box) {
    const scorers = Object.values(box.boxScores)
      .filter((r) => r.minutes > 0)
      .sort((a, b) => b.points - a.points)
      .slice(0, 3);
    if (scorers.length > 0) {
      lines.push('');
      lines.push('Top scorers:');
      for (const row of scorers) lines.push(`- ${row.name} (${row.teamId}) ${row.points} PTS`);
    }
  }
  return lines.join('\n');
}

/** Builds a shareable box score graphic (SVG), file name, and text summary. */
export function buildBoxScoreCard(args: {
  title: string;
  awayTeam?: Team;
  homeTeam?: Team;
  awayScore?: number;
  homeScore?: number;
  box?: GameSimulationResult;
}): ShareCard {
  const { title, awayTeam, homeTeam, awayScore, homeScore, box } = args;
  const awayColor = awayTeam?.logo.primaryColor ?? '#F59E0B';
  const homeColor = homeTeam?.logo.primaryColor ?? '#38BDF8';
  const scorers = box
    ? Object.values(box.boxScores)
        .filter((r) => r.minutes > 0)
        .sort((a, b) => b.points - a.points)
        .slice(0, 5)
    : [];

  let rows = '';
  if (scorers.length > 0) {
    rows += `<text x="40" y="386" fill="${GOLD}" font-family="${FONT}" font-size="15" font-weight="800" letter-spacing="1.5">TOP SCORERS</text>`;
    scorers.forEach((row, index) => {
      const y = 424 + index * 34;
      rows +=
        `<text x="40" y="${y}" fill="${INK}" font-family="${FONT}" font-size="18" font-weight="700">${esc(row.name)}</text>` +
        `<text x="370" y="${y}" fill="${MUTED}" font-family="${FONT}" font-size="15" text-anchor="end">${esc(row.teamId)}</text>` +
        `<text x="440" y="${y}" fill="${INK}" font-family="${FONT}" font-size="18" font-weight="800" text-anchor="end">${row.points} PTS</text>`;
    });
  } else {
    rows += `<text x="40" y="402" fill="${MUTED}" font-family="${FONT}" font-size="17">Box score details are not available for this game.</text>`;
  }

  const inner =
    `<text x="40" y="100" fill="${INK}" font-family="${FONT}" font-size="28" font-weight="800">${esc(title)}</text>` +
    `<text x="240" y="166" fill="${MUTED}" font-family="${FONT}" font-size="18" font-weight="800" text-anchor="middle" letter-spacing="2">FINAL</text>` +
    `<circle cx="120" cy="238" r="42" fill="${awayColor}"/>` +
    `<text x="120" y="248" fill="#FFFFFF" font-family="${FONT}" font-size="22" font-weight="800" text-anchor="middle">${esc(awayTeam?.abbreviation ?? 'AWY')}</text>` +
    `<circle cx="360" cy="238" r="42" fill="${homeColor}"/>` +
    `<text x="360" y="248" fill="#FFFFFF" font-family="${FONT}" font-size="22" font-weight="800" text-anchor="middle">${esc(homeTeam?.abbreviation ?? 'HOM')}</text>` +
    `<text x="120" y="336" fill="${INK}" font-family="${FONT}" font-size="64" font-weight="800" text-anchor="middle">${awayScore ?? '-'}</text>` +
    `<text x="360" y="336" fill="${INK}" font-family="${FONT}" font-size="64" font-weight="800" text-anchor="middle">${homeScore ?? '-'}</text>` +
    `<rect x="40" y="354" width="200" height="6" rx="3" fill="${awayColor}"/>` +
    `<rect x="240" y="354" width="200" height="6" rx="3" fill="${homeColor}"/>` +
    rows;

  return {
    title: `${title} — Share Card`,
    fileName: 'dynasty-hoops-box-score.svg',
    svg: svgShell(inner, awayColor),
    text: scoreCardText(title, awayTeam, homeTeam, awayScore, homeScore, box),
  };
}

interface LeaderLine {
  label: string;
  name: string;
  team: string;
  value: string;
}

function seasonLeaders(snapshot: LeagueSnapshot): LeaderLine[] {
  const qualified = snapshot.players.filter(
    (p) => p.seasonStats.gamesPlayed >= 10 && p.teamId !== null
  );
  const pool: Player[] =
    qualified.length >= 3
      ? qualified
      : snapshot.players.filter((p) => p.seasonStats.gamesPlayed > 0);
  const teamAbbr = (teamId: string | null) =>
    snapshot.teams.find((t) => t.id === teamId)?.abbreviation ?? 'FA';
  const top = (stat: 'points' | 'rebounds' | 'assists') =>
    [...pool].sort(
      (a, b) =>
        b.seasonStats[stat] / Math.max(1, b.seasonStats.gamesPlayed) -
        a.seasonStats[stat] / Math.max(1, a.seasonStats.gamesPlayed)
    )[0];
  return (['points', 'rebounds', 'assists'] as const).flatMap((stat) => {
    const p = top(stat);
    if (!p) return [];
    const value = (
      p.seasonStats[stat] / Math.max(1, p.seasonStats.gamesPlayed)
    ).toFixed(1);
    return [
      {
        label: stat === 'points' ? 'PPG' : stat === 'rebounds' ? 'RPG' : 'APG',
        name: `${p.firstName} ${p.lastName}`,
        team: teamAbbr(p.teamId),
        value,
      },
    ];
  });
}

/** Builds a shareable season recap graphic (SVG), file name, and text summary. */
export function buildSeasonRecapCard(snapshot: LeagueSnapshot): ShareCard {
  const playoffs = snapshot.playoffs;
  const seasonYear = playoffs?.seasonYear ?? snapshot.league.seasonYear;
  const teamMap = new Map(snapshot.teams.map((t) => [t.id, t]));
  const champion = playoffs?.championId ? teamMap.get(playoffs.championId) : undefined;
  const userTeam = teamMap.get(snapshot.userTeamId);
  const userRecord = userTeam ? `${userTeam.wins}-${userTeam.losses}` : '—';
  const userResult = describeSeasonResult(playoffs, snapshot.userTeamId);
  const finals = playoffs?.series.find((s) => s.round === 4);
  let finalsLine = '';
  if (finals && finals.winnerId) {
    const winnerIsHigh = finals.winnerId === finals.highSeedId;
    const oppId = winnerIsHigh ? finals.lowSeedId : finals.highSeedId;
    const opp = teamMap.get(oppId);
    const wins = winnerIsHigh ? finals.highWins : finals.lowWins;
    const losses = winnerIsHigh ? finals.lowWins : finals.highWins;
    finalsLine = `Won Finals ${wins}-${losses}${opp ? ` vs ${opp.abbreviation}` : ''}`;
  }
  const leaders = seasonLeaders(snapshot);
  const accent = champion?.logo.primaryColor ?? GOLD;

  let leaderRows = '';
  if (leaders.length === 0) {
    leaderRows = `<text x="40" y="452" fill="${MUTED}" font-family="${FONT}" font-size="17">No league leaders recorded yet.</text>`;
  } else {
    leaders.forEach((leader, index) => {
      const y = 448 + index * 38;
      leaderRows +=
        `<text x="40" y="${y}" fill="${GOLD}" font-family="${FONT}" font-size="16" font-weight="800">${leader.label}</text>` +
        `<text x="100" y="${y}" fill="${INK}" font-family="${FONT}" font-size="18" font-weight="700">${esc(leader.name)}</text>` +
        `<text x="374" y="${y}" fill="${MUTED}" font-family="${FONT}" font-size="15" text-anchor="end">${esc(leader.team)}</text>` +
        `<text x="440" y="${y}" fill="${INK}" font-family="${FONT}" font-size="18" font-weight="800" text-anchor="end">${leader.value}</text>`;
    });
  }

  const inner =
    `<text x="40" y="104" fill="${INK}" font-family="${FONT}" font-size="36" font-weight="800">${seasonYear} SEASON RECAP</text>` +
    `<text x="40" y="156" fill="${GOLD}" font-family="${FONT}" font-size="18" font-weight="800" letter-spacing="1.4">LEAGUE CHAMPIONS</text>` +
    `<text x="40" y="200" fill="${INK}" font-family="${FONT}" font-size="28" font-weight="800">${esc(champion ? teamLabel(champion) : 'No champion yet')}</text>` +
    `<text x="40" y="230" fill="${MUTED}" font-family="${FONT}" font-size="17">${esc(finalsLine || 'Season in progress')}</text>` +
    `<rect x="40" y="258" width="400" height="104" rx="16" fill="#172033"/>` +
    `<text x="60" y="290" fill="${GOLD}" font-family="${FONT}" font-size="14" font-weight="800" letter-spacing="1.3">YOUR SEASON</text>` +
    `<text x="60" y="326" fill="${INK}" font-family="${FONT}" font-size="22" font-weight="800">${esc(userTeam ? teamLabel(userTeam) : 'Your team')} · ${userRecord}</text>` +
    `<text x="60" y="348" fill="${MUTED}" font-family="${FONT}" font-size="15">${esc(userResult)}</text>` +
    `<text x="40" y="404" fill="${GOLD}" font-family="${FONT}" font-size="15" font-weight="800" letter-spacing="1.5">LEAGUE LEADERS</text>` +
    leaderRows;

  const text = [
    `Dynasty Hoops GM — ${seasonYear} Season Recap`,
    champion ? `Champions: ${teamLabel(champion)}${finalsLine ? ` (${finalsLine})` : ''}` : 'Champions: TBD',
    userTeam ? `Your season: ${teamLabel(userTeam)} ${userRecord} — ${userResult}` : '',
    ...leaders.map((l) => `${l.label}: ${l.name} (${l.team}) ${l.value}`),
  ]
    .filter(Boolean)
    .join('\n');

  return {
    title: `${seasonYear} Season Recap — Share Card`,
    fileName: `dynasty-hoops-${seasonYear}-recap.svg`,
    svg: svgShell(inner, accent),
    text,
  };
}

/** Builds a shareable playoff bracket graphic (SVG), file name, and text summary. */
export function buildPlayoffBracketCard(snapshot: LeagueSnapshot): ShareCard {
  const playoffs = snapshot.playoffs;
  const seasonYear = playoffs?.seasonYear ?? snapshot.league.seasonYear;
  const teamMap = new Map(snapshot.teams.map((t) => [t.id, t]));
  const champion = playoffs?.championId ? teamMap.get(playoffs.championId) : undefined;
  const accent = champion?.logo.primaryColor ?? GOLD;
  const W = 960;
  const H = 720;
  const series = playoffs?.series ?? [];
  const rounds: { round: 1 | 2 | 3 | 4; title: string }[] = [
    { round: 1, title: 'ROUND 1' },
    { round: 2, title: 'SEMIFINALS' },
    { round: 3, title: 'CONF FINALS' },
    { round: 4, title: 'FINALS' },
  ];
  const roundSeries = (round: number) =>
    series
      .filter((s) => s.round === round)
      .sort((a, b) => {
        const order = (c: string) => (c === 'East' ? 0 : c === 'West' ? 1 : 2);
        return order(a.conference) - order(b.conference) || a.slot - b.slot;
      });

  const abbr = (id: string) => teamMap.get(id)?.abbreviation ?? 'TBD';
  const color = (id: string) => teamMap.get(id)?.logo.primaryColor ?? '#334155';

  let inner =
    `<text x="28" y="30" fill="${GOLD}" font-family="${FONT}" font-size="14" font-weight="800" letter-spacing="2">DYNASTY HOOPS GM</text>` +
    `<text x="28" y="66" fill="${INK}" font-family="${FONT}" font-size="30" font-weight="800">${seasonYear} PLAYOFF BRACKET</text>`;

  rounds.forEach((roundInfo, colIdx) => {
    const x = 28 + colIdx * 232;
    const list = roundSeries(roundInfo.round);
    inner +=
      `<text x="${x + 104}" y="104" fill="${GOLD}" font-family="${FONT}" font-size="13" font-weight="800" letter-spacing="1.2" text-anchor="middle">${roundInfo.title}</text>`;
    const boxW = 208;
    const boxH = 54;
    const gap = 10;
    const total = list.length * boxH + Math.max(0, list.length - 1) * gap;
    const startY = 122 + Math.max(0, (560 - total) / 2);
    if (list.length === 0) {
      inner +=
        `<rect x="${x}" y="300" width="${boxW}" height="${boxH}" rx="10" fill="#172033" stroke="#334155" dasharray="6 5"/>` +
        `<text x="${x + boxW / 2}" y="333" fill="${MUTED}" font-family="${FONT}" font-size="14" text-anchor="middle">TBD</text>`;
      return;
    }
    list.forEach((s, idx) => {
      const y = startY + idx * (boxH + gap);
      const highWon = s.winnerId === s.highSeedId;
      const lowWon = s.winnerId === s.lowSeedId;
      inner +=
        `<rect x="${x}" y="${y}" width="${boxW}" height="${boxH}" rx="10" fill="#172033" stroke="${
          s.winnerId ? '#334155' : '#273449'
        }" stroke-width="1.5"/>` +
        `<rect x="${x}" y="${y + 8}" width="4" height="${boxH - 16}" rx="2" fill="${color(s.highSeedId)}"/>` +
        `<text x="${x + 14}" y="${y + 21}" fill="${highWon ? INK : MUTED}" font-family="${FONT}" font-size="16" font-weight="${highWon ? '800' : '600'}">${esc(abbr(s.highSeedId))}</text>` +
        `<text x="${x + boxW - 12}" y="${y + 21}" fill="${highWon ? GOLD : MUTED}" font-family="${FONT}" font-size="16" font-weight="800" text-anchor="end">${s.highWins}</text>` +
        `<line x1="${x + 12}" y1="${y + 27}" x2="${x + boxW - 12}" y2="${y + 27}" stroke="#273449" stroke-width="1"/>` +
        `<text x="${x + 14}" y="${y + 44}" fill="${lowWon ? INK : MUTED}" font-family="${FONT}" font-size="16" font-weight="${lowWon ? '800' : '600'}">${esc(abbr(s.lowSeedId))}</text>` +
        `<text x="${x + boxW - 12}" y="${y + 44}" fill="${lowWon ? GOLD : MUTED}" font-family="${FONT}" font-size="16" font-weight="800" text-anchor="end">${s.lowWins}</text>`;
    });
  });

  const finalsX = 28 + 3 * 232;
  if (champion) {
    inner +=
      `<rect x="${finalsX}" y="486" width="208" height="136" rx="14" fill="#172033" stroke="${GOLD}" stroke-width="1.5"/>` +
      `<text x="${finalsX + 104}" y="514" fill="${GOLD}" font-family="${FONT}" font-size="13" font-weight="800" letter-spacing="1.3" text-anchor="middle">CHAMPION</text>` +
      `<rect x="${finalsX}" y="486" width="208" height="4" rx="2" fill="${accent}"/>` +
      `<text x="${finalsX + 104}" y="548" fill="${INK}" font-family="${FONT}" font-size="20" font-weight="800" text-anchor="middle">${esc(teamLabel(champion))}</text>` +
      `<text x="${finalsX + 104}" y="574" fill="${MUTED}" font-family="${FONT}" font-size="14" text-anchor="middle">${seasonYear} League Champions</text>` +
      (playoffs?.finalsMvp
        ? `<text x="${finalsX + 104}" y="598" fill="${GOLD}" font-family="${FONT}" font-size="13" font-weight="700" text-anchor="middle">Finals MVP: ${esc(playoffs.finalsMvp.name)}</text>`
        : '');
  } else {
    inner +=
      `<text x="${finalsX + 104}" y="514" fill="${MUTED}" font-family="${FONT}" font-size="14" text-anchor="middle">Champion TBD</text>`;
  }

  inner += `<text x="28" y="700" fill="${MUTED}" font-family="${FONT}" font-size="13" font-weight="600">Built in Dynasty Hoops GM</text>`;

  const textLines = [`Dynasty Hoops GM — ${seasonYear} Playoff Bracket`];
  rounds.forEach((r) => {
    roundSeries(r.round).forEach((s) => {
      const winner = s.winnerId
        ? `${abbr(s.winnerId)}${s.winnerId === s.highSeedId ? ` ${s.highWins}-${s.lowWins}` : ` ${s.lowWins}-${s.highWins}`}`
        : 'TBD';
      textLines.push(
        `${r.title} (${s.conference}): ${abbr(s.highSeedId)} ${s.highWins}-${s.lowWins} ${abbr(s.lowSeedId)}${
          s.winnerId ? ` — ${winner} advances` : ''
        }`
      );
    });
  });
  if (champion) textLines.push(`Champion: ${teamLabel(champion)}`);
  if (playoffs?.finalsMvp) {
    textLines.push(`Finals MVP: ${playoffs.finalsMvp.name} (${playoffs.finalsMvp.statsLine})`);
  }

  return {
    title: `${seasonYear} Playoff Bracket — Share Card`,
    fileName: `dynasty-hoops-${seasonYear}-bracket.svg`,
    svg:
      `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">` +
      `<rect width="${W}" height="${H}" rx="24" fill="${BG}"/>` +
      `<rect width="${W}" height="8" fill="${accent}"/>` +
      inner +
      `</svg>`,
    text: textLines.join('\n'),
  };
}

interface GmCareerAwards {
  mvp: number;
  finalsMvp: number;
  dpoy: number;
  roy: number;
}

interface GmGreat {
  name: string;
  detail: string;
  score: number;
}

interface GmCareerSummary {
  teamName: string;
  seasons: number;
  wins: number;
  losses: number;
  titles: number;
  finals: number;
  playoffTrips: number;
  bestSeason: { seasonYear: number; record: string } | null;
  awards: GmCareerAwards;
  greats: GmGreat[];
}

function summarizeGmCareer(snapshot: LeagueSnapshot): GmCareerSummary {
  const teamMap = new Map(snapshot.teams.map((t) => [t.id, t]));
  const userTeam = teamMap.get(snapshot.userTeamId);
  const history: SeasonHistoryEntry[] = collectSeasonHistory(snapshot);
  const records = computeHistoryRecords(history, snapshot.userTeamId);

  let wins = 0;
  let losses = 0;
  let titles = 0;
  let finals = 0;
  let playoffTrips = 0;
  for (const entry of history) {
    const match = /^(\d+)\s*-\s*(\d+)$/.exec(
      String(historyRecordForTeam(entry, snapshot.userTeamId) ?? '').trim()
    );
    if (match) {
      wins += Number(match[1]);
      losses += Number(match[2]);
    }
    if (entry.championTeamId === snapshot.userTeamId) titles += 1;
    const result = String(
      historyPlayoffResultForTeam(entry, snapshot.userTeamId) ?? ''
    ).trim();
    const isChampion = /^champions$/i.test(result);
    if (isChampion || /^lost in the finals$/i.test(result)) finals += 1;
    // A Play-In exit is not a playoff trip (matches achievements/milestones).
    const missedPlayoffs =
      result.length === 0 ||
      /missed the playoffs/i.test(result) ||
      /play-in/i.test(result);
    if (!missedPlayoffs) playoffTrips += 1;
  }

  const awards: GmCareerAwards = { mvp: 0, finalsMvp: 0, dpoy: 0, roy: 0 };
  const counted = new Set<string>();
  for (const player of snapshot.players) {
    if (player.teamId !== snapshot.userTeamId || !player.awards) continue;
    counted.add(player.id);
    awards.mvp += player.awards.mvps;
    awards.finalsMvp += player.awards.finalsMvps;
    awards.dpoy += player.awards.dpoy ?? 0;
    awards.roy += player.awards.roy ?? 0;
  }
  for (const entry of snapshot.hallOfFame ?? []) {
    if (entry.teamId !== snapshot.userTeamId || counted.has(entry.playerId)) continue;
    counted.add(entry.playerId);
    awards.mvp += entry.mvps;
    awards.finalsMvp += entry.finalsMvps;
  }

  const greats: GmGreat[] = [];
  for (const player of snapshot.players) {
    if (player.teamId !== snapshot.userTeamId) continue;
    const mvps = player.awards?.mvps ?? 0;
    const rings = player.awards?.championships ?? 0;
    const overall = player.peakOverall ?? player.ratings.overall;
    greats.push({
      name: `${player.firstName} ${player.lastName}`,
      detail: `${overall} PEAK OVR${mvps > 0 ? ` · ${mvps}x MVP` : rings > 0 ? ` · ${rings}x CHAMP` : ''}`,
      score: mvps * 10 + rings * 4 + player.ratings.overall,
    });
  }
  for (const entry of snapshot.hallOfFame ?? []) {
    if (entry.teamId !== snapshot.userTeamId) continue;
    greats.push({
      name: entry.name,
      detail: `${entry.peakOverall} PEAK OVR${entry.mvps > 0 ? ` · ${entry.mvps}x MVP` : entry.championships > 0 ? ` · ${entry.championships}x CHAMP` : ''}`,
      score: entry.mvps * 10 + entry.championships * 4 + entry.peakOverall + 1,
    });
  }
  greats.sort((a, b) => b.score - a.score || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  const best = records.bestUserSeasons[0];
  return {
    teamName: userTeam ? teamLabel(userTeam) : 'Your team',
    seasons: history.length,
    wins,
    losses,
    titles,
    finals,
    playoffTrips,
    bestSeason: best ? { seasonYear: best.seasonYear, record: best.record } : null,
    awards,
    greats: greats.slice(0, 3),
  };
}

/** Builds a shareable GM career graphic (SVG), file name, and text summary. */
export function buildGmCareerCard(snapshot: LeagueSnapshot): ShareCard {
  const summary = summarizeGmCareer(snapshot);
  const userTeam = snapshot.teams.find((t) => t.id === snapshot.userTeamId);
  const accent = userTeam?.logo.primaryColor ?? GOLD;
  const games = summary.wins + summary.losses;
  const winPct = games > 0 ? ((summary.wins / games) * 100).toFixed(1) : '0.0';
  const seasonWord = summary.seasons === 1 ? 'season' : 'seasons';

  const tiles: { label: string; value: string }[] = [
    { label: 'RECORD', value: `${summary.wins}-${summary.losses}` },
    { label: 'WIN %', value: `${winPct}%` },
    { label: 'TITLES', value: String(summary.titles) },
    { label: 'FINALS', value: String(summary.finals) },
  ];
  let tileRow = '';
  tiles.forEach((tile, index) => {
    const x = 40 + index * 103;
    tileRow +=
      `<rect x="${x}" y="164" width="92" height="84" rx="14" fill="#172033"/>` +
      `<text x="${x + 46}" y="206" fill="${INK}" font-family="${FONT}" font-size="21" font-weight="800" text-anchor="middle">${esc(tile.value)}</text>` +
      `<text x="${x + 46}" y="230" fill="${MUTED}" font-family="${FONT}" font-size="11" font-weight="800" letter-spacing="1" text-anchor="middle">${tile.label}</text>`;
  });

  const bestLine = summary.bestSeason
    ? `${summary.bestSeason.seasonYear} · ${summary.bestSeason.record}`
    : 'No completed seasons yet';
  const awardParts: string[] = [];
  if (summary.awards.mvp > 0) awardParts.push(`${summary.awards.mvp} MVP`);
  if (summary.awards.finalsMvp > 0) awardParts.push(`${summary.awards.finalsMvp} FINALS MVP`);
  if (summary.awards.dpoy > 0) awardParts.push(`${summary.awards.dpoy} DPOY`);
  if (summary.awards.roy > 0) awardParts.push(`${summary.awards.roy} ROY`);
  const awardsLine = awardParts.length > 0 ? awardParts.join(' · ') : 'No awards won yet';

  let greatRows = '';
  if (summary.greats.length === 0) {
    greatRows = `<text x="40" y="498" fill="${MUTED}" font-family="${FONT}" font-size="16">No franchise players yet.</text>`;
  } else {
    summary.greats.forEach((great, index) => {
      const y = 494 + index * 34;
      greatRows +=
        `<text x="40" y="${y}" fill="${INK}" font-family="${FONT}" font-size="18" font-weight="700">${esc(great.name)}</text>` +
        `<text x="440" y="${y}" fill="${MUTED}" font-family="${FONT}" font-size="13" font-weight="700" text-anchor="end">${esc(great.detail)}</text>`;
    });
  }

  const inner =
    `<text x="40" y="104" fill="${INK}" font-family="${FONT}" font-size="34" font-weight="800">GM CAREER</text>` +
    `<text x="40" y="136" fill="${MUTED}" font-family="${FONT}" font-size="17" font-weight="600">${esc(summary.teamName)} · ${summary.seasons} ${seasonWord}</text>` +
    tileRow +
    `<text x="40" y="290" fill="${GOLD}" font-family="${FONT}" font-size="14" font-weight="800" letter-spacing="1.5">BEST SEASON</text>` +
    `<text x="40" y="320" fill="${INK}" font-family="${FONT}" font-size="22" font-weight="800">${esc(bestLine)}</text>` +
    `<text x="40" y="376" fill="${GOLD}" font-family="${FONT}" font-size="14" font-weight="800" letter-spacing="1.5">PLAYOFF TRIPS · ${summary.playoffTrips}</text>` +
    `<text x="40" y="404" fill="${INK}" font-family="${FONT}" font-size="17" font-weight="700">${esc(awardsLine)}</text>` +
    `<text x="40" y="454" fill="${GOLD}" font-family="${FONT}" font-size="14" font-weight="800" letter-spacing="1.5">FRANCHISE GREATS</text>` +
    greatRows;

  const text = [
    `Dynasty Hoops GM — GM Career Card`,
    `${summary.teamName} · ${summary.seasons} ${seasonWord}`,
    `Career record: ${summary.wins}-${summary.losses} (${winPct}%)`,
    `Titles: ${summary.titles} · Finals: ${summary.finals} · Playoff trips: ${summary.playoffTrips}`,
    `Best season: ${bestLine}`,
    `Awards: ${awardsLine}`,
    ...summary.greats.map((g) => `- ${g.name} (${g.detail})`),
  ].join('\n');

  return {
    title: 'GM Career — Share Card',
    fileName: 'dynasty-hoops-gm-career.svg',
    svg: svgShell(inner, accent),
    text,
  };
}
