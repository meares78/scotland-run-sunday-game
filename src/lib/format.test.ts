import { describe, expect, it } from "vitest";
import { formatEastern, todayEastern } from "./format";

describe("club time zones", () => {
  // 11:30 PM Monday in New York is already Tuesday in London and still Monday evening in Denver
  const lateMonday = new Date("2026-12-15T04:30:00Z");
  it("'today' is the club's date, not Eastern's", () => {
    expect(todayEastern("America/New_York", lateMonday)).toBe("2026-12-14");
    expect(todayEastern("Europe/London", lateMonday)).toBe("2026-12-15");
    expect(todayEastern("America/Denver", lateMonday)).toBe("2026-12-14");
  });
  it("defaults to Eastern when no zone is given (existing callers unchanged)", () => {
    expect(todayEastern(undefined, lateMonday)).toBe("2026-12-14");
  });
  it("closing times show in the club's zone", () => {
    expect(formatEastern("2026-12-19T23:00:00Z", false, "America/New_York")).toBe("Sat 6:00 PM");
    expect(formatEastern("2026-12-19T23:00:00Z", false, "America/Denver")).toBe("Sat 4:00 PM");
  });
});
