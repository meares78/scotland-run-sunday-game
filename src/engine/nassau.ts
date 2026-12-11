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
export interface NassauGolfer {
  gross: (number | null)[];
  playingHandicap: number;
  /** Hole handicaps for this golfer's tees, when their tees have their own row. Else the holes' row. */
  strokeIndexes?: number[] | null;
}
const siFor = (holes: NassauHole[], g: NassauGolfer) => (g.strokeIndexes?.length === holes.length ? g.strokeIndexes : holes.map((h) => h.strokeIndex));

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
  format: "single";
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

/** Match play over 18 holes from each side's per-hole score (lower wins; null = missing). */
function playNassau(holes: NassauHole[], terms: NassauTerms, score: (side: "a" | "b", i: number) => number | null) {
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
  return { order, segments, winnerOf, nineLead, overallLead };
}

export function settleNassau(holes: NassauHole[], terms: NassauTerms, a: NassauGolfer, b: NassauGolfer): NassauResult {
  const diff = Math.abs(a.playingHandicap - b.playingHandicap);
  const receiver: "a" | "b" | null = terms.kind === "net" && diff > 0 ? (a.playingHandicap > b.playingHandicap ? "a" : "b") : null;
  const perHole = receiver ? strokeAllocation(diff, siFor(holes, receiver === "a" ? a : b)) : holes.map(() => 0);
  const score = (who: "a" | "b", i: number) => {
    const g = (who === "a" ? a : b).gross[i];
    if (g == null) return null;
    return receiver === who ? g - perHole[i] : g;
  };
  const { order, segments, winnerOf, nineLead, overallLead } = playNassau(holes, terms, score);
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
    format: "single",
    strokes: { receiver, count: receiver ? diff : 0, perHole },
    holes: betHoles,
    segments,
    birdies: { a: ab, b: bb, cents: birdieCents },
    totalCents: segments.reduce((s, x) => s + x.cents, 0) + birdieCents,
    complete: segments.every((s) => s.outcome !== "void"),
  };
}

/** One hole of a 2v2 better-ball bet. Players are [A1, A2, B1, B2]. */
export interface TeamBetHole {
  number: number;
  par: number;
  strokeIndex: number;
  gross: (number | null)[];
  strokes: number[];
  /** Each side's ball for the hole (net in a net bet), and which players' scores counted. */
  aBall: number | null;
  bBall: number | null;
  counted: boolean[];
  winner: "a" | "b" | "halve" | null;
  nineLead: number | null;
  overallLead: number | null;
}
export interface BetterBallResult {
  format: "better_ball";
  /** Strokes each player gets, off the lowest playing handicap of the four. */
  strokes: { counts: number[] };
  holes: TeamBetHole[];
  segments: SegmentResult[];
  birdies: { a: number; b: number; cents: number };
  /** Per person, from side A's point of view: each A player wins (or each B player wins) this much. */
  totalCents: number;
  complete: boolean;
}

/**
 * 2v2 better ball: each hole, a side's score is the best score of its two players (net of strokes in a net bet).
 * Net strokes come off the low player of the four, on the hardest holes by stroke index. If one partner has no
 * score on a hole, the other partner's ball counts. Birdies: every gross birdie by either partner counts for the side.
 * Amounts are per person.
 */
export function settleBetterBall(holes: NassauHole[], terms: NassauTerms, a: [NassauGolfer, NassauGolfer], b: [NassauGolfer, NassauGolfer]): BetterBallResult {
  const players = [...a, ...b];
  const low = Math.min(...players.map((p) => p.playingHandicap));
  const counts = players.map((p) => (terms.kind === "net" ? p.playingHandicap - low : 0));
  const alloc = counts.map((c, p) => (c > 0 ? strokeAllocation(c, siFor(holes, players[p])) : holes.map(() => 0)));
  const net = (p: number, i: number) => {
    const g = players[p].gross[i];
    return g == null ? null : g - alloc[p][i];
  };
  const ball = (side: "a" | "b", i: number) => {
    const [x, y] = side === "a" ? [0, 1] : [2, 3];
    const vals = [net(x, i), net(y, i)].filter((v): v is number => v != null);
    return vals.length ? Math.min(...vals) : null;
  };
  const { order, segments, winnerOf, nineLead, overallLead } = playNassau(holes, terms, ball);
  const teamHoles: TeamBetHole[] = order.map((i) => {
    const aBall = ball("a", i), bBall = ball("b", i);
    return {
      number: holes[i].number, par: holes[i].par, strokeIndex: holes[i].strokeIndex,
      gross: players.map((p) => p.gross[i] ?? null),
      strokes: alloc.map((x) => x[i]),
      aBall, bBall,
      counted: players.map((_, p) => {
        const v = net(p, i);
        return v != null && v === (p < 2 ? aBall : bBall);
      }),
      winner: winnerOf(i), nineLead: nineLead.get(i) ?? null, overallLead: overallLead.get(i) ?? null,
    };
  });
  const birdiesFor = (ps: NassauGolfer[]) => ps.reduce((s, p) => s + holes.reduce((t, h, i) => t + birdiesOn(p.gross[i], h.par), 0), 0);
  const ab = birdiesFor(a), bb = birdiesFor(b);
  const birdieCents = (ab - bb) * terms.birdieCents;
  return {
    format: "better_ball",
    strokes: { counts },
    holes: teamHoles,
    segments,
    birdies: { a: ab, b: bb, cents: birdieCents },
    totalCents: segments.reduce((s, x) => s + x.cents, 0) + birdieCents,
    complete: segments.every((s) => s.outcome !== "void"),
  };
}
