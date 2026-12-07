import { describe, expect, it } from "vitest";
import { settleVegas, teamNumber, vegasHole } from "./vegas";

describe("Vegas team numbers", () => {
  it("low score first; double digits add on", () => {
    expect(teamNumber(5, 4, false)).toBe(45);
    expect(teamNumber(4, 9, false)).toBe(49);
    expect(teamNumber(4, 10, false)).toBe(50);
    expect(teamNumber(11, 4, false)).toBe(51);
  });
  it("flipped: high score first", () => {
    expect(teamNumber(5, 6, true)).toBe(65);
    expect(teamNumber(4, 10, true)).toBe(104);
    expect(teamNumber(4, 11, true)).toBe(114);
  });
});

describe("Vegas holes (Chris's examples, par 4)", () => {
  it("A 4, C 4, B 5, D 5: 45 to 45, nobody wins", () => {
    expect(vegasHole(4, [4, 5], [4, 5]).points).toBe(0);
  });
  it("A 4, everyone else 5: 45 vs 55, A/B +10", () => {
    expect(vegasHole(4, [4, 5], [5, 5])).toMatchObject({ aNumber: 45, bNumber: 55, points: 10 });
  });
  it("A birdie 3, B 4, C 5, D 6: C/D flip to 65, A/B win 31", () => {
    expect(vegasHole(4, [3, 4], [5, 6])).toMatchObject({ aNumber: 34, bNumber: 65, bFlipped: true, bDoubled: false, aFlipped: false, points: 31 });
  });
  it("A/B two birdies: C/D flip and double (65 -> 130)", () => {
    expect(vegasHole(4, [3, 3], [5, 6])).toMatchObject({ aNumber: 33, bNumber: 130, bDoubled: true, points: 97 });
  });
  it("an eagle is the same as two birdies: flip and double", () => {
    expect(vegasHole(4, [2, 4], [5, 6])).toMatchObject({ aNumber: 24, bNumber: 130, points: 106 });
  });
  it("both teams birdie: both numbers flip", () => {
    // A/B 3 & 5 -> flipped 53; C/D 3 & 4 -> flipped 43; C/D win 10
    expect(vegasHole(4, [3, 5], [3, 4])).toMatchObject({ aFlipped: true, bFlipped: true, aNumber: 53, bNumber: 43, points: -10 });
  });
  it("a blow-up hole flips with the double digit first", () => {
    // A birdie; C/D 4 and 10 flip to 104
    expect(vegasHole(4, [3, 4], [4, 10])).toMatchObject({ bNumber: 104, points: 70 });
  });
});

describe("Vegas round", () => {
  const H = Array.from({ length: 18 }, (_, i) => ({ number: i + 1, par: 4 }));
  const card = (f: (i: number) => number) => ({ gross: H.map((_, i) => f(i)) as (number | null)[] });
  it("adds up points and pays per person at the per-point amount", () => {
    // hole 1: A/B +10; everything else level
    const r = settleVegas(H, 25, [card((i) => (i === 0 ? 4 : 5)), card(() => 5)], [card(() => 5), card(() => 5)]);
    expect(r.points).toBe(10);
    expect(r.complete).toBe(true);
    expect(r.totalCents).toBe(250);
    expect(r.holes[0]).toMatchObject({ points: 10, running: 10 });
  });
  it("a missing score: that hole doesn't count and there's no result", () => {
    const miss = { gross: H.map((_, i) => (i === 17 ? null : 5)) };
    const r = settleVegas(H, 25, [card((i) => (i === 0 ? 4 : 5)), miss], [card(() => 5), card(() => 5)]);
    expect(r.complete).toBe(false);
    expect(r.totalCents).toBe(0);
    expect(r.holes[17].points).toBeNull();
    expect(r.points).toBe(10);
  });
});
