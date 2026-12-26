/** Pulls a `league-...` id out of a pasted invite message or plain input. */
export function extractLeagueId(input: string): string {
  const match = input.match(/league-[a-z0-9]+/i);
  return (match ? match[0] : input).trim();
}
