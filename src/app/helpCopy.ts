/**
 * Shared navigation paths and onboarding copy for the main menu, Settings,
 * How to Play, Intro tips and the Hub tour. Keeping them here stops the
 * guide and the buttons from drifting apart.
 */
import type { IconName } from '../components/ui';

export const NAV = {
  multiplayer: 'MULTIPLAYER',
  createLeague: 'MULTIPLAYER → CREATE LEAGUE',
  joinLeague: 'MULTIPLAYER → JOIN LEAGUE',
  joinButton: 'JOIN LEAGUE',
  simulation: 'Settings → Simulation',
  cloud: 'Settings → League & Cloud',
  shareLeague: 'Settings → League & Cloud → Share league code',
  howToPlay: 'Settings → How to Play',
  draft: 'League → Draft',
  history: 'League → News → History',
  achievements: 'League → Achievements',
} as const;

export const MODE_COPY = {
  singleHint: 'Single Player: offline on this device, play at your own pace.',
  multiplayerHint: 'Multiplayer: shared league on a server clock, play with friends.',
  createLeagueHint:
    'Create a shared league. You become commissioner and get a private invite code to share.',
  joinLeagueHint:
    'Paste the invite text or code. If the league has a password, enter it too. Joined leagues sync automatically; claim an open team next.',
  shareHint: `Send this code (and password, if set) to friends — on the main menu they tap ${NAV.multiplayer} → JOIN LEAGUE and paste the code or invite message to play in your league.`,
  teamPickerShared:
    'Choose your franchise. Teams marked OTHER GM are managed by another player. Each device manages its own franchise.',
  teamPickerLocal: 'Choose the franchise you want to manage. Your league stays on this device.',
} as const;

export function shareLeagueMessage(leagueId: string): string {
  return (
    `Join my Dynasty Hoops GM league!\n\n` +
    `League ID: ${leagueId}\n\n` +
    `Open Dynasty Hoops GM, tap ${NAV.joinLeague} on the main menu and paste this code or message.`
  );
}

export const SETTINGS_COPY = {
  hapticsHint: 'Short vibration on tab changes and finished sims.',
  clockHint:
    'Pause or resume the shared simulation clock, force one game day, fast-forward 5 game days in the regular season or playoffs, or run the offseason to the live draft or new season. Commands apply on the next clock tick (about a minute). The GM who creates the league is commissioner.',
  clockInactive:
    'The shared clock activates once this league syncs and the runner ticks (about a minute).',
  clockNotCommissioner:
    'Only the league commissioner can pause, advance or fast-forward the clock.',
  draftTimerHint:
    "Time each GM has to make a live draft pick. When time runs out, the CPU picks from that GM's draft watchlist or best available.",
  autoPilotHint: "The CPU manages a GM's team after this many seasons with no activity.",
} as const;

export interface HelpSection {
  heading: string;
  body: string[];
  icon: IconName;
}

export interface HelpCopyOptions {
  cloudConfigured: boolean;
  /** True for a Multiplayer (shared) league; false for Single Player. */
  multiplayer: boolean;
  /** Before a league exists, show both Single Player and Multiplayer guidance. */
  bothModes?: boolean;
  tradeDeadlineDay?: number;
}

/** How to Play sections for the current build and league mode. */
export function helpSections({
  cloudConfigured,
  multiplayer,
  bothModes = false,
  tradeDeadlineDay,
}: HelpCopyOptions): HelpSection[] {
  const isMultiplayer = cloudConfigured && multiplayer;
  const hasMultiplayerMode = cloudConfigured && (isMultiplayer || bothModes);
  const hasSingleMode = !isMultiplayer || bothModes;
  const base: HelpSection[] = [
    {
      heading: 'THE LOOP',
      icon: 'home',
      body: [
        "Sim game days from the Hub to advance the season. Your team's games are simulated automatically — you live in the front office, not on the court.",
        ...(hasSingleMode
          ? [
              `In Single Player you advance at your own pace with Sim Day, 7 days, 30 days or the rest of the season. Turn on Sim while away in ${NAV.simulation} to auto-sim missed days at a 4, 8, 12 or 24 hour interval.`,
            ]
          : []),
        ...(hasMultiplayerMode
          ? [
              'Multiplayer leagues run on the server clock: regular-season days tick every 8 hours, offseason steps tick hourly, and the live draft pauses the clock. Tap Sync to refresh, and check the Next sim countdown on the Hub.',
            ]
          : []),
      ],
    },
    ...(hasMultiplayerMode
      ? [
          {
            heading: 'PLAYING WITH FRIENDS',
            icon: 'star' as IconName,
            body: [
              `On the main menu, ${NAV.createLeague} makes you commissioner. Share the invite code from ${NAV.shareLeague}; set an optional password in ${NAV.cloud}.`,
              `Friends tap ${NAV.joinLeague}, paste the code or invite text, enter the password if set, and claim an open team.`,
              `The commissioner can pause, resume, advance one day, forward the clock, change the draft pick timer and set the CPU auto-pilot window in ${NAV.cloud}.`,
              'Turn on League Alerts for your team to get push notices for draft picks, trade offers and proposals, three-team approvals and the trade deadline.',
              'If you go offline, progress saves on your device and Sync retries the push.',
            ],
          },
        ]
      : []),
    {
      heading: 'ROSTER',
      icon: 'roster',
      body: [
        'Manage minutes and starters in Roster → Edit Lineup. Set a Team Style and Training focus that fit your roster — mismatched styles underperform.',
        'Tap a player in Roster or Draft to open his card; on Trade and Offseason lists, long-press for the quick view.',
        'Add players to your Watchlist from their card. Use the card to sign, waive, buy out, extend or put a player on the Trade Block.',
        'Claim waived players from their card in Roster. Sign two-way players with the 2-Way button during free agency; two-way players cannot play in the playoffs.',
      ],
    },
    {
      heading: 'MOVES',
      icon: 'trade',
      body: [
        'Two-team and three-team trades can include players and future draft picks (up to 7 years ahead), with protections and swaps. Salaries must match within 125% + $100K, and players with a no-trade clause must approve.',
        `Trades close at the deadline (~75% through the season). Watch for CPU offers on the Hub banner and the Trade tab${
          hasMultiplayerMode ? '; Multiplayer leagues also show GM trade proposals in the Trade tab inbox' : ''
        }.`,
        'Open a player card to use Trade Finder.',
      ],
    },
    {
      heading: 'OFFSEASON',
      icon: 'league',
      body: [
        'After the playoffs: re-sign expiring players and decide team options, run the draft lottery and draft, then work free agency. Contracts, aging and development happen automatically.',
        `Scout prospects and keep your own shortlist and targets in ${NAV.draft}.`,
        ...(hasMultiplayerMode
          ? [
              'In a Multiplayer live draft, select a prospect during the draft and add him to your draft watchlist. If the pick timer runs out, the CPU picks from that watchlist or best available.',
            ]
          : []),
        ...(hasSingleMode ? ['Auto-Pilot Offseason can finish the rest for you.'] : []),
      ],
    },
    {
      heading: 'GOALS & HISTORY',
      icon: 'trophy',
      body: [
        'Win titles, reach the Finals, and develop players into Hall of Famers. Season goals are on the Hub and grade when the offseason begins.',
        `${NAV.history} holds the record book, season cards, Hall of Fame and All-Star results. ${NAV.achievements} tracks GM milestones.`,
        'Keep payroll above the salary floor or the shortfall counts as dead money next season.',
      ],
    },
  ];
  if (tradeDeadlineDay === undefined) return base;
  return base.map((section) => ({
    ...section,
    body: section.body.map((line) =>
      line.replace('(~75% through the season)', `(Game Day ${tradeDeadlineDay})`)
    ),
  }));
}

/** Intro tips shown in Settings → Intro tips for the current build and league mode. */
export function onboardingLines(
  cloudConfigured = true,
  multiplayer = true,
  bothModes = false
): string[] {
  const isMultiplayer = cloudConfigured && multiplayer;
  const hasMultiplayerMode = cloudConfigured && (isMultiplayer || bothModes);
  const hasSingleMode = !isMultiplayer || bothModes;
  const singleHub =
    'Hub — in Single Player, sim game days with Sim Day, or open More sims for 7 days, 30 days or the rest of the season.';
  const multiHub =
    'Hub — Multiplayer leagues run on the server clock; press Sync to refresh, and check the Next sim countdown on the Today card.';
  const hubLine =
    hasSingleMode && hasMultiplayerMode
      ? `${singleHub} ${multiHub.replace('Hub — ', '')}`
      : hasMultiplayerMode
        ? multiHub
        : singleHub;
  const lines = [
    hubLine,
    'Roster — set rotation minutes and starters (Edit Lineup), pick a Team Style and Training focus that fit your roster, and open a player card to add players to your Watchlist.',
    'Trade — two-team and three-team deals close at the deadline (~75% through the season). Salaries must match within 125% + $100K. Check the Hub banner and Trade tab for offers.',
    'League — News, Draft scouting, Standings, Playoffs, Schedule, History (records and Hall of Fame) and Achievements.',
    `Offseason — re-sign expiring players, decide team options, scout and draft, then work free agency.${
      hasSingleMode ? ' Auto-Pilot Offseason can finish it for you.' : ''
    }`,
  ];
  if (hasMultiplayerMode) {
    lines.push(
      'Playing with friends — on the main menu tap MULTIPLAYER to create a league or join one with a League ID. The creator is commissioner; League Alerts and clock controls are in Settings → League & Cloud.'
    );
  }
  lines.push('Open Settings → How to Play anytime for the full guide.');
  return lines;
}

export interface TourStep {
  title: string;
  body: string;
  icon: IconName;
}

/** First-run Hub tour steps for the current league mode. */
export function hubTourSteps(multiplayer = false): TourStep[] {
  return [
    {
      title: multiplayer ? 'Your league on the clock' : 'Advance the season',
      body: multiplayer
        ? 'Your Multiplayer league runs on the server clock. Tap Sync on the Hub to refresh, and check the Next sim countdown on the Today card.'
        : 'In Single Player, tap Sim Day on the Hub to play the next game day. Your latest result appears right after the sim.',
      icon: 'bolt',
    },
    {
      title: multiplayer ? 'Clock and league alerts' : 'Sim several days',
      body: multiplayer
        ? 'The commissioner can pause, advance one day or fast-forward the clock in Settings → League & Cloud. Turn on League Alerts to get draft, trade and deadline notices.'
        : 'Open More sims to play 7 days, 30 days or the rest of the season at once. Auto-stop can end a long sim early on key events; change it in Settings → Simulation.',
      icon: 'chevron-right',
    },
    {
      title: 'Your season at a glance',
      body: 'The Hub shows your team’s recent form and scoring trend, your season goals, tonight’s games and last night’s results. Trade offers appear here too; news lives in the League tab.',
      icon: 'trophy',
    },
    {
      title: 'Explore the tabs',
      body: 'The bottom tabs hold Hub, Roster, Trade and League. League has News, Draft, Standings, Playoffs, Schedule and Achievements. Settings live in the gear button, including How to Play.',
      icon: 'league',
    },
  ];
}
