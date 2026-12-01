/**
 * Nassau bets between two golfers: three match-play matches (front 9, back 9, overall 18) plus gross birdies.
 *
 * - Each hole is won by the lower score (net in a net bet), or halved. A match is won by whoever wins more
 *   holes; level after the last hole is a push (all square).
 * - Net bet: the higher handicap receives the full difference in playing handicaps on the hardest holes
 *   (stroke index), e.g. 6 vs 14 -> 8 shots on SI 1-8 (2 a hole past 18).
 * - A match ends early once one golfer is up by more holes than are left ("3&2").
 * - If a card stops before a match is decided (missing holes), that match has no result (void).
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
  /** Holes won by each golfer and halved, up to the point the match was decided. */
  decidedOnHole: number | null;
  aHoles: number;
  bHoles: number;
  halved: number;
  /** Match-play score: "3&2", "2 up", "1 up", "AS", or "—" when void. */
  label: string;
  outcome: SegmentOutcome;
  cents: number; // + A wins, - B wins
}
/** One hole of the bet, for the hole-by-hole card. */
export interface BetHole {
  number: number;
  par: number;
  strokeIndex: number;
  aGross: number | null;
  bGross: number | null;
  aStrokes: number;          // strokes received on this hole (net bets)
  bStrokes: number;
  winner: "a" | "b" | "halve" | null;  // null = a score is missing
  /** Match standing after this hole (+ = A up), or null once that match was already decided / void. */
  nineLead: number | null;   // the front-9 match on holes 1-9, the back-9 match on 10-18
  overallLead: number | null;
}
export interface NassauResult {
  strokes: { receiver: "a" | "b" | null; count: number; perHole: number[] };
  holes: BetHole[];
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

  /** Play one match over the given holes, in hole order. */
  const match = (name: SegmentResult["name"], idx: number[], amountCents: number): SegmentResult => {
    let aHoles = 0, bHoles = 0, halved = 0;
    for (let k = 0; k < idx.length; k++) {
      const as = score("a", idx[k]), bs = score("b", idx[k]);
      // A card stopped before the match was decided (decided matches return below as soon as they're out of reach).
      if (as == null || bs == null) return { name, amountCents, aHoles, bHoles, halved, decidedOnHole: null, label: "—", outcome: "void", cents: 0 };
      if (as < bs) aHoles++; else if (bs < as) bHoles++; else halved++;
      const nowLead = aHoles - bHoles, nowLeft = idx.length - k - 1;
      if (Math.abs(nowLead) > nowLeft) {
        const label = nowLeft === 0 ? `${Math.abs(nowLead)} up` : `${Math.abs(nowLead)}&${nowLeft}`;
        const outcome = nowLead > 0 ? "a" : "b";
        return { name, amountCents, aHoles, bHoles, halved, decidedOnHole: holes[idx[k]].number, label, outcome, cents: outcome === "a" ? amountCents : -amountCents };
      }
    }
    const lead = aHoles - bHoles;
    const last = idx.length ? holes[idx[idx.length - 1]].number : null;
    if (lead === 0) return { name, amountCents, aHoles, bHoles, halved, decidedOnHole: last, label: "AS", outcome: "push", cents: 0 };
    const outcome = lead > 0 ? "a" : "b";
    return { name, amountCents, aHoles, bHoles, halved, decidedOnHole: last, label: `${Math.abs(lead)} up`, outcome, cents: outcome === "a" ? amountCents : -amountCents };
  };

  const order = holes.map((_, i) => i).sort((x, y) => holes[x].number - holes[y].number);
  const front = order.filter((i) => holes[i].number <= 9);
  const back = order.filter((i) => holes[i].number >= 10);
  const segments = [
    match("Front", front, terms.frontCents),
    match("Back", back, terms.backCents),
    match("Overall", order, terms.overallCents),
  ];
  // hole-by-hole card with running match standings
  const winnerOf = (i: number): BetHole["winner"] => {
    const as = score("a", i), bs = score("b", i);
    if (as == null || bs == null) return null;
    return as < bs ? "a" : bs < as ? "b" : "halve";
  };
  const running = (idx: number[], seg: SegmentResult) => {
    const out = new Map<number, number | null>();
    let lead = 0, live = seg.outcome !== "void";
    for (const i of idx) {
      const w = winnerOf(i);
      if (!live || w == null) { out.set(i, null); live = live && w != null; continue; }
      lead += w === "a" ? 1 : w === "b" ? -1 : 0;
      out.set(i, lead);
      if (seg.decidedOnHole === holes[i].number) live = false;
    }
    return out;
  };
  const nineLead = new Map([...running(front, segments[0]), ...running(back, segments[1])]);
  const overallLead = running(order, segments[2]);
  const betHoles: BetHole[] = order.map((i) => ({
    number: holes[i].number, par: holes[i].par, strokeIndex: holes[i].strokeIndex,
    aGross: a.gross[i] ?? null, bGross: b.gross[i] ?? null,
    aStrokes: receiver === "a" ? perHole[i] : 0, bStrokes: receiver === "b" ? perHole[i] : 0,
    winner: winnerOf(i), nineLead: nineLead.get(i) ?? null, overallLead: overallLead.get(i) ?? null,
  }));

  const ab = holes.reduce((s, h, i) => s + birdiesOn(a.gross[i], h.par), 0);
  const bb = holes.reduce((s, h, i) => s + birdiesOn(b.gross[i], h.par), 0);
  const birdieCents = (ab - bb) * terms.birdieCents;
  return {
    strokes: { receiver, count: receiver ? diff : 0, perHole },
    holes: betHoles,
    segments,
    birdies: { a: ab, b: bb, cents: birdieCents },
    totalCents: segments.reduce((s, x) => s + x.cents, 0) + birdieCents,
    complete: segments.every((s) => s.outcome !== "void"),
  };
}
