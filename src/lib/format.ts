/** Fallback only: callers that know the club pass club.timeZone. */
const TZ = "America/New_York";

/** "2026-11-29" -> "Sun, Nov 29" (a date-only value; no timezone shifting). */
export function formatGameDate(isoDate: string, style: "short" | "long" = "short"): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d, 12));
  return date.toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: style === "long" ? "long" : "short",
    month: style === "long" ? "long" : "short",
    day: "numeric",
  });
}

/** Timestamp in Eastern time: "Sat 6:00 PM". */
export function formatEastern(ts: string, withDate = false, timeZone = TZ): string {
  return new Date(ts).toLocaleString("en-US", {
    timeZone,
    weekday: "short",
    ...(withDate ? { month: "short", day: "numeric" } : {}),
    hour: "numeric",
    minute: "2-digit",
  });
}

/** Today's date in Eastern time, as YYYY-MM-DD. */
export function todayEastern(timeZone = TZ): string {
  return new Date().toLocaleDateString("en-CA", { timeZone });
}

export function initials(first?: string | null, last?: string | null, email?: string | null): string {
  const s = `${(first ?? "").trim()[0] ?? ""}${(last ?? "").trim()[0] ?? ""}`;
  return (s || (email ?? "?")[0]).toUpperCase();
}

export function fullName(p: { first_name?: string | null; last_name?: string | null; email?: string | null }): string {
  const n = `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim();
  return n || (p.email ?? "Golfer");
}

export function money(cents: number): string {
  const sign = cents < 0 ? "−" : cents > 0 ? "+" : "";
  return `${sign}$${Math.abs(cents / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}
