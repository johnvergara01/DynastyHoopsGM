/** Screens a news row can open. */
export type NewsDestination = 'trade' | 'roster' | 'draft' | 'playoffs';

/**
 * Picks the screen a news row should open when tapped, or null for plain
 * wire items. Ordered from most specific to broadest topic.
 */
export function newsDestination(text: string): NewsDestination | null {
  if (
    /^TRADE OFFER:/i.test(text) ||
    /^Trade:/i.test(text) ||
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
  if (/\bchampion\b|\bplayoff|\bclinch|\bfinals\b|\beliminat|\bseed\b/i.test(text)) {
    return 'playoffs';
  }
  return null;
}
