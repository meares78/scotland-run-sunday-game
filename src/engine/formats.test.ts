import { describe, expect, it } from "vitest";
import { computeCompetition, stablefordPoints, SUNDAY_GAME_RULES, type CompetitionResult, type Participant, type RuleSet } from "./competition";
import { SCOTLAND_RUN_HOLES as HOLES } from "./scotlandRun";

const PARS = HOLES.map((h) => h.par);
const player = (id: string, ph = 0, overrides: Record<number, number | null> = {}, status: Participant["status"] = "active", team?: string): Participant => ({
  id, name: id, status, playingHandicap: ph, team,
  gross: PARS.map((p, i) => (i + 1 in overrides ? overrides[i + 1] : p)) as (number | null)[],
});
const rules = (r: Partial<RuleSet>): RuleSet => ({ ...SUNDAY_GAME_RULES, ...r });
const balanced = (res: CompetitionResult) => {
  const rec = res.reconciliation;
  expect(rec.balanced).toBe(true);
  expect(res.players.reduce((s, p) => s + p.totalWinningsCents, 0)).toBe(rec.paidOutCents);
  res.players.forEach((p) => expect(p.totalWinningsCents % 100).toBe(0));
};
const par3 = PARS.findIndex((p) => p === 3) + 1, par5 = PARS.findIndex((p) => p === 5) + 1, par4 = PARS.findIndex((p) => p === 4) + 1;

describe("optional pots", () => {
  it("low net + skins, no twos: a 2 wins nothing, entry is $30", () => {
    const f = [player("A", 0, { [par3]: 2 }), ...Array.from({ length: 7 }, (_, i) => player(`P${i}`))];
    const res = computeCompetition(HOLES, f, rules({ feeTwosCents: 0 }));
    expect(res.twos).toEqual([]);
    expect(res.pots).toEqual({ skins: true, twos: false, lowGross: false });
    expect(res.players[0].entryFeeCents).toBe(3000);
    expect(res.players.find((p) => p.id === "A")!.skinsCents).toBe(8000);   // the 2 is a unique low: wins the only skin
    balanced(res);
  });
  it("no skins won and no twos pot: skins roll into low net", () => {
    const f = Array.from({ length: 8 }, (_, i) => player(`P${i}`));
    const res = computeCompetition(HOLES, f, rules({ feeTwosCents: 0 }));
    expect(res.reconciliation.lowNetPoolCents).toBe(8 * 3000);
    expect(res.reconciliation.rollovers).toEqual(["No skins won: skins pool added to low net."]);
    balanced(res);
  });
  it("no skins pot at all: nothing about skins is shown", () => {
    const res = computeCompetition(HOLES, Array.from({ length: 8 }, (_, i) => player(`P${i}`)), rules({ feeSkinsCents: 0, feeTwosCents: 0 }));
    expect(res.skins).toEqual([]);
    expect(res.reconciliation.rollovers).toEqual([]);
    balanced(res);
  });
});

describe("Stableford", () => {
  it("scores 5/4/3/2/1/0 by score to par", () => {
    expect([-4, -3, -2, -1, 0, 1, 2, 3].map(stablefordPoints)).toEqual([5, 5, 4, 3, 2, 1, 0, 0]);
  });
  it("gross: most points wins; par everywhere is 36 points", () => {
    const f = [player("Ace", 0, { [par5]: PARS[par5 - 1] - 2, [par4]: PARS[par4 - 1] + 2 }), player("Even"), ...Array.from({ length: 6 }, (_, i) => player(`B${i}`, 0, { 1: PARS[0] + 1 }))];
    const res = computeCompetition(HOLES, f, rules({ format: { kind: "stableford", basis: "gross" }, feeSkinsCents: 0, feeTwosCents: 0 }));
    const by = (id: string) => res.players.find((p) => p.id === id)!;
    expect(by("Even").points).toBe(36);
    expect(by("Ace").points).toBe(36 + 2 - 2);   // eagle +2, double bogey -2
    expect(by("B0").points).toBe(35);
    // Ace and Even tie for 1st on 36, splitting 1st + 2nd
    expect(by("Ace").position).toBe(1);
    expect(by("Even").tied).toBe(true);
    expect(by("Ace").lowNetCents + by("Even").lowNetCents).toBe(res.positionPayoutsCents[0] + res.positionPayoutsCents[1]);
    balanced(res);
  });
  it("net uses strokes: a 10 handicap's bogeys on stroke holes are net pars", () => {
    const tenStrokeHoles = HOLES.filter((h) => h.strokeIndex <= 10).map((h) => h.number);
    const bogeys = Object.fromEntries(tenStrokeHoles.map((n) => [n, PARS[n - 1] + 1]));
    const f = [player("Ten", 10, bogeys), ...Array.from({ length: 7 }, (_, i) => player(`S${i}`))];
    const net = computeCompetition(HOLES, f, rules({ format: { kind: "stableford", basis: "net" } }));
    const gross = computeCompetition(HOLES, f, rules({ format: { kind: "stableford", basis: "gross" } }));
    expect(net.players.find((p) => p.id === "Ten")!.points).toBe(36);
    expect(gross.players.find((p) => p.id === "Ten")!.points).toBe(26);
    balanced(net);
  });
});

describe("better ball", () => {
  const two = { kind: "better_ball", teamSize: 2, ballsCount: 1, basis: "gross" } as const;
  it("2-man: best ball per hole; teams paid by share of teams, split between partners", () => {
    // 8 golfers = 4 teams; team AB gets a birdie on every par 5 from one or the other
    const p5 = HOLES.filter((h) => h.par === 5).map((h) => h.number);
    const f = [
      player("A", 0, { [p5[0]]: 4 }, "active", "t1"), player("B", 0, { [p5[1]]: 4 }, "active", "t1"),
      player("C", 0, {}, "active", "t2"), player("D", 0, { 1: PARS[0] + 1 }, "active", "t2"),
      player("E", 0, { 1: PARS[0] + 1 }, "active", "t3"), player("F", 0, { 1: PARS[0] + 1 }, "active", "t3"),
      player("G", 0, { 1: PARS[0] + 2 }, "active", "t4"), player("H", 0, { 1: PARS[0] + 2 }, "active", "t4"),
    ];
    const res = computeCompetition(HOLES, f, rules({ format: two, feeSkinsCents: 0, feeTwosCents: 0 }));
    expect(res.teams).toHaveLength(4);
    const t1 = res.teams!.find((t) => t.id === "t1")!;
    expect(t1.toPar).toBe(-2);
    expect(t1.position).toBe(1);
    expect(res.paidPositions).toBe(1);                         // 25% of 4 teams
    expect(t1.cents).toBe(8 * 2000);                            // whole pot to the winning team
    expect(res.players.find((p) => p.id === "A")!.lowNetCents).toBe(8000);
    expect(res.players.find((p) => p.id === "B")!.lowNetCents).toBe(8000);
    expect(res.teams!.find((t) => t.id === "t3")!.toPar).toBe(1);   // both bogeyed hole 1
    balanced(res);
  });
  it("a partner's X: the other ball counts; both X on a hole and the team can't finish", () => {
    const xOn = (pp: ReturnType<typeof player>, holes: number[]) => ({ ...pp, x: PARS.map((_, i) => holes.includes(i + 1)), gross: pp.gross.map((g, i) => (holes.includes(i + 1) ? null : g)) });
    const f = [
      xOn(player("A", 0, {}, "active", "t1"), [3]), player("B", 0, { 3: PARS[2] - 1 }, "active", "t1"),   // A picks up, B birdies
      xOn(player("C", 0, {}, "active", "t2"), [7]), xOn(player("D", 0, {}, "active", "t2"), [7]),         // both pick up on 7
      player("E", 0, {}, "active", "t3"), player("F", 0, {}, "active", "t3"),
      player("G", 0, {}, "active", "t4"), player("H", 0, {}, "active", "t4"),
    ];
    const res = computeCompetition(HOLES, f, rules({ format: two, feeSkinsCents: 0, feeTwosCents: 0 }));
    expect(res.status).toBe("final");
    const t1 = res.teams!.find((t) => t.id === "t1")!, t2 = res.teams!.find((t) => t.id === "t2")!;
    expect(t1.toPar).toBe(-1);
    expect(t1.position).toBe(1);
    expect(t2.complete).toBe(false);
    expect(t2.position).toBeNull();
    balanced(res);
  });
  it("4-man, 2 balls count: sum of the two best each hole", () => {
    const four = { kind: "better_ball", teamSize: 4, ballsCount: 2, basis: "gross" } as const;
    const f = [
      ...["A", "B", "C", "D"].map((id, k) => player(id, 0, k === 0 ? { 1: PARS[0] - 1 } : {}, "active", "g1")),
      ...["E", "F", "G", "H"].map((id) => player(id, 0, {}, "active", "g2")),
    ];
    const res = computeCompetition(HOLES, f, rules({ format: four, minPlayers: 8 }));
    const g1 = res.teams!.find((t) => t.id === "g1")!;
    expect(g1.holeScores[0]).toBe(PARS[0] - 1 + PARS[0]);
    expect(g1.toPar).toBe(-1);
    expect(g1.position).toBe(1);
    balanced(res);
  });
  it("net better ball uses each golfer's strokes", () => {
    const four = { kind: "better_ball", teamSize: 4, ballsCount: 1, basis: "net" } as const;
    const si1 = HOLES.find((h) => h.strokeIndex === 1)!.number;
    const f = [
      player("A", 1, { [si1]: PARS[si1 - 1] }, "active", "g1"), ...["B", "C", "D"].map((id) => player(id, 0, {}, "active", "g1")),
      ...["E", "F", "G", "H"].map((id) => player(id, 0, {}, "active", "g2")),
    ];
    const res = computeCompetition(HOLES, f, rules({ format: four }));
    expect(res.teams!.find((t) => t.id === "g1")!.toPar).toBe(-1);   // A's par on his stroke hole is a net birdie
  });
  it("a team short of the balls that count can't finish (no payout)", () => {
    const four = { kind: "better_ball", teamSize: 4, ballsCount: 3, basis: "gross" } as const;
    const f = [
      player("A", 0, {}, "active", "g1"), player("B", 0, {}, "active", "g1"),
      ...["C", "D", "E", "F", "G", "H"].map((id) => player(id, 0, { 1: PARS[0] + 1 }, "active", id < "F" ? "g2" : "g3")),
    ];
    const res = computeCompetition(HOLES, f, rules({ format: four }));
    const g1 = res.teams!.find((t) => t.id === "g1")!;
    expect(g1.complete).toBe(false);
    expect(g1.cents).toBe(0);
    balanced(res);
  });
  it("a DQ'd golfer's scores don't count for the team", () => {
    const f = [
      player("A", 0, { 1: 1 }, "dq", "t1"), player("B", 0, {}, "active", "t1"),
      ...["C", "D", "E", "F", "G", "H"].map((id, k) => player(id, 0, {}, "active", `t${2 + Math.floor(k / 2)}`)),
    ];
    const res = computeCompetition(HOLES, f, rules({ format: two }));
    expect(res.teams!.find((t) => t.id === "t1")!.toPar).toBe(0);
  });
});

describe("low net + low gross", () => {
  it("nobody is paid in both: they keep the bigger payout, the next golfer gets the other", () => {
    // Scratch shoots -3 gross (wins low gross) and is also 1st low net; 12 golfers, 3 places each pot
    const f = [
      player("Scratch", 0, { 1: PARS[0] - 1, 2: PARS[1] - 1, 3: PARS[2] - 1 }),
      player("Net", 18, Object.fromEntries(HOLES.map((h) => [h.number, h.par + 1]))),   // gross +18, net 0
      player("Second", 0, { 1: PARS[0] - 1 }),
      ...Array.from({ length: 9 }, (_, i) => player(`P${i}`, 0, { 5: PARS[4] + 1 + (i % 3) })),
    ];
    const res = computeCompetition(HOLES, f, rules({ feeLowGrossCents: 1000 }));
    const by = (id: string) => res.players.find((p) => p.id === id)!;
    expect(res.pots!.lowGross).toBe(true);
    // Scratch is 1st in both; 1st low net ($120) pays more than 1st low gross ($60), so he keeps low net
    expect(by("Scratch").position).toBe(1);
    expect(by("Scratch").lowNetCents).toBe(res.positionPayoutsCents[0]);
    expect(by("Scratch").lowGrossPosition).toBe(1);            // still shown as 1st low gross…
    expect(by("Scratch").lowGrossCents).toBe(0);               // …but that money goes to the next gross finisher
    // Second is 2nd low net ($72) and 1st low gross among the rest ($60): keeps low net too, so the gross
    // money cascades to the three golfers tied at +1, who split all three gross places
    expect(by("Second").lowNetCents).toBe(res.positionPayoutsCents[1]);
    expect(by("Second").lowGrossCents).toBe(0);
    expect(["P0", "P3", "P6"].map((id) => by(id).lowGrossCents)).toEqual([4000, 4000, 4000]);
    expect(res.players.filter((p) => p.lowNetCents > 0 && (p.lowGrossCents ?? 0) > 0)).toEqual([]);
    expect(res.reconciliation.entryFeesCents).toBe(12 * 5000);
    balanced(res);
  });
  it("keeps the bigger of the two", () => {
    // low net pot ($20) is bigger than low gross ($5): a golfer 1st in both keeps low net
    const f = [player("Best", 0, { 1: PARS[0] - 2 }), ...Array.from({ length: 7 }, (_, i) => player(`P${i}`, 0, { 2: PARS[1] + 1 + (i % 2) }))];
    const res = computeCompetition(HOLES, f, rules({ feeLowGrossCents: 500 }));
    const best = res.players.find((p) => p.id === "Best")!;
    expect(best.lowNetCents).toBe(res.positionPayoutsCents[0]);
    expect(best.lowGrossCents).toBe(0);
    balanced(res);
  });
});
