import { describe, expect, it } from "vitest";
import { computeCompetition } from "./competition";
import { settleBetterBall, settleNassau, type NassauHole, type NassauTerms } from "./nassau";
import { buildSnapshot, strokeIndexesFor, type Tee } from "../lib/gameModel";

// Sakima Country Club: one row of hole handicaps per set of tees
const PAR = [5, 4, 3, 4, 4, 4, 4, 3, 5, 5, 4, 3, 4, 4, 4, 4, 3, 5];
const RED_WHITE = [11, 3, 7, 5, 9, 1, 17, 15, 13, 12, 2, 8, 6, 16, 4, 18, 14, 10];
const GREEN = [3, 15, 9, 5, 13, 7, 17, 11, 1, 4, 14, 10, 6, 16, 8, 18, 12, 2];
const holes = PAR.map((par, i) => ({ number: i + 1, par, strokeIndex: RED_WHITE[i] }));
const nHoles: NassauHole[] = holes;
const parCard = PAR.map((p) => p as number | null);
const on = (si: number[], n: number) => si.map((x) => (x <= n ? 1 : 0));
const terms: NassauTerms = { kind: "net", frontCents: 500, backCents: 500, overallCents: 1000, birdieCents: 0 };

describe("per-tee hole handicaps", () => {
  it("a golfer gets strokes by their own tees' row", () => {
    const r = computeCompetition(holes, [
      { id: "g", name: "Green", status: "active", playingHandicap: 4, gross: parCard, strokeIndexes: GREEN },
      { id: "w", name: "White", status: "active", playingHandicap: 4, gross: parCard },
    ]);
    expect(r.players.find((p) => p.id === "g")!.strokes).toEqual(on(GREEN, 4));
    expect(r.players.find((p) => p.id === "w")!.strokes).toEqual(on(RED_WHITE, 4));
  });

  it("in a net match the golfer getting strokes takes them on their own tees' row", () => {
    const white = settleNassau(nHoles, terms, { gross: parCard, playingHandicap: 0, strokeIndexes: GREEN }, { gross: parCard, playingHandicap: 2 });
    expect(white.strokes).toEqual({ receiver: "b", count: 2, perHole: on(RED_WHITE, 2) });
    const green = settleNassau(nHoles, terms, { gross: parCard, playingHandicap: 0 }, { gross: parCard, playingHandicap: 2, strokeIndexes: GREEN });
    expect(green.strokes).toEqual({ receiver: "b", count: 2, perHole: on(GREEN, 2) });
  });

  it("better ball gives each player strokes on their own row", () => {
    const r = settleBetterBall(nHoles, terms,
      [{ gross: parCard, playingHandicap: 0 }, { gross: parCard, playingHandicap: 2, strokeIndexes: GREEN }],
      [{ gross: parCard, playingHandicap: 0 }, { gross: parCard, playingHandicap: 0 }]);
    expect(r.holes.map((h) => h.strokes[1])).toEqual(on(GREEN, 2));
    expect(r.holes.map((h) => h.strokes[0])).toEqual(Array(18).fill(0));
  });

  it("the handicap snapshot uses the tee's row, else the course's", () => {
    const green: Tee = { id: "t", name: "Green", gender: "M", courseRating: 67.0, slope: 115, par: 72, label: "Green", strokeIndexes: GREEN };
    expect(strokeIndexesFor(green, holes)).toEqual(GREEN);
    expect(strokeIndexesFor({ ...green, strokeIndexes: null }, holes)).toEqual(RED_WHITE);
    const s = buildSnapshot(10, green, holes);
    expect(s.strokes).toEqual(on(GREEN, s.playing_handicap));
  });
});
