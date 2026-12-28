/** Pure rules for the Hub Getting started checklist (no React Native imports). */

/** Core steps every league completes. League Alerts lives in the Multiplayer checklist. */
export type StarterChecklistId = 'lineup' | 'goals' | 'player' | 'league';

const REQUIRED_IDS: StarterChecklistId[] = ['lineup', 'goals', 'player', 'league'];
const VALID_IDS = new Set<string>(REQUIRED_IDS);

/** Keeps valid step ids in order, drops junk, duplicates and legacy ids (like the old alerts step). */
export function normalizeStarterDone(raw: unknown): StarterChecklistId[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: StarterChecklistId[] = [];
  for (const id of raw) {
    if (typeof id === 'string' && VALID_IDS.has(id) && !seen.has(id)) {
      seen.add(id);
      out.push(id as StarterChecklistId);
    }
  }
  return out;
}

/** Required steps for every mode; shared Multiplayer tracks alerts in its own card. */
export function starterChecklistRequiredIds(): StarterChecklistId[] {
  return [...REQUIRED_IDS];
}

export function isStarterChecklistComplete(done: readonly string[]): boolean {
  return REQUIRED_IDS.every((id) => done.includes(id));
}
