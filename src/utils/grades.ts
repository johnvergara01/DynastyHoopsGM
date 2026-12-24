/** Letter-grade breakdown for 35–99 attribute ratings. */
export type RatingGrade =
  | 'S'
  | 'A+'
  | 'A'
  | 'A-'
  | 'B+'
  | 'B'
  | 'B-'
  | 'C+'
  | 'C'
  | 'C-'
  | 'D+'
  | 'D'
  | 'D-'
  | 'F';

export function ratingGrade(value: number): RatingGrade {
  if (value >= 97) return 'S';
  if (value >= 93) return 'A+';
  if (value >= 90) return 'A';
  if (value >= 87) return 'A-';
  if (value >= 84) return 'B+';
  if (value >= 81) return 'B';
  if (value >= 78) return 'B-';
  if (value >= 75) return 'C+';
  if (value >= 72) return 'C';
  if (value >= 69) return 'C-';
  if (value >= 66) return 'D+';
  if (value >= 63) return 'D';
  if (value >= 55) return 'D-';
  return 'F';
}

export function ratingGradeColor(grade: RatingGrade): string {
  switch (grade) {
    case 'S':
      return '#F59E0B';
    case 'A+':
    case 'A':
    case 'A-':
      return '#34D399';
    case 'B+':
    case 'B':
    case 'B-':
      return '#60A5FA';
    case 'C+':
    case 'C':
    case 'C-':
      return '#CBD5E1';
    case 'D+':
    case 'D':
    case 'D-':
      return '#C084FC';
    case 'F':
      return '#F87171';
  }
}

/** Status title for an overall, matching the `ratingValueColor` bands:
 * 97+ gold MVP, 90–96 green Superstar, 83–89 blue All-Star, 73–82 slate
 * Starter, 66–72 purple Rotation, 65 and under red Reserve. */
export type OverallTier = 'MVP' | 'Superstar' | 'All-Star' | 'Starter' | 'Rotation' | 'Reserve';

export function overallTierLabel(value: number): OverallTier {
  if (value >= 97) return 'MVP';
  if (value >= 90) return 'Superstar';
  if (value >= 83) return 'All-Star';
  if (value >= 73) return 'Starter';
  if (value >= 66) return 'Rotation';
  return 'Reserve';
}

/** Color for numeric overalls/potentials, using the grade palette.
 * 97+ gold, 90–96 green, 83–89 blue, 73–82 slate, 66–72 purple, 65 and under red. */
export function ratingValueColor(value: number): string {
  if (value >= 97) return ratingGradeColor('S');
  if (value >= 90) return ratingGradeColor('A');
  if (value >= 83) return ratingGradeColor('B');
  if (value >= 73) return ratingGradeColor('C');
  if (value >= 66) return ratingGradeColor('D');
  return ratingGradeColor('F');
}
