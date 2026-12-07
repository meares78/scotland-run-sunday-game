import { describe, expect, it } from "vitest";
import { americanFor, oddsError, profitFor, quote, settle, stakeError } from "./odds";

describe("American odds", () => {
  it("even odds: +100 and -100 both pay 1:1", () => {
    expect(quote(50, 100)).toMatchObject({ creatorProfit: 50, takerRisk: 50, takerProfit: 50, takerOdds: 100 });
    expect(quote(50, -100)).toMatchObject({ creatorProfit: 50, takerRisk: 50 });
  });
  it("positive odds: risk 100 at +150 wins 150; the taker risks 150 to win 100", () => {
    expect(quote(100, 150)).toEqual({ stake: 100, odds: 150, creatorProfit: 150, takerRisk: 150, takerProfit: 100, takerOdds: -150 });
  });
  it("negative odds: risk 150 at -150 wins 100", () => {
    expect(quote(150, -150)).toMatchObject({ creatorProfit: 100, takerRisk: 100, takerProfit: 150, takerOdds: 150 });
  });
  it("profit is potential winnings, not the total returned", () => {
    expect(profitFor(100, 200)).toBe(200); // total back would be 300; profit is 200
  });
  it("rounds down to whole credits, and the taker risks exactly the rounded amount", () => {
    expect(profitFor(10, -115)).toBe(8);   // 8.69… -> 8
    expect(profitFor(7, 133)).toBe(9);     // 9.31 -> 9
    expect(quote(10, -115)).toMatchObject({ creatorProfit: 8, takerRisk: 8 });
  });
  it("big numbers stay exact (no floating point drift)", () => {
    expect(profitFor(99_999, -333)).toBe(30_029);
    expect(profitFor(99_999, 333)).toBe(332_996);
  });
  it("rejects invalid input", () => {
    expect(oddsError(50)).toMatch(/\+100 or more/);
    expect(oddsError(-99)).toMatch(/-100 or less/);
    expect(oddsError(1.5)).toMatch(/whole number/);
    expect(oddsError(Number.NaN)).toMatch(/whole number/);
    expect(oddsError(600, { min: -500, max: 500 })).toMatch(/between -500 and \+500/);
    expect(stakeError(0)).toMatch(/1 or more/);
    expect(stakeError(2.5)).toMatch(/whole number/);
    expect(stakeError(101, 100)).toMatch(/100 credits/);
    expect(() => profitFor(10, 50)).toThrow();
    expect(() => quote(1, -500)).toThrow(/too small/);
  });
  it("taker odds are the mirror image", () => {
    expect(americanFor(150, 100)).toBe(-150);
    expect(americanFor(100, 250)).toBe(250);
  });
});

describe("settlement", () => {
  const q = quote(100, 150);
  it("creator's pick wins: creator +150, taker -150", () => {
    expect(settle(q, "a", "a")).toEqual({ creator: 150, taker: -150, result: "creator" });
  });
  it("creator's pick loses: creator -100, taker +100", () => {
    expect(settle(q, "a", "b")).toEqual({ creator: -100, taker: 100, result: "taker" });
  });
  it("tie or incomplete: nothing changes", () => {
    expect(settle(q, "b", "push")).toEqual({ creator: 0, taker: 0, result: "tie" });
    expect(settle(q, "b", "void")).toEqual({ creator: 0, taker: 0, result: "incomplete" });
  });
  it("always reconciles to zero", () => {
    for (const odds of [-500, -237, -110, -100, 100, 105, 199, 500]) for (const stake of [1, 3, 17, 100]) {
      let qq; try { qq = quote(stake, odds); } catch { continue; }
      for (const pick of ["a", "b"] as const) for (const o of ["a", "b", "push", "void"] as const) {
        const s = settle(qq, pick, o);
        expect(s.creator + s.taker).toBe(0);
      }
    }
  });
});
