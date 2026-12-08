import { describe, expect, it } from "vitest";
import { FIXED_TABLES, payoutWeights } from "./payouts";

describe("payout tables from club rules", () => {
  it("uses the default tables when the rule set has none", () => {
    expect(payoutWeights(3)).toEqual(FIXED_TABLES[3]);
  });
  it("uses the club's own table for that number of spots", () => {
    expect(payoutWeights(3, 0.25, { "3": [60, 25, 15] })).toEqual([60, 25, 15]);
  });
  it("falls back to the curve for spots the club didn't list (or a table of the wrong length)", () => {
    const curve = payoutWeights(7);
    expect(payoutWeights(3, 0.25, { "2": [70, 30] })).toHaveLength(3);
    expect(payoutWeights(3, 0.25, { "2": [70, 30] })[2]).toBeCloseTo(0.25);
    expect(payoutWeights(2, 0.25, { "2": [100] })).toHaveLength(2);
    expect(payoutWeights(7, 0.25, { "3": [50, 30, 20] })).toEqual(curve);
  });
});
