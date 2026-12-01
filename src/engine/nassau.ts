/**
 * Nassau bets between two golfers: front 9, back 9, overall 18, plus gross birdies.
 *
 * - Gross bet: lower gross total wins each segment.
 * - Net bet: the higher handicap receives the full difference in playing handicaps,
 *   on the hardest holes (stroke index), e.g. 6 vs 14 -> 8 shots on SI 1-8.
 * - A tied segment is a push. A segment with a missing hole for either golfer is void (no money).
 * - Birdies are always gross: every birdie pays the birdie amount (eagle = 2, albatross = 3).
 *
 * Amounts are in cents. Results are from golfer A's point of view (positive = A wins).
 */
import { strokeAllocation } from "./handicap";

export type BetKind = "gross" | "net";
export interface NassauTerms { kind: BetKind; frontCents: number; backCents: number; overallCents: number; birdieCents: number }
export interface NassauHole { number: number; par: number; strokeIndex: number }
export interface NassauGolfer { gross: (number | null)[]; playingHandicap: number }

export type SegmentOutcome = "a" | "b" | "push" | "void";
export interface SegmentResult {
  name: "Front" | "Back" | "Overall";
  amountCents: number;
  aScore: number | null;
  bScore: number | null;
  outcome: SegmentOutcome;
  cents: number;            // + A wins, - B wins
}
export interface NassauResult {
  /** Who receives strokes in a net bet, and how many. */
  strokes: { receiver: "a" | "b" | null; count: number; perHole: number[] };
  segments: SegmentResult[];
  birdies: { a: number; b: number; cents: number };
  totalCents: number;
  complete: boolean;
}

export function birdiesOn(gross: number | null, par: number): number {
  return gross == null ? 0 : Math.max(0, par - gross);
}

export function settleNassau(holes: NassauHole[], terms: NassauTerms, a: NassauGolfer, b: NassauGolfer): NassauResult {
  const diff = Math.abs(a.playingHandicap - b.playingHandicap);
  const receiver: "a" | "b" | null = terms.kind === "net" && diff > 0 ? (a.playingHandicap > b.playingHandicap ? "a" : "b") : null;
  const perHole = receiver ? strokeAllocation(diff, holes.map((h) => h.strokeIndex)) : holes.map(() => 0);
  const score = (who: "a" | "b", i: number) => {
    const g = (who === "a" ? a : b).gross[i];
    if (g == null) return null;
    return receiver === who ? g - perHole[i] : g;
  };

  const segment = (name: SegmentResult["name"], idx: number[], amountCents: number): SegmentResult => {
    const as = idx.map((i) => score("a", i)), bs = idx.map((i) => score("b", i));
    if (as.some((x) => x == null) || bs.some((x) => x == null)) {
      return { name, amountCents, aScore: null, bScore: null, outcome: "void", cents: 0 };
    }
    const at = (as as number[]).reduce((s, x) => s + x, 0), bt = (bs as number[]).reduce((s, x) => s + x, 0);
    const outcome: SegmentOutcome = at < bt ? "a" : bt < at ? "b" : "push";
    return { name, amountCents, aScore: at, bScore: bt, outcome, cents: outcome === "a" ? amountCents : outcome === "b" ? -amountCents : 0 };
  };

  const all = holes.map((_, i) => i);
  const front = all.filter((i) => holes[i].number <= 9);
  const back = all.filter((i) => holes[i].number >= 10);
  const segments = [
    segment("Front", front, terms.frontCents),
    segment("Back", back, terms.backCents),
    segment("Overall", all, terms.overallCents),
  ];
  const ab = holes.reduce((s, h, i) => s + birdiesOn(a.gross[i], h.par), 0);
  const bb = holes.reduce((s, h, i) => s + birdiesOn(b.gross[i], h.par), 0);
  const birdieCents = (ab - bb) * terms.birdieCents;
  return {
    strokes: { receiver, count: receiver ? diff : 0, perHole },
    segments,
    birdies: { a: ab, b: bb, cents: birdieCents },
    totalCents: segments.reduce((s, x) => s + x.cents, 0) + birdieCents,
    complete: segments.every((s) => s.outcome !== "void"),
  };
}
