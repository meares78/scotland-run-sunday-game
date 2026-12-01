import { describe, expect, it } from "vitest";
import { SCOTLAND_RUN_HOLES } from "./scotlandRun";
import { birdiesOn, settleNassau, type NassauTerms } from "./nassau";

const H = SCOTLAND_RUN_HOLES;
const pars = H.map((h) => h.par);
const terms = (kind: "gross" | "net", f = 500, b = 500, o = 1000, bird = 200): NassauTerms =>
  ({ kind, frontCents: f, backCents: b, overallCents: o, birdieCents: bird });
const card = (delta: (i: number) => number) => H.map((h, i) => h.par + delta(i));

describe("birdiesOn", () => {
  it("counts birdies, eagles as 2, ignores bogeys and missing holes", () => {
    expect(birdiesOn(3, 4)).toBe(1);
    expect(birdiesOn(3, 5)).toBe(2);
    expect(birdiesOn(1, 3)).toBe(2); // ace on a par 3
    expect(birdiesOn(6, 4)).toBe(0);
    expect(birdiesOn(null, 4)).toBe(0);
  });
});

describe("gross Nassau", () => {
  it("lower gross wins each nine and the 18", () => {
    const a = { gross: card(() => 0), playingHandicap: 2 };        // even par 71
    const b = { gross: card((i) => (i < 9 ? 1 : 0)), playingHandicap: 15 }; // +9 front, even back
    const r = settleNassau(H, terms("gross"), a, b);
    expect(r.segments.map((s) => s.outcome)).toEqual(["a", "push", "a"]);
    expect(r.totalCents).toBe(500 + 0 + 1000);
    expect(r.strokes.receiver).toBeNull();
    expect(r.complete).toBe(true);
  });

  it("birdies pay per birdie, gross, even when the other side wins", () => {
    const a = { gross: card((i) => (i === 0 || i === 1 ? -1 : 1)), playingHandicap: 10 }; // 2 birdies, rest bogeys
    const b = { gross: card(() => 0), playingHandicap: 10 };
    const r = settleNassau(H, terms("gross"), a, b);
    expect(r.birdies).toEqual({ a: 2, b: 0, cents: 400 });
    expect(r.totalCents).toBe(-500 - 500 - 1000 + 400);
  });
});

describe("net Nassau", () => {
  it("higher handicap gets the full difference on the hardest holes", () => {
    const a = { gross: card(() => 0), playingHandicap: 6 };
    const b = { gross: card(() => 0), playingHandicap: 14 };
    const r = settleNassau(H, terms("net"), a, b);
    expect(r.strokes.receiver).toBe("b");
    expect(r.strokes.count).toBe(8);
    expect(r.strokes.perHole.reduce((s, x) => s + x, 0)).toBe(8);
    H.forEach((h, i) => expect(r.strokes.perHole[i]).toBe(h.strokeIndex <= 8 ? 1 : 0));
    // same gross, so B wins everything net
    expect(r.segments.every((s) => s.outcome === "b")).toBe(true);
    expect(r.totalCents).toBe(-2000);
  });

  it("works with a plus handicap and more than 18 shots", () => {
    const a = { gross: card(() => 0), playingHandicap: -2 };
    const b = { gross: card(() => 2), playingHandicap: 20 };   // +36 gross, gets 22
    const r = settleNassau(H, terms("net", 500, 500, 1000, 0), a, b);
    expect(r.strokes.count).toBe(22);
    expect(Math.max(...r.strokes.perHole)).toBe(2);
    expect(r.segments[2].bScore).toBe(71 + 36 - 22);
    expect(r.segments[2].outcome).toBe("a");
  });

  it("birdies stay gross in a net bet", () => {
    const a = { gross: card(() => 0), playingHandicap: 0 };
    const b = { gross: card((i) => (H[i].strokeIndex === 1 ? 0 : 0)), playingHandicap: 18 }; // net birdie on every hole, no gross birdies
    const r = settleNassau(H, terms("net"), a, b);
    expect(r.birdies).toEqual({ a: 0, b: 0, cents: 0 });
  });
});

describe("incomplete cards", () => {
  it("voids only the segments with missing holes", () => {
    const a = { gross: card(() => 0), playingHandicap: 5 };
    const bGross = card(() => 1) as (number | null)[];
    bGross[14] = null; // didn't finish 15
    const r = settleNassau(H, terms("gross"), a, { gross: bGross, playingHandicap: 5 });
    expect(r.segments.map((s) => s.outcome)).toEqual(["a", "void", "void"]);
    expect(r.totalCents).toBe(500);
    expect(r.complete).toBe(false);
  });
  it("pars list sanity", () => expect(pars.reduce((s, x) => s + x, 0)).toBe(71));
});
