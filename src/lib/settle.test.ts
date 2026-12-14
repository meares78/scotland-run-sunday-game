import { describe, expect, it } from "vitest";
import { balancesFor, paymentsFor, type Payee, type SettleBet } from "./settle";

const P = (id: string): Payee => ({ id, first_name: id, last_name: "X" });
const [chris, gil, tim, ed, joey, dave] = ["chris", "gil", "tim", "ed", "joey", "dave"].map(P);
const bet = (id: string, a: Payee[], o: Payee[], total: number, date = "2026-12-13"): SettleBet =>
  ({ id, gameDate: date, proposer: a[0], proposerPartner: a[1] ?? null, opponent: o[0], opponentPartner: o[1] ?? null, result: { totalCents: total } });

describe("who pays whom", () => {
  it("1v1: the loser pays the winner", () => {
    expect(paymentsFor(bet("1", [chris], [gil], -500)).map((p) => [p.from.id, p.to.id, p.cents])).toEqual([["chris", "gil", 500]]);
  });
  it("2v2: each loser pays only their counterpart", () => {
    const p = paymentsFor(bet("2", [chris, ed], [gil, tim], -2600));
    expect(p.map((x) => [x.from.id, x.to.id, x.cents])).toEqual([["chris", "gil", 2600], ["ed", "tim", 2600]]);
  });
  it("square bets move no money", () => expect(paymentsFor(bet("3", [chris], [gil], 0))).toEqual([]));
  it("nets everything with one person into one line, and leaves out people you don't pay", () => {
    const bs = [bet("1", [chris], [gil], -500), bet("2", [chris, ed], [gil, tim], 50), bet("3", [chris, dave], [joey, tim], 1800), bet("4", [joey], [chris], 1500)];
    const b = balancesFor(bs, "chris");
    expect(b.map((x) => [x.person.id, x.cents, x.bets])).toEqual([["gil", -450, 2], ["joey", 300, 2]]);
    expect(b.some((x) => x.person.id === "tim" || x.person.id === "ed")).toBe(false);
  });
  it("leaves out people you end up square with", () => {
    expect(balancesFor([bet("1", [chris], [gil], 500), bet("2", [gil], [chris], 500)], "chris")).toEqual([]);
  });
  it("ignores test games and unsettled bets", () => {
    const bs = [{ ...bet("1", [chris], [gil], -500), isDemo: true }, { ...bet("2", [chris], [gil], 0), result: null }];
    expect(balancesFor(bs, "chris")).toEqual([]);
  });
});
