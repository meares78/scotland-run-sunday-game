import { describe, expect, it } from "vitest";
import { insights, type InsightInput } from "./insights";

const base = (): InsightInput => ({
  period: { from: "2027-02-01", to: "2027-02-28", prevFrom: "2027-01-04", prevTo: "2027-01-31", days: 28 },
  thresholds: { minSample: 10, minChangePct: 25 },
  kpis: { current: { wau: 40, golfers_completing: 30 }, previous: { wau: 40, golfers_completing: 30 } },
  features: [], health: { current: {}, previous: {} },
});

describe("insights", () => {
  it("nothing to say when nothing moved", () => expect(insights(base(), "")).toEqual([]));
  it("a big rise on a real base is called out, with evidence and limits", () => {
    const x = base(); x.kpis.current.wau = 60;
    const [i] = insights(x, "range=30d");
    expect(i.title).toBe("Weekly active users up 50%");
    expect(i.tone).toBe("positive");
    expect(i.evidence).toContain("40 → 60");
    expect(i.limits).toMatch(/season/);
    expect(i.link).toBe("/analytics?range=30d");
  });
  it("tiny numbers never produce dramatic percentages", () => {
    const x = base(); x.kpis.current.games_completed = 4; x.kpis.previous.games_completed = 1;
    expect(insights(x, "").find((i) => i.id === "kpi-games_completed")).toBeUndefined();
  });
  it("wide trial with little repeat is flagged; a release inside the window is described as consistent with, not caused by", () => {
    const x = base();
    x.features = [{ key: "bets", name: "Bets", eligible: 40, users: 20, repeat_users: 2, prev_users: 10, released_on: "2027-02-05", measured_by: "actions" }];
    const out = insights(x, "");
    expect(out.find((i) => i.id === "tried-bets")?.tone).toBe("watch");
    const rel = out.find((i) => i.id === "feat-bets")!;
    expect(rel.title).toContain("since its release");
    expect(rel.limits).toMatch(/not proof/);
  });
  it("problems come first", () => {
    const x = base(); x.kpis.current.wau = 60;
    x.health.current = { score_saves: 200, score_failures: 10 };
    expect(insights(x, "")[0].tone).toBe("concern");
  });
  it("thresholds are configurable", () => {
    const x = base(); x.kpis.current.wau = 46;                   // +15%
    expect(insights(x, "")).toHaveLength(0);
    x.thresholds.minChangePct = 10;
    expect(insights(x, "")).toHaveLength(1);
  });
});
