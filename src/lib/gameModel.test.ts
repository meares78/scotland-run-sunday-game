import { describe, expect, it } from "vitest";
import { SCOTLAND_RUN_HOLES } from "@/engine/scotlandRun";
import { SUNDAY_GAME_RULES } from "@/engine/competition";
import { bettableGolfers, buildSnapshot, competingField, competitionInput, isPlayingDay, playingHandicapFor, defaultTeeFor, groupSizes, liveCompetition, phase, playingOrder, type GameDay, type Golfer, type Tee } from "./gameModel";

const tees: Tee[] = [
  { id: "w", name: "White", gender: "M", courseRating: 69.5, slope: 131, par: 71, label: "White" },
  { id: "bw", name: "Blue/White", gender: "M", courseRating: 70.3, slope: 133, par: 71, label: "Blue/White" },
  { id: "r", name: "Red", gender: "F", courseRating: 69.4, slope: 122, par: 71, label: "Red (W)" },
];
const golfer = (id: string, idx: number | null, tee: string | null = null): Golfer => ({
  id, first_name: id, last_name: "X", email: `${id}@x`, venmo_handle: null, handicap_index: idx, preferred_tee_name: tee,
});

function day(n: number, opts: Partial<GameDay> = {}): GameDay {
  const field = Array.from({ length: n }, (_, i) => ({ golfer: golfer(`g${i}`, i), status: "active" as const, ownGroup: false, groupNote: null }));
  const snapshots = Object.fromEntries(field.map((f, i) => [f.golfer.id, buildSnapshot(i, tees[0], SCOTLAND_RUN_HOLES)]));
  const cards = Object.fromEntries(field.map((f, i) => [f.golfer.id, {
    id: `c${i}`, group_id: "grp", status: "submitted" as const, signedAt: "2026-11-29T17:00:00Z", signedBy: f.golfer.id, disputeNote: null,
    scores: SCOTLAND_RUN_HOLES.map((h) => ({ gross: h.par + (i % 3), version: 1 })),
  }]));
  return {
    game: { id: "game", game_date: "2026-11-29", state: "groups_published", is_demo: true, registration_closes_at: "", finalized_at: null, format: "sunday_game", seriesShort: "Sunday", formatKey: "sunday-game", formatName: "Sunday Game", formatChosen: false, dayOfWeek: 0, holeOptions: [], holeChoices: {} },
    userId: "g0", isAdmin: true, canManage: true, organizer: null, rules: SUNDAY_GAME_RULES,
    holes: SCOTLAND_RUN_HOLES, tees, registered: [], field, snapshots, groups: [], cards, official: null, payments: {}, canSeeAll: true, outside: [], ...opts,
  };
}

describe("groupSizes", () => {
  it("makes foursomes, using threesomes where needed", () => {
    expect(groupSizes(4)).toEqual([4]);
    expect(groupSizes(8)).toEqual([4, 4]);
    expect(groupSizes(9)).toEqual([3, 3, 3]);
    expect(groupSizes(10)).toEqual([4, 3, 3]);
    expect(groupSizes(13)).toEqual([4, 3, 3, 3]);
    expect(groupSizes(3)).toEqual([3]);
    expect(groupSizes(5)).toEqual([3, 2]);
    expect(groupSizes(0)).toEqual([]);
    for (let n = 1; n <= 40; n++) {
      const s = groupSizes(n);
      expect(s.reduce((a, b) => a + b, 0)).toBe(n);
      if (n >= 6) expect(Math.min(...s)).toBeGreaterThanOrEqual(3); // 5 can only be 3 + 2
      expect(Math.max(...s)).toBeLessThanOrEqual(4);
    }
  });
});

describe("playingOrder", () => {
  it("wraps from the starting hole", () => {
    expect(playingOrder(1).slice(0, 3)).toEqual([1, 2, 3]);
    expect(playingOrder(10)).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });
});

describe("handicap snapshot", () => {
  it("freezes course and playing handicap with signed strokes", () => {
    const s = buildSnapshot(-2.5, tees[1], SCOTLAND_RUN_HOLES); // +2.5 index on Blue/White
    // -2.5 x 133/113 + (70.3 - 71) = -3.64 -> +4 Playing Handicap, giving a stroke back on the 4 easiest holes
    expect(s.playing_handicap).toBe(-4);
    expect(s.strokes.filter((x) => x === -1)).toHaveLength(4);
    expect(s.strokes[3]).toBe(-1); // hole 4 is stroke index 18
  });
});

describe("defaultTeeFor", () => {
  it("uses the profile preference, else the fallback", () => {
    expect(defaultTeeFor(golfer("a", 5, "Blue/White"), tees, "w")).toBe("bw");
    expect(defaultTeeFor(golfer("a", 5, "Red (W)"), tees, "w")).toBe("r");
    expect(defaultTeeFor(golfer("a", 5, null), tees, "w")).toBe("w");
  });
});

describe("game day -> engine", () => {
  it("leaves out withdrawn golfers and keeps DNF golfers' holes", () => {
    const d = day(9);
    d.field[0].status = "withdrawn";
    d.field[1].status = "dnf";
    const input = competitionInput(d);
    expect(input.map((p) => p.id)).not.toContain("g0");
    expect(input.find((p) => p.id === "g1")?.status).toBe("dnf");
    expect(input).toHaveLength(8);
  });

  it("produces balanced money for a finished field", () => {
    const r = liveCompetition(day(9))!;
    expect(r.status).toBe("final");
    expect(r.reconciliation.balanced).toBe(true);
    expect(r.reconciliation.entryFeesCents).toBe(9 * 4000);
  });

  it("knows the phase", () => {
    expect(phase(day(9))).toBe("review");
    const unsigned = day(9);
    unsigned.cards.g4.signedAt = null;
    expect(phase(unsigned)).toBe("signing"); // all submitted, one signature missing
    unsigned.field[4].status = "dnf";
    expect(phase(unsigned)).toBe("review"); // DNF golfers don't need to sign
    const d = day(9);
    d.cards.g3.status = "in_progress";
    expect(phase(d)).toBe("playing");
    expect(phase(day(9, { game: { ...d.game, state: "registration_closed" } }))).toBe("setup");
    expect(phase(day(9, { game: { ...d.game, state: "finalized" } }))).toBe("final");
  });
});

describe("golfers playing outside the game", () => {
  const out = { ...golfer("o1", 12), roundId: "r1", teeId: tees[0].id, playingHandicap: 13, strokes: [], scores: [] };
  it("can be bet on, tagged, but never join the field", () => {
    const d = day(2, { registered: [{ ...golfer("g0", 0), ownGroup: false, groupNote: null }], outside: [out] });
    expect(bettableGolfers(d).map((g) => [g.id, g.outside])).toEqual([["g0", false], ["o1", true]]);
    expect(isPlayingDay(d, "o1")).toBe(true);
    expect(competingField(d).some((f) => f.golfer.id === "o1")).toBe(false);
    expect(playingHandicapFor(d, "o1")).toEqual({ ph: 13, estimate: false });
  });
});
