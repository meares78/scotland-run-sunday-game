/**
 * How a club shows amounts. "money": dollars, paid between golfers outside the app. "credits": play credits,
 * nothing to pay. Amounts are stored as cents either way; 100 cents = $1 = 1 credit. The app never holds or
 * moves money. The platform owner sets the mode per club (clubs.money_mode).
 */
export type MoneyMode = "money" | "credits";

// whole amounts without decimals ($20); anything with cents shows both digits ($12.50, $0.50)
const num = (cents: number) => {
  const c = Math.abs(cents);
  return (c / 100).toLocaleString("en-US", c % 100 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 0 });
};

export interface Units {
  mode: MoneyMode;
  credits: boolean;
  /** "$20" / "20 credits" (no sign; negative shows a minus) */
  amount: (cents: number) => string;
  /** "+$45" / "−$5" / "+45 credits" (zero has no sign) */
  signed: (cents: number) => string;
  /** a bare number with the unit, from a whole amount (not cents): "$5" / "5 credits" */
  whole: (n: number, decimals?: number) => string;
  /** for a table column: "$100" / "100" (the column heading says which: see column) */
  short: (cents: number) => string;
  /** a table column heading: "$" / "Credits" */
  column: string;
  /** for an input: shown before the box ("$") or after it ("credits") */
  prefix: string;
  suffix: string;
  /** the word for the stuff: "money" / "credits" */
  noun: string;
}

export function unitsFor(mode: MoneyMode | null | undefined): Units {
  const credits = mode === "credits";
  const label = (n: string, one: boolean) => (credits ? `${n} credit${one ? "" : "s"}` : `$${n}`);
  const amount = (cents: number) => `${cents < 0 ? "−" : ""}${label(num(cents), Math.abs(cents) === 100)}`;
  return {
    mode: credits ? "credits" : "money",
    credits,
    amount,
    signed: (cents) => `${cents > 0 ? "+" : cents < 0 ? "−" : ""}${label(num(cents), Math.abs(cents) === 100)}`,
    whole: (n, decimals) => {
      const s = n.toLocaleString("en-US", decimals == null ? { maximumFractionDigits: 2 } : { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
      return label(s, n === 1);
    },
    short: (cents) => (credits ? `${cents < 0 ? "−" : ""}${num(cents)}` : amount(cents)),
    column: credits ? "Credits" : "$",
    prefix: credits ? "" : "$",
    suffix: credits ? "credits" : "",
    noun: credits ? "credits" : "money",
  };
}

/** One line to put beside amounts in money mode. */
export const PAID_BETWEEN_GOLFERS = "Paid between golfers. The app keeps score; it doesn't hold or move money.";
