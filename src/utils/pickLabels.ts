import { draftPickNumberFor } from '../engine/draft';
import type { DraftPickMarket, FutureDraftPick } from '../engine/types';

/** " #4" once the lottery has set this draft's order; empty before it. */
export function pickNumberSuffix(
  fp: FutureDraftPick,
  market?: DraftPickMarket | null
): string {
  const pickNo = draftPickNumberFor(fp, market);
  return pickNo === null ? '' : ` #${pickNo}`;
}

/** Short pick asset label: "2027 R1 #4" (no number before the lottery). */
export function pickSlotLabel(
  fp: FutureDraftPick,
  market?: DraftPickMarket | null
): string {
  return `${fp.seasonYear} R${fp.round}${pickNumberSuffix(fp, market)}`;
}
