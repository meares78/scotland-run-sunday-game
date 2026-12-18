import { describe, expect, it } from "vitest";
import { buildSeason } from "./season";
import type { CompetitionResult, PlayerLine } from "./competition";

const line = (id: string, o: Partial<PlayerLine>): PlayerLine => ({
  id, name: id.toUpperCase(), status: "active", playingHandicap: 10, strokes: [], net: [], holesPlayed: 18, complete: true,
  grossTotal: 82, netTotal: 72, grossToPar: 10, netToPar: 0, position: null, tied: false, lowNetCents: 0, skinHoles: [], skinsCents: 0,
  twoHoles: [], twosCents: 0, totalWinningsCents: 0, entryFeeCents: 2000, netResultCents: -2000, ...o,
});
const game = (players: PlayerLine[]) => ({ result: { players } as unknown as CompetitionResult });

describe("season leaderboard", () => {
  const g1 = game([
    line("al", { position: 1, netToPar: -3, totalWinningsCents: 6000, netResultCents: 4000, skinHoles: [4] }),
    line("bo", { position: 2, netToPar: -1, totalWinningsCents: 3000, netResultCents: 1000, twoHoles: [8] }),
    line("cy", { position: 3, netToPar: 2 }),
  ]);
  const g2 = game([
    line("bo", { position: 1, netToPar: -4, totalWinningsCents: 5000, netResultCents: 3000 }),
    line("cy", { position: 2, netToPar: 0, totalWinningsCents: 1000, netResultCents: -1000, skinHoles: [2, 11] }),
    line("dee", { status: "dnf", complete: false, holesPlayed: 9 }),
  ]);
  const rows = buildSeason([g1, g2]);

  it("ranks by total winnings across the season", () => {
    expect(rows.map((r) => [r.id, r.rank, r.winningsCents])).toEqual([["bo", 1, 8000], ["al", 2, 6000], ["cy", 3, 1000], ["dee", 4, 0]]);
  });
  it("leaves guests out before ranking, so no place is skipped", () => {
    expect(buildSeason([g1, g2], "winnings", new Set(["al"])).map((r) => [r.id, r.rank])).toEqual([["bo", 1], ["cy", 2], ["dee", 3]]);
  });
  it("adds up rounds, wins, top-3s, skins, twos, entry fees and net", () => {
    expect(rows[0]).toMatchObject({ rounds: 2, wins: 1, top3: 2, twos: 1, entryCents: 4000, netCents: 4000, avgNetToPar: -2.5, bestNetToPar: -4 });
    expect(rows.find((r) => r.id === "cy")).toMatchObject({ rounds: 2, skins: 2, wins: 0, top3: 2, avgNetToPar: 1, netCents: -3000 });
  });
  it("a DNF pays the entry but doesn't count as a finished round", () => {
    expect(rows.find((r) => r.id === "dee")).toMatchObject({ rounds: 0, entryCents: 2000, netCents: -2000, avgNetToPar: null });
  });
  it("a round with an X keeps its skins but isn't a finished round", () => {
    const rs = buildSeason([game([line("ed", { pickedUp: [7], netToPar: -9, skinHoles: [3] })])]);
    expect(rs[0]).toMatchObject({ rounds: 0, skins: 1, avgNetToPar: null });
  });
  it("equal totals share a rank", () => {
    const t = buildSeason([game([line("x", { totalWinningsCents: 1000, netResultCents: -1000 }), line("y", { totalWinningsCents: 1000, netResultCents: -1000 })])]);
    expect(t.map((r) => [r.rank, r.tied])).toEqual([[1, true], [1, true]]);
  });
  it("can rank by net after entry fees instead", () => {
    const n = buildSeason([g1, g2], "net");
    expect(n[0].id).toBe("bo");
    expect(n[n.length - 1].id).toBe("cy");
  });
});
