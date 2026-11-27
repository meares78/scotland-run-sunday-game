/**
 * Money helpers. All amounts are integer CENTS. No floating point touches money.
 * Rounding policy (confirmed): payouts in whole units of `unitCents` (default $1),
 * distributed by largest remainder so the parts always sum exactly to the total.
 */

/**
 * Split `totalCents` across `weights` in whole units, exactly summing to total.
 * Ties on remainder go to the earlier index (e.g. higher finishing position, earlier hole).
 * If totalCents is not a multiple of unitCents, the odd cents go to index 0.
 */
export function allocate(totalCents: number, weights: number[], unitCents = 100): number[] {
  assertInt(totalCents);
  if (weights.length === 0) return [];
  const weightSum = weights.reduce((a, b) => a + b, 0);
  if (weightSum <= 0) throw new Error("allocate: weights must sum to > 0");
  const units = Math.floor(totalCents / unitCents);
  const oddCents = totalCents - units * unitCents;
  const raw = weights.map((w) => (units * w) / weightSum);
  const base = raw.map((r) => Math.floor(r + 1e-9));
  let leftover = units - base.reduce((a, b) => a + b, 0);
  const order = raw
    .map((r, i) => ({ i, frac: r - base[i] }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const { i } of order) {
    if (leftover <= 0) break;
    base[i] += 1;
    leftover -= 1;
  }
  const result = base.map((u) => u * unitCents);
  result[0] += oddCents;
  return result;
}

/** Split evenly into n shares (n >= 1). */
export function splitEvenly(totalCents: number, n: number, unitCents = 100): number[] {
  return allocate(totalCents, Array(n).fill(1), unitCents);
}

export function assertInt(n: number) {
  if (!Number.isInteger(n)) throw new Error(`Money must be integer cents, got ${n}`);
}

export const dollars = (cents: number) =>
  (cents < 0 ? "-$" : "$") + (Math.abs(cents) / 100).toFixed(Math.abs(cents) % 100 === 0 ? 0 : 2);
