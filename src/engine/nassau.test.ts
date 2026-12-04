import { describe, expect, it } from "vitest";
import { SCOTLAND_RUN_HOLES } from "./scotlandRun";
import { birdiesOn, settleBetterBall, settleNassau, type NassauTerms } from "./nassau";

const H = SCOTLAND_RUN_HOLES;
const terms = (kind: "gross" | "net", f = 500, b = 500, o = 1000, bird = 200): NassauTerms =>
  ({ kind, frontCents: f, backCents: b, overallCents: o, birdieCents: bird });
/** gross card from per-hole deltas to par (index = hole - 1) */
const card = (delta: (i: number) => number) => H.map((h, i) => h.par + delta(i));
const par = card(() => 0);

describe("birdiesOn", () => {
  it("counts birdies, eagles as 2, ignores bogeys and missing holes", () => {
    expect(birdiesOn(3, 4)).toBe(1);
    expect(birdiesOn(3, 5)).toBe(2);
    expect(birdiesOn(1, 3)).toBe(2);
    expect(birdiesOn(6, 4)).toBe(0);
    expect(birdiesOn(null, 4)).toBe(0);
  });
});

describe("match play, not total strokes", () => {
  it("one blow-up hole loses one hole, not the match", () => {
    // A: par everywhere except a 10 on hole 1 (+6). B: bogey on holes 2 and 3, par otherwise.
    const a = { gross: card((i) => (i === 0 ? 6 : 0)), playingHandicap: 0 };
    const b = { gross: card((i) => (i === 1 || i === 2 ? 1 : 0)), playingHandicap: 0 };
    const r = settleNassau(H, terms("gross"), a, b);
    // front: A loses hole 1, wins 2 and 3 -> A 1 up, even though A shot 4 more strokes on the front
    expect(r.segments[0]).toMatchObject({ outcome: "a", aHoles: 2, bHoles: 1, label: "1 up" });
    expect(r.segments[1]).toMatchObject({ outcome: "push", label: "AS", aHoles: 0, bHoles: 0, halved: 9 });
    expect(r.segments[2]).toMatchObject({ outcome: "a", label: "1 up" });
    expect(r.totalCents).toBe(500 + 0 + 1000);
  });

  it("ends a match early once it's out of reach (3&2 style)", () => {
    const a = { gross: card((i) => (i < 4 ? -1 : 0)), playingHandicap: 0 }; // birdies 1-4, then pars
    const b = { gross: par, playingHandicap: 0 };
    const r = settleNassau(H, terms("gross", 500, 500, 1000, 0), a, b);
    expect(r.segments[0].label).toBe("4&3"); // front: 4 up with 3 to play after hole 6
    expect(r.segments[0].aHoles).toBe(4);
    expect(r.segments[1]).toMatchObject({ outcome: "push", label: "AS" });
    expect(r.segments[2].label).toBe("4&3"); // 18-hole match: 4 up with 3 to play after 15
  });

  it("an 18-hole match can finish early too", () => {
    const a = { gross: card((i) => (i < 10 ? -1 : 0)), playingHandicap: 0 }; // 10 birdies in a row
    const r = settleNassau(H, terms("gross"), a, { gross: par, playingHandicap: 0 });
    expect(r.segments[2].label).toBe("10&8");
  });
});

describe("net Nassau", () => {
  it("higher handicap gets the full difference on the hardest holes, hole by hole", () => {
    const a = { gross: par, playingHandicap: 6 };
    const b = { gross: par, playingHandicap: 14 };
    const r = settleNassau(H, terms("net"), a, b);
    expect(r.strokes).toMatchObject({ receiver: "b", count: 8 });
    H.forEach((h, i) => expect(r.strokes.perHole[i]).toBe(h.strokeIndex <= 8 ? 1 : 0));
    // same gross: B wins every hole where he gets a shot and halves the rest
    expect(r.segments.every((s) => s.outcome === "b" && s.aHoles === 0)).toBe(true);
    expect(r.totalCents).toBe(-2000);
  });

  it("plus handicap and more than 18 shots", () => {
    const a = { gross: par, playingHandicap: -2 };
    const b = { gross: card(() => 1), playingHandicap: 20 }; // bogey golf, gets 22: 2 shots on SI 1-4, 1 elsewhere
    const r = settleNassau(H, terms("net", 500, 500, 1000, 0), a, b);
    expect(r.strokes.count).toBe(22);
    expect(Math.max(...r.strokes.perHole)).toBe(2);
    // B nets a birdie on the 4 double-stroke holes and halves the rest
    expect(r.segments[2]).toMatchObject({ outcome: "b", aHoles: 0 });
    expect(r.segments[2].bHoles).toBeLessThanOrEqual(4);
  });

  it("birdies stay gross in a net bet", () => {
    const r = settleNassau(H, terms("net"), { gross: par, playingHandicap: 0 }, { gross: par, playingHandicap: 18 });
    expect(r.birdies).toEqual({ a: 0, b: 0, cents: 0 });
  });
});

describe("birdies pay on top of the matches", () => {
  it("each gross birdie pays, even for the golfer who loses the match", () => {
    const a = { gross: card((i) => (i === 0 || i === 1 ? -1 : 1)), playingHandicap: 10 };
    const b = { gross: par, playingHandicap: 10 };
    const r = settleNassau(H, terms("gross"), a, b);
    expect(r.birdies).toEqual({ a: 2, b: 0, cents: 400 });
    expect(r.segments.map((s) => s.outcome)).toEqual(["b", "b", "b"]);
  });
});

describe("incomplete cards", () => {
  it("voids a match that wasn't decided when the card stopped", () => {
    const bGross = card(() => 1) as (number | null)[];
    bGross[11] = null; // B (bogeying everything) stopped on 12
    const r = settleNassau(H, terms("gross"), { gross: par, playingHandicap: 5 }, { gross: bGross, playingHandicap: 5 });
    expect(r.segments[0]).toMatchObject({ outcome: "a", label: "5&4" });   // front was decided
    expect(r.segments[1]).toMatchObject({ outcome: "void", aHoles: 2 });  // back: only 2 up with 7 to play
    expect(r.segments[2]).toMatchObject({ outcome: "a", label: "10&8" }); // 18: decided on hole 10
    expect(r.totalCents).toBe(500 + 1000);
    expect(r.complete).toBe(false);
  });
});

describe("hole-by-hole card", () => {
  it("front closed out 3&2, but holes 8-9 still count in the 18-hole match (Chris vs Al case)", () => {
    // A loses holes 1,2,4 (A bogeys), halves 3,5,6,7 -> B 3 up after 7 = front over 3&2. A then wins 8 and 9.
    const aD = [1, 1, 0, 1, 0, 0, 0, -1, -1, /* back */ -1, 0, -1, 0, 0, 1, -1, 1, 0];
    const bD = [0, 0, 0, 0, 0, 0, 0, 0, 0, /* back */ 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const r = settleNassau(H, terms("gross", 1000, 1000, 2000, 0), { gross: card((i) => aD[i]), playingHandicap: 0 }, { gross: card((i) => bD[i]), playingHandicap: 0 });
    expect(r.segments[0]).toMatchObject({ outcome: "b", label: "3&2", decidedOnHole: 7 });
    // after the front match ended, its standing is blank, but the 18-hole match keeps counting
    expect(r.holes[7]).toMatchObject({ number: 8, winner: "a", nineLead: null, overallLead: -2 });
    expect(r.holes[8]).toMatchObject({ number: 9, winner: "a", nineLead: null, overallLead: -1 });
    // back: A wins 10, 12, 16; B wins 15, 17 -> A 1 up; overall -1 + 1 = all square
    expect(r.segments[1]).toMatchObject({ outcome: "a", label: "1 up" });
    expect(r.segments[2]).toMatchObject({ outcome: "push", label: "AS" });
    expect(r.holes[17].overallLead).toBe(0);
    expect(r.holes.every((h, i) => h.number === i + 1)).toBe(true);
  });

  it("shows strokes on the right golfer's holes", () => {
    const r = settleNassau(H, terms("net"), { gross: par, playingHandicap: 1 }, { gross: par, playingHandicap: 9 });
    expect(r.holes.filter((h) => h.bStrokes === 1).map((h) => h.strokeIndex).sort((x, y) => x - y)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(r.holes.every((h) => h.aStrokes === 0)).toBe(true);
  });
});

describe("2v2 better ball", () => {
  const g = (delta: (i: number) => number, ph = 0) => ({ gross: card(delta), playingHandicap: ph });
  it("each hole uses the better of the two partners", () => {
    // A1 bogeys the odd holes, A2 bogeys the even holes: their best ball is par everywhere.
    // B1 and B2 both bogey hole 1, par otherwise. A wins hole 1 only.
    const a1 = g((i) => (i % 2 === 0 ? 1 : 0)), a2 = g((i) => (i % 2 === 1 ? 1 : 0));
    const b1 = g((i) => (i === 0 ? 1 : 0)), b2 = g((i) => (i === 0 ? 1 : 0));
    const r = settleBetterBall(H, terms("gross", 500, 500, 1000, 0), [a1, a2], [b1, b2]);
    expect(r.holes[0]).toMatchObject({ aBall: H[0].par, bBall: H[0].par + 1, winner: "a" });
    expect(r.holes[0].counted).toEqual([false, true, true, true]); // B tied, both count
    expect(r.segments.map((s) => s.outcome)).toEqual(["a", "push", "a"]);
    expect(r.totalCents).toBe(1500); // per person
  });
  it("net strokes come off the low player of the four", () => {
    const pars = () => g(() => 0);
    const r = settleBetterBall(H, terms("net"), [{ ...pars(), playingHandicap: 4 }, { ...pars(), playingHandicap: 10 }],
      [{ ...pars(), playingHandicap: 2 }, { ...pars(), playingHandicap: 20 }]);
    expect(r.strokes.counts).toEqual([2, 8, 0, 18]);
    // B2 gets a stroke on every hole, so B's ball is a net birdie everywhere: B wins every match.
    expect(r.segments.every((s) => s.outcome === "b")).toBe(true);
  });
  it("if one partner has no score, the other's ball counts; birdies count for both partners", () => {
    const a1 = { gross: card(() => 0).map((x, i) => (i < 9 ? x : null)), playingHandicap: 0 };
    const a2 = g((i) => (i === 12 ? -1 : 0));
    const b1 = g(() => 0), b2 = g((i) => (i === 3 ? -1 : 0));
    const r = settleBetterBall(H, terms("gross", 500, 500, 1000, 200), [a1, a2], [b1, b2]);
    expect(r.complete).toBe(true);
    expect(r.birdies).toEqual({ a: 1, b: 1, cents: 0 });
    expect(r.segments.map((s) => s.outcome)).toEqual(["b", "a", "push"]);
  });
  it("a hole where neither partner has a score voids the open matches", () => {
    const miss = { gross: card(() => 0).map((x, i) => (i === 17 ? null : x)), playingHandicap: 0 };
    const r = settleBetterBall(H, terms("gross"), [miss, miss], [g(() => 0), g(() => 0)]);
    expect(r.segments.map((s) => s.outcome)).toEqual(["push", "void", "void"]);
  });
});
