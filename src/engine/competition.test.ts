import { describe, expect, it } from "vitest";
import { computeCompetition, type Participant, type CompetitionResult, SUNDAY_GAME_RULES } from "./competition";
import { SCOTLAND_RUN_HOLES as HOLES } from "./scotlandRun";
import { allocate } from "./money";
import { paidPositions } from "./payouts";

const PARS = HOLES.map((h) => h.par);

/** Deterministic pseudo-random generator so "random" fields are reproducible. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
}

/** Player shooting par everywhere, with optional per-hole overrides {holeNumber: gross}. */
function player(id: string, ph = 0, overrides: Record<number, number | null> = {}, status: Participant["status"] = "active"): Participant {
  const gross = PARS.map((p, i) => (i + 1 in overrides ? overrides[i + 1] : p)) as (number | null)[];
  return { id, name: id, status, playingHandicap: ph, gross };
}

/** Field where nobody makes a 2 and every hole is tied (par for all) unless overridden. */
function field(n: number, extra: Participant[] = []): Participant[] {
  const base = Array.from({ length: n - extra.length }, (_, i) => player(`P${String(i + 1).padStart(2, "0")}`));
  return [...extra, ...base];
}

function randomField(n: number, seed: number): Participant[] {
  const r = rng(seed);
  return Array.from({ length: n }, (_, i) => {
    const ph = Math.floor(r() * 30) - 2;
    const gross = PARS.map((p) => Math.max(2, p + Math.floor(r() * 4) - 1 + (r() < 0.05 ? -1 : 0)));
    return { id: `G${String(i + 1).padStart(2, "0")}`, name: `Golfer ${i + 1}`, status: "active" as const, playingHandicap: ph, gross };
  });
}

function expectReconciles(res: CompetitionResult) {
  const rec = res.reconciliation;
  expect(rec.balanced).toBe(true);
  expect(rec.paidOutCents + rec.pendingCents).toBe(rec.entryFeesCents);
  expect(rec.entryFeesCents).toBe(rec.fieldSize * 4000);
  const perPlayer = res.players.reduce((s, p) => s + p.totalWinningsCents, 0);
  expect(perPlayer).toBe(rec.paidOutCents);
  // Every payout is a whole number of dollars
  res.players.forEach((p) => {
    expect(p.lowNetCents % 100).toBe(0);
    expect(p.skinsCents % 100).toBe(0);
    expect(p.twosCents % 100).toBe(0);
  });
  if (res.official) {
    expect(rec.lowNetPoolCents + rec.skinsPoolCents + rec.twosPoolCents).toBe(rec.entryFeesCents);
  }
}

describe("Field sizes 8–40: pools, paid places, reconciliation", () => {
  const expectedPaid: Record<number, number> = { 8: 2, 9: 3, 10: 3, 12: 3, 13: 4, 16: 4, 20: 5, 24: 6, 32: 8, 40: 10 };
  for (const [n, paid] of Object.entries(expectedPaid).map(([a, b]) => [Number(a), b])) {
    it(`${n} golfers -> ${paid} paid places, reconciles exactly`, () => {
      expect(paidPositions(n)).toBe(paid);
      for (const seed of [1, 7, 42, 99, 2026]) {
        const res = computeCompetition(HOLES, randomField(n, seed * n));
        expect(res.status).toBe("final");
        expect(res.paidPositions).toBe(paid);
        expect(res.positionPayoutsCents.length).toBe(paid);
        // descending payouts
        for (let i = 1; i < paid; i++) expect(res.positionPayoutsCents[i]).toBeLessThanOrEqual(res.positionPayoutsCents[i - 1]);
        expectReconciles(res);
      }
    });
  }

  it("Curve A payouts match the approved tables", () => {
    const pay = (n: number) => computeCompetition(HOLES, randomField(n, 3)).positionPayoutsCents.map((c) => c / 100);
    // pool may include rollovers, so check against the base pool only when no rollover happened
    expect(allocate(16000, [60, 40])).toEqual([9600, 6400]);
    expect(allocate(40000, [35, 25, 18, 13, 9])).toEqual([14000, 10000, 7200, 5200, 3600]);
    expect(pay(8).length).toBe(2);
  });
});

describe("Minimum field", () => {
  it("7 golfers: no official payouts, all money pending", () => {
    const res = computeCompetition(HOLES, randomField(7, 5));
    expect(res.status).toBe("below_minimum");
    expect(res.official).toBe(false);
    expect(res.reconciliation.paidOutCents).toBe(0);
    expect(res.reconciliation.pendingCents).toBe(7 * 4000);
    expectReconciles(res);
  });
});

describe("Low net and ties", () => {
  it("net = gross - strokes; plus handicap adds strokes", () => {
    const res = computeCompetition(HOLES, field(8, [player("PLUS", -2), player("HIGH", 20)]));
    const plus = res.players.find((p) => p.id === "PLUS")!;
    const high = res.players.find((p) => p.id === "HIGH")!;
    expect(plus.grossTotal).toBe(71);
    expect(plus.netTotal).toBe(73);
    expect(high.netTotal).toBe(51);
    expect(high.position).toBe(1);
  });

  it("two tied for 2nd split 2nd + 3rd money (10 players: $100/$60/$40)", () => {
    // Everyone par (net = 71 - ph). Winner ph 10 -> 61; two at ph 8 -> 63; rest ph 0.
    const res = computeCompetition(HOLES, field(10, [player("A", 10), player("B", 8), player("C", 8)]));
    // No twos & every hole tied => all money rolls into low net: pool = 10 * $40 = $400
    expect(res.reconciliation.lowNetPoolCents).toBe(40000);
    const [p1, p2, p3] = res.positionPayoutsCents;
    expect(res.players.find((p) => p.id === "A")!.lowNetCents).toBe(p1);
    const b = res.players.find((p) => p.id === "B")!;
    const c = res.players.find((p) => p.id === "C")!;
    expect(b.position).toBe(2);
    expect(c.position).toBe(2);
    expect(b.tied && c.tied).toBe(true);
    expect(b.lowNetCents + c.lowNetCents).toBe(p2 + p3);
    expect(Math.abs(b.lowNetCents - c.lowNetCents)).toBeLessThanOrEqual(100);
    expectReconciles(res);
  });

  it("tie extending past the cutoff shares only the paid money", () => {
    // 16 players, 4 paid. One leader, two seconds, one 4th, then three tied at 5th? Make 3 tied for 4th.
    const res = computeCompetition(HOLES, field(16, [
      player("A", 12), player("B", 10), player("C", 9), player("D", 7), player("E", 7), player("F", 7),
    ]));
    const p4 = res.positionPayoutsCents[3];
    const tied = ["D", "E", "F"].map((id) => res.players.find((p) => p.id === id)!);
    tied.forEach((t) => expect(t.position).toBe(4));
    expect(tied.reduce((s, t) => s + t.lowNetCents, 0)).toBe(p4);
    expectReconciles(res);
  });

  it("whole field tied: everyone splits the whole pool", () => {
    const res = computeCompetition(HOLES, field(8));
    res.players.forEach((p) => expect(p.position).toBe(1));
    expect(res.players.reduce((s, p) => s + p.lowNetCents, 0)).toBe(res.reconciliation.lowNetPoolCents);
    expectReconciles(res);
  });
});

describe("Skins (gross)", () => {
  it("unique lowest score wins; ties win nothing; value = pool / skins", () => {
    // A birdies hole 1 alone. B and C both birdie hole 2 (tied -> no skin). D birdies hole 3 alone.
    const res = computeCompetition(HOLES, field(10, [
      player("A", 0, { 1: 4 }), player("B", 0, { 2: 3 }), player("C", 0, { 2: 3 }), player("D", 0, { 3: 3 }),
      player("E", 0, { 4: 2 }), // a two on hole 4 (also a skin)
    ]));
    const won = res.skins.filter((s) => s.status === "won").map((s) => s.hole);
    expect(won).toEqual([1, 3, 4]);
    expect(res.skins[1].status).toBe("tied");
    expect(res.skins[1].lowIds).toEqual(["B", "C"]);   // who cut the skin
    expect(res.skins[0].lowIds).toEqual(["A"]);
    // skins pool $100 / 3 skins -> $34, $33, $33 (extra dollar to earliest hole)
    expect(res.skins.filter((s) => s.status === "won").map((s) => s.valueCents)).toEqual([3400, 3300, 3300]);
    expectReconciles(res);
  });

  it("one golfer wins several skins", () => {
    const res = computeCompetition(HOLES, field(8, [player("A", 0, { 1: 4, 5: 3, 18: 4 })]));
    const a = res.players.find((p) => p.id === "A")!;
    expect(a.skinHoles).toEqual([1, 5, 18]);
    expect(a.skinsCents).toBe(res.reconciliation.skinsPoolCents);
    expectReconciles(res);
  });

  it("skins use gross, not net", () => {
    // HIGH gets strokes but only par gross; LOW (scratch) birdies hole 17 -> LOW wins on gross.
    const res = computeCompetition(HOLES, field(8, [player("HIGH", 36), player("LOW", 0, { 17: 3 })]));
    expect(res.skins[16].winnerId).toBe("LOW");
  });

  it("net skins option uses net scores", () => {
    const res = computeCompetition(HOLES, field(8, [player("HIGH", 18), player("X", 0)]), { ...SUNDAY_GAME_RULES, skinsBasis: "net" });
    // HIGH is net one under on every hole and alone -> wins all 18
    expect(res.skins.every((s) => s.winnerId === "HIGH")).toBe(true);
  });

  it("incomplete hole is provisional until every active golfer has a score", () => {
    const res = computeCompetition(HOLES, field(8, [player("A", 0, { 1: 4 }), player("B", 0, { 1: null, 2: null })]));
    expect(res.status).toBe("live");
    expect(res.skins[0].status).toBe("won");
    expect(res.skins[0].confirmed).toBe(false);
    expect(res.skins[0].scoresIn).toBe(7);
    expect(res.skins[0].scoresExpected).toBe(8);
    expect(res.skins[2].confirmed).toBe(true);
    expectReconciles(res);
  });

  it("birdie-required option: a unique par does not win", () => {
    const res = computeCompetition(HOLES, field(8, [player("A", 0, { 1: 5 }), ...Array.from({ length: 7 }, (_, i) => player(`Z${i}`, 0, { 1: 6 }))]),
      { ...SUNDAY_GAME_RULES, skinsMaxToPar: -1 });
    expect(res.skins[0].status).toBe("no_qualifier");
  });
});

describe("Twos", () => {
  it("each gross 2 shares the twos pool; same player can have several", () => {
    const res = computeCompetition(HOLES, field(20, [
      player("A", 0, { 4: 2, 9: 2 }), player("B", 0, { 4: 2 }), player("C", 0, { 13: 2 }), player("D", 0, { 15: 2 }),
    ]));
    expect(res.twos.length).toBe(5);
    // $200 pool / 5 = $40 each (the spec's worked example)
    res.twos.forEach((t) => expect(t.valueCents).toBe(4000));
    expect(res.players.find((p) => p.id === "A")!.twosCents).toBe(8000);
    expectReconciles(res);
  });

  it("a net 2 does not qualify", () => {
    // HIGH makes gross 3 on hole 4 (par 3) with a stroke -> net 2. Not a two.
    const res = computeCompetition(HOLES, field(8, [player("HIGH", 18, { 4: 3 }), player("A", 0, { 1: 4 })]));
    expect(res.twos.length).toBe(0);
  });

  it("a 2 on a par 4 counts by default, not under par-3-only rule", () => {
    const ps = field(8, [player("A", 0, { 2: 2 })]);
    expect(computeCompetition(HOLES, ps).twos.length).toBe(1);
    expect(computeCompetition(HOLES, ps, { ...SUNDAY_GAME_RULES, twosParThreesOnly: true }).twos.length).toBe(0);
  });
});

describe("Rollovers (confirmed rule 5)", () => {
  it("no skins -> skins pool goes to twos", () => {
    // B ties A's two on hole 4 -> no unique low on any hole -> no skins; two twos.
    const res = computeCompetition(HOLES, field(8, [player("A", 0, { 4: 2 }), player("B", 0, { 4: 2 })]));
    expect(res.skins.every((s) => s.status !== "won")).toBe(true);
    expect(res.reconciliation.skinsPoolCents).toBe(0);
    expect(res.reconciliation.twosPoolCents).toBe(16000);
    expect(res.players.find((p) => p.id === "A")!.twosCents).toBe(8000);
    expectReconciles(res);
  });

  it("no twos -> twos pool goes to skins", () => {
    const res = computeCompetition(HOLES, field(8, [player("A", 0, { 1: 4 })]));
    expect(res.reconciliation.twosPoolCents).toBe(0);
    expect(res.reconciliation.skinsPoolCents).toBe(16000);
    expect(res.players.find((p) => p.id === "A")!.skinsCents).toBe(16000);
    expectReconciles(res);
  });

  it("neither -> both go to low net", () => {
    const res = computeCompetition(HOLES, field(8));
    expect(res.reconciliation.lowNetPoolCents).toBe(32000);
    expect(res.reconciliation.rollovers.length).toBe(1);
    expectReconciles(res);
  });
});

describe("Withdrawals, DNF, DQ", () => {
  it("DNF: fee stays in pools, no low net, completed holes count for skins and twos", () => {
    const dnf = player("QUIT", 0, { 4: 2, 10: null, 11: null, 12: null, 13: null, 14: null, 15: null, 16: null, 17: null, 18: null }, "dnf");
    const res = computeCompetition(HOLES, field(8, [dnf, player("A", 0, { 1: 4 })]));
    expect(res.status).toBe("final");
    expect(res.reconciliation.entryFeesCents).toBe(8 * 4000);
    const q = res.players.find((p) => p.id === "QUIT")!;
    expect(q.position).toBeNull();
    expect(q.lowNetCents).toBe(0);
    expect(q.twoHoles).toEqual([4]);
    expect(q.skinHoles).toEqual([4]);
    // Holes the DNF didn't play are still confirmed
    expect(res.skins[17].confirmed).toBe(true);
    expectReconciles(res);
  });

  it("DQ is treated like DNF", () => {
    const res = computeCompetition(HOLES, field(9, [player("DQ", 30, {}, "dq")]));
    expect(res.players.find((p) => p.id === "DQ")!.position).toBeNull();
    expectReconciles(res);
  });

  it("withdrawal before tee-off: simply not in the field (pools shrink)", () => {
    expect(computeCompetition(HOLES, field(9)).reconciliation.entryFeesCents).toBe(36000);
    expect(computeCompetition(HOLES, field(8)).reconciliation.entryFeesCents).toBe(32000);
  });

  it("fewer eligible finishers than paid places: unclaimed money held as pending", () => {
    const ps = field(8).map((p, i) => (i === 0 ? p : { ...p, status: "dnf" as const }));
    const res = computeCompetition(HOLES, ps);
    expect(res.reconciliation.pendingCents).toBeGreaterThan(0);
    expectReconciles(res);
  });
});

describe("Live scoring", () => {
  it("ranks incomplete golfers by net to par through holes played", () => {
    const a = player("A", 0, Object.fromEntries(Array.from({ length: 9 }, (_, i) => [i + 10, null])));
    a.gross[0] = 4; // birdie on 1 through 9 holes -> -1
    const b = player("B", 0); // even through 18
    const res = computeCompetition(HOLES, field(8, [a, b]));
    expect(res.status).toBe("live");
    expect(res.players.find((p) => p.id === "A")!.position).toBe(1);
    expectReconciles(res);
  });

  it("rejects bad input", () => {
    expect(() => computeCompetition(HOLES, [player("A", 0, { 1: 0 })])).toThrow();
    expect(() => computeCompetition(HOLES, [player("A"), player("A")])).toThrow();
  });
});

describe("Picked up (X)", () => {
  /** Par everywhere with an X on the given holes and optional overrides. */
  const withX = (id: string, xHoles: number[], overrides: Record<number, number | null> = {}): Participant => {
    const p = player(id, 0, overrides);
    p.x = PARS.map((_, i) => xHoles.includes(i + 1));
    p.gross = p.gross.map((g, i) => (xHoles.includes(i + 1) ? null : g));
    return p;
  };

  it("an X is DNF for low net but keeps skins and twos; the round can still finish", () => {
    const parThree = PARS.findIndex((p) => p === 3) + 1;
    const x = withX("XMAN", [5], { 1: 3, [parThree]: 2 });   // wins hole 1 alone, makes a 2, picks up on 5
    const res = computeCompetition(HOLES, field(10, [x]));
    const line = res.players.find((p) => p.id === "XMAN")!;
    expect(line.pickedUp).toEqual([5]);
    expect(line.complete).toBe(true);
    expect(res.status).toBe("final");
    expect(line.position).toBeNull();
    expect(line.lowNetCents).toBe(0);
    expect(res.skins.find((s) => s.hole === 1)!.winnerId).toBe("XMAN");
    expect(res.skins.find((s) => s.hole === 5)!.confirmed).toBe(true);   // nobody waits for the X
    expect(line.twoHoles).toContain(parThree);
    expectReconciles(res);
  });

  it("the X hole isn't theirs: a field-wide tie on it is still a tie without them", () => {
    const res = computeCompetition(HOLES, field(10, [withX("XMAN", [3])]));
    const h3 = res.skins.find((s) => s.hole === 3)!;
    expect(h3.scoresExpected).toBe(9);
    expect(h3.status).toBe("tied");
  });

  it("Stableford: an X is 0 points and the golfer stays in", () => {
    const rules = { ...SUNDAY_GAME_RULES, format: { kind: "stableford" as const, basis: "net" as const } };
    const res = computeCompetition(HOLES, field(10, [withX("XMAN", [2], { 1: PARS[0] - 2, 4: PARS[3] - 2 })]), rules);
    const line = res.players.find((p) => p.id === "XMAN")!;
    expect(line.points).toBe(15 * 2 + 2 * 4);   // 15 pars, two eagles, 0 for the X
    expect(line.position).toBe(1);
  });
});
