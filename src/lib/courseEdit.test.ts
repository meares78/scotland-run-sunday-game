import { describe, expect, it } from "vitest";
import { courseProblems, diffCourse, type CourseEdit } from "./courseEdit";

const PARS = [5, 4, 4, 3, 4, 4, 4, 4, 3, 5, 4, 4, 3, 4, 3, 4, 4, 5];
const SI = [8, 4, 12, 18, 2, 14, 10, 6, 16, 11, 13, 3, 9, 15, 17, 7, 1, 5];
const base = (): CourseEdit => ({
  course: { name: "Scotland Run Golf Club", city: "Williamstown", state: "NJ" }, status: "partially_verified",
  holes: PARS.map((par, i) => ({ hole: i + 1, par, si_men: SI[i], si_women: null })),
  tees: [{ name: "White", gender: "M", rating: 69.5, slope: 131, verified: true, yards: Array(18).fill(340) },
         { name: "Red", gender: "F", rating: 69.4, slope: 122, verified: false, yards: [] }],
});

describe("course checks", () => {
  it("Scotland Run's course is fine", () => expect(courseProblems(base())).toEqual([]));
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
