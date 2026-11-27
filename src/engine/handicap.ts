/**
 * Handicap calculations — USGA World Handicap System, Rules 6.1 / 6.2 and Appendices C & E.
 *
 * SIGN CONVENTION (used everywhere in this app):
 *   Every handicap value is a *signed number of strokes received*.
 *   A plus handicap is stored NEGATIVE.  "+2.3" Handicap Index  -> -2.3
 *                                        "+2"  Playing Handicap  -> -2
 *   Per-hole strokes are signed too: -1 means the golfer gives a stroke back on that hole.
 *   Net hole score = gross - strokesReceived  (so a plus golfer's net is HIGHER than gross).
 *
 * All arithmetic is done on exact integers (Index and Course Rating in tenths), so
 * rounding at exactly .5 can never be disturbed by floating-point error.
 */

export interface TeeRating {
  courseRating: number; // e.g. 69.5
  slope: number; // e.g. 131
  par: number; // e.g. 71
}

export interface HandicapResult {
  /** Exact unrounded Course Handicap, for display ("12.88"). */
  courseHandicapUnrounded: number;
  /** Course Handicap rounded to nearest whole number, .5 upward. Signed. */
  courseHandicap: number;
  /** Playing Handicap = round(unrounded CH x allowance). Signed. */
  playingHandicap: number;
}

const toTenths = (x: number) => Math.round(x * 10);

/** Round p/q (q > 0) to the nearest integer, .5 upward (toward +infinity), exactly. */
export function roundHalfUpRational(p: number, q: number): number {
  return Math.floor((2 * p + q) / (2 * q));
}

/**
 * @param handicapIndex signed (plus index negative), one decimal place
 * @param allowancePct e.g. 100, 95, 90
 */
export function calculateHandicaps(
  handicapIndex: number,
  tee: TeeRating,
  allowancePct = 100,
): HandicapResult {
  const hi10 = toTenths(handicapIndex);
  const cr10 = toTenths(tee.courseRating);
  // CH = HI*slope/113 + (CR - par) = (hi10*slope + 113*(cr10 - 10*par)) / 1130
  const numerator = hi10 * tee.slope + 113 * (cr10 - 10 * tee.par);
  const denominator = 1130;
  return {
    courseHandicapUnrounded: numerator / denominator,
    courseHandicap: roundHalfUpRational(numerator, denominator),
    playingHandicap: roundHalfUpRational(numerator * allowancePct, denominator * 100),
  };
}

/**
 * Signed strokes received on a hole with the given stroke index (1 = hardest).
 * Receiving: SI 1 repeats as 19, 37, 55...   Giving back (plus): starts at SI 18.
 */
export function strokesOnHole(playingHandicap: number, strokeIndex: number, holes = 18): number {
  if (playingHandicap >= 0) {
    const full = Math.floor(playingHandicap / holes);
    return full + (strokeIndex <= playingHandicap % holes ? 1 : 0);
  }
  const giveBack = -playingHandicap;
  const full = Math.floor(giveBack / holes);
  const given = full + (strokeIndex > holes - (giveBack % holes) ? 1 : 0);
  return given === 0 ? 0 : -given;
}

export function strokeAllocation(playingHandicap: number, strokeIndexes: number[]): number[] {
  return strokeIndexes.map((si) => strokesOnHole(playingHandicap, si, strokeIndexes.length));
}

/** Format a signed handicap for display: -2 -> "+2", 13 -> "13". */
export function formatHandicap(value: number, decimals = 0): string {
  const abs = Math.abs(value).toFixed(decimals);
  return value < 0 ? `+${abs}` : abs;
}

/** Parse what a golfer types ("+2.3", "12.4") into the signed convention. */
export function parseHandicapIndex(text: string): number {
  const t = text.trim();
  const n = Number(t.replace(/^\+/, ""));
  if (!Number.isFinite(n) || t.startsWith("-")) throw new Error(`Invalid Handicap Index: ${text}`);
  if (n > 54) throw new Error("Handicap Index cannot exceed 54.0");
  return t.startsWith("+") ? -n : n;
}
