import { describe, expect, it } from "vitest";
import { calculate, calculatorPlans, cents, dollars, FOUNDING_CLUB, foundingFirstYearSavings, monthlyCeiling, onboardingLabel, planByKey, PLANS } from "./pricing";

describe("pricing copy matches the prices", () => {
  it("monthly equivalents", () => {
    expect(monthlyCeiling(planByKey("game").annualPrice)).toBe(25);   // $299 → $24.92
    expect(monthlyCeiling(planByKey("club").annualPrice)).toBe(84);   // $999 → $83.25
    expect(monthlyCeiling(1200)).toBe(101);                           // exactly $100 is not "less than $100"
  });
  it("Game value statement: $15 per player for 20", () => {
    const per = planByKey("game").annualPrice / 20;                   // 14.95
    expect(planByKey("game").valueStatement).toContain(`$${Math.round(per)} per player`);
  });
  it("Club value statement: less than $7 per member for 150", () => {
    const per = planByKey("club").annualPrice / 150;                  // 6.66
    expect(per).toBeLessThan(7);
    expect(planByKey("club").valueStatement).toContain("Less than $7");
  });
  it("Founding Club saves $799 in the first year", () => {
    expect(foundingFirstYearSavings()).toBe(799);                     // (999 + 499) − 699
  });
  it("onboarding labels", () => {
    expect(onboardingLabel(planByKey("game"))).toBe("No setup fee");
    expect(onboardingLabel(planByKey("club"))).toBe("$499 one-time onboarding");
    expect(onboardingLabel(planByKey("club_pro"))).toBe("Starting at $999 one-time onboarding");
  });
  it("only one recommended plan, and coming-soon plans say so", () => {
    expect(PLANS.filter((p) => p.recommended)).toHaveLength(1);
    for (const p of PLANS.filter((p) => p.status === "coming_soon")) expect(p.featuresLabel).toMatch(/planned/i);
  });
});

describe("calculator", () => {
  it("the worked example: $999, 100 golfers, 30 rounds ≈ $0.33 a round", () => {
    const r = calculate(100, 30, "club");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.annual).toBe(999);
    expect(cents(r.perGolfer)).toBe("$9.99");
    expect(cents(r.monthlyPerGolfer)).toBe("$0.83");
    expect(cents(r.perRound)).toBe("$0.33");
    expect(r.firstYear).toBe(1498);
  });
  it("onboarding stays out of the recurring figures", () => {
    const r = calculate(100, 30, "club");
    if (!r.ok) throw new Error();
    expect(r.perGolfer * 100).toBeCloseTo(999);
    expect(r.firstYear - r.annual).toBe(499);
  });
  it("Game plan, no onboarding", () => {
    const r = calculate(20, 40, "game");
    if (!r.ok) throw new Error();
    expect(cents(r.perGolfer)).toBe("$14.95");
    expect(r.firstYear).toBe(299);
  });
  it("respects plan limits and suggests the plan that fits", () => {
    const r = calculate(41, 30, "game");
    expect(r).toMatchObject({ ok: false, reason: "over_limit", limit: 40, suggest: { key: "club" } });
    const r2 = calculate(250, 30, "club");
    expect(r2).toMatchObject({ ok: false, reason: "over_limit", limit: 200, suggest: { key: "club_pro" } });
    expect(calculate(40, 30, "game").ok).toBe(true);
    expect(calculate(5000, 30, "club_pro").ok).toBe(true);
  });
  it("refuses nonsense input", () => {
    expect(calculate(0, 30, "club")).toEqual({ ok: false, reason: "invalid" });
    expect(calculate(10.5, 30, "club")).toEqual({ ok: false, reason: "invalid" });
    expect(calculate(10, 0, "club")).toEqual({ ok: false, reason: "invalid" });
    expect(calculate(10, 400, "club")).toEqual({ ok: false, reason: "invalid" });
    expect(calculate(NaN, 30, "club")).toEqual({ ok: false, reason: "invalid" });
  });
  it("Founding pricing follows the program switch", () => {
    expect(calculatorPlans().some((p) => p.key === "founding")).toBe(FOUNDING_CLUB.enabled);
    if (FOUNDING_CLUB.enabled) {
      const r = calculate(100, 30, "founding");
      if (!r.ok) throw new Error();
      expect(r.firstYear).toBe(699);
      expect(cents(r.perRound)).toBe("$0.23");
    }
  });
  it("money formatting", () => {
    expect(dollars(1999)).toBe("$1,999");
    expect(cents(0.333)).toBe("$0.33");
  });
});
