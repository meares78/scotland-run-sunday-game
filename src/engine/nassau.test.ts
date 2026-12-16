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

describe("Leo (nines with automatic 2-down presses)", () => {
  const holes = Array.from({ length: 18 }, (_, i) => ({ number: i + 1, par: 4, strokeIndex: i + 1 }));
  const leo = { kind: "gross" as const, frontCents: 400, backCents: 400, overallCents: 0, birdieCents: 100, pressCents: 200 };
  // A's scores vs B's: 3 = A wins the hole, 5 = B wins, 4 = halve (B always 4)
  const card = (front: string, back: string) => ({ gross: (front + back).split("").map((c): number | null => (c === "W" ? 3 : c === "L" ? 5 : 4)), playingHandicap: 0 });
  const b = { gross: Array(18).fill(4), playingHandicap: 0 };

  it("has no 18-hole match and no presses when nobody goes 2 down", () => {
    const r = settleNassau(holes, leo, card("WLHHHHHHH", "HHHHHHHHW"), b);
    expect(r.segments.map((s) => s.name)).toEqual(["Front", "Back"]);
    expect(r.segments.map((s) => s.outcome)).toEqual(["push", "a"]);
  });

  it("presses when 2 down, and presses the press, for either side", () => {
    // A loses 1-4 then wins 5-9. Main: A 2 down after 2 -> press 1 from 3. Press 1: A 2 down after 4 -> press 2 from 5.
    // Press 2: B 2 down after 6 -> press 3 from 7. After 8, press 1 has B 2 down -> press 4 from 9, and press 3 too -> press 5 from 9.
    const r = settleNassau(holes, leo, card("LLLLWWWWW", "HHHHHHHHH"), b);
    const front = r.segments.filter((s) => s.name.startsWith("Front"));
    expect(front.map((s) => [s.name, s.press?.startHole ?? null, s.label, s.outcome])).toEqual([
      ["Front", null, "1 up", "a"],
      ["Front press 1", 3, "3 up", "a"],
      ["Front press 2", 5, "5 up", "a"],
      ["Front press 3", 7, "3 up", "a"],
      ["Front press 4", 9, "1 up", "a"],
      ["Front press 5", 9, "1 up", "a"],
    ]);
    expect(r.totalCents).toBe(400 + 5 * 200 + 5 * 100); // plus 5 birdies
  });

  it("starts a one-hole press on the last hole of a nine", () => {
    const r = settleNassau(holes, leo, card("HHHHHHLLL", "LLHHHHHHH"), b);
    const names = r.segments.map((s) => `${s.name}@${s.press?.startHole ?? "-"}:${s.outcome}`);
    expect(names).toContain("Front press 1@9:b");   // 2 down after 8 -> press on hole 9 alone, lost
    expect(names).toContain("Back press 1@12:push"); // 2 down after 11, halved out
    expect(r.segments.find((s) => s.name === "Front")!.outcome).toBe("b");
  });

  it("doesn't press after the last hole", () => {
    const r = settleNassau(holes, leo, card("HHHHHHHLL", "HHHHHHHHH"), b);
    expect(r.segments.filter((s) => s.press && s.press.startHole > 9).length).toBe(0);
  });

  it("voids presses on a card that stops", () => {
    const a = card("LLHHHHHHH", "HHHHHHHHH");
    a.gross[5] = null;
    const r = settleNassau(holes, leo, a, b);
    expect(r.segments.find((s) => s.name === "Front press 1")!.outcome).toBe("void");
    expect(r.complete).toBe(false);
  });

  it("pays birdies on the difference over all 18", () => {
    const r = settleNassau(holes, leo, card("WHHHHHHHH", "HHHHHHHHW"), b);
    expect(r.birdies).toEqual({ a: 2, b: 0, cents: 200 });
  });
});

describe("2v2 Leo", () => {
  it("presses on the better ball", () => {
    const holes = Array.from({ length: 18 }, (_, i) => ({ number: i + 1, par: 4, strokeIndex: i + 1 }));
    const fours = { gross: Array(18).fill(4) as (number | null)[], playingHandicap: 0 };
    const fives = { gross: Array(18).fill(5) as (number | null)[], playingHandicap: 0 };
    const a2 = { gross: [5, 5, 3, 3, 3, ...Array(13).fill(5)] as (number | null)[], playingHandicap: 0 };
    // side A: best of fives and a2 -> loses 1-2 (2 down -> press from 3), wins 3-5, loses 6-9
    const r = settleBetterBall(holes, { kind: "gross", frontCents: 400, backCents: 400, overallCents: 0, birdieCents: 0, pressCents: 200 }, [fives, a2], [fours, fours]);
    expect(r.segments.map((s) => s.name)).toEqual(expect.arrayContaining(["Front", "Front press 1", "Back"]));
    expect(r.segments.find((s) => s.name === "Front press 1")!.press!.startHole).toBe(3);
    expect(r.segments.some((s) => s.name === "Overall")).toBe(false);
  });
});

describe("Leo 18 (a new match each time one is closed out)", () => {
  const holes = Array.from({ length: 18 }, (_, i) => ({ number: i + 1, par: 4, strokeIndex: i + 1 }));
  const t = { kind: "gross" as const, frontCents: 0, backCents: 0, overallCents: 1000, birdieCents: 0, pressCents: 500 };
  const card = (h: string) => ({ gross: h.split("").map((c): number | null => (c === "W" ? 3 : c === "L" ? 5 : 4)), playingHandicap: 0 });
  const b = { gross: Array(18).fill(4) as (number | null)[], playingHandicap: 0 };
  const show = (h: string) => settleNassau(holes, t, card(h), b).segments.map((s) => [s.name, s.press?.startHole ?? 1, s.label, s.outcome, s.cents]);

  it("is one 18-hole match when nobody closes it out", () => {
    expect(show("WHHHHHHHHHHHHHHHHH")).toEqual([["Overall", 1, "1 up", "a", 1000]]);
  });
  it("starts a new match after a close-out and settles the last on who's up", () => {
    // A wins 1-10: 10 up with 8 left after hole 10 -> 10&8. Match 2 from 11: A loses 11-14 -> 4 down with 4 left, not closed;
    // loses 15 -> 5 down with 3 left: closed 5&3. Match 3 from 16: A wins 16 -> 1 up after 18.
    expect(show("WWWWWWWWWWLLLLLWHH")).toEqual([
      ["Overall", 1, "10&8", "a", 1000],
      ["Match 2", 11, "5&3", "b", -500],
      ["Match 3", 16, "1 up", "a", 500],
    ]);
  });
  it("can start a one-hole match on 18; level pushes", () => {
    // B wins 1-2... A loses 1, 2 then halves to 17: 2 down with 1 left after 17 -> closed 2&1; match 2 is hole 18, halved
    expect(show("LLHHHHHHHHHHHHHHHH")).toEqual([
      ["Overall", 1, "2&1", "b", -1000],
      ["Match 2", 18, "AS", "push", 0],
    ]);
  });
  it("has no nines or 2-down presses", () => {
    const r = settleNassau(holes, t, card("LLLLWWWWHHHHHHHHHH"), b); // 4 down after 4, but back to level
    expect(r.segments.map((s) => s.name)).toEqual(["Overall"]);
    expect(r.holes.every((h) => h.nineLead == null)).toBe(true);
  });
  it("voids the match in play when a card stops, keeping finished ones", () => {
    const a = card("WWWWWWWWWWHHHHHHHH"); a.gross[13] = null;
    const r = settleNassau(holes, t, a, b);
    expect(r.segments.map((s) => [s.name, s.outcome])).toEqual([["Overall", "a"], ["Match 2", "void"]]);
  });
});

describe("picked up (X) in match play", () => {
  const holes = Array.from({ length: 18 }, (_, i) => ({ number: i + 1, par: 4, strokeIndex: i + 1 }));
  const nassau = { kind: "net" as const, frontCents: 500, backCents: 500, overallCents: 500, birdieCents: 0 };
  const pars = () => ({ gross: Array(18).fill(4) as (number | null)[], playingHandicap: 0 });
  const xOn = (holesX: number[], hcp = 0) => ({ gross: Array.from({ length: 18 }, (_, i) => (holesX.includes(i + 1) ? null : 4)), x: Array.from({ length: 18 }, (_, i) => holesX.includes(i + 1)), playingHandicap: hcp });

  it("an X loses the hole, even with a stroke there, and the match still settles", () => {
    const r = settleNassau(holes, nassau, xOn([1], 18), pars());   // A gets a stroke on every hole
    expect(r.holes[0].winner).toBe("b");
    expect(r.holes[0].aX).toBe(true);
    expect(r.complete).toBe(true);
    expect(r.segments.find((s) => s.name === "Front")!.outcome).toBe("a");   // A nets 3s everywhere else
  });
  it("both X halves the hole", () => {
    const r = settleNassau(holes, nassau, xOn([4]), xOn([4]));
    expect(r.holes[3].winner).toBe("halve");
    expect(r.segments.every((s) => s.outcome === "push")).toBe(true);
  });
  it("2v2: the partner's ball counts; both partners X loses the hole", () => {
    const r = settleBetterBall(holes, { ...nassau, kind: "gross" }, [xOn([1, 2]), xOn([2])], [pars(), pars()]);
    expect(r.holes[0].winner).toBe("halve");     // A2's par counts
    expect(r.holes[1].winner).toBe("b");         // both picked up
    expect(r.holes[0].counted).toEqual([false, true, true, true]);
    expect(r.complete).toBe(true);
  });
  it("waits for the partner when one has picked up and the other hasn't scored", () => {
    const a2 = pars(); a2.gross[0] = null;
    const r = settleBetterBall(holes, { ...nassau, kind: "gross" }, [xOn([1]), a2], [pars(), pars()]);
    expect(r.holes[0].winner).toBeNull();
  });
});
