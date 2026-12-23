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

/** Count of active filter groups, shown on the FILTERS button and in the header. */
export function countActiveFilters(f: PlayerFilterState): number {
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
    (f.teamFilter ? 1 : 0) +
    (f.confFilter !== 'ALL' && !f.teamFilter ? 1 : 0) +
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
  const byPos =
    f.posFilters.length === 0
      ? base
      : base.filter((p) =>
          f.posFilters.some((pos) =>
            f.includeSecondaryPos
              ? p.position === pos || p.secondaryPosition === pos
              : p.position === pos
          )
        );

  // Every search word must appear in the player's name (any order, ignoring
  // punctuation), so "james le" and "o'neal" work as expected.
  const tokens = normalizeSearchText(f.searchText).split(' ').filter(Boolean);
  const bySearch =
    tokens.length === 0
      ? byPos
      : byPos.filter((p) => {
          const full = normalizeSearchText(`${p.firstName} ${p.lastName}`);
          return tokens.every((t) => full.includes(t));
        });

  const byOvr = bySearch.filter(
    (p) => p.ratings.overall >= f.minOvr && p.ratings.overall <= f.maxOvr
  );
  const byPot = byOvr.filter((p) => p.ratings.potential >= f.minPot);
  const byAge = byPot.filter(
    (p) =>
      (f.minAge <= AGE_SLIDER_MIN || p.age >= f.minAge) &&
      (f.maxAge >= AGE_SLIDER_MAX || p.age <= f.maxAge)
  );
  const byHeight = byAge.filter(
    (p) =>
      (f.minHeight <= HEIGHT_SLIDER_MIN || p.heightInches >= f.minHeight) &&
      (f.maxHeight >= HEIGHT_SLIDER_MAX || p.heightInches <= f.maxHeight)
  );
  const bySalary = byHeight.filter(
    (p) =>
      (f.minSalary <= SALARY_SLIDER_MIN ||
        p.contract.annualSalary >= f.minSalary * 1_000_000) &&
      (f.maxSalary >= SALARY_SLIDER_MAX ||
        p.contract.annualSalary <= f.maxSalary * 1_000_000) &&
      (!f.expiringOnly || p.contract.yearsRemaining <= 1)
  );
  const byInjury = bySalary.filter((p) => matchesInjuryFilter(p, f.injuryFilter));
  const byTeam = allowTeamFilter
    ? byInjury.filter((p) => {
        if (f.teamFilter && p.teamId !== f.teamFilter) return false;
        if (f.confFilter !== 'ALL') {
          const team = teams.find((t) => t.id === p.teamId);
          if (!team || team.conference !== f.confFilter) return false;
        }
        return true;
      })
    : byInjury;
  return f.attrFilters.length === 0
    ? byTeam
    : byTeam.filter((p) => f.attrFilters.every((a) => p.ratings[a.key] >= a.min));
}
