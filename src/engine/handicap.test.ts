import { describe, expect, it } from "vitest";
import { calculateHandicaps, strokeAllocation, strokesOnHole, parseHandicapIndex, formatHandicap } from "./handicap";
import { SCOTLAND_RUN_HOLES, SCOTLAND_RUN_TEES } from "./scotlandRun";

const tee = (name: string) => SCOTLAND_RUN_TEES.find((t) => t.name === name && t.gender === "M")!;
const SI = SCOTLAND_RUN_HOLES.map((h) => h.strokeIndex);

describe("Course and Playing Handicap (WHS Rule 6)", () => {
  it("mid handicap, White tees", () => {
    const r = calculateHandicaps(12.4, tee("White"));
    expect(r.courseHandicapUnrounded).toBeCloseTo(12.875, 3);
    expect(r.courseHandicap).toBe(13);
    expect(r.playingHandicap).toBe(13);
  });

  it("plus index +1.2 becomes +3 on White (stored -3)", () => {
    const r = calculateHandicaps(-1.2, tee("White"));
    expect(r.courseHandicapUnrounded).toBeCloseTo(-2.891, 3);
    expect(r.courseHandicap).toBe(-3);
    expect(r.playingHandicap).toBe(-3);
  });

  it("scratch on Blue receives 0", () => {
    expect(calculateHandicaps(0, tee("Blue")).playingHandicap).toBe(0);
  });

  it("40.0 on Black is 51 (exact .5 boundary handled without float error)", () => {
    const r = calculateHandicaps(40.0, tee("Black"));
    expect(r.courseHandicapUnrounded).toBeCloseTo(50.5035, 3);
    expect(r.playingHandicap).toBe(51);
  });

  it("54.0 on Black stays above 36", () => {
    expect(calculateHandicaps(54, tee("Black")).playingHandicap).toBeGreaterThan(36);
  });

  it("allowance applies to the UNROUNDED Course Handicap (no double rounding)", () => {
    // USGA example tee: CR 72.0 / slope 113 / par 72 -> CH = HI.
    const t = { courseRating: 72, slope: 113, par: 72 };
    // 10.5 -> CH 11 (rounded). 85% of unrounded 10.5 = 8.925 -> 9. 85% of rounded 11 = 9.35 -> 9.
    expect(calculateHandicaps(10.5, t, 85).playingHandicap).toBe(9);
    // 8.6 -> unrounded 7.31 -> 7 ; (double rounding would give 9*0.85=7.65 -> 8)
    expect(calculateHandicaps(8.6, t, 85).playingHandicap).toBe(7);
  });

  it("exact .5 rounds upward, including for plus values", () => {
    const t = { courseRating: 72, slope: 113, par: 72 };
    expect(calculateHandicaps(2.5, t).courseHandicap).toBe(3);
    expect(calculateHandicaps(-2.5, t).courseHandicap).toBe(-2); // +2.5 -> +2
  });

  it("different tees give different handicaps for the same index", () => {
    const black = calculateHandicaps(15, tee("Black")).playingHandicap;
    const green = calculateHandicaps(15, tee("Green")).playingHandicap;
    expect(black).toBeGreaterThan(green);
  });
});

describe("Stroke allocation (Appendix E / C)", () => {
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);

  it("6 strokes land on SI 1–6", () => {
    const a = strokeAllocation(6, SI);
    SCOTLAND_RUN_HOLES.forEach((h, i) => expect(a[i]).toBe(h.strokeIndex <= 6 ? 1 : 0));
  });

  it("20 strokes: one everywhere plus a second on SI 1 and 2", () => {
    const a = strokeAllocation(20, SI);
    expect(sum(a)).toBe(20);
    SCOTLAND_RUN_HOLES.forEach((h, i) => expect(a[i]).toBe(h.strokeIndex <= 2 ? 2 : 1));
  });

  it("51 strokes: 3 on SI 1–15, 2 on SI 16–18", () => {
    const a = strokeAllocation(51, SI);
    expect(sum(a)).toBe(51);
    SCOTLAND_RUN_HOLES.forEach((h, i) => expect(a[i]).toBe(h.strokeIndex <= 15 ? 3 : 2));
  });

  it("scratch: no strokes", () => {
    expect(strokeAllocation(0, SI).every((s) => s === 0)).toBe(true);
  });

  it("+2 gives back on SI 18 and SI 17 only", () => {
    const a = strokeAllocation(-2, SI);
    expect(sum(a)).toBe(-2);
    SCOTLAND_RUN_HOLES.forEach((h, i) => expect(a[i]).toBe(h.strokeIndex >= 17 ? -1 : 0));
    // Hole 4 is SI 18, hole 15 is SI 17
    expect(a[3]).toBe(-1);
    expect(a[14]).toBe(-1);
  });

  it("single-hole checks", () => {
    expect(strokesOnHole(18, 18)).toBe(1);
    expect(strokesOnHole(17, 18)).toBe(0);
    expect(strokesOnHole(36, 1)).toBe(2);
    expect(strokesOnHole(-1, 18)).toBe(-1);
    expect(strokesOnHole(-1, 17)).toBe(0);
  });
});

describe("Input and display", () => {
  it("parses plus indexes into the signed convention", () => {
    expect(parseHandicapIndex("+2.3")).toBe(-2.3);
    expect(parseHandicapIndex("12.4")).toBe(12.4);
    expect(() => parseHandicapIndex("-2")).toThrow();
    expect(() => parseHandicapIndex("60")).toThrow();
  });
  it("formats plus values with a +", () => {
    expect(formatHandicap(-2)).toBe("+2");
    expect(formatHandicap(13)).toBe("13");
    expect(formatHandicap(-2.3, 1)).toBe("+2.3");
  });
});
