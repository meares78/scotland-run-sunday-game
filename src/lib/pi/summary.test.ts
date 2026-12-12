import { describe, expect, it } from "vitest";
import { plainSummary, type ReportData } from "./summary";

const base = (): ReportData => ({
  period: { from: "2027-02-01", to: "2027-02-07", label: "Feb 01 – Feb 07, 2027", holidays: [] },
  quality: { verdict: "ok", reasons: [] },
  scorecard: { current: { golfers_completing: 30, active_users: 40, games_completed: 2 }, previous: { golfers_completing: 24, active_users: 38, games_completed: 2 },
    avg_4w: { golfers_completing: 25 }, registrations: 2, registrations_prev: 1, weekly_trend: [] },
  games: { scheduled: 2, completed: 2, cancelled: 0, with_signups: 2, median_hours_to_final: 5 },
  health: { week: {}, previous: {} }, off_season: false, min_sample: 10,
});

describe("plain weekly summary", () => {
  it("a good week says why, with the numbers", () => {
    const s = plainSummary(base());
    expect(s.goodWeek).toMatch(/^Yes: 30 golfers completed a game, up from 24/);
    expect(s.lines.find((l) => l.text.startsWith("Golfers completing a game rose"))?.tone).toBe("good");
  });
  it("unreliable tracking: no judgement, only the data problem", () => {
    const d = base(); d.quality = { verdict: "unreliable", reasons: ["3 records-vs-events check(s) disagree"] };
    const s = plainSummary(d);
    expect(s.goodWeek).toMatch(/Can't say/);
    expect(s.lines).toEqual([{ text: "Data problem: 3 records-vs-events check(s) disagree.", tone: "bad" }]);
  });
  it("small samples aren't judged week on week", () => {
    const d = base(); d.scorecard.current = { golfers_completing: 4, active_users: 6 }; d.scorecard.previous = { golfers_completing: 2, active_users: 5 };
    const s = plainSummary(d);
    expect(s.goodWeek).toMatch(/Too little activity/);
    expect(s.lines.some((l) => l.text.includes("rose"))).toBe(false);
  });
  it("off-season and holidays are context, not problems", () => {
    const d = base(); d.off_season = true; d.period.holidays = ["Thanksgiving"];
    const s = plainSummary(d);
    expect(s.goodWeek).toMatch(/quiet week/);
    expect(s.lines.filter((l) => l.tone === "info").length).toBeGreaterThanOrEqual(2);
  });
});
