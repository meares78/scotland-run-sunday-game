/**
 * American odds for the simulated betting exchange (play credits only; no monetary value).
 *
 * The offer creator BACKS one outcome at American odds and risks `stake` credits.
 *   +150: risking 100 wins 150.   -150: risking 150 wins 100.   +100 / -100: even.
 * The taker LAYS it (takes the other side): they risk what the creator would win, to win the creator's stake.
 *
 * Exact integer math, whole credits. A creator's potential profit is rounded DOWN to a whole credit, and that
 * rounded figure is also exactly what the taker risks, so both sides always reconcile to zero.
 */
export type Quote = {
  stake: number;          // creator risks (lost if their pick loses)
  odds: number;           // creator's American odds
  creatorProfit: number;  // creator wins this if their pick wins (= taker's risk)
  takerRisk: number;      // taker loses this if the creator's pick wins
  takerProfit: number;    // taker wins this if the creator's pick loses (= creator's stake)
  takerOdds: number;      // the taker's side expressed as American odds (rounded, for display only)
};

export const MIN_ODDS_ABS = 100;

export function oddsError(odds: unknown, limits?: { min: number; max: number }): string | null {
  if (typeof odds !== "number" || !Number.isInteger(odds)) return "Odds must be a whole number like +150 or -120.";
  if (Math.abs(odds) < MIN_ODDS_ABS) return "American odds are +100 or more, or -100 or less.";
  if (limits && (odds < limits.min || odds > limits.max)) return `Odds must be between ${fmtOdds(limits.min)} and ${fmtOdds(limits.max)}.`;
  return null;
}

export function stakeError(stake: unknown, max?: number): string | null {
  if (typeof stake !== "number" || !Number.isInteger(stake) || stake < 1) return "Stake must be a whole number of credits, 1 or more.";
  if (max != null && stake > max) return `Most you can risk on one offer is ${max} credits.`;
  return null;
}

/** Creator's potential profit in whole credits (rounded down). Integer-only arithmetic. */
export function profitFor(stake: number, odds: number): number {
  if (oddsError(odds) || stakeError(stake)) throw new Error("invalid stake or odds");
  return odds > 0 ? Math.floor((stake * odds) / 100) : Math.floor((stake * 100) / -odds);
}

/** Display-only American odds for a side that risks `risk` to win `win`. */
export function americanFor(risk: number, win: number): number {
  if (risk <= 0 || win <= 0) return 0;
  return win >= risk ? Math.round((win * 100) / risk) : -Math.round((risk * 100) / win);
}

export function quote(stake: number, odds: number): Quote {
  const creatorProfit = profitFor(stake, odds);
  if (creatorProfit < 1) throw new Error("This stake is too small for these odds: the other side would risk nothing.");
  return { stake, odds, creatorProfit, takerRisk: creatorProfit, takerProfit: stake, takerOdds: americanFor(creatorProfit, stake) };
}

export type MarketOutcome = "a" | "b" | "push" | "void";

/** Credits each side receives once a market is decided. Always sums to zero. Push/void: nothing changes. */
export function settle(q: Pick<Quote, "stake" | "creatorProfit">, creatorPick: "a" | "b", outcome: MarketOutcome) {
  if (outcome === "push" || outcome === "void") return { creator: 0, taker: 0, result: outcome === "push" ? "tie" as const : "incomplete" as const };
  const creatorWins = outcome === creatorPick;
  return creatorWins
    ? { creator: q.creatorProfit, taker: -q.creatorProfit, result: "creator" as const }
    : { creator: -q.stake, taker: q.stake, result: "taker" as const };
}

export const fmtOdds = (o: number) => (o > 0 ? `+${o}` : `${o}`);
export const fmtCredits = (n: number) => `${n.toLocaleString("en-US")} credit${Math.abs(n) === 1 ? "" : "s"}`;
