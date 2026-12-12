/** Reporting periods. Dates are days in the platform's time zone (each club's own days are used inside the database). */
export const PLATFORM_TZ = "America/New_York";
export type RangeKey = "today" | "yesterday" | "7d" | "30d" | "90d" | "mtd" | "ytd" | "custom";
export const RANGES: { key: RangeKey; label: string }[] = [
  { key: "today", label: "Today" }, { key: "yesterday", label: "Yesterday" }, { key: "7d", label: "Last 7 days" },
  { key: "30d", label: "Last 30 days" }, { key: "90d", label: "Last 90 days" }, { key: "mtd", label: "Month to date" },
  { key: "ytd", label: "Year to date" }, { key: "custom", label: "Custom" },
];

export function todayIn(tz = PLATFORM_TZ, now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
}
const ISO = /^\d{4}-\d{2}-\d{2}$/;

export interface Period { key: RangeKey; from: string; to: string; label: string; prevFrom: string; prevTo: string; partial: boolean }

/** The selected period and the previous comparable one (same length, immediately before). */
export function periodFrom(params: { range?: string; from?: string; to?: string }, today = todayIn()): Period {
  const key = (RANGES.find((r) => r.key === params.range)?.key ?? "30d") as RangeKey;
  let from: string, to = today;
  switch (key) {
    case "today": from = today; break;
    case "yesterday": from = to = addDays(today, -1); break;
    case "7d": from = addDays(today, -6); break;
    case "90d": from = addDays(today, -89); break;
    case "mtd": from = today.slice(0, 8) + "01"; break;
    case "ytd": from = today.slice(0, 5) + "01-01"; break;
    case "custom": {
      from = params.from && ISO.test(params.from) ? params.from : addDays(today, -29);
      to = params.to && ISO.test(params.to) ? params.to : today;
      if (to > today) to = today;
      if (from > to) from = to;
      break;
    }
    default: from = addDays(today, -29);
  }
  const len = daysBetween(from, to) + 1;
  const label = key === "custom" ? `${from} to ${to}` : RANGES.find((r) => r.key === key)!.label;
  return { key, from, to, label, prevFrom: addDays(from, -len), prevTo: addDays(from, -1), partial: to === today };
}

/** Percentage change, or null when the earlier number is too small to mean anything. */
export function change(cur: number | null | undefined, prev: number | null | undefined, minBase = 5): number | null {
  if (cur == null || prev == null || prev < minBase) return null;
  return Math.round(((cur - prev) / prev) * 1000) / 10;
}
