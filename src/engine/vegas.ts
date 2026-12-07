import { birdiesOn } from "./nassau";

/**
 * Vegas: a 2v2 gross game. Each hole, each team makes a two-digit number from its two scores, and the lower number
 * wins the difference in points.
 *
 *   Normal number: low score first. 4 and 5 -> 45. Double-digit scores add on: 4 and 10 -> 50, 4 and 11 -> 51.
 *   Flipped (the other team made a birdie or better): high score first. 5 and 6 -> 65; 4 and 10 -> 104; 4 and 11 -> 114.
 *   Doubled (the other team is two or more under par on the hole: two birdies, or an eagle): the flipped number doubles.
 *   If both teams birdie, both numbers flip.
 *
 * Points are from team A's point of view; money = points x the per-point amount, per person.
 * A hole with any missing score doesn't count, and the bet has no result until every hole has all four scores.
 * Which rules a club plays (flip, double, double-digit handling) are candidates for club configuration.
 */
export interface VegasGolfer { gross: (number | null)[] }
export interface VegasHoleInput { number: number; par: number }

export interface VegasHole {
  number: number;
  par: number;
  gross: (number | null)[];        // [A1, A2, B1, B2]
  aNumber: number | null;          // team numbers as played (after any flip/double)
  bNumber: number | null;
  aFlipped: boolean; aDoubled: boolean;
  bFlipped: boolean; bDoubled: boolean;
  points: number | null;           // + = team A won points
  running: number | null;          // running total after this hole (A's view)
}

export interface VegasResult {
  format: "vegas";
  holes: VegasHole[];
  points: number;                  // total, A's view (holes with all four scores)
  complete: boolean;
  totalCents: number;              // per person, A's view; 0 until complete
  segments: never[];               // Vegas has no Nassau matches
  birdies: { a: number; b: number; cents: number };
}

export const teamNumber = (x: number, y: number, flipped: boolean): number => {
  const lo = Math.min(x, y), hi = Math.max(x, y);
  return flipped ? hi * 10 + lo : lo * 10 + hi;
};

/** Strokes under par for a team on a hole (each player's birdie counts 1, eagle 2, ...). */
const underPar = (scores: number[], par: number) => scores.reduce((s, g) => s + Math.max(0, par - g), 0);

export function vegasHole(par: number, a: [number, number], b: [number, number]) {
  const aUnder = underPar(a, par), bUnder = underPar(b, par);
  const aFlipped = bUnder >= 1, bFlipped = aUnder >= 1;
  const aDoubled = bUnder >= 2, bDoubled = aUnder >= 2;
  const aNumber = teamNumber(a[0], a[1], aFlipped) * (aDoubled ? 2 : 1);
  const bNumber = teamNumber(b[0], b[1], bFlipped) * (bDoubled ? 2 : 1);
  return { aNumber, bNumber, aFlipped, bFlipped, aDoubled, bDoubled, points: bNumber - aNumber };
}

export function settleVegas(holes: VegasHoleInput[], pointCents: number, a: [VegasGolfer, VegasGolfer], b: [VegasGolfer, VegasGolfer]): VegasResult {
  const players = [...a, ...b];
  const order = holes.map((_, i) => i).sort((x, y) => holes[x].number - holes[y].number);
  let running = 0, complete = true;
  const out: VegasHole[] = order.map((i) => {
    const h = holes[i];
    const gross = players.map((p) => p.gross[i] ?? null);
    if (gross.some((g) => g == null)) {
      complete = false;
      return { number: h.number, par: h.par, gross, aNumber: null, bNumber: null, aFlipped: false, aDoubled: false, bFlipped: false, bDoubled: false, points: null, running: null };
    }
    const [a1, a2, b1, b2] = gross as number[];
    const r = vegasHole(h.par, [a1, a2], [b1, b2]);
    running += r.points;
    return { number: h.number, par: h.par, gross, ...r, running };
  });
  const birdies = (ps: VegasGolfer[]) => ps.reduce((s, p) => s + holes.reduce((t, h, i) => t + birdiesOn(p.gross[i], h.par), 0), 0);
  return {
    format: "vegas",
    holes: out,
    points: running,
    complete: complete && holes.length > 0,
    totalCents: complete && holes.length > 0 ? running * pointCents : 0,
    segments: [],
    birdies: { a: birdies(a), b: birdies(b), cents: 0 },
  };
}
