/** Screens a news row can open. */
export type NewsDestination = 'trade' | 'roster' | 'draft' | 'playoffs';

/** Topic chips on the news screen. */
export type NewsTopic = 'ALL' | 'Trades' | 'Injuries' | 'Moves' | 'Milestones' | 'Draft';

/**
 * Picks the screen a news row should open when tapped, or null for plain
 * wire items. Ordered from most specific to broadest topic.
 */
export function newsDestination(text: string): NewsDestination | null {
  if (
    /^TRADE OFFER:/i.test(text) ||
    /^TRADE TALKS:/i.test(text) ||
    /^Trade:/i.test(text) ||
    /^Trade agreed:/i.test(text) ||
    /^Three-team trade:/i.test(text) ||
    /TRADE DEADLINE/i.test(text) ||
    /\btrade proposal\b|\bproposes? a trade\b/i.test(text)
  ) {
    return 'trade';
  }
  if (/^You claim .* off waivers/i.test(text)) return 'roster';
  if (
    /\bdraft lottery\b|\blottery\b|\bdraft class\b|\bprospect\b|\bdrafted\b|\bdraft pick\b|\bdraft order\b/i.test(
      text
    )
  ) {
    return 'draft';
  }
  if (
    /\bchampion(ship)?\b|\bplayoff|\bplay-?in\b|\bclinch|\bfinals\b|\beliminat|\bseed\b|\bfirst round\b|\bconference semifinals\b|\bconference finals\b|\bsecond round\b/i.test(
      text
    )
  ) {
    return 'playoffs';
  }
  return null;
}

/** Matches a news item against the selected topic by keywords in its text. */
export function matchesNewsTopic(text: string, topic: NewsTopic): boolean {
  if (topic === 'ALL') return true;
  const s = text.toLowerCase();
  switch (topic) {
    case 'Trades':
      return /\btrade[sd]?\b|\btraded\b|\btrading\b|\bsign-and-trade\b/.test(s);
    case 'Injuries':
      return /injur|sidelined|torn|sprain|fracture|\bstrain\b|\bcontusion\b|\bspasms\b|\bsoreness\b|\btear\b|out for season|expected to miss/.test(
        s
      );
    case 'Moves':
      return /\bsign(s|ed|ing)?\b|\bwaiv\w*\b|\bclaims?\b|\bclaimed\b|\bbuyout\b|\bbuy out\b|\bextend(s|ed|ing)?\b|\bextension\b|\bre-sign/.test(
        s
      );
    case 'Milestones':
      return /\bmvp\b|\bdpoy\b|\broy\b|all-star|all-nba|champion|clinch|\brecord|\bmilestone|award|triple-double|career-high/.test(
        s
      );
    case 'Draft':
      return /\bdraft|\blottery\b|\bprospect/.test(s);
  }
}
