import { describe, expect, it } from "vitest";
import { applyChoice, choiceFor, courseProblems, describeChoice, diffCourse, type CourseEdit, type HoleOption } from "./courseEdit";

const PARS = [5, 4, 4, 3, 4, 4, 4, 4, 3, 5, 4, 4, 3, 4, 3, 4, 4, 5];
const SI = [8, 4, 12, 18, 2, 14, 10, 6, 16, 11, 13, 3, 9, 15, 17, 7, 1, 5];
const base = (): CourseEdit => ({
  course: { name: "Scotland Run Golf Club", city: "Williamstown", state: "NJ" }, status: "partially_verified",
  holes: PARS.map((par, i) => ({ hole: i + 1, par, si_men: SI[i], si_women: null })),
  tees: [{ name: "White", gender: "M", rating: 69.5, slope: 131, verified: true, yards: Array(18).fill(340) },
         { name: "Red", gender: "F", rating: 69.4, slope: 122, verified: false, yards: [] }],
  hole_options: [],
});
const GREEN: HoleOption = { key: "hole-2-green", name: "Hole 2 green", default: "right", choices: [
  { key: "right", name: "Right green", si: { "2": 6, "8": 4 }, yards: { "2": -30 } },
  { key: "left", name: "Left green", si: {}, yards: {} }] };

describe("course checks", () => {
  it("Scotland Run's course is fine", () => expect(courseProblems(base())).toEqual([]));
  it("a tee's own hole handicaps: 18 numbers, 1 to 18 once each", () => {
    const ok = base(); ok.tees[0].si = [3, 15, 9, 5, 13, 7, 17, 11, 1, 4, 14, 10, 6, 16, 8, 18, 12, 2];
    expect(courseProblems(ok)).toEqual([]);
    const bad = base(); bad.tees[0].si = [1, 1, ...Array.from({ length: 16 }, (_, i) => i + 3)];
    expect(courseProblems(bad)).toEqual(["White: hole handicaps must be 1 to 18, each once (all 18 holes, or none)."]);
    const d = base(); d.tees[0].si = ok.tees[0].si;
    expect(diffCourse(base(), d).map((x) => x.what)).toContain("White (men) hole handicaps");
  });
  it("finds what the database would refuse", () => {
    const c = base();
    c.holes[1].si_men = 8; c.holes[0].par = 7; c.holes[2].si_women = 3;
    c.tees[1] = { ...c.tees[0] }; c.tees[0].slope = 160; c.tees.push({ name: "", gender: "M", rating: 40, slope: 120, verified: false, yards: [300] });
    expect(courseProblems(c)).toEqual(expect.arrayContaining([
      "Hole 1: par must be 3 to 6.", "Stroke index 8 is used twice.", "Fill in women's stroke index for all 18 holes, or leave it all blank.",
      "White (men) is listed twice.", "White: slope must be a whole number from 55 to 155.", "Each set of tees needs a name.",
      "A set of tees: course rating must be 50 to 85.", "A set of tees: each hole's yardage must be 40 to 800 (all 18 holes, or none).",
    ]));
  });
});

describe("course change list", () => {
  it("lists changes in words", () => {
    const d = base();
    d.holes[16].si_men = 2; d.holes[4].si_men = 1;
    d.tees[0] = { ...d.tees[0], rating: 69.8, yards: Array(18).fill(345) };
    d.tees = d.tees.filter((t) => t.name !== "Red");
    d.tees.push({ name: "Gold", gender: "M", rating: 66.0, slope: 118, verified: false, yards: [] });
    d.status = "approved";
    expect(diffCourse(base(), d)).toEqual([
      { what: "Checked", from: "Partly checked", to: "Checked against the scorecard" },
      { what: "Hole 5 stroke index", from: "2", to: "1" },
      { what: "Hole 17 stroke index", from: "1", to: "2" },
      { what: "White (men) rating / slope", from: "69.5 / 131", to: "69.8 / 131" },
      { what: "White (men) yardage", from: "6,120 yds", to: "6,210 yds" },
      { what: "New tees: Gold (men)", from: "—", to: "66 / 118" },
      { what: "Removed tees: Red (women)", from: "69.4 / 122", to: "—" },
    ]);
  });
  it("nothing changed", () => expect(diffCourse(base(), base())).toEqual([]));
});

describe("hole options", () => {
  it("Scotland Run's hole 2 greens are fine", () => expect(courseProblems({ ...base(), hole_options: [GREEN] })).toEqual([]));
  it("right green swaps 2 and 8", () => {
    const si = applyChoice(base().holes, GREEN.choices[0]);
    expect([si[1], si[7]]).toEqual([6, 4]);
    expect(describeChoice(GREEN.choices[0])).toBe("hole 2 is SI 6, hole 8 is SI 4, hole 2 30 yds shorter");
    expect(describeChoice(GREEN.choices[1])).toBe("as on the scorecard");
  });
  it("default unless the game picked one", () => {
    expect(choiceFor(GREEN, {}).key).toBe("right");
    expect(choiceFor(GREEN, { "hole-2-green": "left" }).key).toBe("left");
    expect(choiceFor(GREEN, { "hole-2-green": "gone" }).key).toBe("right");
  });
  it("catches a choice that leaves a stroke index twice", () => {
    const bad = { ...GREEN, choices: [{ ...GREEN.choices[0], si: { "2": 6 } }, GREEN.choices[1]] };
    expect(courseProblems({ ...base(), hole_options: [bad] })).toContain("Right green: stroke indexes must still be used once each (swap two holes' numbers).");
  });
  it("shows up in the change list", () => {
    const d = diffCourse(base(), { ...base(), hole_options: [GREEN] });
    expect(d).toHaveLength(1);
    expect(d[0].what).toBe("Hole options");
    expect(d[0].to).toContain("Right green (default) — hole 2 is SI 6");
  });
});
