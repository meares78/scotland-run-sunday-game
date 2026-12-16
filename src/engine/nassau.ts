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
 * Leo (pressCents set): two nine-hole matches, no 18-hole match. Each time any running bet on a nine (the nine
 * itself or a press) goes 2 down, a new press starts on the next hole and runs to the end of that nine, even
 * a one-hole press on the last hole. Each bet presses once for each side. Presses are played out; level at the end pushes.
 *
 * Leo 18 (pressCents set, overallCents > 0, no front/back): one 18-hole match; when a match is closed out
 * (up more holes than are left) a new match starts on the next hole and runs to the 18th, and so on.
 * The first match pays overallCents, each later one pressCents. A match still going after 18 goes to
 * whoever is up; level pushes. No 2-down presses.
 *
 * Amounts are in cents. Results are from golfer A's point of view (positive = A wins).
 */
import { strokeAllocation } from "./handicap";

export type BetKind = "gross" | "net";
export interface NassauTerms { kind: BetKind; frontCents: number; backCents: number; overallCents: number; birdieCents: number; /** Leo: amount per press (no 18-hole match). Leo 18: amount for each match after the first. */ pressCents?: number | null }
/** Leo 18: a Leo with an 18-hole first match and no nines. */
export const isLeo18Terms = (t: Pick<NassauTerms, "pressCents" | "frontCents" | "backCents" | "overallCents">) =>
  t.pressCents != null && t.overallCents > 0 && t.frontCents === 0 && t.backCents === 0;
export interface NassauHole { number: number; par: number; strokeIndex: number }
export interface NassauGolfer {
  gross: (number | null)[];
  /** Picked up (X) per hole: gross is null there. An X loses the hole (both X = halved). */
  x?: boolean[];
  playingHandicap: number;
  /** Hole handicaps for this golfer's tees, when their tees have their own row. Else the holes' row. */
  strokeIndexes?: number[] | null;
}
const siFor = (holes: NassauHole[], g: NassauGolfer) => (g.strokeIndexes?.length === holes.length ? g.strokeIndexes : holes.map((h) => h.strokeIndex));

export type SegmentOutcome = "a" | "b" | "push" | "void";
export interface SegmentResult {
  /** "Front", "Back", "Overall", or a Leo press: "Front press 1". */
  name: string;
  /** Leo presses: which nine, and the hole the press started on. */
  press?: { nine: "Front" | "Back" | "18"; startHole: number };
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
  /** Picked up (X) on this hole. */
  aX?: boolean;
  bX?: boolean;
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

/** Match play over 18 holes from each side's per-hole score (lower wins; null = missing; Infinity = picked up, loses the hole). */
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

  /** Leo presses on one nine: any bet that goes 2 down starts a new one on the next hole. */
  function presses(nine: "Front" | "Back", idx: number[]): SegmentResult[] {
    const amountCents = terms.pressCents ?? 0;
    const fresh = (start: number) => ({ start, lead: 0, a: 0, b: 0, h: 0, pressedA: false, pressedB: false, void: false });
    const bets = [fresh(0)];
    for (let k = 0; k < idx.length; k++) {
      const as = score("a", idx[k]), bs = score("b", idx[k]);
      if (as == null || bs == null) { for (const x of bets) x.void = true; break; }
      for (const x of bets) {
        if (as < bs) { x.lead++; x.a++; } else if (bs < as) { x.lead--; x.b++; } else x.h++;
      }
      if (k < idx.length - 1) {
        for (const x of [...bets]) {
          // A 2 down on this bet presses once; so does B
          if (x.lead <= -2 && !x.pressedA) { x.pressedA = true; bets.push(fresh(k + 1)); }
          if (x.lead >= 2 && !x.pressedB) { x.pressedB = true; bets.push(fresh(k + 1)); }
        }
      }
    }
    const last = idx.length ? holes[idx[idx.length - 1]].number : null;
    return bets.slice(1).map((x, n) => {
      const base = { name: `${nine} press ${n + 1}`, press: { nine, startHole: holes[idx[x.start]].number }, amountCents, aHoles: x.a, bHoles: x.b, halved: x.h };
      if (x.void) return { ...base, decidedOnHole: null, label: "—", outcome: "void" as const, cents: 0 };
      if (x.lead === 0) return { ...base, decidedOnHole: last, label: "AS", outcome: "push" as const, cents: 0 };
      const outcome = x.lead > 0 ? "a" as const : "b" as const;
      return { ...base, decidedOnHole: last, label: `${Math.abs(x.lead)} up`, outcome, cents: outcome === "a" ? amountCents : -amountCents };
    });
  }

  /** Leo 18: a new match starts each time one is closed out. The first is "Overall". */
  function rolling(idx: number[]): SegmentResult[] {
    const out: SegmentResult[] = [];
    let start = 0, lead = 0, a = 0, b = 0, h = 0, n = 0;
    const close = (k: number, outcome: "a" | "b" | "push" | "void", label: string, decided: number | null) => {
      const amountCents = n === 0 ? terms.overallCents : terms.pressCents ?? 0;
      const base = n === 0 ? { name: "Overall" } : { name: `Match ${n + 1}`, press: { nine: "18" as const, startHole: holes[idx[start]].number } };
      out.push({ ...base, amountCents, aHoles: a, bHoles: b, halved: h, decidedOnHole: decided, label, outcome, cents: outcome === "a" ? amountCents : outcome === "b" ? -amountCents : 0 });
      n++; start = k + 1; lead = 0; a = 0; b = 0; h = 0;
    };
    for (let k = 0; k < idx.length; k++) {
      const as = score("a", idx[k]), bs = score("b", idx[k]);
      if (as == null || bs == null) { close(k, "void", "—", null); return out; }
      if (as < bs) { lead++; a++; } else if (bs < as) { lead--; b++; } else h++;
      const left = idx.length - 1 - k;
      if (left > 0 && Math.abs(lead) > left) close(k, lead > 0 ? "a" : "b", `${Math.abs(lead)}&${left}`, holes[idx[k]].number);
    }
    const last = idx.length ? holes[idx[idx.length - 1]].number : null;
    if (start < idx.length) close(idx.length - 1, lead === 0 ? "push" : lead > 0 ? "a" : "b", lead === 0 ? "AS" : `${Math.abs(lead)} up`, last);
    return out;
  }

  const order = holes.map((_, i) => i).sort((x, y) => holes[x].number - holes[y].number);
  const front = order.filter((i) => holes[i].number <= 9);
  const back = order.filter((i) => holes[i].number >= 10);
  const leo = terms.pressCents != null;
  const leo18 = isLeo18Terms(terms);
  const segments = leo18
    ? rolling(order)
    : leo
    ? [match("Front", front, terms.frontCents), ...presses("Front", front), match("Back", back, terms.backCents), ...presses("Back", back)]
    : [match("Front", front, terms.frontCents), match("Back", back, terms.backCents), match("Overall", order, terms.overallCents)];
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
  const seg = (n: string) => segments.find((x) => x.name === n);
  const nineLead = leo18 ? new Map<number, number | null>() : new Map([...running(front, seg("Front")!), ...running(back, seg("Back")!)]);
  const overall = segments.find((x) => x.name === "Overall");
  // Leo 18: the 18 row follows whichever match is being played, starting again at each new match
  const rollingLead = () => {
    const out = new Map<number, number | null>();
    let lead = 0, live = true;
    const ends = new Set(segments.map((x) => x.decidedOnHole));
    for (const i of order) {
      const w = winnerOf(i);
      if (!live || w == null) { out.set(i, null); live = false; continue; }
      lead += w === "a" ? 1 : w === "b" ? -1 : 0;
      out.set(i, lead);
      if (ends.has(holes[i].number)) lead = 0;
    }
    return out;
  };
  const overallLead = leo18 ? rollingLead() : overall ? running(order, overall) : new Map<number, number | null>();
  return { order, segments, winnerOf, nineLead, overallLead };
}

export function settleNassau(holes: NassauHole[], terms: NassauTerms, a: NassauGolfer, b: NassauGolfer): NassauResult {
  const diff = Math.abs(a.playingHandicap - b.playingHandicap);
  const receiver: "a" | "b" | null = terms.kind === "net" && diff > 0 ? (a.playingHandicap > b.playingHandicap ? "a" : "b") : null;
  const perHole = receiver ? strokeAllocation(diff, siFor(holes, receiver === "a" ? a : b)) : holes.map(() => 0);
  const score = (who: "a" | "b", i: number) => {
    const p = who === "a" ? a : b;
    if (p.x?.[i]) return Infinity;
    const g = p.gross[i];
    if (g == null) return null;
    return receiver === who ? g - perHole[i] : g;
  };
  const { order, segments, winnerOf, nineLead, overallLead } = playNassau(holes, terms, score);
  const betHoles: BetHole[] = order.map((i) => ({
    number: holes[i].number, par: holes[i].par, strokeIndex: holes[i].strokeIndex,
    aGross: a.gross[i] ?? null, bGross: b.gross[i] ?? null, aX: Boolean(a.x?.[i]), bX: Boolean(b.x?.[i]),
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
  /** Picked up (X), per player. */
  x?: boolean[];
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
    if (players[p].x?.[i]) return Infinity; // picked up
    const g = players[p].gross[i];
    return g == null ? null : g - alloc[p][i];
  };
  const ball = (side: "a" | "b", i: number) => {
    const [x, y] = side === "a" ? [0, 1] : [2, 3];
    const both = [net(x, i), net(y, i)];
    const vals = both.filter((v): v is number => v != null);
    if (!vals.length) return null;
    const best = Math.min(...vals);
    // a partner who picked up while the other hasn't scored yet: wait for the other ball
    return best === Infinity && both.includes(null) ? null : best;
  };
  const { order, segments, winnerOf, nineLead, overallLead } = playNassau(holes, terms, ball);
  const teamHoles: TeamBetHole[] = order.map((i) => {
    const aBall = ball("a", i), bBall = ball("b", i);
    return {
      number: holes[i].number, par: holes[i].par, strokeIndex: holes[i].strokeIndex,
      gross: players.map((p) => p.gross[i] ?? null),
      x: players.map((p) => Boolean(p.x?.[i])),
      strokes: alloc.map((x) => x[i]),
      aBall, bBall,
      counted: players.map((_, p) => {
        const v = net(p, i);
        return v != null && v !== Infinity && v === (p < 2 ? aBall : bBall);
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
