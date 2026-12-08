/**
 * Low net payout schedule — "Curve A" (approved Nov 27, 2026).
 *  - 2–5 paid spots: the organizer's fixed tables.
 *  - 6+ spots: geometric decay where last place pays 25% of first:
 *      w_i = r^(i-1),  r = 0.25^(1/(n-1))
 */

/** Default fixed tables; a club's rule set can replace them (RuleSet.payoutTables). */
export const FIXED_TABLES: Record<number, number[]> = {
  1: [100],
  2: [60, 40],
  3: [50, 30, 20],
  4: [40, 30, 20, 10],
  5: [35, 25, 18, 13, 9],
};

export function paidPositions(fieldSize: number, fraction = 0.25): number {
  // Integer math: ceil(field * fraction) with fraction expressed in basis points.
  const bp = Math.round(fraction * 10000);
  return Math.ceil((fieldSize * bp) / 10000);
}

export function payoutWeights(paid: number, lastToFirstRatio = 0.25, tables?: Record<string, number[]>): number[] {
  if (paid <= 0) return [];
  const fixed = tables ? tables[String(paid)] : FIXED_TABLES[paid];
  if (fixed?.length === paid) return fixed;
  const r = Math.pow(lastToFirstRatio, 1 / (paid - 1));
  return Array.from({ length: paid }, (_, i) => Math.pow(r, i));
}
