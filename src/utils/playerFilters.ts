import type { Player, Position, Team } from '../engine/types';

// Slider limits and "Any" ends. A minimum slider left at its low end, or a
// maximum slider right at its high end, does not filter on that side.
export const OVR_SLIDER_MIN = 40;
export const OVR_SLIDER_MAX = 99;
export const POT_SLIDER_MIN = 40;
export const ATTR_SLIDER_MIN = 35;
export const AGE_SLIDER_MIN = 18;
export const AGE_SLIDER_MAX = 45;
// Height is stored in inches (generated players are 70–88 in).
export const HEIGHT_SLIDER_MIN = 70;
export const HEIGHT_SLIDER_MAX = 88;
// Salary slider values are in millions of dollars (max salary is $44M).
export const SALARY_SLIDER_MIN = 0;
export const SALARY_SLIDER_MAX = 45;

export const MAX_ATTRIBUTE_FILTERS = 3;

export type InjuryFilter = 'ANY' | 'HEALTHY' | 'INJURED';
export type ConfFilter = 'ALL' | 'East' | 'West';

export type AttributeFilterKey = keyof Player['ratings'];

export interface AttributeFilter {
  key: AttributeFilterKey;
  min: number;
}

/** Every value the Roster FILTERS window can set. */
export interface PlayerFilterState {
  searchText: string;
  posFilters: Position[];
  includeSecondaryPos: boolean;
  minOvr: number;
  maxOvr: number;
  minPot: number;
  minAge: number;
  maxAge: number;
  minHeight: number;
  maxHeight: number;
  minSalary: number;
  maxSalary: number;
  expiringOnly: boolean;
  injuryFilter: InjuryFilter;
  teamFilter: string | null;
  confFilter: ConfFilter;
  attrFilters: AttributeFilter[];
}

export const DEFAULT_PLAYER_FILTERS: PlayerFilterState = {
  searchText: '',
  posFilters: [],
  includeSecondaryPos: true,
  minOvr: OVR_SLIDER_MIN,
  maxOvr: OVR_SLIDER_MAX,
  minPot: POT_SLIDER_MIN,
  minAge: AGE_SLIDER_MIN,
  maxAge: AGE_SLIDER_MAX,
  minHeight: HEIGHT_SLIDER_MIN,
  maxHeight: HEIGHT_SLIDER_MAX,
  minSalary: SALARY_SLIDER_MIN,
  maxSalary: SALARY_SLIDER_MAX,
  expiringOnly: false,
  injuryFilter: 'ANY',
  teamFilter: null,
  confFilter: 'ALL',
  attrFilters: [],
};

export const INJURY_FILTER_OPTIONS: [InjuryFilter, string][] = [
  ['ANY', 'Any'],
  ['HEALTHY', 'Healthy'],
  ['INJURED', 'Injured'],
];

export const CONF_FILTER_OPTIONS: [ConfFilter, string][] = [
  ['ALL', 'Any'],
  ['East', 'East'],
  ['West', 'West'],
];

/** Lowercase letters, digits and single spaces only — forgiving name search. */
export const normalizeSearchText = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Foot and inch text for a height in inches, e.g. 6'10". */
export const formatHeightInches = (inches: number) =>
  `${Math.floor(inches / 12)}'${inches % 12}"`;

/** Dollar text for a salary slider value (millions), e.g. "$12M". */
export const formatSalaryMillions = (millions: number) => `$${millions}M`;

export function matchesInjuryFilter(p: Player, filter: InjuryFilter): boolean {
  if (filter === 'HEALTHY') return !p.injury;
  if (filter === 'INJURED') return Boolean(p.injury);
  return true;
}

/**
 * Count of active filter groups, shown on the FILTERS button and in the header.
 * The team and conference filters only apply (and only count) when the current
 * scope shows the team filter row (`allowTeamFilter`).
 */
export function countActiveFilters(f: PlayerFilterState, allowTeamFilter = true): number {
  return (
    (f.searchText.trim() ? 1 : 0) +
    f.posFilters.length +
    (f.posFilters.length > 0 && !f.includeSecondaryPos ? 1 : 0) +
    (f.minOvr > OVR_SLIDER_MIN || f.maxOvr < OVR_SLIDER_MAX ? 1 : 0) +
    (f.minPot > POT_SLIDER_MIN ? 1 : 0) +
    (f.minAge > AGE_SLIDER_MIN || f.maxAge < AGE_SLIDER_MAX ? 1 : 0) +
    (f.minHeight > HEIGHT_SLIDER_MIN || f.maxHeight < HEIGHT_SLIDER_MAX ? 1 : 0) +
    (f.minSalary > SALARY_SLIDER_MIN || f.maxSalary < SALARY_SLIDER_MAX ? 1 : 0) +
    (f.expiringOnly ? 1 : 0) +
    (f.injuryFilter !== 'ANY' ? 1 : 0) +
    (allowTeamFilter && f.teamFilter ? 1 : 0) +
    (allowTeamFilter && f.confFilter !== 'ALL' && !f.teamFilter ? 1 : 0) +
    f.attrFilters.length
  );
}

/** Stable key for the applied filter values (resets the list render window). */
export function playerFilterKey(f: PlayerFilterState): string {
  return [
    f.posFilters.join(','),
    f.includeSecondaryPos,
    f.searchText,
    f.minOvr,
    f.maxOvr,
    f.minPot,
    f.minAge,
    f.maxAge,
    f.minHeight,
    f.maxHeight,
    f.minSalary,
    f.maxSalary,
    f.expiringOnly,
    f.injuryFilter,
    f.teamFilter,
    f.confFilter,
    f.attrFilters.map((a) => `${a.key}:${a.min}`).join(','),
  ].join('|');
}

/**
 * Apply the filter values to a list of players in the current scope.
 * The team filter only applies in scopes where `allowTeamFilter` is true.
 */
export function filterPlayersByFilters(
  base: Player[],
  teams: Team[],
  f: PlayerFilterState,
  allowTeamFilter: boolean
): Player[] {
  // Every search word must appear in the player's name (any order, ignoring
  // punctuation), so "james le" and "o'neal" work as expected.
  const tokens = normalizeSearchText(f.searchText).split(' ').filter(Boolean);
  const posFilters = f.posFilters;
  const includeSecondary = f.includeSecondaryPos;
  const checkAgeMin = f.minAge > AGE_SLIDER_MIN;
  const checkAgeMax = f.maxAge < AGE_SLIDER_MAX;
  const checkHeightMin = f.minHeight > HEIGHT_SLIDER_MIN;
  const checkHeightMax = f.maxHeight < HEIGHT_SLIDER_MAX;
  const checkSalaryMin = f.minSalary > SALARY_SLIDER_MIN;
  const checkSalaryMax = f.maxSalary < SALARY_SLIDER_MAX;
  const minSalary = f.minSalary * 1_000_000;
  const maxSalary = f.maxSalary * 1_000_000;
  const teamFilter = allowTeamFilter ? f.teamFilter : null;
  const confFilter = allowTeamFilter ? f.confFilter : 'ALL';
  // Build the conference set once instead of scanning the team list per player.
  const confTeamIds =
    confFilter === 'ALL'
      ? null
      : new Set(teams.filter((t) => t.conference === confFilter).map((t) => t.id));
  const attrFilters = f.attrFilters;
  // One pass with early exits avoids allocating an array per filter group.
  const out: Player[] = [];
  for (const p of base) {
    if (posFilters.length > 0) {
      let posOk = false;
      for (const pos of posFilters) {
        if (p.position === pos || (includeSecondary && p.secondaryPosition === pos)) {
          posOk = true;
          break;
        }
      }
      if (!posOk) continue;
    }
    if (tokens.length > 0) {
      const full = normalizeSearchText(`${p.firstName} ${p.lastName}`);
      let searchOk = true;
      for (const t of tokens) {
        if (!full.includes(t)) {
          searchOk = false;
          break;
        }
      }
      if (!searchOk) continue;
    }
    const r = p.ratings;
    if (r.overall < f.minOvr || r.overall > f.maxOvr) continue;
    if (r.potential < f.minPot) continue;
    if ((checkAgeMin && p.age < f.minAge) || (checkAgeMax && p.age > f.maxAge)) continue;
    if (
      (checkHeightMin && p.heightInches < f.minHeight) ||
      (checkHeightMax && p.heightInches > f.maxHeight)
    ) {
      continue;
    }
    if (
      (checkSalaryMin && p.contract.annualSalary < minSalary) ||
      (checkSalaryMax && p.contract.annualSalary > maxSalary) ||
      (f.expiringOnly && p.contract.yearsRemaining > 1)
    ) {
      continue;
    }
    if (!matchesInjuryFilter(p, f.injuryFilter)) continue;
    if (teamFilter && p.teamId !== teamFilter) continue;
    if (confTeamIds && (!p.teamId || !confTeamIds.has(p.teamId))) continue;
    if (attrFilters.length > 0) {
      let attrsOk = true;
      for (const a of attrFilters) {
        if (r[a.key] < a.min) {
          attrsOk = false;
          break;
        }
      }
      if (!attrsOk) continue;
    }
    out.push(p);
  }
  return out;
}
